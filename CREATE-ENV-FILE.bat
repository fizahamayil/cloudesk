@echo off
setlocal
cd /d "%~dp0backend"
if exist ".env" (
  echo backend\.env already exists. Opening it in Notepad. Your values were NOT changed.
) else (
  copy ".env.example" ".env" >nul
  echo Created backend\.env from .env.example
)
echo.
echo In the file that opens, fill in these lines (no quotes, no spaces around the = sign):
echo   GMAIL_USER=yourname@gmail.com
echo   GMAIL_APP_PASSWORD=the 16-character Google App Password
echo   OFFICIAL_EMAIL=inbox-that-receives-contact-messages@gmail.com
echo   JWT_SECRET=any long random text   (optional - if you leave it, one is created automatically)
echo.
echo Optional - "Sign in with Google" (leave both empty to turn it off):
echo   GOOGLE_CLIENT_ID=your-id.apps.googleusercontent.com
echo   GOOGLE_CLIENT_SECRET=the client secret from Google Cloud Console
echo   PUBLIC_URL=https://your-server-address   (only if the server is behind a Dev Tunnel or proxy)
echo Save the file, then close and re-run START-CLOUDDESK.bat
notepad ".env"
