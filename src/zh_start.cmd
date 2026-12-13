@echo off
rem 以中文界面启动 GitHub Copilot(不显示控制台窗口)
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0zh_start.ps1"
