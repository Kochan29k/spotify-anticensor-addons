@echo off
setlocal
cd /d "%~dp0"
if not "%~1"=="" if /i not "%~1"=="--check" exit /b 1
set "NODE_BIN="
for %%N in (node.exe) do set "NODE_BIN=%%~$PATH:N"
if not defined NODE_BIN for /d %%D in ("%ProgramFiles%\WindowsApps\OpenAI.CodexPrimaryRuntime.*__3k8sg7r9htsxt") do (
  if exist "%%D\dependencies\node\bin\node.exe" set "NODE_BIN=%%D\dependencies\node\bin\node.exe"
)
if not defined NODE_BIN (
  echo Node.js 22+ is required.
  if /i not "%~1"=="--check" pause
  exit /b 1
)
if /i "%~1"=="--check" (
  "%NODE_BIN%" --check tools\scanner\review.cjs
  exit /b
)
"%NODE_BIN%" tools\scanner\review.cjs --open
if errorlevel 1 pause
