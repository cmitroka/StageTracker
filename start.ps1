<#
.SYNOPSIS
  Starts the StageTracker API (http://localhost:5080) and web client (http://localhost:5173).
  Press Ctrl+C to stop both.
#>
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

$api = Start-Process -FilePath 'dotnet' `
  -ArgumentList 'run --project server/StageTracker.Api --no-launch-profile --urls http://localhost:5080' `
  -WorkingDirectory $root `
  -PassThru -NoNewWindow

try {
  Push-Location (Join-Path $root 'web')
  if (-not (Test-Path 'node_modules')) {
    npm install
  }
  npm run dev
} finally {
  Pop-Location -ErrorAction SilentlyContinue
  if ($api -and -not $api.HasExited) {
    taskkill /PID $api.Id /T /F 2>$null | Out-Null
  }
}
