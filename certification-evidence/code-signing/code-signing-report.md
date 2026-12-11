# Code-signing verification report

Checked on 2026-12-11 with PowerShell `Get-AuthenticodeSignature` (Windows 10 Pro 19045) on this computer.

| File | SHA-256 | Authenticode status | Signer |
|---|---|---|---|
| CloudDesk-Setup-2.5.0.exe (production download) | 41e5730f4111e3676249c667036e852067965486f2ebb88ab6be7a125918c997 | **NotSigned** | – |
| CloudDesk-Setup-2.2.0.exe (previous release) | 54665abe1ac16d8bbfa84be4ee5420282f7319dc8e3315f52b5ba57ac410bef7 | **NotSigned** | – |
| CloudDesk-2.5.0.msix (local test package, not distributed) | fab96f73b4068dbbc119071f329bbf474377303477fcc2f5d386d636a3c5f0a9 | Valid on this PC only | CN=CloudDesk Test (self-signed **test** certificate, trusted only on the build PC) |

## Result

- **The production installer is not digitally signed.** Windows SmartScreen shows "Windows protected your PC /
  Unknown publisher" for it. There is no certificate issuer, publisher identity or validity period to report yet.
- The MSIX above is signed with a self-signed **test** certificate, used only to install and test the package on the
  build computer. It is not a production signature and is never distributed or presented as one.

## How the production signatures will be obtained

| Channel | Signature | Status |
|---|---|---|
| Microsoft Store (MSIX) | Microsoft re-signs the package after Store certification (publisher = your Partner Center identity). Free. | Pending: needs your Store developer account and identity verification |
| Direct download (EXE) | A publicly trusted OV code-signing certificate (paid; key on a hardware token or cloud HSM), or Azure Artifact Signing (paid; not available to individuals in Pakistan per Microsoft Q&A, Mar 2026) | Pending: needs your decision and payment. See CERTIFICATIONS.md |

When a production signature exists, rerun the check and record here: issuer, subject (publisher), serial number,
validity (not before / not after), timestamp authority, and the `signtool verify /pa /v` output.

```powershell
Get-AuthenticodeSignature .\CloudDesk-Setup-<version>.exe | Format-List *
& "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe" verify /pa /v .\CloudDesk-Setup-<version>.exe
```
