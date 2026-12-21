@echo off
setlocal
choice /C 1234567 /M "Day"
set "day=%errorlevel%"
choice /C 123 /M "1 breakfast, 2 lunch, 3 dinner"
set "meal=breakfast"
if errorlevel 2 set "meal=lunch"
if errorlevel 3 set "meal=dinner"
call "%~dp0week.cmd" --swap %day% %meal% --interactive
pause
