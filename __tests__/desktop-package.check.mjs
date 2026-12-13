// Run: node __tests__/desktop-package.check.mjs (Windows). All installation data stays in a temporary fixture.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

if (process.platform !== 'win32') {
  console.log('desktop installer checks skipped: Windows required');
} else {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'tillmatics-installer-check-'));
  const source = path.join(scratch, 'source'), root = path.join(scratch, 'installed'), appdata = path.join(scratch, 'profile');
  mkdirSync(source);
  mkdirSync(path.join(appdata, 'Electron'), { recursive: true });
  writeFileSync(path.join(appdata, 'Electron', 'till-marker'), 'existing till');
  const deep = Array(8).fill('long-directory-segment').join('/');
  mkdirSync(path.join(appdata, 'Electron', deep), { recursive: true });
  writeFileSync(path.join(appdata, 'Electron', deep, 'deep-marker'), 'deep existing till');
  const script = path.join(scratch, 'check.ps1');
  writeFileSync(script, `param($Operation, $Source, $Root)\n$ErrorActionPreference = 'Stop'\nfunction Get-Process { return $null }\nif ($Operation -eq 'zip') { & (Join-Path $env:WINDIR 'System32/tar.exe') -a -cf (Join-Path $Source 'payload.zip') -C (Join-Path $Source 'payload') .; exit $LASTEXITCODE }\nif ($Operation -eq 'install') { & (Join-Path $Source 'install.ps1') -Root $Root -NoShortcuts; exit $LASTEXITCODE }\nfunction Start-Process { param($FilePath, $WorkingDirectory, $WindowStyle, [switch]$PassThru) [IO.File]::WriteAllText((Join-Path $Root 'launched.txt'), $FilePath); $stub = [pscustomobject]@{ Handle = 0; ExitCode = 0 }; $stub | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {}; return $stub }\n& (Join-Path $Root 'launch.ps1') -Rollback\nexit $LASTEXITCODE\n`);
  const run = operation => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, operation, source, root], {
    encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, APPDATA: appdata },
  });
  const checked = operation => { const result = run(operation); assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout); };
  const pointer = name => JSON.parse(readFileSync(path.join(root, name + '.json'), 'utf8'));
  function prepare(release, expectedBytes = release) {
    mkdirSync(path.join(source, 'payload', deep), { recursive: true });
    writeFileSync(path.join(source, 'payload/Tillmatics.exe'), release);
    writeFileSync(path.join(source, 'payload', deep, 'asset.txt'), 'deep asset');
    writeFileSync(path.join(source, 'manifest.json'), JSON.stringify({ release, version: release, files: [
      { path: 'Tillmatics.exe', sha256: createHash('sha256').update(expectedBytes).digest('hex') },
      { path: deep + '/asset.txt', sha256: createHash('sha256').update('deep asset').digest('hex') },
    ] }));
    checked('zip');
  }
  try {
    for (const file of ['install.ps1', 'launch.ps1']) copyFileSync(new URL('../scripts/windows/' + file, import.meta.url), path.join(source, file));
    // Suppress only the error dialog in the temporary launcher copy so negative checks remain unattended.
    const launcher = path.join(source, 'launch.ps1');
    writeFileSync(launcher, readFileSync(launcher, 'utf8').replace(/^.*\[System\.Windows\.MessageBox\]::Show.*$/m, "  Write-Output $_.Exception.Message"));
    prepare('one'); checked('install');
    assert.equal(pointer('current').release, 'one');
    assert.equal(readFileSync(path.join(root, 'versions/one/Tillmatics.exe'), 'utf8'), 'one');
    assert.equal(readFileSync(path.join(root, 'versions/one', deep, 'asset.txt'), 'utf8'), 'deep asset');
    prepare('two'); checked('install');
    assert.equal(pointer('current').release, 'two');
    assert.equal(pointer('previous').release, 'one');
    assert.equal(readFileSync(path.join(appdata, 'Electron/till-marker'), 'utf8'), 'existing till');
    const backups = readdirSync(path.join(root, 'upgrade-backups'));
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(path.join(root, 'upgrade-backups', backups[0], 'Electron/till-marker'), 'utf8'), 'existing till');
    assert.equal(readFileSync(path.join(root, 'upgrade-backups', backups[0], 'Electron', deep, 'deep-marker'), 'utf8'), 'deep existing till');
    prepare('three', 'tampered');
    assert.notEqual(run('install').status, 0, 'hash mismatch must reject installation');
    assert.equal(pointer('current').release, 'two', 'failed installation preserves active release');
    assert.equal(pointer('previous').release, 'one');
    const previousExe = path.join(root, 'versions/one/Tillmatics.exe');
    renameSync(previousExe, previousExe + '.missing');
    assert.notEqual(run('rollback').status, 0, 'missing previous release must reject rollback');
    assert.equal(pointer('current').release, 'two', 'invalid rollback preserves working current pointer');
    assert.equal(pointer('previous').release, 'one');
    renameSync(previousExe + '.missing', previousExe);
    checked('rollback');
    assert.equal(pointer('current').release, 'one');
    assert.equal(pointer('previous').release, 'two');
    assert.equal(readFileSync(path.join(root, 'launched.txt'), 'utf8'), path.join(root, 'versions/one/Tillmatics.exe'));
    assert.match(readFileSync(path.join(root, 'launcher.log'), 'utf8'), /release=one exit=0/);
    assert.equal(readFileSync(path.join(appdata, 'Electron/till-marker'), 'utf8'), 'existing till');
    console.log('desktop installer checks passed: install, upgrade, profile backup, failed verification, rollback');
  } finally {
    // The only recursive deletion is this freshly created OS-temp fixture.
    assert.ok(path.resolve(scratch).startsWith(path.resolve(os.tmpdir()) + path.sep));
    rmSync(scratch, { recursive: true, force: true });
  }
}
