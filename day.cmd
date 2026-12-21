@echo off
setlocal
cd /d "%~dp0"
set "PYTHONPATH=%CD%\.lib"
set "PY=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
if not exist "%PY%" set "PY=python"
if exist ".venv\Scripts\python.exe" set "PY=%CD%\.venv\Scripts\python.exe"
"%PY%" -B -m backend.day_cli %*
if "%~1"=="" pause
