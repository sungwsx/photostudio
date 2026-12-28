# PhotoStudio Windows 冒烟测试（在 Windows 本机运行）
#
# 用法（PowerShell，在仓库根目录）：
#   powershell -ExecutionPolicy Bypass -File scripts\windows-smoke.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\windows-smoke.ps1 -Full
#
# 前置：Node.js 24+；首次运行会执行 npm ci（下载 Electron，约 250 MB）。
# -Quick：只跑语法检查 + 纯 Node 单测（不下载 Electron，约 1 分钟）。
# 默认：语法 + 单测 + in-app selftest + MCP stdio/HTTP + batch CLI（约 5–10 分钟）。
# -Full：再加 6 套 UI E2E（约 15–25 分钟）。
param(
  [switch]$Quick,
  [switch]$Full
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'app'
$failed = 0

function Step([string]$Name, [scriptblock]$Body) {
  Write-Host ""
  Write-Host "== $Name" -ForegroundColor Cyan
  & $Body
  if ($LASTEXITCODE -ne 0) {
    Write-Host "FAILED: $Name (exit $LASTEXITCODE)" -ForegroundColor Red
    $script:failed++
  } else {
    Write-Host "PASS: $Name" -ForegroundColor Green
  }
}

Push-Location $app
if (-not (Test-Path (Join-Path $app 'node_modules\electron'))) {
  if ($Quick) { Step 'npm ci --ignore-scripts' { npm ci --ignore-scripts } }
  else { Step 'npm ci' { npm ci } }
}
Step 'npm run build (syntax)' { npm run build }
Pop-Location

$unit = @('test-platform', 'test-p1', 'test-interop', 'test-mcp-p2', 'test-mcp-http', 'test-psd',
          'test-best-photo', 'test-filters', 'test-updater', 'test-tutorials', 'test-ai-reasoning')
foreach ($t in $unit) {
  $file = Join-Path $root "tests\$t.mjs"
  if (Test-Path $file) { Step $t { node $file } }
}

if ($Quick) {
  if ($failed -gt 0) { exit 1 }
  Write-Host ""
  Write-Host "Windows quick smoke OK." -ForegroundColor Green
  exit 0
}

Step 'Electron selftest' { Push-Location $app; npm run test:selftest; Pop-Location }

$mcp = @('e2e_mcp', 'e2e_mcp_v11', 'e2e_mcp_http', 'e2e_batch_cli')
foreach ($t in $mcp) {
  $file = Join-Path $root "tests\$t.mjs"
  if (Test-Path $file) { Step $t { node $file } }
}

if ($Full) {
  $ui = @('e2e_ui_v11', 'e2e_ui_modes', 'e2e_filters', 'e2e_best_photo',
          'e2e_ui_workspace_tutorials', 'e2e_ui_updater')
  foreach ($t in $ui) {
    $file = Join-Path $root "tests\$t.mjs"
    if (Test-Path $file) { Step $t { node $file } }
  }
}

Write-Host ""
if ($failed -gt 0) {
  Write-Host "Windows smoke: $failed step(s) failed. Results JSON: tests\out\*-results.json" -ForegroundColor Red
  exit 1
}
Write-Host "Windows smoke OK. Results JSON: tests\out\*-results.json" -ForegroundColor Green
exit 0
