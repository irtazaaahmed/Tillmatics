// Runnable check for the per-type over-time (buzzer) SLA setting:
//   node __tests__/order-buzzer.check.mjs
// The buzzer and the Live Orders board read one function, so what must never
// break is: the built-in 20/20/30 reproduces exactly what the app did before the
// setting existed, an owner's value takes effect on the next read, and a blank or
// absurd entry can never silence the buzzer.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = 'pos:business-settings';

function makeWindow(seed = {}) {
  const data = { ...seed };
  return {
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

let n = 0;
let pass = 0;
async function fresh(seed) {
  globalThis.window = makeWindow(seed);
  globalThis.localStorage = globalThis.window.localStorage;
  n++;
  return import(`../lib/pos-store.ts?buzzer-check=${n}`);
}
const ok = (label, fn) => { fn(); pass++; console.log('  ok   ' + label); };

// ---- 1. no stored settings: the built-in ladder -----------------------------
{
  const m = await fresh();
  ok('dine-in defaults to 20', () => assert.equal(m.orderOvertimeMinutes('dine-in'), 20));
  ok('takeaway defaults to 20', () => assert.equal(m.orderOvertimeMinutes('takeaway'), 20));
  ok('delivery defaults to 30', () => assert.equal(m.orderOvertimeMinutes('delivery'), 30));
  ok('ms helper is minutes x 60000', () => assert.equal(m.orderOvertimeMs('delivery'), 1800000));
  ok('unknown type falls back to dine-in', () => assert.equal(m.orderOvertimeMinutes('booking'), 20));
  ok('the frozen legacy constants are gone', () => {
    assert.equal(m.ORDER_OVERTIME_MINUTES, undefined);
    assert.equal(m.ORDER_OVERTIME_MS, undefined);
  });
}

// ---- 2. the owner's own values ----------------------------------------------
{
  const m = await fresh({
    [KEY]: JSON.stringify({ overtimeDineInMin: 12, overtimeTakeawayMin: 8, overtimeDeliveryMin: 45 }),
  });
  ok('dine-in follows the saved value', () => assert.equal(m.orderOvertimeMinutes('dine-in'), 12));
  ok('takeaway is its own number now', () => assert.equal(m.orderOvertimeMinutes('takeaway'), 8));
  ok('delivery follows the saved value', () => assert.equal(m.orderOvertimeMinutes('delivery'), 45));
  ok('ms follows too', () => assert.equal(m.orderOvertimeMs('takeaway'), 480000));
}

// ---- 3. a live save, not just hydration -------------------------------------
{
  const m = await fresh();
  m.updateBusinessSettings({ overtimeDeliveryMin: 90 });
  ok('updateBusinessSettings takes effect on the next read', () =>
    assert.equal(m.orderOvertimeMinutes('delivery'), 90));
  ok('other types are untouched by one patch', () =>
    assert.equal(m.orderOvertimeMinutes('dine-in'), 20));
}

// ---- 4. junk can never silence the buzzer -----------------------------------
for (const [label, bad] of [
  ['zero', 0],
  ['negative', -5],
  ['blank string', ''],
  ['null', null],
  ['above a day', 9999],
]) {
  const m = await fresh({ [KEY]: JSON.stringify({ overtimeTakeawayMin: bad }) });
  ok(`${label} falls back to the built-in 20`, () =>
    assert.equal(m.orderOvertimeMinutes('takeaway'), 20));
}

// ---- 5. a partial old blob still gets every default -------------------------
{
  const m = await fresh({ [KEY]: JSON.stringify({ taxRatePct: 5, currency: 'USD' }) });
  ok('a settings blob predating the fields keeps the ladder', () => {
    assert.equal(m.orderOvertimeMinutes('dine-in'), 20);
    assert.equal(m.orderOvertimeMinutes('delivery'), 30);
  });
  ok('the rest of the blob survives', () => assert.equal(m.getCurrency().symbol, '$'));
  ok('a blob predating the switch leaves the buzzer on', () =>
    assert.equal(m.getBusinessSettings().buzzerEnabled, true));
}

// ---- 6. the master switch ---------------------------------------------------
{
  const m = await fresh();
  ok('the buzzer is on for a fresh install', () =>
    assert.equal(m.getBusinessSettings().buzzerEnabled, true));
  m.updateBusinessSettings({ buzzerEnabled: false });
  ok('off is saved', () => assert.equal(m.getBusinessSettings().buzzerEnabled, false));
  ok('off does not touch the minutes', () =>
    assert.equal(m.orderOvertimeMinutes('delivery'), 30));
  m.updateBusinessSettings({ buzzerEnabled: true });
  ok('on is saved', () => assert.equal(m.getBusinessSettings().buzzerEnabled, true));
}

{
  const m = await fresh({ [KEY]: JSON.stringify({ buzzerEnabled: false }) });
  ok('a stored off survives the reload', () =>
    assert.equal(m.getBusinessSettings().buzzerEnabled, false));
}

// ---- 7. the till's four order-type buttons ----------------------------------
{
  const m = await fresh();
  const types = ['dine-in', 'takeaway', 'delivery', 'reservation'];
  ok('every button is on for a fresh install', () =>
    types.forEach((t) => assert.equal(m.tillButtonTypeEnabled(t), true)));

  // The exact expression the cashier screen uses to pick icons over labels.
  const asIcons = () =>
    ['dine-in', 'takeaway', 'delivery'].filter((t) => m.tillButtonTypeEnabled(t)).length === 3 &&
    m.tillButtonTypeEnabled('reservation');
  ok('all four on keeps the icons', () => assert.equal(asIcons(), true));
  m.updateBusinessSettings({ tillDeliveryEnabled: false });
  ok('delivery drops out', () => assert.equal(m.tillButtonTypeEnabled('delivery'), false));
  ok('the others stay', () => assert.equal(m.tillButtonTypeEnabled('takeaway'), true));
  ok('hiding one switches the row to text', () => assert.equal(asIcons(), false));
  m.updateBusinessSettings({ tillDeliveryEnabled: true });
  ok('putting it back restores the icons', () => assert.equal(asIcons(), true));
  m.updateBusinessSettings({ tillReservationEnabled: false });
  ok('hiding the reservation button also switches to text', () =>
    assert.equal(asIcons(), false));
}

{
  const m = await fresh({ [KEY]: JSON.stringify({ taxRatePct: 5 }) });
  ok('a blob predating the buttons leaves all four visible', () =>
    ['dine-in', 'takeaway', 'delivery', 'reservation'].forEach((t) =>
      assert.equal(m.tillButtonTypeEnabled(t), true)));
}

// ---- 8. the last type that can sell refuses to go dark ----------------------
{
  const m = await fresh();
  ok('with all three on, none is the last', () =>
    ['dine-in', 'takeaway', 'delivery'].forEach((t) =>
      assert.equal(m.isLastVisibleOrderType(t), false)));
  m.updateBusinessSettings({ tillTakeawayEnabled: false, tillDeliveryEnabled: false });
  ok('dine-in is now the last one standing', () =>
    assert.equal(m.isLastVisibleOrderType('dine-in'), true));
  ok('a type already off is not the last', () =>
    assert.equal(m.isLastVisibleOrderType('takeaway'), false));
  ok('re-homing picks the type still on', () =>
    assert.equal(m.firstVisibleOrderType(), 'dine-in'));
  m.updateBusinessSettings({ tillDineInEnabled: false });
  ok('first visible survives a total wipe', () =>
    assert.equal(m.firstVisibleOrderType(), null));
  m.updateBusinessSettings({ tillDineInEnabled: true, tillDeliveryEnabled: true });
  ok('switching two back on clears the lock', () =>
    assert.equal(m.isLastVisibleOrderType('dine-in'), false));
  ok('and re-homing takes the first in row order', () =>
    assert.equal(m.firstVisibleOrderType(), 'dine-in'));
}

console.log(`\norder-buzzer: ${pass}/${pass} checks passed`);
