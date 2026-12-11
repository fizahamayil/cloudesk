# Builds CloudDesk-<version>.msix for the Microsoft Store from an electron-builder "dir" build.
#
#   1. npx electron-builder --win dir --x64 --publish never -c.directories.output=release/msix-build
#   2. powershell -File store\build-msix.ps1 -IdentityName <from Partner Center> -Publisher "CN=<from Partner Center>" -PublisherDisplayName "<from Partner Center>"
#
# The Store signs the package itself after certification, so the upload needs no certificate.
# -TestCertThumbprint signs a copy for local install tests only (self-signed, never for distribution).
param(
  [string]$IdentityName = "CloudDesk.CloudDesk.Test",
  [string]$Publisher = "CN=CloudDesk Test",
  [string]$PublisherDisplayName = "CloudDesk",
  [string]$AppDir = "$PSScriptRoot\..\release\msix-build\win-unpacked",
  [string]$OutDir = "$PSScriptRoot\..\release\msix",
  [string]$TestCertThumbprint = "",
  [string]$Version = ""                               # default: package.json version + ".0"
)
$ErrorActionPreference = "Stop"
# absolute paths: .NET (System.Drawing) resolves relative paths against the process folder, not PowerShell's location
if (-not [IO.Path]::IsPathRooted($AppDir)) { $AppDir = Join-Path (Get-Location).Path $AppDir }
if (-not [IO.Path]::IsPathRooted($OutDir)) { $OutDir = Join-Path (Get-Location).Path $OutDir }
$kit = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" | Sort-Object FullName | Select-Object -Last 1
if (-not $kit) { throw "Windows 10/11 SDK (makeappx.exe) not found" }
$makeappx = $kit.FullName; $signtool = Join-Path $kit.DirectoryName "signtool.exe"

$pkg = Get-Content "$PSScriptRoot\..\package.json" -Raw | ConvertFrom-Json
if (-not $Version) { $Version = "$($pkg.version).0" }   # the Store needs four parts, and the last must be 0
$version = $Version
if (-not (Test-Path "$AppDir\CloudDesk.exe")) { throw "Build the app first: $AppDir\CloudDesk.exe is missing" }

$stage = Join-Path $OutDir "layout"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null
Copy-Item "$AppDir\*" $stage -Recurse

# Tile and Store logos from build/icon.png (centred on a transparent canvas).
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile((Resolve-Path "$PSScriptRoot\..\build\icon.png"))
New-Item -ItemType Directory -Force "$stage\assets" | Out-Null
function Save-Logo($name, $w, $h, $scale) {
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::Transparent)
  $s = [int]([Math]::Min($w, $h) * $scale)
  $g.DrawImage($src, [int](($w - $s) / 2), [int](($h - $s) / 2), $s, $s)
  $bmp.Save("$stage\assets\$name", [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
}
Save-Logo "StoreLogo.png" 50 50 1.0
Save-Logo "Square44x44Logo.png" 44 44 1.0
Save-Logo "Square44x44Logo.targetsize-44_altform-unplated.png" 44 44 1.0
Save-Logo "Square150x150Logo.png" 150 150 0.66
Save-Logo "Wide310x150Logo.png" 310 150 0.66
$src.Dispose()

$xml = Get-Content "$PSScriptRoot\AppxManifest.template.xml" -Raw
$xml = $xml.Replace("{{IdentityName}}", $IdentityName).Replace("{{Publisher}}", [Security.SecurityElement]::Escape($Publisher))
$xml = $xml.Replace("{{PublisherDisplayName}}", [Security.SecurityElement]::Escape($PublisherDisplayName)).Replace("{{Version}}", $version)
[IO.File]::WriteAllText("$stage\AppxManifest.xml", $xml, (New-Object Text.UTF8Encoding $false))

$out = Join-Path $OutDir "CloudDesk-$($pkg.version).msix"
if (Test-Path $out) { Remove-Item $out -Force }
& $makeappx pack /o /d $stage /p $out | Select-Object -Last 2
if ($LASTEXITCODE) { throw "makeappx failed" }
if ($TestCertThumbprint) {
  & $signtool sign /fd SHA256 /sha1 $TestCertThumbprint /s My $out | Select-Object -Last 1
  if ($LASTEXITCODE) { throw "signtool failed" }
}
Get-Item $out | Select-Object FullName, Length
