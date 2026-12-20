$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root ".tools"
New-Item -ItemType Directory -Path $tools -Force | Out-Null

# Freeze plan digest before acquisition/execution
$planHash = (Get-FileHash -Algorithm SHA256 (Join-Path $root "experiment\plan.md")).Hash.ToLower()
$predHash = (Get-FileHash -Algorithm SHA256 (Join-Path $root "experiment\predictions.json")).Hash.ToLower()
Set-Content -Path (Join-Path $root "experiment\plan.sha256") -Value "plan.md=$planHash`npredictions.json=$predHash" -NoNewline
Write-Host "Frozen plan SHA-256: $planHash"
Write-Host "Frozen predictions SHA-256: $predHash"

$versions = @("7.18.0", "7.19.0", "7.23.0")
$records = @()

foreach ($v in $versions) {
  $baseUrl = "https://repo1.maven.org/maven2/org/openapitools/openapi-generator-cli/$v/openapi-generator-cli-$v.jar"
  $jarPath = Join-Path $tools "openapi-generator-cli-$v.jar"
  if (-not (Test-Path $jarPath)) {
    Write-Host "Downloading openapi-generator-cli-$v.jar from Maven Central..."
    curl.exe -fsSL -o $jarPath $baseUrl
  }
  $upstreamSha1 = (curl.exe -fsSL "$baseUrl.sha1").Trim().Split(" ")[0].ToLower()
  $localSha1 = (Get-FileHash -Algorithm SHA1 $jarPath).Hash.ToLower()
  if ($localSha1 -ne $upstreamSha1) {
    throw "SHA-1 mismatch for openapi-generator-cli-$v.jar: expected $upstreamSha1 got $localSha1"
  }
  $localSha256 = (Get-FileHash -Algorithm SHA256 $jarPath).Hash.ToLower()
  Write-Host "[VERIFIED] openapi-generator-cli-$v.jar sha1=$localSha1 sha256=$localSha256"
  $records += [ordered]@{
    artifact = "org.openapitools:openapi-generator-cli:$v"
    source = $baseUrl
    upstreamSha1 = $upstreamSha1
    localSha1 = $localSha1
    localSha256 = $localSha256
    verified = $true
  }
}

# Download and verify oasdiff v1.46.0 Windows amd64 binary
$oasExpectedSha256 = "972b2ebd524e16100839f1e476f4844df4fa2e3ed88ccbabc3e5406eb48a5474"
$oasUrl = "https://github.com/oasdiff/oasdiff/releases/download/v1.46.0/oasdiff_1.46.0_windows_amd64.tar.gz"
$oasTar = Join-Path $tools "oasdiff_1.46.0_windows_amd64.tar.gz"
$oasDir = Join-Path $tools "oasdiff-1.46.0"
if (-not (Test-Path $oasTar)) {
  Write-Host "Downloading oasdiff v1.46.0 from GitHub Releases..."
  curl.exe -fsSL -o $oasTar $oasUrl
}
$oasLocalSha256 = (Get-FileHash -Algorithm SHA256 $oasTar).Hash.ToLower()
if ($oasLocalSha256 -ne $oasExpectedSha256) {
  throw "SHA-256 mismatch for oasdiff tarball: expected $oasExpectedSha256 got $oasLocalSha256"
}
New-Item -ItemType Directory -Path $oasDir -Force | Out-Null
tar.exe -xzf $oasTar -C $oasDir
$oasExeSha256 = (Get-FileHash -Algorithm SHA256 (Join-Path $oasDir "oasdiff.exe")).Hash.ToLower()
Write-Host "[VERIFIED] oasdiff v1.46.0 archive sha256=$oasLocalSha256 exe sha256=$oasExeSha256"
$records += [ordered]@{
  artifact = "oasdiff:v1.46.0:windows-amd64"
  source = $oasUrl
  upstreamSha256 = $oasExpectedSha256
  localArchiveSha256 = $oasLocalSha256
  localExeSha256 = $oasExeSha256
  verified = $true
}

$records | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $root "evidence\acquired-artifacts.json") -Encoding UTF8
Write-Host "Saved evidence\acquired-artifacts.json"
