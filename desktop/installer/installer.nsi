; CloudDesk desktop app installer (NSIS). Per user: no administrator rights needed. Built by build-windows.sh.
Unicode true
!include "MUI2.nsh"
!define APP "CloudDesk"
!define VERSION "2.2.0"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CloudDesk"

Name "${APP}"
Caption "${APP} Setup"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\CloudDesk"
InstallDirRegKey HKCU "Software\CloudDesk" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "CloudDesk - meetings, Chrome Access and Desktop Access"

VIProductVersion "2.2.0.0"
VIAddVersionKey "ProductName" "CloudDesk"
VIAddVersionKey "FileDescription" "CloudDesk Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "CloudDesk"
VIAddVersionKey "LegalCopyright" "Copyright (C) 2026 CloudDesk"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Welcome to CloudDesk"
!define MUI_WELCOMEPAGE_TEXT "CloudDesk for Windows: video meetings and Desktop Access (share your whole screen, mouse and keyboard after you allow it).$\r$\n$\r$\nChrome Access keeps working in Google Chrome with the CloudDesk extension.$\r$\n$\r$\nNothing else is installed: no Node.js, no agent.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_RUN "$INSTDIR\CloudDesk.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Start CloudDesk now"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Closes CloudDesk.exe politely, waits until Windows says it has really exited (up to 10 s),
; and only then force-stops it. Copying files over a running .exe fails, so this must finish first.
!macro StopCloudDesk ID
  nsExec::Exec 'taskkill /IM CloudDesk.exe'
  Pop $R1
  StrCpy $R0 0
  check_${ID}:
  nsExec::Exec 'cmd /c tasklist /FI "IMAGENAME eq CloudDesk.exe" | find /I "CloudDesk.exe" >NUL'
  Pop $R1
  StrCmp $R1 "0" 0 closed_${ID}
  IntOp $R0 $R0 + 1
  IntCmp $R0 20 0 force_${ID} force_${ID}
  Sleep 500
  Goto check_${ID}
  force_${ID}:
  nsExec::Exec 'taskkill /IM CloudDesk.exe /F'
  Sleep 1000
  closed_${ID}:
!macroend

Function RememberDownloadServer
  ClearErrors
  FileOpen $0 "$EXEPATH:Zone.Identifier" r
  IfErrors rds_done
  rds_loop:
    ClearErrors
    FileRead $0 $1
    IfErrors rds_close
    StrCpy $2 $1 8
    StrCmp $2 "HostUrl=" rds_found
    Goto rds_loop
  rds_found:
    StrCpy $3 $1 "" 8
    StrCpy $4 $3 4
    StrCmp $4 "http" 0 rds_close
    FileOpen $5 "$INSTDIR\download-server.txt" w
    IfErrors rds_close
    FileWrite $5 $3
    FileClose $5
  rds_close:
    FileClose $0
  rds_done:
FunctionEnd

Section "CloudDesk" SecMain
  SectionIn RO
  !insertmacro StopCloudDesk "install"

  ; Remove the old "CloudX" install (if present) so there are no duplicate programs or shortcuts.
  nsExec::Exec 'taskkill /IM CloudX.exe /F'
  Delete "$DESKTOP\CloudX.lnk"
  RMDir /r "$SMPROGRAMS\CloudX"
  RMDir /r "$LOCALAPPDATA\Programs\CloudX"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CloudX"

  ; Remove the previous version's program files before copying the new ones (no leftovers).
  RMDir /r "$INSTDIR\resources"

  SetOutPath "$INSTDIR"
  File /r "${SRCDIR}\*.*"
  File "icon.ico"
  WriteUninstaller "$INSTDIR\Uninstall CloudDesk.exe"
  ; Remember the website this installer was downloaded from (Windows' download note "Zone.Identifier" -> HostUrl),
  ; so CloudDesk connects to that server by itself - nobody has to type the address.
  Call RememberDownloadServer
  CreateShortCut "$DESKTOP\CloudDesk.lnk" "$INSTDIR\CloudDesk.exe" "" "$INSTDIR\icon.ico" 0 SW_SHOWNORMAL "" "CloudDesk - meetings, Chrome Access and Desktop Access"
  CreateDirectory "$SMPROGRAMS\CloudDesk"
  CreateShortCut "$SMPROGRAMS\CloudDesk\CloudDesk.lnk" "$INSTDIR\CloudDesk.exe" "" "$INSTDIR\icon.ico" 0
  CreateShortCut "$SMPROGRAMS\CloudDesk\Uninstall CloudDesk.lnk" "$INSTDIR\Uninstall CloudDesk.exe" "" "$INSTDIR\icon.ico" 0
  WriteRegStr HKCU "Software\CloudDesk" "InstallDir" "$INSTDIR"
  ; clouddesk:// links ("Accept in the CloudDesk app" in Chrome) open this app; a running CloudDesk is reused
  WriteRegStr HKCU "Software\Classes\clouddesk" "" "URL:CloudDesk"
  WriteRegStr HKCU "Software\Classes\clouddesk" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\clouddesk\DefaultIcon" "" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Classes\clouddesk\shell\open\command" "" '"$INSTDIR\CloudDesk.exe" "%1"'
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "CloudDesk"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "CloudDesk"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall CloudDesk.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" 300000
SectionEnd

Section "Uninstall"
  !insertmacro StopCloudDesk "uninstall"
  Delete "$DESKTOP\CloudDesk.lnk"
  RMDir /r "$SMPROGRAMS\CloudDesk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\CloudDesk"
  DeleteRegKey HKCU "Software\Classes\clouddesk"
SectionEnd
