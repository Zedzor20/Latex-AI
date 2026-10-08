@echo off
REM Installs Git for Windows (provides bash.exe, required by the Codebuff
REM terminal tool on this machine). Output goes to a .txt because the read
REM tool blocks .log files.
set OUT=%~dp0install-git.txt
if exist "%OUT%" del "%OUT%"
echo === winget list Git.Git BEFORE === >> "%OUT%"
winget list --id Git.Git --exact >> "%OUT%" 2>&1
echo === winget install (forced) === >> "%OUT%"
winget install --id Git.Git --exact --source winget --silent --force --accept-package-agreements --accept-source-agreements >> "%OUT%" 2>&1
echo WINGET_EXIT=%ERRORLEVEL% >> "%OUT%"
echo === bash.exe locations === >> "%OUT%"
if exist "C:\Program Files\Git\bin\bash.exe" (echo FOUND %ProgramFiles%\Git\bin\bash.exe >> "%OUT%") else (echo MISSING ProgramFiles Git >> "%OUT%")
if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" (echo FOUND LOCALAPPDATA Programs Git >> "%OUT%") else (echo MISSING LocalAppData Git >> "%OUT%")
echo === winget list Git.Git AFTER === >> "%OUT%"
winget list --id Git.Git --exact >> "%OUT%" 2>&1
echo === done === >> "%OUT%"
