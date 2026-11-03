// Runnable check for the serial ticket bytes and the routing they ride on.
//   node --experimental-strip-types __tests__/serial-printer-job.check.mjs
// The bug being pinned: a till with two printers must send each kitchen its own
// categories, and the bytes that go to a bound station must fit its paper — a
// 48-column line on 58mm paper wraps mid-item and the kitchen mis-reads the ticket.
import assert from 'node:assert/strict';

const { columnsForWidth, justify, escPosTokenJob, escPosTestJob, refFromInfo, testTicketHtml } = await import('../lib/serial-printers.ts');
const { routeTokensToPrinters } = await import('../lib/print-routing.ts');

const ESC = 0x1b;
const GS = 0x1d;

/**
 * Printable lines only. The command bytes have to be skipped by their real lengths —
 * `ESC a 1` leaves a printable 'a' and `ESC E 1` leaves an 'E', so a naive strip of
 * non-printables would count that residue as text and report a phantom overflow.
 */
function textLines(bytes) {
  const text = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === ESC) {
      const cmd = bytes[i + 1];
      i += cmd === 0x40 ? 1 : 2; // ESC @ takes no operand
      continue;
    }
    if (b === GS) {
      i += bytes[i + 1] === 0x56 ? 3 : 2; // GS V m n is four bytes
      continue;
    }
    text.push(b);
  }
  return new TextDecoder()
    .decode(Uint8Array.from(text))
    .split('\n')
    .map((l) => l.replace(/[^\x20-\x7e]/g, ''))
    .filter((l) => l.length > 0);
}

const tokens = [
  {
    heading: 'Bistro Grill',
    kind: 'PICKUP TOKEN',
    code: 'BP-00042-Burger',
    category: 'Burger',
    items: [
      { name: 'Chicken Tikka Burger', quantity: 2 },
      { name: 'Zinger', quantity: 1 },
    ],
  },
  {
    heading: 'Bistro Grill',
    kind: 'PICKUP TOKEN',
    code: 'BP-00042-Shawarma',
    category: 'Shawarma',
    items: [{ name: 'Chicken Shawarma', quantity: 3 }],
  },
];

// 1 — paper width drives the column budget.
assert.equal(columnsForWidth(80), 48, '80mm is 48 columns');
assert.equal(columnsForWidth(58), 32, '58mm is 32 columns');
assert.equal(columnsForWidth(76), 48, '76mm is wide paper');

// 2 — justify fills exactly the width, and never exceeds it with a long name.
assert.equal(justify('Zinger', '1', 32).length, 32, 'pads to the full width');
assert.equal(justify('A'.repeat(99), '12', 32).length, 32, 'truncates instead of wrapping');
assert.ok(justify('Zinger', '1', 32).endsWith(' 1'), 'quantity sits flush right');

// 3 — the job opens with ESC @ and closes with a feed plus a partial cut.
const job = escPosTokenJob(80, tokens);
assert.equal(job[0], ESC);
assert.equal(job[1], 0x40, 'initialise');
const tail = Array.from(job.slice(-7));
assert.deepEqual(tail, [ESC, 0x64, 0x04, GS, 0x56, 0x42, 0x00], 'feed then cut');

// 4 — everything the kitchen needs is in the text, and nothing overruns the paper.
for (const width of [58, 80]) {
  const lines = textLines(escPosTokenJob(width, tokens));
  const cols = columnsForWidth(width);
  for (const l of lines) assert.ok(l.length <= cols, `${width}mm line overflows: "${l}"`);
  const joined = lines.join('\n');
  for (const needle of ['BISTRO GRILL', 'PICKUP TOKEN', 'BP-00042-BURGER', 'BURGER', 'Chicken Tikka Burger', 'Zinger', 'SHAWARMA', 'Chicken Shawarma']) {
    assert.ok(joined.includes(needle), `missing ${needle}`);
  }
}

// 5 — a two-token job is separated, not concatenated onto one line.
assert.ok(textLines(job).filter((l) => l.startsWith('BISTRO GRILL')).length === 2, 'one heading per token');

// 6 — the test print fits the same budget.
for (const l of textLines(escPosTestJob(58, 'Kitchen printer'))) {
  assert.ok(l.length <= 32, `test job overflows: "${l}"`);
}

// 7 — binding a device must not change which categories reach which station.
const printers = [
  { id: 'kitchen', name: 'Kitchen', widthMm: 80, categories: ['Burger'], device: { id: 'usb:0001:0002', transport: 'usb', label: 'USB 0001:0002' } },
  { id: 'grill', name: 'Grill', widthMm: 58, categories: [] },
];
const batches = routeTokensToPrinters(['Burger', 'Shawarma'], printers);
assert.deepEqual(
  batches.map((b) => [b.printer.id, b.categories]),
  [['kitchen', ['Burger']], ['grill', ['Shawarma']]],
  'the unbound printer still catches what nobody claimed',
);

// 8 — a port with no USB identity still gets a binding. This is the Bluetooth bug:
// a Bluetooth SPP printer surfaced as a COM port reports nothing, and the old
// refOf() returned null for it, so it could never be paired at all.
assert.deepEqual(
  refFromInfo({ usbVendorId: 0x0483, usbProductId: 0x5710 }, 0),
  { id: 'usb:0483:5710', transport: 'usb', label: 'USB 0483:5710' },
  'USB ids win when present',
);
const bt = refFromInfo({ bluetoothClass: 0x1f }, 2);
assert.equal(bt.transport, 'bluetooth');
assert.equal(bt.id, 'bt:31');
const bare = refFromInfo({}, 1);
assert.equal(bare.transport, 'serial', 'no ids is still a printer');
assert.equal(bare.id, 'port:1', 'position is the last-resort key');
assert.equal(bare.label, 'Serial port 2', 'the tile names the transport, not a guess at the radio');

// 9 — the browser-path test ticket carries the owner's typed name, escaped: the string
// is handed to `innerHTML`, so a station named `<img onerror=…>` must arrive as text.
const ticket = testTicketHtml('<b>Kitchen"1</b>', 58, new Date('2026-11-02T09:00:00'));
assert.ok(ticket.includes('&lt;b&gt;Kitchen&quot;1&lt;/b&gt;'), 'the name is escaped');
assert.ok(!/<img|onerror|<b>/i.test(ticket), 'no executable markup survives a typed name');
assert.ok(ticket.includes('58mm / 32 columns'), 'the paper width is on the ticket');
assert.ok(ticket.includes('TEST PRINT'), 'it says what it is');

console.log('serial-printer-job: 9 checks passed');
