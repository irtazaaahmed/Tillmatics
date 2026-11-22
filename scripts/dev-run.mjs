#!/usr/bin/env node
/**
 * Dev runner with single-tab browser handling.
 *
 * `pnpm dev` runs this script, which:
 *   1. Replaces any previous dev-server instance for THIS project (Next.js 16
 *      refuses to run a second dev server for the same directory, so a fresh
 *      run stops the old one — parent watcher + child start-server — first).
 *      Unrelated processes are never touched.
 *   2. Starts `next dev --webpack -p <PORT>` — the same flags the old `dev`
 *      script used, so compile behavior and terminal/tool logs are unchanged.
 *   3. Waits for the server to report "Local: http://localhost:<port>", then
 *      opens `http://localhost:<port>/devrun` in the default browser. That
 *      launcher page reuses a single named localhost tab, so a fresh run
 *      replaces the previous running localhost tab instead of opening more.
 *   4. Streams the server's output and forwards exit codes / Ctrl+C exactly
 *      like running `next dev` directly.
 *
 * Environment / flags:
 *   PORT            – preferred port (default 3000). The runner binds the first
 *                     free port starting at PORT (3000, else 3001, …).
 *   --no-open       – start the server without opening the browser (testing).
 *   --prod          – serve the production build (`next start`) instead of the
 *                     dev server, rebuilding first when any source file is
 *                     newer than the last build. Same port, same origin, so
 *                     `localStorage` till data is unchanged.
 */
import { createRequire } from 'node:module';
import { spawn, execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { promisify } from 'node:util';
import net from 'node:net';
import fsSync from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const cwd = process.cwd();
const PREFERRED_PORT = Number(process.env.PORT ?? 3000);
const NO_OPEN = process.argv.includes('--no-open');
const PROD = process.argv.includes('--prod');
const IS_WIN = process.platform === 'win32';

const execFileP = promisify(execFile);

// Resolve the real Next.js CLI. Resolving `next/dist/bin/next` (a plain .js
// file) works under pnpm, npm and yarn and avoids .cmd / PATH issues on Windows.
const req = createRequire(path.join(cwd, 'package.json'));
const nextBin = req.resolve('next/dist/bin/next');
/* ─────────────────────────── process helpers ─────────────────────────── */

// Next.js 16 exits with EADDRINUSE instead of moving to the next port, so the
// runner picks the first free port itself (3000, then 3001, …). The probe binds
// with no host (the same `::` wildcard Next uses) so conflicts with an already
// running dev server are detected correctly on Windows.
function findFreePort(start, maxTries = 10) {
  return new Promise((resolve, reject) => {
    let port = start;
    const attempt = () => {
      const srv = net.createServer();
      srv.unref();
      const onError = (err) => {
        srv.close();
        if (err?.code === 'EADDRINUSE' && port - start < maxTries) {
          port += 1;
          attempt();
        } else {
          reject(err);
        }
      };
      srv.once('error', onError);
      srv.listen({ port }, () => {
        srv.removeListener('error', onError);
        srv.close(() => resolve(port));
      });
    };
    attempt();
  });
}

async function runPwsh(script) {
  if (IS_WIN) {
    try {
      const { stdout } = await execFileP(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      );
      return String(stdout || '');
    } catch {
      /* fall through */
    }
  }
  return '';
}

async function pidsListeningOn(port) {
  const out = await runPwsh(
    `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess) -join ','`,
  );
  return [
    ...new Set(
      String(out)
        .split(',')
        .map((s) => Number(s))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ];
}

// A "this project's dev server" process is any node.exe whose command line
// points into this repo's next installation and runs the dev CLI or server.
async function findOurNextDevProcesses() {
  const norm = cwd.toLowerCase().replace(/\\/g, '/');
  const marker = /(dist[\\/]bin[\\/]next)[^a-z]+dev|server[\\/]lib[\\/]start-server\.js/;
  const out = await runPwsh(
    `Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress`,
  );
  if (!out.trim()) return [];
  let procs = [];
  try {
    const parsed = JSON.parse(out);
    procs = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
  return [
    ...new Set(
      procs
        .filter((p) => {
          const cl = (String(p.CommandLine || '').toLowerCase()).replace(/\\/g, '/');
          return cl.includes(norm) && marker.test(cl);
        })
        .map((p) => Number(p.ProcessId))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ];
}

async function killPids(pids) {
  for (const pid of pids) {
    try {
      await execFileP('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        timeout: 10_000,
        windowsHide: true,
      });
      console.log(`[dev-run] Stopped previous dev server (PID ${pid}).`);
    } catch {
      /* already gone */
    }
  }
}

// If the preferred port is occupied by a leftover dev server of this project,
// stop it so the new run can take over cleanly. Returns true when replaced.
async function replacePreviousInstanceIfNeeded(port) {
  const holders = await pidsListeningOn(port);
  if (holders.length === 0) return false;

  // Confident it is OUR project's next dev server? Only then kill it.
  const ourPids = await findOurNextDevProcesses();
  const targeted = [...new Set(holders.filter((pid) => ourPids.includes(pid)))];
  if (targeted.length === 0) return false;

  await killPids(ourPids); // also stop an orphaned parent watcher if present
  await delay(500);

  // Wait until the port is actually released (max ~12s).
  for (let i = 0; i < 24; i += 1) {
    const still = await pidsListeningOn(port);
    if (still.length === 0) return true;
    await delay(500);
  }
  // Could not free the port; allow fallback to the next free one.
  console.warn(`[dev-run] Port ${port} is still occupied; using another port.\n`);
  return false;
}

/* ─────────────────────── production build freshness ─────────────────────── */

// A production build is only ever as good as its age against the source, so the
// launcher rebuilds whenever any tracked path is newer than `.next/BUILD_ID`.
// ponytail: mtime compare over a full source tree walk; upgrade path is a hash
// of file contents if a tool ever writes back mtimes without changing files.
const BUILD_ID = path.join(cwd, '.next', 'BUILD_ID');
const SOURCE_PATHS = [
  'app', 'components', 'lib', 'services', 'hooks', 'types', 'public', 'electron',
  'next.config.mjs', 'postcss.config.mjs', 'tsconfig.json', 'package.json', 'pnpm-lock.yaml',
];

function newestMtime(target) {
  let best = 0;
  try {
    const stat = fsSync.statSync(target);
    if (!stat.isDirectory()) return stat.mtimeMs;
    for (const entry of fsSync.readdirSync(target, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      best = Math.max(best, newestMtime(path.join(target, entry.name)));
    }
  } catch {
    /* a missing path simply never counts as newer */
  }
  return best;
}

function buildIsStale() {
  const built = newestMtime(BUILD_ID);
  if (!built) return true;
  return SOURCE_PATHS.some((p) => newestMtime(path.join(cwd, p)) > built);
}

function runNext(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [nextBin, ...args], {
      cwd,
      env: { ...process.env },
      stdio: 'inherit',
    });
    child.on('exit', (code) => resolve(typeof code === 'number' ? code : 1));
  });
}

/* ─────────────────────────────── main ─────────────────────────────── */

// Stop a leftover dev server of this project if it holds the preferred port.
await replacePreviousInstanceIfNeeded(PREFERRED_PORT);

// Bind the first free port starting at PREFERRED_PORT (3000, else 3001, …).
// Note: if an unrelated process owns the preferred port this simply moves on.
const PORT = await findFreePort(PREFERRED_PORT);

if (PROD && buildIsStale()) {
  console.log('[dev-run] The production build is older than the source — building…');
  const t = Date.now();
  const code = await runNext(['build', '--webpack']);
  if (code !== 0) process.exit(code);
  console.log(`[dev-run] Built in ${((Date.now() - t) / 1000).toFixed(1)}s.`);
}

const child = spawn(
  process.execPath,
  PROD
    ? [nextBin, 'start', '-p', String(PORT)]
    : [nextBin, 'dev', '--webpack', '-p', String(PORT)],
  {
    cwd,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

// Stream output so terminals and tooling (Kilo/Roo dev-server logs) see exactly
// what `next dev` prints.
child.stdout.on('data', (d) => process.stdout.write(d));
child.stderr.on('data', (d) => process.stderr.write(d));

let opened = false;

function openLauncher(port) {
  if (opened || NO_OPEN) return;
  if (!Number.isInteger(port) || port <= 0) return;
  opened = true;
  const launcher = `http://localhost:${port}/devrun`;
  console.log(`\n[dev-run] Opening ${launcher} — single localhost tab is reused on each run.\n`);
  // Windows: open the default browser in a new tab. `''` is the window title
  // cmd expects; detached + unref keeps this alive only as long as Next runs.
  const opener = spawn('cmd', ['/c', 'start', '', launcher], {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  opener.unref();
}

// The authoritative port is the one Next prints on its "Local:" line; it is
// read from stdout as a safety net (in normal runs it matches PORT exactly).
let actualPort = PORT;
let sawLocal = false;

child.stdout.on('data', (d) => {
  const text = String(d);
  const m = text.match(/Local:\s+http:\/\/localhost:(\d+)/);
  if (m) {
    sawLocal = true;
    actualPort = Number(m[1]);
    openLauncher(actualPort);
  }
});

// Wait for the server, then hand the browser over to the launcher page.
(async () => {
  const start = Date.now();
  const localDeadline = start + 180_000; // "Local:" line is definitive
  const probeDeadline = start + 60_000; // fallback probe of the chosen port

  while (Date.now() < localDeadline) {
    if (sawLocal) {
      openLauncher(actualPort);
      return;
    }
    if (Date.now() >= probeDeadline) {
      try {
        const res = await fetch(`http://localhost:${PORT}`);
        if (res.status < 500) {
          actualPort = PORT;
          openLauncher(actualPort);
          return;
        }
      } catch {
        /* not up yet */
      }
    }
    await delay(400);
  }
  console.warn('\n[dev-run] Timed out waiting for the dev server to start.\n');
})().catch(() => {});

// Forward termination signals and propagate the exit code.
const stop = () => {
  try {
    child.kill('SIGINT');
  } catch {
    /* already gone */
  }
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

const [code] = await once(child, 'exit');
process.exit(typeof code === 'number' ? code : 0);