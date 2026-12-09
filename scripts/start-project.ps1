param([switch]$Desktop, [switch]$Prod)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
$nodeExecutable = if ($nodeCommand) { $nodeCommand.Source } else { $null }
if (-not $nodeExecutable) {
    $candidates = @(
        'C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe'
        "$env:ProgramFiles\nodejs\node.exe"
        "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
    )
    $runtimePackages = @(); try { $runtimePackages = Get-AppxPackage -Name '*CodexPrimaryRuntime*' -ErrorAction Stop } catch {}
    foreach ($runtimePackage in $runtimePackages) {
        $candidates += Join-Path $runtimePackage.InstallLocation 'dependencies\node\bin\node.exe'
    }
    $candidates += Get-ChildItem "$env:ProgramFiles\WindowsApps\OpenAI.CodexPrimaryRuntime*\dependencies\node\bin\node.exe" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
    $nodeExecutable = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (-not $nodeExecutable) {
    Write-Host 'Node.js was not found. Install Node.js LTS, then run this launcher again.' -ForegroundColor Red
    exit 1
}
$env:PATH = (Split-Path -Parent $nodeExecutable) + ';' + $env:PATH
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Write-Host "Starting POS ERP with $nodeExecutable"
$runArgs = @()
if ($Prod) { $runArgs += '--prod' }
if ($Desktop) { & $nodeExecutable scripts/app-run.mjs @runArgs } else { & $nodeExecutable scripts/dev-run.mjs @runArgs }
exit $LASTEXITCODE


