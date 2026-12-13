// Native isolated smoke: node __tests__/desktop-recovery-ui.check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { _electron as electron } from 'playwright';
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'tillmatics-native-recovery-'));
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const env = { ...process.env, TILLMATICS_PROFILE_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
let application;
try {
  application = await electron.launch({
    executablePath: process.env.TILLMATICS_ELECTRON_TEST_BIN || require('electron'), cwd: root,
    args: [path.join(root, 'electron', 'main.cjs'), `http://localhost:${port}`],
    env, timeout: 25000,
  });
  const actualProfile = await application.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(path.resolve(actualProfile), path.resolve(profile), 'native smoke must use the isolated profile');
  let recovery = application.windows().find((window) => window.url().endsWith('/recovery.html'));
  const deadline = Date.now() + 15000;
  while (!recovery && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    recovery = application.windows().find((window) => window.url().endsWith('/recovery.html'));
  }
  assert.ok(recovery, 'native recovery window must open');
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((win) => win.isVisible())), true);
  await recovery.getByRole('button', { name: 'Retry loading', exact: true }).waitFor();
  await recovery.getByRole('button', { name: 'Open diagnostic logs', exact: true }).waitFor();
  await recovery.getByRole('button', { name: 'Retry loading', exact: true }).click();
  await recovery.getByRole('status').filter({ hasText: 'Still unable to load' }).waitFor({ timeout: 15000 });
  assert.equal(await recovery.getByRole('button', { name: 'Retry loading', exact: true }).isEnabled(), true);
  // Exercise native IPC and shell.openPath, opening only this disposable log folder.
  await recovery.getByRole('button', { name: 'Open diagnostic logs', exact: true }).click();
  await recovery.getByRole('status').filter({ hasText: 'Diagnostic folder opened.' }).waitFor({ timeout: 10000 });
  const logs = await fs.readFile(path.join(profile, 'desktop-logs', 'desktop.log'), 'utf8');
  assert.match(logs, /"event":"retry-failed"/);
  assert.equal(logs.includes(`localhost:${port}`), false, 'diagnostics must omit URLs');
  console.log('Native isolated recovery UI passed: retry failure and Open Logs');
} finally {
  if (application) await application.close();
  await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
