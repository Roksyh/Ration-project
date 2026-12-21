@echo off
setlocal
call "%~dp0day.cmd" --week --max-repeat 3 --variety %*
if "%~1"=="" pause
