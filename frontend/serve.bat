@echo off
cd /d "%~dp0"
echo Frontend: http://127.0.0.1:8080/
python -m http.server 8080
