$log = "C:\Users\user\Documents\My Own Codex AI\.freebuff\preview.log"
$logErr = "C:\Users\user\Documents\My Own Codex AI\.freebuff\preview.log.err"
$p = Start-Process -FilePath "npm.cmd" -ArgumentList "run","dev" -WorkingDirectory "C:\Users\user\Documents\My Own Codex AI" -RedirectStandardOutput $log -RedirectStandardError $logErr -WindowStyle Hidden -PassThru
Write-Host $p.Id
