param([switch]$Rollback)
$ErrorActionPreference = 'Stop'
$installRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
function Resolve-Release($Record) {
  if ($Record.release -notmatch '^[A-Za-z0-9._-]+$' -or $Record.release -in @('.', '..')) { throw 'Invalid installation record. Run the installer again.' }
  $directory = Join-Path (Join-Path $installRoot 'versions') $Record.release
  if (!(Test-Path -LiteralPath (Join-Path $directory 'Tillmatics.exe'))) { throw 'Tillmatics files are missing. Run the installer again; your data will be preserved.' }
  return $directory
}
try {
  $pointer = Join-Path $installRoot 'current.json'
  if ($Rollback) {
    $previous = Join-Path $installRoot 'previous.json'
    if (!(Test-Path -LiteralPath $previous)) { throw 'No previous version is available.' }
    $running = Get-Process -Name Tillmatics -ErrorAction SilentlyContinue
    if ($running) { throw 'Close Tillmatics before returning to the previous version.' }
    $oldPrevious = [IO.File]::ReadAllText($previous)
    $null = Resolve-Release ($oldPrevious | ConvertFrom-Json)
    [IO.File]::WriteAllText("$pointer.tmp", $oldPrevious)
    [IO.File]::Replace("$pointer.tmp", $pointer, $previous)
  }
  $current = Get-Content -LiteralPath $pointer -Raw | ConvertFrom-Json
  $releaseRoot = Resolve-Release $current
  $exe = Join-Path $releaseRoot 'Tillmatics.exe'
  $launched = Start-Process -FilePath $exe -WorkingDirectory $releaseRoot -WindowStyle Hidden -PassThru
  [void]$launched.Handle
  $launched.WaitForExit()
  $log = Join-Path $installRoot 'launcher.log'
  if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 262144) { Copy-Item -LiteralPath $log -Destination "$log.1" -Force; [IO.File]::WriteAllText($log, '') }
  [IO.File]::AppendAllText($log, ((Get-Date -Format o) + ' release=' + $current.release + ' exit=' + $launched.ExitCode + [Environment]::NewLine))
  if ($launched.ExitCode -ne 0) { throw "Tillmatics closed unexpectedly (code $($launched.ExitCode)). Close any other Tillmatics window, then reopen it. If it repeats, rerun the installer. Startup details: $log" }
} catch {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($_.Exception.Message, 'Tillmatics could not start', 'OK', 'Error') | Out-Null
  exit 1
}
