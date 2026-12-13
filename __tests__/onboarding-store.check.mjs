// Runnable check for the onboarding store: day-N maths, the due-date edge, the
// auto-vs-manual split and every refused write.
//   node --experimental-strip-types __tests__/onboarding-store.check.mjs
// The whole trust story of the screen is that auto steps are DERIVED from the
// live staff record and manual ticks are stored. If that distinction drifts,
// the board shows greens nobody earned — so it is asserted as data, not code
// paths, using the real roster from lib/staff-store.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  startOnboarding,
  completeTask,
  reopenTask,
  setTaskDue,
  addTask,
  addTemplate,
  deriveView,
  getOnboarding,
  BUILTIN_TEMPLATES,
} = await import('../lib/onboarding-store.ts');

const { getStaffSnapshot, setStaff } = await import('../lib/staff-store.ts');

// Fixture roster: the app no longer seeds staff (no default PINs — Batch 1),
// so this check creates the two members it exercises, mirroring the old seeds.
setStaff(() => [
  {
    id: 's-manager', firstName: 'Manager', lastName: 'User',
    role: 'manager', status: 'active', email: '', phone: '',
    shiftStart: '08:00', shiftEnd: '16:00',
    shiftIds: ['sw-morning', 'sw-evening', 'sw-night', 'sw-own'],
    employmentType: 'salaried', monthlySalary: 0, hourlyRate: 0, hireDate: '',
    daysAvailable: [], pin: '222222',
  },
  {
    id: 's-cashier', firstName: 'Cashier', lastName: 'User',
    role: 'cashier', status: 'active', email: '', phone: '',
    shiftStart: '14:00', shiftEnd: '22:00',
    shiftIds: ['sw-morning', 'sw-evening', 'sw-night', 'sw-own'],
    employmentType: 'salaried', monthlySalary: 0, hourlyRate: 0, hireDate: '',
    daysAvailable: [], pin: '111111',
  },
]);

// Local midnights, so the expectations hold in every timezone the build runs in
// (same helper shape as __tests__/licence-store.check.mjs).
const TODAY = new Date(2026, 10, 15);
const iso = (offsetDays) => {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const member = (id) => getStaffSnapshot().find((m) => m.id === id);
const patchMember = (id, patch) =>
  setStaff((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
const recordFor = (id) => getOnboarding().records.find((r) => r.staffId === id) ?? null;
const view = (id, roles = [], today = TODAY) => deriveView(recordFor(id), member(id), roles, today);
const task = (id, key) => view(id).tasks.find((t) => t.key === key);

// --- The register starts empty: nothing seeded, no fake hires ---------------
assert.deepEqual(getOnboarding().records, [], 'onboarding starts empty');
assert.ok(BUILTIN_TEMPLATES.every((t) => t.tasks.length > 0), 'no built-in plan is empty');

// --- Refusals at the store boundary -----------------------------------------
const ghost = startOnboarding({ staffId: 'ghost-of-a-hire', templateId: 'tpl-till', startISO: iso(-2) });
assert.equal(ghost.ok, false, 'a staff id not on the roster cannot be onboarded');
assert.match(ghost.error, /roster/i, 'and it says why');
assert.equal(getOnboarding().records.length, 0, 'a refused start leaves no row');

assert.equal(
  startOnboarding({ staffId: 's-cashier', templateId: 'tpl-nonexistent' }).ok,
  false,
  'an unknown plan is refused',
);
assert.equal(
  startOnboarding({ staffId: 's-manager', templateId: 'tpl-till', startISO: '15/11/2026' }).ok,
  false,
  'a malformed start date is refused before anything is written',
);
assert.equal(recordFor('s-manager'), null, 'the refused start left no record behind');
assert.equal(addTemplate({ label: 'Empty plan', tasks: [] }).ok, false, 'a template with no tasks is refused');
assert.equal(
  addTemplate({ label: 'Bad offsets', tasks: [{ key: 'a', label: 'A', kind: 'manual', dueAfterDays: 400 }] }).ok,
  false,
  'a due offset past 365 is refused at the template too',
);
assert.equal(
  addTemplate({ label: 'Fake auto', tasks: [{ key: 'a', label: 'A', kind: 'auto', dueAfterDays: 1 }] }).ok,
  false,
  'an auto step must name the staff-record fact that proves it',
);

// --- Start a real plan, day-N maths ------------------------------------------
// s-cashier is the fixture roster member above: role cashier, pin 111111,
// no CNIC yet.
assert.equal(startOnboarding({ staffId: 's-cashier', templateId: 'tpl-till', startISO: iso(-2) }).ok, true);
assert.equal(startOnboarding({ staffId: 's-cashier', templateId: 'tpl-till' }).ok, false, 'one record per hire');

let v = view('s-cashier');
assert.equal(v.dayNumber, 3, 'started two days ago is day 3 of the plan');
assert.equal(v.planDays, 14, 'the till plan runs 14 days');
assert.equal(v.total, 7, 'the till plan snapshots seven steps');
assert.equal(v.record.startISO, iso(-2), 'the explicit start date is kept');
assert.equal(v.onboarded, false, 'a fresh plan is not complete');
assert.deepEqual(view('s-manager').tasks, [], 'a hire with no plan has no steps, not zero-length ghosts');
assert.equal(view('s-manager').dayNumber, null, 'and no day count');

// --- The due-date edge (batch-expiry vocabulary: due today is not overdue) ---
assert.equal(task('s-cashier', 'id-proof').dueISO, iso(-1), 'the CNIC step was due yesterday');
assert.equal(task('s-cashier', 'pin').dueISO, iso(0), 'the PIN step is due today');
assert.equal(task('s-cashier', 'pin').daysLeft, 0, 'due today reads zero days left');
assert.equal(task('s-cashier', 'pin').overdue, false, 'due today is due, not overdue');
assert.deepEqual(v.overdueKeys, ['id-proof'], 'only the yesterday step is overdue');

// --- AUTO steps: derived, never stored, and they flip back -------------------
// pin 111111 and role cashier resolve on the REAL staff record — done with an
// empty manualDone proves nothing was ticked.
assert.equal(task('s-cashier', 'pin').done, true, 'the PIN step verifies itself from the staff record');
assert.equal(task('s-cashier', 'role').done, true, 'the role step verifies itself too');
assert.deepEqual(Object.keys(recordFor('s-cashier').manualDone), [], 'not one stored tick behind an auto step');
assert.equal(task('s-cashier', 'id-proof').done, false, 'no CNIC on file, so the ID step is open');

patchMember('s-cashier', { idProof: '37405-1234567-1' });
assert.equal(task('s-cashier', 'id-proof').done, true, 'writing the CNIC clears the step by itself');
assert.deepEqual(view('s-cashier').overdueKeys, [], 'and the overdue set empties — nobody touched this screen');
patchMember('s-cashier', { idProof: '   ' });
assert.equal(task('s-cashier', 'id-proof').done, false, 'whitespace is not a CNIC; the step reopens');
patchMember('s-cashier', { idProof: '37405-1234567-1' });

// The 6-digit rule is validateStaffForm's, not a weaker one.
patchMember('s-cashier', { pin: '123' });
assert.equal(task('s-cashier', 'pin').done, false, 'a 3-digit PIN does not satisfy the till login rule');
patchMember('s-cashier', { pin: '111111' });
assert.equal(task('s-cashier', 'pin').done, true, 'the real PIN verifies again');

// Role resolution spans built-ins AND useCustomRoles().
patchMember('s-cashier', { role: 'greeter' });
assert.equal(task('s-cashier', 'role').done, false, 'an unresolvable role leaves the step open');
assert.equal(
  view('s-cashier', [{ key: 'greeter', label: 'Greeter', badge: '', dot: '', ring: '', perms: {} }]).tasks.find((t) => t.key === 'role').done,
  true,
  'a custom role named "greeter" resolves it',
);
patchMember('s-cashier', { role: 'cashier' });

// A kitchen-role hire never carries a PIN: the step is verified by not applying.
patchMember('s-cashier', { role: 'waiter' });
assert.equal(task('s-cashier', 'pin').done, true, 'roles outside the till need no PIN — the step cannot block them');
patchMember('s-cashier', { role: 'cashier' });

// --- MANUAL steps: refuse without an actor, store who + when -----------------
assert.equal(completeTask('s-cashier', 'allergen', '').ok, false, 'a manual step with no actor is refused');
assert.ok(!recordFor('s-cashier').manualDone.allergen, 'and the refusal stores nothing');
const autoRefusal = completeTask('s-cashier', 'id-proof', 's-admin');
assert.equal(autoRefusal.ok, false, 'an auto step cannot be hand-completed');
assert.match(autoRefusal.error, /staff record/i, 'the refusal points at the real fix');
assert.ok(!('id-proof' in recordFor('s-cashier').manualDone), 'an auto key never lands in stored ticks');

assert.equal(completeTask('s-cashier', 'allergen', 's-admin').ok, true);
const tick = recordFor('s-cashier').manualDone.allergen;
assert.equal(tick.by, 's-admin', 'the sign-off records who');
assert.ok(Number.isFinite(tick.at) && tick.at > 0, 'and when');
assert.equal(completeTask('s-cashier', 'allergen', 's-admin').ok, false, 'a second tick is refused');
assert.equal(completeTask('s-cashier', 'no-such-step', 's-admin').ok, false, 'unknown steps are refused');
assert.equal(completeTask('s-manager', 'allergen', 's-admin').ok, false, 'a hire with no plan cannot be ticked');

// --- Onboarded is derived; reopening flips it (no sticky green) --------------
for (const key of ['uniform', 'shadow', 'cash']) assert.equal(completeTask('s-cashier', key, 's-admin').ok, true);
assert.equal(view('s-cashier').onboarded, true, 'all seven steps verified right now means onboarded');
assert.equal(reopenTask('s-cashier', 'cash').ok, true, 'a manual tick can be undone');
assert.equal(view('s-cashier').onboarded, false, 'and the hire is no longer onboarded');
assert.equal(reopenTask('s-cashier', 'id-proof').ok, false, 'an auto step has no tick to undo');
assert.equal(reopenTask('s-cashier', 'allergen').ok, true);
assert.equal(reopenTask('s-cashier', 'allergen').ok, false, 'reopening an open step is refused');
assert.equal(completeTask('s-cashier', 'allergen', 's-admin').ok, true);
assert.equal(completeTask('s-cashier', 'cash', 's-admin').ok, true, 're-ticking restores the plan');
assert.equal(view('s-cashier').onboarded, true, 'onboarded is the current state, not a latched flag');

// --- Per-hire plan edits, guards first ---------------------------------------
assert.equal(setTaskDue('s-cashier', 'shadow', 400).ok, false, 'a due offset past 365 is refused');
assert.equal(setTaskDue('s-cashier', 'shadow', -1).ok, false, 'negative offsets are refused');
assert.equal(setTaskDue('s-cashier', 'shadow', 2.5).ok, false, 'half days are refused');
assert.equal(setTaskDue('s-cashier', 'no-such-step', 5).ok, false, 'unknown steps are refused');
assert.equal(setTaskDue('s-cashier', 'shadow', 365).ok, true, '365 is inside the range');
assert.equal(task('s-cashier', 'shadow').dueISO, iso(363), 'day 366 of a stretched plan is start + 365');
assert.equal(setTaskDue('s-cashier', 'shadow', 7).ok, true, '0..365 both ends are legal');

assert.equal(addTask('s-cashier', { label: '  ', dueAfterDays: 5 }).ok, false, 'an unlabelled step is refused');
assert.equal(addTask('s-cashier', { label: 'Policy handbook', dueAfterDays: 999 }).ok, false, 'addTask guards the offset too');
assert.equal(addTask('s-cashier', { label: 'Signed the policy handbook', dueAfterDays: 5 }).ok, true);
const custom = view('s-cashier').tasks.find((t) => t.label === 'Signed the policy handbook');
assert.equal(custom.kind, 'manual', 'a manager-added step is always a tick, never a claimed auto-verification');
assert.equal(custom.done, false, 'and it starts open');
assert.equal(view('s-cashier').onboarded, false, 'an added open step un-onboards a finished hire — no sticky green');
assert.equal(completeTask('s-cashier', custom.key, 's-admin').ok, true, 'it signs off like any manual step');
assert.equal(view('s-cashier').onboarded, true, 'with everything cleared again, onboarded returns');

console.log('onboarding-store: all assertions passed');
