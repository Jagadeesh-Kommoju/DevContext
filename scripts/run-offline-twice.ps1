$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$javaExe = (where.exe java | Select-Object -First 1).Trim()
$env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent $javaExe)
$gradle = "C:\Users\jagad\.gradle\wrapper\dists\gradle-8.12-all\ejduaidbjup3bmmkhw3rie4zb\gradle-8.12\bin\gradle.bat"

Push-Location (Join-Path $root "harness")
try {
  Write-Host "=== Offline Run 1 (clean rerun) ==="
  & $gradle cleanTest test --offline --no-daemon -PdevctxOut="..\evidence\raw-observations-offline-1.json"
  if ($LASTEXITCODE -ne 0) { throw "Offline run 1 failed ($LASTEXITCODE)" }

  Write-Host "=== Offline Run 2 (clean rerun) ==="
  & $gradle cleanTest test --offline --no-daemon -PdevctxOut="..\evidence\raw-observations-offline-2.json"
  if ($LASTEXITCODE -ne 0) { throw "Offline run 2 failed ($LASTEXITCODE)" }
} finally {
  Pop-Location
}
Write-Host "[OK] Both fresh offline runs succeeded."
