#!/usr/bin/env node
/**
 * One-command app launcher: dev server + Electron desktop shell.
 *
 * `pnpm app` — and the same entry from .vscode (Run Task / F5) in VS Code,
 * Cursor or Qoder — does four things:
 *   1. Stops an Electron shell previously launched from THIS repo, so the
 *      window always shows the current build. The shell has no menu and
 *      therefore no reload accelerator; relaunching is the only refresh.
 *   2. Starts `scripts/dev-run.mjs --no-open`, which reuses that runner's
 *      port picking and previous-instance replacement unchanged.
 *   3. Waits for its `Local: http://localhost:<port>` line, then opens the
 *      desktop shell on that exact port.
 *   4. Tears both down together when the window closes or on Ctrl+C.
 *
 * Environment:
 *   PORT – preferred dev-server port, forwarded to dev-run.mjs (default 3000).
 * Flags:
 *   --prod – serve the production build (rebuilt first when the source is
 *      newer). Loads ~40x faster than the dev compiler; no hot reload.
 */
import { createRequire } from 'node:module';
import { spawn, execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { promisify } from 'node:util';
import path from 'node:path';
import process from 'node:process';

const cwd = process.cwd();
const IS_WIN = process.platform === 'win32';
const PROD = process.argv.includes('--prod');
const execFileP = promisify(execFile);

const req = createRequire(path.join(cwd, 'package.json'));
const electronBin = req('electron'); // resolves to this repo's electron.exe
const DEV_RUNNER = path.join(cwd, 'scripts', 'dev-run.mjs');
const SHELL_MAIN = path.join(cwd, 'electron', 'main.cjs');
const REPO = cwd.toLowerCase().replace(/\\/g, '/');

/* ─────────────────────── previous shell cleanup ─────────────────────── */

async function runPwsh(script) {
  if (!IS_WIN) return '';
  try {
    const { stdout } = await execFileP(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    );
    return String(stdout || '');
  } catch {
    return '';
  }
}

// Only the shell's *main* process carries this repo's path plus `main.cjs` on
// one command line, so children are never targeted directly — /PID n /T takes
// the GPU/renderer/utility children with their parent. Nothing outside this
// repo's node_modules can match.
async function killPreviousShells() {
  const out = await runPwsh(
    `Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress`,
  );
  if (!out.trim()) return;
  let procs = [];
  try {
    const parsed = JSON.parse(out);
    procs = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return;
  }
  for (const p of procs) {
    const cl = String(p.CommandLine || '').toLowerCase().replace(/\\/g, '/');
    if (!cl.includes(REPO) || !cl.includes('electron/main.cjs')) continue;
    try {
      await execFileP('taskkill.exe', ['/PID', String(p.ProcessId), '/T', '/F'], {
        timeout: 10_000,
        windowsHide: true,
      });
      console.log(`[app] Closed the previous POS window (PID ${p.ProcessId}).`);
    } catch {
      /* already gone */
    }
  }
  await delay(400);
}

/* ─────────────────────────────── main ─────────────────────────────── */

await killPreviousShells();

const server = spawn(process.execPath, [DEV_RUNNER, '--no-open', ...(PROD ? ['--prod'] : [])], {
  cwd,
  env: { ...process.env },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => process.stdout.write(d));
server.stderr.on('data', (d) => process.stderr.write(d));

let shell;
let shuttingDown;
function shutdown(code) {
  if (shuttingDown) return shuttingDown;
  shuttingDown = (async () => {
    for (const child of [shell, server]) {
      if (!child?.pid) continue;
      try {
        if (IS_WIN) {
          await execFileP('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
            timeout: 10_000,
            windowsHide: true,
          });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        /* already gone */
      }
    }
    process.exit(code);
  })();
  return shuttingDown;
}
process.on('SIGINT', () => shutdown(130));
process.on('SIGTERM', () => shutdown(143));
server.on('error', (err) => {
  console.error('[app] Could not start the server:', err.message);
  void shutdown(1);
});
server.on('exit', (code) => shutdown(typeof code === 'number' ? code : 1));

let url = '';
let output = '';
server.stdout.on('data', (d) => {
  output = (output + String(d)).slice(-8192);
  const m = output.match(/Local:\s+(http:\/\/localhost:\d+)(?=\s)/);
  if (m && !url) url = m[1];
});

const start = Date.now();
while (!url && !shuttingDown && Date.now() - start < 180_000 && server.exitCode === null) {
  await delay(200);
}
if (shuttingDown) await shuttingDown;
if (server.exitCode !== null) await shutdown(server.exitCode);
if (!url) {
  console.error('[app] Timed out waiting for the server to report its port.');
  await shutdown(1);
}

console.log(`\n[app] Opening the desktop shell on ${url}\n`);
shell = spawn(electronBin, [SHELL_MAIN, url], { cwd, stdio: 'inherit' });

shell.on('error', (err) => {
  console.error('[app] Could not start the desktop shell:', err.message);
  shutdown(1);
});

try {
  const [shellCode] = await once(shell, 'exit');
  await shutdown(typeof shellCode === 'number' ? shellCode : 0);
} catch {
  await shutdown(1);
}
