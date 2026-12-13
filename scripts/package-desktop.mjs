// Build an offline, per-user Windows installer using the installed Electron
// runtime and Windows IExpress. No global Node or packaging dependency needed.
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (command, args, cwd = root) => {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status}).`);
};

if (process.platform !== 'win32') throw new Error('Build the Windows installer on Windows.');
for (const check of ['app-run', 'desktop-runtime', 'desktop-recovery', 'desktop-storage-sync', 'desktop-package']) {
  run(process.execPath, [path.join(root, '__tests__', `${check}.check.mjs`)]);
}
function sourceStamp(directory) {
  if (!existsSync(directory)) return [];
  if (!statSync(directory).isDirectory()) {
    const stat = statSync(directory);
    return [[directory, stat.size, stat.mtimeMs]];
  }
  return readdirSync(directory).sort().flatMap((name) => sourceStamp(path.join(directory, name)));
}
const sourceState = () => JSON.stringify(['app', 'components', 'lib', 'services', 'hooks', 'types', 'public',
  'next.config.mjs', 'package.json', 'package-lock.json', 'pnpm-lock.yaml', '.env.local']
  .flatMap((name) => sourceStamp(path.join(root, name))));
const before = sourceState();
// Always build this tree. A stale build must never become a release.
run(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'build', '--webpack']);
if (sourceState() !== before) throw new Error('Source changed during the build. Run desktop:package again after editing finishes.');
const desktopState = () => JSON.stringify(['electron', 'scripts/windows'].flatMap((name) => sourceStamp(path.join(root, name))));
const beforeDesktop = desktopState();
const standalone = path.join(root, '.next/standalone');
if (!existsSync(path.join(standalone, 'server.js'))) throw new Error('Standalone server was not generated.');
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const buildId = readFileSync(path.join(root, '.next/BUILD_ID'), 'utf8').trim();
const release = `${version}-${buildId}`.replace(/[^A-Za-z0-9._-]/g, '_');
const output = path.join(root, 'dist', `desktop-${release}-${Date.now()}`);
const portable = path.join(output, 'payload');
const appDir = path.join(portable, 'resources/app');
mkdirSync(output, { recursive: true });
const filter = (source) => !/^\.env(?:\.|$)/i.test(path.basename(source)) && !/\.log$/i.test(source)
  && !['.data', '.git', 'dev-logs', '.run'].includes(path.basename(source));
cpSync(path.join(root, 'node_modules/electron/dist'), portable, { recursive: true, dereference: true, filter });
renameSync(path.join(portable, 'electron.exe'), path.join(portable, 'Tillmatics.exe'));
mkdirSync(appDir, { recursive: true });
writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
  name: 'my-project', productName: 'Tillmatics', version, main: 'electron/main.cjs',
}));
cpSync(path.join(root, 'electron'), path.join(appDir, 'electron'), { recursive: true, filter });
cpSync(standalone, path.join(appDir, 'server'), { recursive: true, dereference: true, filter });
cpSync(path.join(root, '.next/static'), path.join(appDir, 'server/.next/static'), { recursive: true, filter });
cpSync(path.join(root, 'public'), path.join(appDir, 'server/public'), { recursive: true, filter });
// Main window icon is outside the server's public directory.
mkdirSync(path.join(appDir, 'public'), { recursive: true });
cpSync(path.join(root, 'public/illmatics-badge-256.png'), path.join(appDir, 'public/illmatics-badge-256.png'));
for (const file of ['install.ps1', 'launch.ps1']) cpSync(path.join(root, 'scripts/windows', file), path.join(output, file));
if (desktopState() !== beforeDesktop) throw new Error('Desktop source changed while packaging. Run desktop:package again.');

function hashes(directory, relative = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const local = path.join(directory, entry.name);
    const name = path.join(relative, entry.name);
    return entry.isDirectory() ? hashes(local, name) : [{ path: name.replaceAll('\\', '/'),
      sha256: createHash('sha256').update(readFileSync(local)).digest('hex') }];
  });
}
writeFileSync(path.join(output, 'manifest.json'), JSON.stringify({ release, version, files: hashes(portable) }));
run('tar.exe', ['-a', '-c', '-f', path.join(output, 'payload.zip'), '-C', portable, '.']);
writeFileSync(path.join(output, 'Install-Tillmatics.cmd'), '@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"\r\nif errorlevel 1 pause\r\n');

// IExpress is the Windows inbox self-extracting installer tool. The adjacent
// files also form an inspectable installer if local security blocks IExpress.
const installer = path.join(output, `Tillmatics-Setup-${release}.exe`);
const files = ['install.ps1', 'launch.ps1', 'manifest.json', 'payload.zip'];
// IExpress has legacy path limits; keep SED paths relative in a short workdir.
const cabinet = mkdtempSync(path.join(root, 'dist', 'iexpress-'));
for (const file of files) {
  try { linkSync(path.join(output, file), path.join(cabinet, file)); }
  catch { cpSync(path.join(output, file), path.join(cabinet, file)); }
}
const sed = `[Version]\nClass=IEXPRESS\nSEDVersion=3\n[Options]\nPackagePurpose=InstallApp\nShowInstallProgramWindow=1\nHideExtractAnimation=0\nUseLongFileName=1\nInsideCompressed=0\nCAB_FixedSize=0\nCAB_ResvCodeSigning=0\nRebootMode=N\nInstallPrompt=Install or upgrade Tillmatics for this Windows user? Close Tillmatics first.\nDisplayLicense=\nFinishMessage=\nTargetName=Setup.exe\nFriendlyName=Tillmatics Setup\nAppLaunched=powershell.exe -NoProfile -ExecutionPolicy Bypass -File install.ps1\nPostInstallCmd=<None>\nAdminQuietInstCmd=\nUserQuietInstCmd=\nSourceFiles=SourceFiles\n[Strings]\n${files.map((file, i) => `FILE${i}="${file}"`).join('\n')}\n[SourceFiles]\nSourceFiles0=.\\\n[SourceFiles0]\n${files.map((_, i) => `%FILE${i}%=`).join('\n')}\n`;
writeFileSync(path.join(cabinet, 'installer.sed'), sed.replaceAll('\n', '\r\n'));
run('iexpress.exe', ['/N', '/Q', 'installer.sed'], cabinet);
if (existsSync(path.join(cabinet, 'Setup.exe'))) cpSync(path.join(cabinet, 'Setup.exe'), installer);
if (!existsSync(installer)) throw new Error(`IExpress did not produce an installer. Run Install-Tillmatics.cmd in ${output}.`);
writeFileSync(`${installer}.sha256`, `${createHash('sha256').update(readFileSync(installer)).digest('hex')}  ${path.basename(installer)}\n`);
console.log(`Installer: ${installer}\nUnsigned build: Windows may display a publisher warning.\nData profile: %APPDATA%\\Electron (preserved).`);
