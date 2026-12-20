$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root ".tools"
$genRoot = Join-Path $root "generated"
New-Item -ItemType Directory -Path $genRoot -Force | Out-Null

$levelASpec = Join-Path $root "experiment\specs\level-a-channel-enum.yaml"
$levelBSpec = Join-Path $root "experiment\specs\level-b-baseline.yaml"

$levelASha = (Get-FileHash -Algorithm SHA256 $levelASpec).Hash.ToLower()
$levelBSha = (Get-FileHash -Algorithm SHA256 $levelBSpec).Hash.ToLower()

$records = @()
$versions = @("7.18.0", "7.19.0", "7.23.0")

foreach ($v in $versions) {
  $jar = Join-Path $tools "openapi-generator-cli-$v.jar"
  if (-not (Test-Path $jar)) {
    throw "Missing jar: $jar. Run scripts/acquire-tools.ps1 first."
  }

  $jobs = @(
    @{ level = "A"; spec = $levelASpec; specSha = $levelASha; pkg = "org.devctx.v3.levela.v$($v -replace '\.','_')"; out = Join-Path $genRoot "level-a-$v" },
    @{ level = "B"; spec = $levelBSpec; specSha = $levelBSha; pkg = "org.devctx.v3.levelb.v$($v -replace '\.','_')"; out = Join-Path $genRoot "level-b-$v" }
  )

  foreach ($job in $jobs) {
    if (Test-Path $job.out) {
      Remove-Item -Recurse -Force $job.out
    }
    $argsList = @(
      "-jar", $jar,
      "generate",
      "-g", "kotlin",
      "-i", $job.spec,
      "-o", $job.out,
      "--additional-properties=library=jvm-spring-webclient,serializationLibrary=jackson,packageName=$($job.pkg),modelPackage=$($job.pkg).models,apiPackage=$($job.pkg).apis"
    )
    Write-Host "Generating Level $($job.level) with openapi-generator $v..."
    & java @argsList
    if ($LASTEXITCODE -ne 0) {
      throw "openapi-generator $v failed on Level $($job.level) with exit code $LASTEXITCODE"
    }

    $modelFiles = Get-ChildItem -Path $job.out -Recurse -Filter "*.kt" | Sort-Object FullName | ForEach-Object {
      $rel = $_.FullName.Substring($job.out.Length + 1).Replace('\', '/')
      [ordered]@{
        relPath = $rel
        sha256 = (Get-FileHash -Algorithm SHA256 $_.FullName).Hash.ToLower()
      }
    }

    $records += [ordered]@{
      level = $job.level
      generatorVersion = $v
      inputSpec = [System.IO.Path]::GetFileName($job.spec)
      inputSha256 = $job.specSha
      cliArgs = @("generate", "-g", "kotlin", "-i", [System.IO.Path]::GetFileName($job.spec), "-o", "generated/level-$($job.level.ToLower())-$v", "--additional-properties=library=jvm-spring-webclient,serializationLibrary=jackson,packageName=$($job.pkg),modelPackage=$($job.pkg).models,apiPackage=$($job.pkg).apis")
      generatedKotlinFiles = @($modelFiles)
    }
  }
}

$records | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $root "evidence\generation-manifest.json") -Encoding UTF8
Write-Host "Saved evidence\generation-manifest.json"
