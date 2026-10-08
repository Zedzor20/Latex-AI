# V8 CPU profile of the Latex MAIN process during startup.
# Produces a .cpuprofile that names the exact functions burning main-thread CPU.
param([int]$Seconds = 20, [string]$Tag = "main")
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
$exe = Join-Path $repo "release\win-unpacked\Latex.exe"
$outDir = Join-Path $repo ".freebuff\evidence\cpuprof-$Tag"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
Get-ChildItem $outDir -Filter *.cpuprofile -EA SilentlyContinue | Remove-Item -Force

Get-Process -Name "Latex" -EA SilentlyContinue | Stop-Process -Force -EA SilentlyContinue
Start-Sleep -Milliseconds 900

$env:LATEX_STARTUP_TRACE = Join-Path $env:TEMP "latex-prof-$Tag.log"
$args = @(
  "--cpu-prof",
  "--cpu-prof-dir=$outDir",
  "--cpu-prof-name=$Tag.cpuprofile",
  "--cpu-prof-interval=200"
)
$p = Start-Process -FilePath $exe -ArgumentList $args -PassThru
Write-Host "[prof] pid $($p.Id) profiling for $Seconds s -> $outDir"
Start-Sleep -Seconds $Seconds
Get-Process -Name "Latex" -EA SilentlyContinue | Stop-Process -Force -EA SilentlyContinue
Start-Sleep -Seconds 2
Get-ChildItem $outDir -Filter *.cpuprofile | ForEach-Object { Write-Host "[prof] $($_.Name)  $([math]::Round($_.Length/1KB,1)) KB" }
Get-Content (Join-Path $env:TEMP "latex-prof-$Tag.log") -EA SilentlyContinue | Select-Object -First 12
