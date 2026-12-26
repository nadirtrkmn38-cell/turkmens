@echo off
rem Supurge Pilotu'nu baslatir. Uygun Python'u bulup baslat.py'yi calistirir, Python yoksa kurmayi onerir.
rem Bu dosyada bilerek Turkce harf yok: cmd.exe'nin kod sayfasina gore bozulabiliyor.
setlocal
title Supurge Pilotu
cd /d "%~dp0"

call :bul
if defined PY goto calistir

echo.
echo   Supurge Pilotu icin Python gerekiyor ama bu bilgisayarda bulunamadi.
echo.
set "YANIT="
set /p "YANIT=Simdi kurulsun mu? [E/H] "
if /i not "%YANIT:~0,1%"=="E" goto elle
winget install --id Python.Python.3.13 --exact --source winget --scope user --accept-package-agreements --accept-source-agreements
call :bul
if defined PY goto calistir

:elle
echo.
echo   Python'u https://www.python.org/downloads/ adresinden kur, sonra bu dosyayi yeniden ac.
start "" "https://www.python.org/downloads/"
echo.
pause
exit /b 1

:calistir
%PY% baslat.py %*
if errorlevel 1 pause
exit /b

:bul
set "PY="
call :dene py -3
call :dene python
for %%V in (314 313 312 311 315) do call :dene "%LocalAppData%\Programs\Python\Python%%V\python.exe"
for %%V in (314 313 312 311 315) do call :dene "%LocalAppData%\Programs\Python\Python%%V-arm64\python.exe"
for %%V in (314 313 312 311 315) do call :dene "%ProgramFiles%\Python%%V\python.exe"
exit /b

:dene
if defined PY exit /b
%* -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>nul
if not errorlevel 1 set "PY=%*"
exit /b
