@echo off
cd /d "%~dp0"
python tools\review.py
if errorlevel 1 goto failed
python tools\pilot_room.py --sync
if errorlevel 1 goto failed
exit /b
:failed
echo Could not open the room. Read the message above.
pause
