/**
 * Electron shell for the POS.
 *
 * Why this exists: a web page cannot name a printer, cannot list the machine's queues
 * and cannot suppress its own print preview. That is the entire reason the browser
 * build needs a `--kiosk-printing` shortcut. Here the main process can do all three, so
 * "one click, no popup" stops being an operator setting and becomes app behaviour.
 *
 *   dev        — `electron . http://localhost:3000`  → loads the running Next dev server
 *   packaged   — serves `out/` (Next static export) over http://127.0.0.1:<port>
 *
 * The packaged build is served over HTTP rather than loaded from `file://` for two
 * reasons that both matter here: Next's export emits root-absolute `/_next/...` URLs
 * that break on the filesystem, and every store this app owns lives in
 * `localStorage`, which is keyed by ORIGIN — a `file://` origin would open an empty till.
 */

const { app, BrowserWindow, ipcMain, session, dialog, safeStorage, shell, utilityProcess, crashReporter, screen } = module.require('electron');
const { createServer } = module.require('node:http');
const {
  createReadStream, existsSync, unlinkSync, writeFileSync, readFileSync, renameSync, mkdirSync, appendFileSync, copyFileSync, promises: fsp,
} = module.require('node:fs');
const { extname, join, normalize, sep, isAbsolute } = module.require('node:path');
const { installRecovery } = module.require('./recovery.cjs');

// Existing tills were launched as a direct Electron script: retain that profile.
const profileOverride = process.env.TILLMATICS_PROFILE_DIR;
if (profileOverride && !isAbsolute(profileOverride)) throw new Error('TILLMATICS_PROFILE_DIR must be absolute');
app.setPath('userData', profileOverride || join(app.getPath('appData'), 'Electron'));
const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
let mainWindow;
let desktopRecovery;
let desktopRuntime;
let retryMain;
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

const DEV_URL = process.argv.find((a) => /^https?:\/\//.test(a));
const OUT_DIR = join(__dirname, '..', 'out');
// The dev server is the fallback rather than a blank window: `out/` only exists once
// the Next export has been built, and a shell that shows nothing teaches nothing.
const DEV_FALLBACK = 'http://localhost:3000';

// Windows reports an off-screen window as occluded, Chromium then stops producing frames
// and every print from that window comes out blank. This must be set before `ready`.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const STATIC_PORT = 3210;
const STATIC_ORIGIN = `http://127.0.0.1:${STATIC_PORT}`;
const SHELL_MARKER = 'restaurant-pos-erp-static-shell';

/** Serves the static export, resolving `/x` to `x.html` the way Next's export expects. */
async function startStaticServer() {
  const server = createServer(async (req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    if (url === '/__pos_shell__') {
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end(SHELL_MARKER);
      return;
    }
    const rel = url === '/' ? 'index.html' : url.replace(/^\/+/, '');
    const target = normalize(join(OUT_DIR, rel));
    if (target !== OUT_DIR && !target.startsWith(OUT_DIR + sep)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      res.end('Outside the bundle');
      return;
    }
    const cacheControl = url.startsWith('/_next/static/') || url.startsWith('/fonts/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache';
    for (const file of [target, `${target}.html`, join(target, 'index.html')]) {
      try {
        const stat = await fsp.stat(file);
        if (!stat.isFile()) continue;
        res.writeHead(200, {
          'content-type': TYPES[extname(file)] || 'application/octet-stream',
          'content-length': stat.size,
          'cache-control': cacheControl,
        });
        createReadStream(file).pipe(res);
        return;
      } catch {
        /* try the next candidate */
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  });
  // localStorage is origin-keyed: a stable port keeps the same till data across launches.
  await new Promise((resolve, reject) => {
    const onError = async (error) => {
      if (error.code === 'EADDRINUSE') {
        try {
          const response = await fetch(`${STATIC_ORIGIN}/__pos_shell__`, { cache: 'no-store' });
          if ((await response.text()) === SHELL_MARKER) {
            resolve();
            return;
          }
        } catch {
          /* the conflicting process is not another POS shell */
        }
        reject(new Error(`Port ${STATIC_PORT} is already used by another application`));
        return;
      }
      reject(error);
    };
    server.once('error', onError);
    server.listen(STATIC_PORT, '127.0.0.1', () => {
      server.removeListener('error', onError);
      resolve();
    });
  });
  return STATIC_ORIGIN;
}

/* --------------------------------- Printing -------------------------------- */

let printerWindow = null;
let queue = Promise.resolve();

/**
 * One print window, reused: Chromium's print path needs a real `webContents`.
 *
 * It is shown, but off every monitor and at zero opacity. A `show: false` window is what
 * prints blank — Windows tells Chromium the window is occluded, the renderer stops
 * producing frames, and `webContents.print()` faithfully prints the frame it has, which
 * is an empty page. `showInactive()` keeps the frames coming without ever stealing focus
 * from the till, and the occlusion switch below stops the OS from lying about a window
 * that is merely parked off-screen.
 */
function ensurePrinterWindow() {
  if (printerWindow && !printerWindow.isDestroyed()) return printerWindow;
  printerWindow = new BrowserWindow({
    show: false,
    width: 340,
    height: 600,
    x: -32000,
    y: -32000,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    // Resizable, and sized to the content: the raster is captured from the viewport, so a
    // window that refuses to grow to the ticket's height silently crops it to 600 dots.
    resizable: true,
    useContentSize: true,
    opacity: 0,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false },
  });
  printerWindow.setMenu(null);
  printerWindow.showInactive();
  return printerWindow;
}

/**
 * `POS_PRINT_DEBUG=1` keeps every staged document and records how much ink the renderer
 * painted for it. Blank paper is either an empty document or an empty render, and this is
 * the only way to tell the two apart without standing at the printer.
 */
async function debugCapture(wc, html, title) {
  const dir = join(app.getPath('userData'), 'pos-print-debug');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(join(dir, `${stamp}-${title}.html`), html, 'utf8');
  let ink = 'unavailable';
  try {
    const bmp = (await wc.capturePage()).toBitmap();
    let dark = 0;
    for (let i = 0; i < bmp.length; i += 4) {
      if (bmp[i] < 128 && bmp[i + 1] < 128 && bmp[i + 2] < 128) dark += 1;
    }
    ink = String(dark);
  } catch (err) {
    ink = `error: ${err instanceof Error ? err.message : String(err)}`;
  }
  appendFileSync(join(dir, 'log.txt'), `${stamp}  ${title}  ink=${ink}  htmlBytes=${html.length}\n`);
}

/**
 * The document goes to a temp file and loads with `loadFile`, because Electron 45 has no
 * `webContents.loadData` — calling it throws, and every job died before it ever reached
 * the spooler. A `data:` URL is not an option either: Chromium refuses it in the
 * main frame. The file is deleted once the job is answered.
 */
function printOnce({ html, title, printerName }) {
  return new Promise((resolve) => {
    const win = ensurePrinterWindow();
    const wc = win.webContents;
    const file = join(app.getPath('temp'), `pos-print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
    let settled = false;
    const cleanup = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      wc.removeListener('did-finish-load', onLoad);
      wc.removeListener('did-fail-load', onFail);
      try {
        unlinkSync(file);
      } catch {
        /* already gone */
      }
      resolve(result);
    };
    // Nothing may hang a till: an unanswered job reports itself instead of waiting forever.
    const watchdog = setTimeout(
      () => cleanup({ ok: false, error: `${title || 'Job'} never reached ${printerName || 'the default printer'}` }),
      15_000,
    );
    const onLoad = () => {
      // Hosted logo and QR images are still landing when this fires; the browser path
      // waits for the same reason, and a ticket printed without them is a defect.
      setTimeout(async () => {
        if (process.env.POS_PRINT_DEBUG === '1') await debugCapture(wc, html, title || 'job');
        const settings = {
          silent: true,
          printBackground: true,
          // The document's own `@page { size: 80mm auto; margin: 0 }` sets the paper;
          // marginType none is what keeps Windows from stamping a header.
          margins: { marginType: 'none' },
        };
        if (printerName) settings.deviceName = printerName;
        try {
          wc.print(settings, (success, failureType) => {
            cleanup(
              success
                ? { ok: true }
                : { ok: false, error: `${title || 'Job'} refused by ${printerName || 'the default printer'} (${failureType || 'unknown'})` },
            );
          });
        } catch (err) {
          cleanup({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      }, 250);
    };
    const onFail = (_e, code, desc) => cleanup({ ok: false, error: `${desc} (${code})` });
    wc.once('did-fail-load', onFail);
    wc.on('did-finish-load', onLoad);
    try {
      writeFileSync(file, html, 'utf8');
    } catch (err) {
      cleanup({ ok: false, error: `Could not stage the job: ${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    try {
      wc.loadFile(file);
    } catch (err) {
      cleanup({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

ipcMain.handle('pos:printers', async () => {
  try {
    const printers = await ensurePrinterWindow().webContents.getPrintersAsync();
    return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault }));
  } catch {
    return [];
  }
});

ipcMain.handle('pos:print', (_event, request) => {
  // Serialised: two tickets fired together would race for the one hidden window.
  queue = queue.then(() => printOnce(request), () => printOnce(request));
  return queue;
});

/* --------------------------------- Raw bytes -------------------------------- */

/**
 * ESC/POS sent straight to the queue, bypassing the driver's renderer.
 *
 * This exists because it was measured, not assumed: a document proven to hold 3,459 ink
 * pixels printed `success: true` to POS-80 and still came out as blank cut paper. The
 * vendor driver discards the raster Chromium produces, so the only output this printer
 * will honour is the ESC/POS byte stream it was built for. `DataType "RAW"` is what makes
 * the spooler pass bytes through instead of rendering them.
 */
const RAW_SENDER = `
param([Parameter(Mandatory=$true)][string]$Printer, [Parameter(Mandatory=$true)][string]$Title)
$ErrorActionPreference = 'Stop'
$bytes = [Convert]::FromBase64String((([Console]::In).ReadLine()))
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class RawSpool {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public struct DOC_INFO_1 { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Ansi)]
  public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Ansi)]
  public static extern int StartDocPrinter(IntPtr h, int level, ref DOC_INFO_1 di);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr h, byte[] buf, int n, out int written);
}
'@
$h = [IntPtr]::Zero
if (-not [RawSpool]::OpenPrinter($Printer, [ref]$h, [IntPtr]::Zero)) { throw "OpenPrinter('$Printer') failed" }
$di = New-Object RawSpool+DOC_INFO_1
$di.pDocName = $Title
$di.pOutputFile = $null
$di.pDataType = 'RAW'
if ([RawSpool]::StartDocPrinter($h, 1, [ref]$di) -eq 0) { [RawSpool]::ClosePrinter($h) | Out-Null; throw 'StartDocPrinter failed' }
[RawSpool]::StartPagePrinter($h) | Out-Null
$written = 0
if (-not [RawSpool]::WritePrinter($h, $bytes, $bytes.Length, [ref]$written)) { throw 'WritePrinter failed' }
[RawSpool]::EndPagePrinter($h) | Out-Null
[RawSpool]::EndDocPrinter($h) | Out-Null
[RawSpool]::ClosePrinter($h) | Out-Null
Write-Output ("written=" + $written)
`;

async function sendRawBytes(printerName, bytes, title) {
  const dir = join(app.getPath('temp'), 'pos-raw');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const script = join(dir, `send-${Date.now()}.ps1`);
  writeFileSync(script, RAW_SENDER, 'utf8');
  const { spawn } = module.require('node:child_process');
  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Printer', printerName, '-Title', title],
      { windowsHide: true },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ ok: false, error: `PowerShell could not run: ${e.message}` }));
    child.on('close', (code) => {
      unlinkSync(script);
      resolve(code === 0 ? { ok: true } : { ok: false, error: (err || out || `spooler exited ${code}`).trim().slice(0, 240) });
    });
    child.stdin.end(Buffer.from(bytes).toString('base64'));
  });
}

ipcMain.handle('pos:raw', async (_event, { printerName, bytes, title }) => {
  const printers = await ensurePrinterWindow().webContents.getPrintersAsync().catch(() => []);
  const target = printerName || printers.find((p) => p.isDefault)?.name || printers[0]?.name;
  if (!target) return { ok: false, error: 'No Windows printer queue was found on this machine.' };
  // Serialised behind the same queue as raster jobs so two tickets never interleave.
  queue = queue.then(() => sendRawBytes(target, bytes, title || 'POS job'), () => sendRawBytes(target, bytes, title || 'POS job'));
  return queue;
});

/* ------------------------- Screen pixels as ESC/POS ------------------------- */

const DOTS_PER_MM = 8; // 203 dpi, the standard thermal head
const CSS_PX_PER_MM = 96 / 25.4;
/** Paints one CSS pixel per printer dot, so the paper is the screen at native detail. */
const RASTER_ZOOM = DOTS_PER_MM / CSS_PX_PER_MM;

/**
 * Turns the ticket's own DOM into a 1-bit ESC/POS raster.
 *
 * This is what "print exactly what the third screen shows, nothing extra" costs, and it is
 * why there is no second receipt template here: the image IS the node the cashier is
 * looking at, so bold, rules, the boxed category, the logo and the QR all arrive, and no
 * hand-built text layout can drift from the screen the way the old one did.
 *
 * `GS v 0` in mode 48 is the plain raster every ESC/POS unit implements, and the driver is
 * skipped entirely because the bytes go to the spooler as RAW.
 */
async function printAsImage(html, widthMm, printerName, title) {
  const win = ensurePrinterWindow();
  const wc = win.webContents;
  // The printable strip of a roll is narrower than the roll: 80mm paper carries about
  // 72mm of ink, and 74mm overflowed the head so the printer wrapped or clipped rows.
  const printableMm = Math.max(40, widthMm - 8);
  const wantedWide = Math.max(8, Math.floor((printableMm * DOTS_PER_MM) / 8) * 8);
  const file = join(app.getPath('temp'), `pos-raster-${Date.now()}.html`);
  const doc = html.replace(
    '</head>',
    `<style>html{zoom:${RASTER_ZOOM.toFixed(4)}}body{width:${printableMm}mm !important}</style></head>`,
  );
  writeFileSync(file, doc, 'utf8');
  const debug = (line) => {
    if (process.env.POS_PRINT_DEBUG !== '1') return;
    const dir = join(app.getPath('userData'), 'pos-print-debug');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'log.txt'), `${new Date().toISOString().slice(11, 19)}  ${title}  ${line}\n`);
  };
  // Keep the exact document that became the paper, so "the wrong thing printed" is
  // answerable from disk instead of by guessing what the DOM held.
  if (process.env.POS_PRINT_DEBUG === '1') {
    const dir = join(app.getPath('userData'), 'pos-print-debug');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${Date.now()}-${title}.html`), doc, 'utf8');
  }
  try {
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        wc.removeListener('did-fail-load', onFail);
        wc.removeListener('did-finish-load', onLoad);
      };
      const onFail = (_e, code, desc) => {
        cleanup();
        reject(new Error(`${desc} (${code})`));
      };
      const onLoad = () => {
        cleanup();
        resolve();
      };
      wc.once('did-fail-load', onFail);
      wc.once('did-finish-load', onLoad);
      try {
        wc.loadFile(file).catch((error) => {
          cleanup();
          reject(error);
        });
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
    // The logo, FBR mark and QR are hosted images: capture before they decode and the
    // ticket prints with holes in it. `document.fonts.ready` is in the same wait, because
    // Poppins arrives over the network — capture before it lands and the paper silently
    // falls back to sans-serif. Bounded, because a dead CDN must not stall a till.
    await Promise.race([
      wc
        .executeJavaScript(
          'Promise.all([document.fonts.ready, ...Array.from(document.images).map((i) => i.decode().catch(() => null))]).then(() => true)',
        )
        .catch(() => true),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    const cssHeight = await wc.executeJavaScript('Math.ceil(document.body.scrollHeight)');
    const rows = Math.min(6000, Math.max(1, Math.ceil((Number(cssHeight) || 200) * RASTER_ZOOM)));
    win.setContentSize(wantedWide + 2, rows + 2);
    await new Promise((r) => setTimeout(r, 300));
    // capturePage only grabs what the viewport actually holds, so the window's real size
    // is the ceiling on both axes. Assuming it captures a rectangle that was never
    // painted, and that converts to blank paper.
    const [realWide, realHigh] = win.getContentSize();
    const cols = Math.max(8, Math.floor(Math.min(wantedWide, realWide - 2) / 8) * 8);
    const inkRows = Math.max(1, Math.min(rows, realHigh - 2));
    debug(`cssHeight=${cssHeight} rows=${rows} window=${realWide}x${realHigh} raster=${cols}x${inkRows}`);

    const image = await wc.capturePage({ x: 0, y: 0, width: cols, height: inkRows });
    const { width: imgW, height: imgH } = image.getSize();
    const bmp = image.toBitmap();
    const bytesPerRow = cols / 8;
    const body = Buffer.alloc(inkRows * bytesPerRow);
    let ink = 0;
    // `capturePage` returns DEVICE pixels, not CSS pixels: a 340px window measured 430px
    // wide on this display, i.e. 125% scaling. Indexing the buffer as though each row held
    // `cols` pixels made every row start at a shifting offset — that is the repeated,
    // sideways-smeared text and the zig-zag dashes on the paper. Each printer dot now maps
    // to its own box in the bitmap that actually came back.
    for (let y = 0; y < inkRows; y += 1) {
      const y0 = Math.floor((y * imgH) / inkRows);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * imgH) / inkRows));
      for (let x = 0; x < cols; x += 1) {
        const x0 = Math.floor((x * imgW) / cols);
        const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * imgW) / cols));
        let dark = 0;
        let seen = 0;
        for (let sy = y0; sy < y1; sy += 1) {
          for (let sx = x0; sx < x1; sx += 1) {
            const i = (sy * imgW + sx) * 4;
            seen += 1;
            if (bmp[i] < 160 || bmp[i + 1] < 160 || bmp[i + 2] < 160) dark += 1;
          }
        }
        // A dot is ink when at least half its box is, so antialiased edges do not turn a
        // stroke into a dusting.
        if (seen > 0 && dark * 2 >= seen) {
          body[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x % 8);
          ink += 1;
        }
      }
    }
    debug(`capture=${imgW}x${imgH} scale=${(imgW / cols).toFixed(2)}x raster=${cols}x${inkRows} ink=${ink}`);
    // A capture that came back empty is reported, not fed to the printer as blank paper —
    // the failure mode that looked like "the slip is not printing".
    if (ink === 0) return { ok: false, error: `${title}: the ticket rendered with no ink, so nothing was sent.` };
    const job = Buffer.concat([
      Buffer.from([0x1b, 0x40]), // ESC @  initialise
      Buffer.from([0x1d, 0x76, 0x30, 48, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, inkRows & 0xff, (inkRows >> 8) & 0xff]),
      body,
      Buffer.from([0x1b, 0x64, 0x04]), // ESC d 4  feed clear of the tear bar
      Buffer.from([0x1d, 0x56, 0x42, 0x00]), // GS V B 0  partial cut
    ]);
    return await sendRawBytes(printerName, job, title);
  } finally {
    try {
      unlinkSync(file);
    } catch {
      /* already gone */
    }
  }
}

ipcMain.handle('pos:print-image', async (_event, { html, widthMm, printerName, title }) => {
  const printers = await ensurePrinterWindow().webContents.getPrintersAsync().catch(() => []);
  const target = printerName || printers.find((p) => p.isDefault)?.name || printers[0]?.name;
  if (!target) return { ok: false, error: 'No Windows printer queue was found on this machine.' };
  const job = () => printAsImage(html, widthMm || 80, target, title || 'POS ticket');
  queue = queue.then(job, job);
  return queue;
});

/* ------------------------- Built-In WhatsApp (QR) ------------------------- */

const WA_PARTITION = 'persist:pos-whatsapp';
const WA_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let waWindow = null;
let waQueue = Promise.resolve();

function ensureWaWindow(showForQr = false) {
  if (waWindow && !waWindow.isDestroyed()) {
    if (showForQr) {
      waWindow.setSkipTaskbar(false);
      waWindow.setOpacity(1);
      waWindow.setFocusable(true);
      waWindow.center();
      waWindow.show();
      waWindow.focus();
    }
    return waWindow;
  }
  waWindow = new BrowserWindow({
    width: 980,
    height: 720,
    show: showForQr,
    title: 'Connect WhatsApp — Scan QR Code',
    autoHideMenuBar: true,
    webPreferences: {
      partition: WA_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  waWindow.setMenu(null);
  waWindow.webContents.setUserAgent(WA_UA);
  waWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Closing the QR window hides it in the background so the WhatsApp session stays alive.
  waWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      waWindow.hide();
    }
  });
  return waWindow;
}

async function checkWaLoggedIn(win) {
  if (!win || win.isDestroyed()) return false;
  try {
    return await win.webContents.executeJavaScript(`
      Boolean(
        document.querySelector('#pane-side') ||
        document.querySelector('[data-testid="chat-list"]') ||
        document.querySelector('[aria-label="Chat list"]')
      )
    `);
  } catch {
    return false;
  }
}

ipcMain.handle('pos:wa-status', async () => {
  if (!waWindow || waWindow.isDestroyed()) {
    // Check if persistent cookies exist without popping up any UI
    try {
      const ses = session.fromPartition(WA_PARTITION);
      const cookies = await ses.cookies.get({ domain: 'whatsapp.com' });
      return { ok: true, linked: cookies.length > 0, active: false };
    } catch {
      return { ok: true, linked: false, active: false };
    }
  }
  const loggedIn = await checkWaLoggedIn(waWindow);
  return { ok: true, linked: loggedIn, active: true };
});

ipcMain.handle('pos:wa-connect', async () => {
  const win = ensureWaWindow(true);
  const current = win.webContents.getURL();
  if (!current || !current.startsWith('https://web.whatsapp.com')) {
    await win.loadURL('https://web.whatsapp.com', { userAgent: WA_UA });
  }
  return { ok: true };
});

ipcMain.handle('pos:wa-disconnect', async () => {
  try {
    if (waWindow && !waWindow.isDestroyed()) {
      waWindow.removeAllListeners('close');
      waWindow.destroy();
      waWindow = null;
    }
    const ses = session.fromPartition(WA_PARTITION);
    await ses.clearStorageData();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to disconnect WhatsApp.' };
  }
});

async function sendWaImageSilent({ phone, imageBase64, caption, filename }) {
  const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
  if (!cleanPhone) return { ok: false, error: 'Missing recipient phone number.' };

  const win = ensureWaWindow(false);
  // Keep hidden in background — never pop up or steal focus
  if (win.isVisible()) win.hide();

  const targetUrl = `https://web.whatsapp.com/send?phone=${cleanPhone}`;
  await win.loadURL(targetUrl, { userAgent: WA_UA });

  // Wait up to 24s for chat composer, invalid-number popup, or QR screen
  const deadline = Date.now() + 24000;
  let state = 'loading';
  while (Date.now() < deadline) {
    state = await win.webContents
      .executeJavaScript(`(() => {
        const bodyText = document.body?.innerText || '';
        if (bodyText.includes('Phone number shared via url is invalid') || bodyText.includes('is not on WhatsApp')) {
          return 'invalid';
        }
        if (document.querySelector('canvas[aria-label*="Scan"]') || document.querySelector('[data-testid="qrcode"]')) {
          return 'qr';
        }
        const box = document.querySelector('footer div[contenteditable="true"][role="textbox"]') ||
                    document.querySelector('footer div[contenteditable="true"]');
        if (box) return 'ready';
        return 'loading';
      })()`)
      .catch(() => 'loading');
    if (state !== 'loading') break;
    await new Promise((r) => setTimeout(r, 600));
  }

  if (state === 'qr') {
    return { ok: false, error: 'WhatsApp is not linked. Click "Connect WhatsApp (Scan QR)" once in Marketing ▸ WhatsApp Orders.' };
  }
  if (state === 'invalid') {
    return { ok: false, error: `Number +${cleanPhone} is not registered on WhatsApp.` };
  }
  if (state !== 'ready') {
    return { ok: false, error: 'WhatsApp Web timed out loading the chat.' };
  }

  // Paste the PNG receipt File directly into the composer via DataTransfer (does not overwrite system clipboard)
  const injected = await win.webContents.executeJavaScript(`(async () => {
    const dataUrl = ${JSON.stringify(imageBase64)};
    const fname = ${JSON.stringify(filename || 'receipt.png')};
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const file = new File([blob], fname, { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const box = document.querySelector('footer div[contenteditable="true"][role="textbox"]') ||
                document.querySelector('footer div[contenteditable="true"]');
    if (!box) return false;
    box.focus();
    const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    box.dispatchEvent(ev);
    return true;
  })()`);

  if (!injected) {
    return { ok: false, error: 'Could not attach receipt image to WhatsApp chat.' };
  }

  // Wait up to 8s for WhatsApp media preview Send button and click it
  const sendDeadline = Date.now() + 8000;
  let sent = false;
  while (Date.now() < sendDeadline) {
    sent = await win.webContents
      .executeJavaScript(`(() => {
        const cap = ${JSON.stringify(caption || '')};
        const btn =
          document.querySelector('[aria-label="Send"]') ||
          document.querySelector('span[data-icon="send"]')?.closest('button, div[role="button"]') ||
          document.querySelector('span[data-icon="wds-ic-send-filled"]')?.closest('button, div[role="button"]');
        if (!btn) return false;
        if (cap) {
          const capBox = document.querySelector('div[aria-label*="caption" i][contenteditable="true"]') ||
                         document.querySelector('div[data-testid="media-caption-input-container"] div[contenteditable="true"]');
          if (capBox) {
            capBox.focus();
            document.execCommand('insertText', false, cap);
          }
        }
        btn.click();
        return true;
      })()`)
      .catch(() => false);
    if (sent) break;
    await new Promise((r) => setTimeout(r, 350));
  }

  if (!sent) {
    return { ok: false, error: 'WhatsApp image preview did not appear in time.' };
  }

  // Allow upload packet to flush
  await new Promise((r) => setTimeout(r, 1400));
  return { ok: true };
}

ipcMain.handle('pos:wa-send-image', async (_event, payload) => {
  const job = () => sendWaImageSilent(payload);
  waQueue = waQueue.then(job, job);
  return waQueue;
});

/* ------------------------- Vault & Durable Storage ------------------------- */

const VAULT_PREFIX = 'enc:';

function storageFilePath() {
  return join(app.getPath('userData'), 'pos-erp-storage.json');
}

function readStorageFile() {
  const file = storageFilePath();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    throw new Error('Invalid storage format');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    desktopRecovery?.log('storage-read-failed');
    throw new Error('Saved till data could not be read. Close Tillmatics and restore a verified backup before retrying. The original file has been preserved.');
  }
}

let diskStoreCache = null;

function writeStorageFile(next) {
  const file = storageFilePath();
  const tmp = `${file}.tmp`;
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(tmp, JSON.stringify(next), 'utf8');
    if (existsSync(file)) copyFileSync(file, `${file}.bak`);
    renameSync(tmp, file);
  } catch {
    desktopRecovery?.log('storage-write-failed');
    throw new Error('Till data could not be saved. Check free disk space and folder access, then retry. Keep Tillmatics open until saving succeeds.');
  }
}

ipcMain.handle('pos:vault-encrypt', (_event, plainText) => {
  const raw = String(plainText ?? '');
  if (!raw || raw.startsWith(VAULT_PREFIX)) return raw;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return VAULT_PREFIX + safeStorage.encryptString(raw).toString('base64');
    }
  } catch {
    /* fall back when OS keystore is unavailable */
  }
  return raw;
});

ipcMain.handle('pos:vault-decrypt', (_event, cipherText) => {
  const raw = String(cipherText ?? '');
  if (!raw || !raw.startsWith(VAULT_PREFIX)) return raw;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(raw.slice(VAULT_PREFIX.length), 'base64');
      return safeStorage.decryptString(buf);
    }
  } catch {
    /* return empty string if encrypted payload cannot be decrypted */
  }
  return '';
});

ipcMain.handle('pos:storage-load', () => {
  if (!diskStoreCache) diskStoreCache = readStorageFile();
  return diskStoreCache;
});

ipcMain.handle('pos:storage-save', (_event, payload) => {
  if (!diskStoreCache) diskStoreCache = readStorageFile();
  const next = { ...diskStoreCache };
  if (payload && typeof payload === 'object') {
    if (payload.set && typeof payload.set === 'object') {
      for (const [k, v] of Object.entries(payload.set)) {
        if (typeof v === 'string') next[k] = v;
      }
    }
    if (Array.isArray(payload.remove)) {
      for (const k of payload.remove) {
        delete next[k];
      }
    }
  }
  writeStorageFile(next);
  diskStoreCache = next;
  return { ok: true };
});

let stoppedRuntime = false;
app.on('before-quit', () => { app.isQuitting = true; });
app.on('will-quit', (event) => {
  if (desktopRuntime && !stoppedRuntime) {
    event.preventDefault();
    stoppedRuntime = true;
    void desktopRuntime.stop()
      .catch((error) => desktopRecovery?.log('service-stop-failed', { code: error.code }))
      .finally(() => app.quit());
  }
});

/* --------------------------------- Window -------------------------------- */

async function createMainWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    show: false,
    autoHideMenuBar: true,
    title: '',
    // Windows paints electron.exe's icon on the taskbar unless the window owns one,
    // and an icon set after the button exists is sometimes ignored — pass it at creation.
    icon: join(__dirname, '..', 'public', 'illmatics-badge-256.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    // Hidden printer/WhatsApp windows must not keep a closed till running.
    if (process.platform !== 'darwin' && !app.isQuitting) app.quit();
  });
  win.webContents.on('will-prevent-unload', (event) => {
    const response = dialog.showMessageBoxSync(win, {
      type: 'warning', title: 'Till data is still saving',
      message: 'Keep Tillmatics open until your changes are saved.',
      detail: 'A disk save is pending or has failed. Check the save notice and retry. Leaving now may lose recent changes.',
      buttons: ['Keep open', 'Leave without saving'], defaultId: 0, cancelId: 0,
    });
    if (response === 1) event.preventDefault();
    else app.isQuitting = false;
  });
  win.setMenu(null);
  // The document's own <title> repaints the native title bar on load and on every route
  // change, so refusing the update is what keeps the bar empty rather than the option above.
  win.on('page-title-updated', (event) => event.preventDefault());
  win.setTitle('');
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  // A till never needs to leave itself: block popups and in-app navigation to sites.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await win.loadFile(join(__dirname, 'starting.html'));
  let url;
  const retry = async () => {
    if (app.isPackaged) url = await desktopRuntime.start();
    else url ||= DEV_URL || (existsSync(join(OUT_DIR, 'index.html')) ? await startStaticServer() : DEV_FALLBACK);
    let timer;
    try {
      await Promise.race([
        win.loadURL(url),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => {
            win.webContents.stop();
            reject(Object.assign(new Error('Load timed out'), { code: 'ERR_TIMED_OUT' }));
          }, 30_000);
        }),
      ]);
    } finally { clearTimeout(timer); }
  };
  retryMain = retry;
  await desktopRecovery.attach(win, retry)();
}

app.whenReady().then(async () => {
  if (!hasInstanceLock) return;
  desktopRecovery = installRecovery({ app, BrowserWindow, ipcMain, shell, dialog });
  module.require('./public-displays.cjs').installPublicDisplays({ BrowserWindow, ipcMain, screen, getMainWindow: () => mainWindow });
  try {
    const crashDirectory = join(app.getPath('userData'), 'crash-reports');
    mkdirSync(crashDirectory, { recursive: true });
    app.setPath('crashDumps', crashDirectory);
    crashReporter.start({ productName: 'Tillmatics', uploadToServer: false });
  } catch (error) {
    desktopRecovery.log('crash-reporter-start-failed', { code: error.code });
  }
  if (app.isPackaged) {
    desktopRuntime = module.require('./runtime.cjs').createRuntime({
      app, utilityProcess, log: desktopRecovery.log,
      onFailure: () => { if (!app.isQuitting && mainWindow && retryMain) void desktopRecovery.show(mainWindow, retryMain, 'runtime-failed'); },
    });
  }
  // Web Serial is what the paired-port printers use; in the browser it is already on.
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(true));
  } catch {
    /* older Electron: permission prompts simply do not appear */
  }
  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
  });
}).catch((error) => {
  desktopRecovery?.log('startup-failed', { code: error.code });
  dialog.showErrorBox('Tillmatics could not start', 'Close and reopen Tillmatics. If this continues, check the desktop-logs folder inside the application data folder.');
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
