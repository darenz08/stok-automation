@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo   HOME DIGITAL — Portal Klaim Produk Digital (Local Launcher)
echo ============================================================
echo.

if not exist ".env" (
  echo [ERROR] File .env tidak ditemukan. Salin .env.example menjadi .env terlebih dahulu.
  pause
  exit /b 1
)

echo [1/3] Sinkronisasi .env ke workspace...
fc /b ".env" "packages\database\.env" >nul 2>&1 || copy /Y ".env" "packages\database\.env" >nul
fc /b ".env" "apps\web\.env" >nul 2>&1 || copy /Y ".env" "apps\web\.env" >nul

echo [2/3] Menjalankan PostgreSQL 16 (container terisolasi hd_claim_postgres)...
docker compose up -d --wait postgres
if errorlevel 1 (
  echo [ERROR] Gagal menjalankan Docker PostgreSQL. Pastikan Docker Desktop sedang berjalan.
  pause
  exit /b 1
)

echo [3/3] Membuka layanan web lokal...
start "HOME DIGITAL - Web" cmd /c "npm run dev:web || pause"
echo.
echo ============================================================
echo   Alamat portal lokal
echo   - Website Customer : http://localhost:3100
echo   - Dashboard Admin  : http://localhost:3100/admin
echo ============================================================
echo.
pause
