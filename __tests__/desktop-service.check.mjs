// Run: node __tests__/desktop-service.check.mjs <packaged resources/app/server directory>
// Starts only its own standalone service on a temporary port and an isolated headless browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const directory = path.resolve(process.argv[2] || '.next/standalone');
assert.ok(fs.existsSync(path.join(directory, 'server.js')), 'Provide a complete standalone bundle');
const probe = net.createServer();
await new Promise(resolve => probe.listen(0, 'localhost', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = `http://localhost:${port}`;
const token = randomBytes(32).toString('hex');
const service = spawn(process.execPath, [path.join(directory, 'server.js')], {
  cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOSTNAME: 'localhost', TILLMATICS_STARTUP_TOKEN: token, NEXT_TELEMETRY_DISABLED: '1' },
});
let output = '', browser;
service.stdout.on('data', data => { output = (output + data).slice(-4000); });
service.stderr.on('data', data => { output = (output + data).slice(-4000); });
try {
  let health;
  for (let attempt = 0; attempt < 100; attempt++) {
    assert.equal(service.exitCode, null, `Standalone exited: ${output}`);
    try {
      const response = await fetch(origin + '/api/desktop-health', { headers: { 'x-tillmatics-startup': token }, signal: AbortSignal.timeout(1000) });
      if (response.status === 200) { health = await response.json(); break; }
    } catch { /* Only this service's ephemeral listener is polled. */ }
    await delay(200);
  }
  assert.equal(health?.service, 'tillmatics', output);
  assert.equal(health.token, token, 'health must verify this process launch nonce');
  assert.equal((await fetch(origin + '/api/desktop-health', { headers: { 'x-tillmatics-startup': 'wrong' } })).status, 404);
  assert.equal((await fetch(origin + '/')).status, 200);
  console.log('Standalone service checks passed: nonce health, wrong nonce 404, main HTTP 200');
  const candidates = [chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
  const executablePath = candidates.find(candidate => fs.existsSync(candidate));
  assert.ok(executablePath, 'No local Chromium, Chrome or Edge binary is available');
  browser = await chromium.launch({ executablePath, headless: true, timeout: 20000 });
  const context = await browser.newContext();
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.getByRole('button', { name: 'Cashier', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Admin', exact: true }).waitFor({ state: 'visible' });
  assert.equal(await page.locator('input').count(), 6, 'six staff PIN fields render');
  assert.deepEqual(errors, [], 'login hydration must not throw');
  const records = await page.evaluate(() => Object.fromEntries(['pos:orders', 'rms:staff', 'pos:catalog-products', 'pos:categories'].map(key => [key, localStorage.getItem(key)])));
  console.log('Fresh login record counts:', JSON.stringify(Object.fromEntries(Object.entries(records).map(([key, value]) => [key, value === null ? null : JSON.parse(value).length]))));
  for (const [key, value] of Object.entries(records)) {
    if (value !== null) assert.equal(JSON.parse(value).length, 0, `${key} must contain no dummy rows`);
  }
  console.log('Headless login checks passed: Cashier/Admin buttons, six PIN fields, no credentials entered, no dummy records');
} finally {
  if (browser) await browser.close();
  if (service.exitCode === null) {
    const exited = once(service, 'exit');
    service.kill();
    await exited;
  }
}
