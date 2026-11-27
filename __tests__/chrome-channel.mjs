/**
 * Run the Playwright checks against a browser that is already on the machine:
 *
 *   node --experimental-strip-types --import ./__tests__/chrome-channel.mjs __tests__/overview-order-trend.check.mjs
 *
 * The checks themselves stay untouched — they still call `chromium.launch({ headless: true })` —
 * and `POS_TEST_CHANNEL` picks `chrome`, `msedge` or Playwright's own `chromium` when it is
 * installed. Without this, the five browser checks are unrunnable until ~150 MB of Chromium is
 * downloaded, which is why the Overview's derivation and source guards carry the verification.
 */
import { chromium } from 'playwright';

const channel = process.env.POS_TEST_CHANNEL;
if (channel && channel !== 'chromium') {
  const launch = chromium.launch.bind(chromium);
  chromium.launch = (options = {}) => launch({ ...options, channel });
}
