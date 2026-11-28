@echo off
cd "C:\Users\tom_w\my-app\rork-short-club-sincr-nica-community"

echo.
echo ==========================================
echo EAS Hosting Setup for Club Sincrónica
echo ==========================================
echo.

echo.
echo [Step 1] Checking EAS login status...
npx eas whoami 2>&1 || echo "Could not verify login"

echo.
echo.
echo [Step 2] Configuring EAS Hosting...
npx eas hosting:configure 2>&1

echo.
echo.
echo [Step 3] After configuration, deploy...
echo "Run: eas hosting:deploy"
echo.

pause