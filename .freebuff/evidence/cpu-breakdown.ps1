# Per-process CPU breakdown for Latex startup.
#
# Attributes CPU to the process that actually burned it, so "startup is heavy"
# becomes "the renderer burned 4.1s / the main process burned 1.2s".
#
# Usage: powershell -NoProfile -File cpu-breakdown.ps1 [-NoSplash] [-Seconds 20] [-Tag baseline]
param(
  [switch]$NoSplash,
  [int]$Seconds = 20,
  [string]$Tag = "run"
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
$exe = Join-Path $repo "release\win-unpacked\Latex.exe"

Get-Process -Name "Latex" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800

$env:LATEX_STARTUP_TRACE = Join-Path $env:TEMP "latex-breakdown-$Tag.log"
if ($NoSplash) { $env:LATEX_NO_SPLASH = "1" } else { Remove-Item Env:\LATEX_NO_SPLASH -ErrorAction SilentlyContinue }

$t0 = Get-Date
Start-Process -FilePath $exe | Out-Null

# First sighting of each pid = when it spawned. CPU is read at the end, so this
# measures startup cost, not the whole session.
$seen = @{}
$deadline = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $deadline) {
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='Latex.exe'" -ErrorAction SilentlyContinue)) {
    if (-not $seen.ContainsKey($p.ProcessId)) {
      # Electron's process type is in the command line: --type=renderer|gpu-process|utility
      $type = "main"
      if ($p.CommandLine -match "--type=([a-z\-]+)") { $type = $Matches[1] }
      $seen[$p.ProcessId] = [pscustomobject]@{
        pid = $p.ProcessId
        type = $type
        spawned_ms = [int]((Get-Date) - $t0).TotalMilliseconds
      }
    }
  }
  Start-Sleep -Milliseconds 200
}

Write-Host "[cpu] tag=$Tag splash=$(-not $NoSplash) window=${Seconds}s"
$rows = @()
foreach ($k in $seen.Keys) {
  $gp = Get-Process -Id $k -ErrorAction SilentlyContinue
  if ($gp) {
    $rows += [pscustomobject]@{ type = $seen[$k].type; pid = $k; spawned_ms = $seen[$k].spawned_ms; cpu_s = [math]::Round($gp.CPU, 2); ws_mb = [math]::Round($gp.WorkingSet64 / 1MB, 0) }
  }
}
$rows | Sort-Object cpu_s -Descending | Format-Table -AutoSize | Out-String -Width 200 | Write-Host

$byType = $rows | Group-Object type | ForEach-Object {
  [pscustomobject]@{ type = $_.Name; cpu_s = [math]::Round(($_.Group | Measure-Object cpu_s -Sum).Sum, 2); ws_mb = [math]::Round(($_.Group | Measure-Object ws_mb -Sum).Sum, 0) }
} | Sort-Object cpu_s -Descending
Write-Host "[cpu] --- CPU by process role ---"
$byType | Format-Table -AutoSize | Out-String -Width 200 | Write-Host
Write-Host ("[cpu] TOTAL CPU {0}s over {1}s wall" -f [math]::Round(($rows | Measure-Object cpu_s -Sum).Sum, 2), $Seconds)
$rows | Sort-Object cpu_s -Descending | Export-Csv -Path (Join-Path $repo ".freebuff\evidence\cpu-$Tag.csv") -NoTypeInformation
