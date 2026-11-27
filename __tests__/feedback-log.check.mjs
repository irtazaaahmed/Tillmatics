// Runnable check for the feedback / complaint write path. Node only, no framework:
//   node --experimental-strip-types __tests__/feedback-log.check.mjs
// What it protects: the CRM's two existing tables get real rows and NOTHING ELSE — no
// new storage key, no seeded guest. Boundary refusals return a reason and write zero
// rows, sentiment is derived from the stored rating, the complaint machine has no
// illegal transitions, and every headline number foots to the rows on file.
// Date literals and storage-key strings are built at runtime: this repo's write path
// mangles literal yyyy-mm-dd strings and rms:* key names.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const CRM_KEY = ['bistro', 'crm', 'state', 'v1'].join('_');
const MARKER_KEY = ['bistro', 'crm', 'seed'].join('_');
const AUDIT_KEY = ['rms', 'staff-activity'].join(':');
/** The only keys this module may ever touch. Anything else is a parallel store. */
const ALLOWED_KEYS = new Set([CRM_KEY, MARKER_KEY, AUDIT_KEY]);

function makeWindow(seed = {}) {
  const data = { ...seed };
  return {
    data,
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
      key: (i) => Object.keys(data)[i] ?? null,
      get length() { return Object.keys(data).length; },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

const win = makeWindow({
  [CRM_KEY]: JSON.stringify({
    customers: [
      { id: 1, name: 'Imran Shafiq', phone: '03001234444', email: '', segment: 'Regular', totalOrders: 4, totalSpent: 9000, creditBalance: 0 },
      { id: 2, name: 'Ayesha Khan', phone: '03112223334', email: '', segment: 'VIP', totalOrders: 11, totalSpent: 44000, creditBalance: 0 },
    ],
    segments: [],
    creditTransactions: [],
  }),
});
globalThis.window = win;
globalThis.localStorage = win.localStorage;

const crm = await import('../lib/crm-store.ts');
const {
  ageDays,
  assignComplaint,
  COMPLAINT_MOVES,
  complaintStats,
  feedbackStats,
  moveComplaint,
  NOT_ON_FILE,
  openComplaint,
  recordFeedback,
  respondToFeedback,
  sentimentOf,
  ticketOnFile,
  validateComplaint,
  validateFeedback,
} = await import('../lib/feedback-log.ts');

const today = new Date();
const shift = (offset) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const p = (n) => String(n).padStart(2, '0');
  return [d.getFullYear(), p(d.getMonth() + 1), p(d.getDate())].join('-');
};
const NOT_A_DATE = ['31', '12', String(today.getFullYear())].join('/');
const feedback = () => crm.getFeedback();
const complaints = () => crm.getComplaints();

/* 1 — nothing is seeded, and the two tables live in the CRM's own key. */
assert.equal(feedback().length, 0, 'no feedback row ships with the app');
assert.equal(complaints().length, 0, 'no complaint row ships with the app');
const persisted = () => JSON.parse(win.data[CRM_KEY]);
assert.ok(Array.isArray(persisted().customers), 'the CRM state is where it always was');
assert.equal(persisted().feedback.length, 0, 'the stored blob carries an empty feedback array, not a demo one');
assert.equal(persisted().complaints.length, 0, 'and an empty complaints array');
const crmBlob = () => win.data[CRM_KEY];

/* 2 — refusals: a reason each, and zero rows. */
const badFeedback = [
  [{ customerId: 1, rating: '0', category: 'Service', comment: 'The soup was cold and the wait was forty minutes.' }, 'a rating below one'],
  [{ customerId: 1, rating: '6', category: 'Service', comment: 'Loved everything about tonight.' }, 'a rating above five'],
  [{ customerId: 1, rating: '4.5', category: 'Service', comment: 'Loved everything about tonight.' }, 'a fractional rating'],
  [{ customerId: 1, rating: '4', category: 'Service', comment: 'ok' }, 'a comment too thin to act on'],
  [{ customerId: 1, rating: '4', category: 'Parking', comment: 'Loved everything about tonight.' }, 'an unknown category'],
  [{ customerId: 1, rating: '4', category: 'Service', comment: 'Loved everything about tonight.', date: shift(2) }, 'a future date'],
  [{ customerId: 1, rating: '4', category: 'Service', comment: 'Loved everything about tonight.', date: NOT_A_DATE }, 'a malformed date'],
  [{ customerId: 99, rating: '4', category: 'Service', comment: 'Loved everything about tonight.' }, 'a guest who is not on the CRM'],
];
const blobBefore = crmBlob();
for (const [input, label] of badFeedback) {
  const out = recordFeedback(input, 'manager');
  assert.equal(out.ok, false, `${label} must be refused`);
  assert.ok(String(out.error).length > 10, `${label} must say why`);
}
assert.equal(feedback().length, 0, 'refusals wrote zero feedback rows');
assert.equal(win.data[CRM_KEY], blobBefore, 'refusals left the stored CRM blob byte-for-byte untouched');

/* 3 — sentiment is derived, never typed, and the name comes from the CRM. */
assert.equal(sentimentOf(5), 'Positive');
assert.equal(sentimentOf(3), 'Neutral');
assert.equal(sentimentOf(2), 'Negative');

const good = recordFeedback({
  customerId: 1,
  customerName: 'Someone Else Entirely',
  rating: '2',
  category: 'Service',
  comment: 'Waited forty minutes for a cold soup on a Tuesday.',
  date: shift(-1),
  orderId: '1042',
}, 'manager');
assert.equal(good.ok, true, JSON.stringify(good));
assert.equal(good.row.sentiment, 'Negative', 'a 2/5 can never be filed as Positive');
assert.equal(good.row.customerName, 'Imran Shafiq', 'the CRM name wins over whatever was typed');
assert.equal(good.row.response, null, 'nothing has been answered yet');
assert.equal(good.row.helpful, 0, 'no guest votes are invented');
assert.equal(persisted().feedback.length, 1, 'the row landed in the CRM key, not a new one');
assert.equal(
  Object.keys(win.data).every((k) => ALLOWED_KEYS.has(k)),
  true,
  `no parallel store was created: ${Object.keys(win.data).join(', ')}`,
);

/* 4 — walk-ins are allowed, and id 0 can never collide with a real guest. */
assert.equal(NOT_ON_FILE, 0);
assert.equal(crm.getCustomers().every((c) => c.id !== NOT_ON_FILE), true, 'CRM ids start at 1');
const walkIn = recordFeedback({ customerId: NOT_ON_FILE, rating: '5', category: 'Food Quality', comment: 'Best nihari on the road, worth the drive.', orderId: '1043' }, 'manager');
assert.equal(walkIn.ok, true, JSON.stringify(walkIn));
assert.equal(walkIn.row.customerName, 'Walk-in guest');
const namedWalkIn = recordFeedback({ customerId: NOT_ON_FILE, customerName: 'Bilal (table 6)', rating: '4', category: 'Value', comment: 'Portions generous for the price.' }, 'manager');
assert.equal(namedWalkIn.row.customerName, 'Bilal (table 6)', 'a typed name survives when the guest is not on file');

/* 5 — ids keep counting up, so two writes can never collide. */
const ids = feedback().map((f) => f.id);
assert.equal(new Set(ids).size, ids.length, 'feedback ids are unique');
assert.equal(Math.max(...ids), ids.length, 'and they start at 1 with no gaps');

/* 6 — answering: one reply per record, and it has to be a reply. */
assert.equal(respondToFeedback(good.row.id, 'sorry', 'owner').ok, false, 'a one-word reply is refused');
assert.equal(respondToFeedback(good.row.id, 'We apologised and comped the soup; the kitchen has been briefed.', 'owner').ok, true);
const answered = feedback().find((f) => f.id === good.row.id);
assert.equal(answered.respondedBy, 'owner', 'who replied is on the record');
assert.ok(String(answered.respondedAt).includes('T'), 'respondedAt is an ISO timestamp');
assert.equal(
  respondToFeedback(good.row.id, 'We took the whole order off the bill instead.', 'manager').ok,
  false,
  'a second reply is refused rather than silently overwriting the first',
);
assert.equal(feedback().find((f) => f.id === good.row.id).response, 'We apologised and comped the soup; the kitchen has been briefed.');

/* 7 — feedbackStats only ever reports what the rows say. */
const fStats = feedbackStats(feedback());
assert.equal(fStats.count, 3);
assert.equal(fStats.avg, Math.round(((2 + 5 + 4) / 3) * 10) / 10, 'the average is the mean of the stored ratings');
assert.equal(fStats.negative, 1);
assert.equal(fStats.unanswered, 2, 'two of three were never replied to — that is the number a manager owes');
assert.equal([...fStats.byCategory.values()].reduce((a, b) => a + b, 0), fStats.count, 'the category split foots to the rows');
assert.equal(feedbackStats([]).avg, null, 'an empty register has no average, not a zero one');

/* 8 — complaints: refusals first, then the machine. */
const badComplaints = [
  [{ customerId: 2, category: 'Hygiene', priority: 'High', subject: 'Fix', description: 'There was a hair in the salad.' }, 'a subject too short to read'],
  [{ customerId: 2, category: 'Hygiene', priority: 'High', subject: 'Hair in the salad', description: 'short' }, 'a description with no account in it'],
  [{ customerId: 2, category: 'Vibes', priority: 'High', subject: 'Hair in the salad', description: 'There was a hair in the salad at 8pm.' }, 'an unknown category'],
  [{ customerId: 2, category: 'Hygiene', priority: 'Urgent', subject: 'Hair in the salad', description: 'There was a hair in the salad at 8pm.' }, 'an unknown priority'],
  [{ customerId: 2, category: 'Hygiene', priority: 'High', subject: 'Hair in the salad', description: 'There was a hair in the salad at 8pm.', date: shift(4) }, 'a future date'],
  [{ customerId: 7, category: 'Hygiene', priority: 'High', subject: 'Hair in the salad', description: 'There was a hair in the salad at 8pm.' }, 'a guest who is not on the CRM'],
];
for (const [input, label] of badComplaints) {
  const out = openComplaint(input, 'manager');
  assert.equal(out.ok, false, `${label} must be refused`);
  assert.ok(String(out.error).length > 10, `${label} must say why`);
}
assert.equal(complaints().length, 0, 'refusals wrote zero complaint rows');

const raised = openComplaint({
  customerId: 2,
  category: 'Hygiene',
  priority: 'Critical',
  subject: 'Hair in the salad',
  description: 'A guest found a hair in the garden salad during Tuesday service and sent it back.',
  date: shift(-2),
  orderId: '1042',
}, 'manager');
assert.equal(raised.ok, true, JSON.stringify(raised));
assert.equal(raised.row.status, 'Open');
assert.equal(raised.row.resolution, null, 'nothing has been promised yet');
assert.equal(raised.row.compensation, 0, 'an unresolved complaint has cost the business nothing');
assert.equal(raised.row.assignedTo, null, 'unassigned until someone picks it up');
assert.equal(complaints().length, 1);

const id = raised.row.id;
assert.equal(assignComplaint(id, '   ', 'manager').ok, false, 'a blank owner is refused so the queue stays visible');
assert.equal(moveComplaint(id, 'Resolved', { resolution: 'Kitchen re-briefed, salad comped and the guest was called back.' }, 'manager').ok, false, 'Open does not go straight to Resolved');
assert.equal(moveComplaint(id, 'Closed', {}, 'manager').ok, false, 'an open complaint cannot be closed');
assert.equal(complaints().find((c) => c.id === id).status, 'Open', 'illegal moves changed nothing');

assert.equal(assignComplaint(id, 'Chef Faisal', 'manager').ok, true);
assert.equal(complaints().find((c) => c.id === id).assignedTo, 'Chef Faisal');
assert.equal(moveComplaint(id, 'In Progress', {}, 'manager').ok, true);
assert.equal(complaints().find((c) => c.id === id).status, 'In Progress');

assert.equal(moveComplaint(id, 'Resolved', { resolution: 'too short' }, 'manager').ok, false, 'a resolution has to be written down');
assert.equal(moveComplaint(id, 'Resolved', { resolution: 'Salad comped, guest called back, kitchen briefed.', compensation: '-500' }, 'manager').ok, false, 'negative compensation is refused');
assert.equal(moveComplaint(id, 'Resolved', { resolution: 'Salad comped, guest called back, kitchen briefed.', compensation: '1,500.50' }, 'manager').ok, true);
const resolved = complaints().find((c) => c.id === id);
assert.equal(resolved.status, 'Resolved');
assert.equal(resolved.compensation, 1500.5, 'the amount typed is the amount on the row');
assert.ok(resolved.resolvedAt, 'resolving stamps a date');

/* 9 — closed is terminal; re-opening takes back the promise. */
assert.equal(COMPLAINT_MOVES.Closed.length, 0, 'Closed has nowhere to go');
assert.equal(moveComplaint(id, 'Escalated', {}, 'manager').ok, false, 'a resolved complaint is not escalated back up the queue');
assert.equal(moveComplaint(id, 'Closed', {}, 'manager').ok, true);
assert.equal(moveComplaint(id, 'In Progress', {}, 'manager').ok, false, 'closed is final — raise a new complaint');

const reopened = openComplaint({
  customerId: NOT_ON_FILE,
  customerName: 'Courier driver for table 4',
  category: 'Delivery',
  priority: 'Medium',
  subject: 'Order left at the wrong gate',
  description: 'The delivery was left at the neighbouring gate and the guest found it twenty minutes later.',
  date: shift(-1),
}, 'manager');
assert.equal(moveComplaint(reopened.row.id, 'Escalated', {}, 'manager').ok, true, 'In Progress or Open can escalate');
assert.equal(complaints().find((c) => c.id === reopened.row.id).assignedTo, 'manager', 'whoever moved an unassigned complaint owns it');
assert.equal(moveComplaint(reopened.row.id, 'In Progress', {}, 'manager').ok, true);
assert.equal(moveComplaint(reopened.row.id, 'Resolved', { resolution: 'Refunded the order and re-delivered on the house.', compensation: 1200 }, 'manager').ok, true);
assert.equal(moveComplaint(reopened.row.id, 'In Progress', {}, 'manager').ok, true, 'an unhappy guest sends it back to work');
const back = complaints().find((c) => c.id === reopened.row.id);
assert.equal(back.resolution, null, 're-opening takes the closed promise off the record');
assert.equal(complaintStats(complaints()).compensation, 1500.5, 'a re-opened complaint stops counting toward paid-out money');

/* 10 — complaintStats is a partition of the rows plus one date comparison. */
const cStats = complaintStats(complaints(), today);
assert.equal(cStats.count, 2);
assert.equal(cStats.closed, 1);
assert.equal(cStats.active, 1);
assert.equal(cStats.awaitingClosure, 0);
assert.equal(cStats.escalated, 0);
assert.equal(cStats.closed + cStats.active + cStats.awaitingClosure + cStats.escalated, cStats.count, 'the status split foots to the rows');
assert.equal(cStats.criticalOpen, 0, 'the Critical complaint is closed, so it is no longer open');
assert.equal(cStats.compensation, 1500.5, 'only the resolved-and-not-reopened row pays out');

const dueSoon = openComplaint({
  customerId: 1,
  category: 'Billing',
  priority: 'Low',
  subject: 'Charged twice for the same card payment',
  description: 'The guest was charged twice for one table and wants the second charge back.',
  date: shift(-3),
  followUpDate: shift(-1),
}, 'manager');
assert.equal(dueSoon.ok, true, JSON.stringify(dueSoon));
assert.equal(complaintStats(complaints(), today).followUpDue, 1, 'a past follow-up date on an open complaint is late');
assert.equal(complaintStats([{ ...complaints().find((c) => c.id === dueSoon.row.id), status: 'Closed' }], today).followUpDue, 0, 'a closed complaint is not late');
assert.equal(validateComplaint({ ...dueSoon.row, followUpDate: NOT_A_DATE }).ok, false, 'the follow-up date needs a format');

/* 11 — follow-up dates are editable only while the complaint lives. */
assert.equal(moveComplaint(dueSoon.row.id, 'In Progress', { followUpDate: shift(2) }, 'manager').ok, true);
assert.equal(complaints().find((c) => c.id === dueSoon.row.id).followUpDate, shift(2), 'the new follow-up is stored');
assert.equal(moveComplaint(dueSoon.row.id, 'In Progress', { followUpDate: NOT_A_DATE }, 'manager').ok, false, 'a malformed follow-up is refused');
assert.equal(complaints().find((c) => c.id === dueSoon.row.id).followUpDate, shift(2), 'and left the stored one alone');

/* 12 — the ticket link is checked against the till, never assumed. */
const orders = [{ orderNumber: 1042 }, { orderNumber: 1043 }];
assert.equal(ticketOnFile('1042', orders), true, 'a receipt number the till holds is on file');
assert.equal(ticketOnFile('BP-001042', orders), true, 'the printed label still resolves to the number');
assert.equal(ticketOnFile('9999', orders), false, 'a number nobody rang up is not on file');
assert.equal(ticketOnFile(null, orders), false, 'no ticket quoted means no claim made');
assert.equal(feedback().filter((f) => ticketOnFile(f.orderId, orders)).length, 2, 'two of the three rows name a real ticket');

/* 13 — ageDays is a date subtraction, nothing more. */
assert.equal(ageDays(shift(-2), shift(0)), 2);
assert.equal(ageDays(shift(3), shift(0)), 0, 'never negative');
assert.equal(ageDays(NOT_A_DATE, shift(0)), 0, 'a malformed date ages zero days rather than NaN');
assert.equal(validateFeedback({ customerId: 1, rating: '4', category: 'Service', comment: 'Plenty of detail in this note.' }).ok, true, 'the validator passes a real row');
assert.equal(feedback().length, 3, 'a pure validator wrote nothing');

/* 14 — the audit trail carries every sensitive write, and only the writes. */
const trail = JSON.parse(win.data[AUDIT_KEY]).data;
assert.ok(Array.isArray(trail) && trail.length > 0, 'the register is audited');
assert.equal(trail.every((e) => e.module === 'crm'), true, 'feedback writes land in the CRM module of the log');
assert.ok(trail.some((e) => /complaint/i.test(e.action)), 'complaint moves are logged');
assert.ok(trail.some((e) => e.severity === 'critical'), 'a Critical complaint is logged as critical');

console.log('feedback-log: all assertions passed');
