# Startup profiler for Latex.
#
# Measures the REAL launch: total CPU time consumed by the whole Electron
# process tree (main + renderer + gpu + utility), peak working set, and the
# main-process startup timeline written by startupTrace.ts.
#
# Usage:
#   powershell -NoProfile -File profile-startup.ps1 [-NoSplash] [-Seconds 25] [-Tag baseline]
param(
  [switch]$NoSplash,
  [int]$Seconds = 25,
  [string]$Tag = "run",
  # Override the app to profile (defaults to the main packaged build).
  [string]$Exe = ""
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
if (-not $Exe) { $Exe = Join-Path $repo "release\win-unpacked\Latex.exe" }
if (-not (Test-Path $exe)) { throw "Packaged app not found at $exe" }

$stamp = Get-Date -Format "HHmmss"
$traceFile = Join-Path $env:TEMP "latex-startup-$Tag-$stamp.log"
if (Test-Path $traceFile) { Remove-Item $traceFile -Force }
$logFile = Join-Path $repo ".freebuff\evidence\profile-$Tag-$stamp.csv"

# --- clean slate: never profile on top of a previous instance -----------------
Get-Process -Name "Latex","Latex E2E" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800

$env:LATEX_STARTUP_TRACE = $traceFile
if ($NoSplash) { $env:LATEX_NO_SPLASH = "1" } else { Remove-Item Env:\LATEX_NO_SPLASH -ErrorAction SilentlyContinue }

Write-Host "[profile] launching $exe (splash=$(-not $NoSplash))"
$launchT0 = Get-Date
$proc = Start-Process -FilePath $exe -PassThru
$rootPid = $proc.Id

# --- sample the whole process tree -------------------------------------------
$samples = @()
$deadline = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $deadline) {
  $procs = Get-CimInstance Win32_Process -Filter "Name LIKE 'Latex%'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*win-unpacked*" -or $_.ProcessId -eq $rootPid }
  $cpu = 0.0; $ws = 0.0; $count = 0
  foreach ($p in $procs) {
    $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
    if ($gp) { $cpu += $gp.CPU; $ws += $gp.WorkingSet64 / 1MB; $count++ }
  }
  $samples += [pscustomobject]@{
    t_ms = [int]((Get-Date) - $launchT0).TotalMilliseconds
    cpu_s = [math]::Round($cpu, 3)
    ws_mb = [math]::Round($ws, 1)
    procs = $count
  }
  Start-Sleep -Milliseconds 250
}

$samples | Export-Csv -Path $logFile -NoTypeInformation

$final = $samples[-1]
# CPU consumed in the first 5 seconds is the "startup cost" that the user feels.
$at5 = $samples | Where-Object { $_.t_ms -le 5000 } | Select-Object -Last 1
$at10 = $samples | Where-Object { $_.t_ms -le 10000 } | Select-Object -Last 1
Write-Host ("[profile] tag={0} splash={1}" -f $Tag, (-not $NoSplash))
Write-Host ("[profile] CPU total at  5s: {0}s   at 10s: {1}s   at {2}s: {3}s" -f `
  $(if ($at5) { $at5.cpu_s } else { "n/a" }), `
  $(if ($at10) { $at10.cpu_s } else { "n/a" }), `
  $Seconds, $final.cpu_s)
Write-Host ("[profile] peak working set: {0} MB" -f (($samples | Measure-Object -Property ws_mb -Maximum).Maximum))
Write-Host "[profile] samples: $logFile"

# --- the real startup timeline ------------------------------------------------
if (Test-Path $traceFile) {
  Copy-Item $traceFile (Join-Path $repo ".freebuff\evidence\trace-$Tag-$stamp.log") -Force
  Write-Host "[profile] --- startup timeline ---"
  Get-Content $traceFile | Where-Object { $_ -notmatch "^\-\- timeline" } | ForEach-Object { Write-Host $_ }
  Write-Host "[profile] trace copied to .freebuff\evidence\trace-$Tag-$stamp.log"
} else {
  Write-Host "[profile] WARNING: no startup trace was written"
}

# --- leave the app running for interaction, but remember the PID -------------
Write-Host "[profile] app left running: pid $rootPid"
