param([string]$Root = (Join-Path $env:LOCALAPPDATA 'Tillmatics'), [switch]$NoShortcuts)
$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $MyInvocation.MyCommand.Path
function Get-LongPath([string]$File) {
  if ($File.StartsWith('\\?\')) { return $File }
  $absolute = [IO.Path]::GetFullPath($File)
  if ($absolute.StartsWith('\\')) { return '\\?\UNC\' + $absolute.Substring(2) }
  return '\\?\' + $absolute
}
function Get-Sha256([string]$File) {
  $stream = [IO.File]::OpenRead((Get-LongPath $File))
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '') }
  finally { $stream.Dispose(); $algorithm.Dispose() }
}
try {
  if (Get-Process -Name Tillmatics -ErrorAction SilentlyContinue) { throw 'Close Tillmatics before installing or upgrading, then run this installer again.' }
  $Root = [IO.Path]::GetFullPath($Root)
  $manifest = Get-Content -LiteralPath (Join-Path $source 'manifest.json') -Raw | ConvertFrom-Json
  if ($manifest.release -notmatch '^[A-Za-z0-9._-]+$' -or $manifest.release -in @('.', '..') -or !$manifest.files.Count) { throw 'Invalid installer manifest.' }
  $versions = Join-Path $Root 'versions'
  New-Item -ItemType Directory -Path $versions -Force | Out-Null
  $staging = Join-Path $versions ('.staging-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $staging | Out-Null
  Write-Host 'Extracting and verifying Tillmatics...'
  & (Join-Path $env:WINDIR 'System32\tar.exe') -xf (Join-Path $source 'payload.zip') -C $staging *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Installer extraction failed. Download a fresh installer.' }
  foreach ($file in $manifest.files) {
    $resolved = [IO.Path]::GetFullPath((Join-Path $staging $file.path))
    if (!$resolved.StartsWith($staging + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe installer path.' }
    if ((Get-Sha256 $resolved) -ne $file.sha256) { throw "Installer verification failed: $($file.path). Download a fresh installer." }
  }
  if (@(Get-ChildItem -LiteralPath (Get-LongPath $staging) -File -Recurse -Force).Count -ne $manifest.files.Count) { throw 'Unexpected files in installer payload.' }
  # Profiles live outside all release directories. Preserve the full profile,
  # including IndexedDB and OS-encrypted settings, before activating an upgrade.
  $profile = Join-Path $env:APPDATA 'Electron'
  if ((Test-Path -LiteralPath (Join-Path $Root 'current.json')) -and (Test-Path -LiteralPath $profile)) {
    $backup = Join-Path $Root ('upgrade-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $backup -Force | Out-Null
    $profileCopy = Join-Path $backup 'Electron'
    & (Join-Path $env:WINDIR 'System32\robocopy.exe') $profile $profileCopy /E /COPY:DAT /DCOPY:DAT /R:0 /W:0 /XJ /NFL /NDL /NJH /NJS /NP *> $null
    if ($LASTEXITCODE -ge 8) { throw 'Upgrade backup failed. Close Tillmatics and retry.' }
    $longProfile = Get-LongPath $profile
    foreach ($file in Get-ChildItem -LiteralPath $longProfile -File -Recurse -Force) {
      $copy = Join-Path $profileCopy $file.FullName.Substring($longProfile.Length + 1)
      if ((Get-Sha256 $file.FullName) -ne (Get-Sha256 $copy)) { throw 'Upgrade backup verification failed. Close Tillmatics and retry.' }
    }
  }
  $releaseRoot = Join-Path $versions $manifest.release
  # Never overwrite an existing release. A reinstall gets its own directory.
  if (Test-Path -LiteralPath $releaseRoot) { $releaseRoot += '-' + [guid]::NewGuid().ToString('N') }
  Move-Item -LiteralPath $staging -Destination $releaseRoot
  Copy-Item -LiteralPath (Join-Path $source 'launch.ps1') -Destination (Join-Path $Root 'launch.ps1') -Force
  $pointer = Join-Path $Root 'current.json'
  $newPointer = @{ release = (Split-Path -Leaf $releaseRoot); version = $manifest.version } | ConvertTo-Json
  [IO.File]::WriteAllText("$pointer.tmp", $newPointer)
  if (!$NoShortcuts) {
    $shell = New-Object -ComObject WScript.Shell
    $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Tillmatics'
    New-Item -ItemType Directory -Path $menu -Force | Out-Null
    foreach ($target in @((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Tillmatics.lnk'), (Join-Path $menu 'Tillmatics.lnk'), (Join-Path $menu 'Tillmatics - Previous Version.lnk'))) {
      $shortcut = $shell.CreateShortcut($target)
      $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
      $shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $Root 'launch.ps1') + '"'
      if ($target -like '*Previous Version*') { $shortcut.Arguments += ' -Rollback' }
      $shortcut.WorkingDirectory = $Root
      $shortcut.IconLocation = (Join-Path $releaseRoot 'Tillmatics.exe') + ',0'
      $shortcut.Save()
    }
  }
  # Activation is last: extraction, verification, backup and shortcuts must all
  # succeed before the installed shortcut can select the new release.
  if (Test-Path -LiteralPath $pointer) {
    [IO.File]::Replace("$pointer.tmp", $pointer, (Join-Path $Root 'previous.json'))
  } else { [IO.File]::Move("$pointer.tmp", $pointer) }
  Write-Host 'Tillmatics is installed. Open the Tillmatics desktop shortcut. Your existing data is preserved.'
  if (!$NoShortcuts) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show('Open the Tillmatics desktop shortcut to start. Your existing data is preserved.', 'Tillmatics installed', 'OK', 'Information') | Out-Null
  }
  exit 0
} catch {
  Write-Error ('Installation stopped. The previous version and data remain available. ' + $_.Exception.Message) -ErrorAction Continue
  if (!$NoShortcuts) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show(('Installation stopped. Your data has been preserved. ' + $_.Exception.Message), 'Tillmatics setup', 'OK', 'Error') | Out-Null
  }
  exit 1
}
