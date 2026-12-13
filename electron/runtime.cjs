const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

// Preserve the development till's origin. Never choose another port or attach
// to an unverified server: localStorage and IndexedDB belong to this origin.
const ORIGIN = 'http://localhost:3000';

function createRuntime({ app, utilityProcess, onFailure, log = () => {} }) {
  let child;
  let starting;
  let healthy = false;
  let stopping = false;
  let generation = 0;
  const failure = (code) => Object.assign(new Error(code), { code });

  async function start() {
    if (healthy) return ORIGIN;
    if (starting) return starting;
    starting = boot(++generation).finally(() => { starting = null; });
    return starting;
  }

  async function boot(epoch) {
    const directory = join(app.getAppPath(), 'server');
    const entry = join(directory, 'server.js');
    if (!existsSync(entry)) throw failure('SERVICE_MISSING');
    // A failed child must finish before a retry can claim the same port.
    await terminateChild();
    if (epoch !== generation) throw failure('SERVICE_STOPPED');
    stopping = false;
    const token = randomBytes(32).toString('hex');
    const current = utilityProcess.fork(entry, [], {
      cwd: directory,
      env: { ...process.env, NODE_ENV: 'production', PORT: '3000', HOSTNAME: 'localhost',
        NEXT_TELEMETRY_DISABLED: '1', TILLMATICS_STARTUP_TOKEN: token },
      stdio: 'ignore',
      serviceName: 'Tillmatics Restaurant Service',
    });
    child = current;
    let exited = false;
    current.once('exit', (code) => {
      exited = true;
      if (child !== current) return;
      child = null;
      const wasHealthy = healthy;
      healthy = false;
      log('service-exit', { code });
      if (!stopping && wasHealthy) onFailure('service-exit');
    });
    const deadline = Date.now() + 60_000;
    while (!exited && epoch === generation && Date.now() < deadline) {
      try {
        const response = await fetch(`${ORIGIN}/api/desktop-health`, {
          headers: { 'x-tillmatics-startup': token }, signal: AbortSignal.timeout(1500),
          cache: 'no-store',
        });
        if (response.ok) {
          const result = await response.json();
          if (result.service === 'tillmatics' && result.token === token && !exited && epoch === generation) {
            healthy = true;
            log('service-ready');
            return ORIGIN;
          }
        }
      } catch { /* The child may still be opening its listener. */ }
      await delay(200);
    }
    const code = epoch !== generation ? 'SERVICE_STOPPED' : exited ? 'SERVICE_EXITED_OR_PORT_BUSY' : 'SERVICE_START_TIMEOUT';
    await terminateChild();
    throw failure(code);
  }

  async function stop() {
    generation += 1;
    stopping = true;
    healthy = false;
    await terminateChild();
  }

  async function terminateChild() {
    const current = child;
    if (!current) return;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(failure('SERVICE_STOP_TIMEOUT')), 5000);
      current.once('exit', () => { clearTimeout(timer); resolve(); });
      try { current.kill(); } catch (error) { clearTimeout(timer); reject(error); }
    });
    if (child === current) child = null;
  }

  return { start, stop };
}

module.exports = { createRuntime, ORIGIN };
