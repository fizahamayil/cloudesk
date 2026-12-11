# Windows App Certification Kit (WACK) – pre-submission check

- **Overall result: PASS** (`OVERALL_RESULT="PASS"` in the report). 24 tests: 23 passed, 1 optional test reported
  a failure (details below).
- Tool: Windows App Certification Kit 10.0.26100.9457 (Windows SDK), command line:
  `appcert.exe test -appxpackagepath CloudDesk-2.5.0.msix -reportoutputpath wack-report.xml`, run as administrator
  on 2026-12-11 11:38–11:52 (local time), Windows 10 Pro 19045.
- Package tested: `CloudDesk-2.5.0.msix` (SHA-256 fab96f73b4068dbbc119071f329bbf474377303477fcc2f5d386d636a3c5f0a9),
  app type Centennial (desktop app in MSIX), x64, identity `CloudDesk.CloudDesk.Test` / `CN=CloudDesk Test`.
  **This is the local test package, signed with a test certificate. It is a pre-check, not a Microsoft Store
  certification.** The real package gets the Partner Center identity and Microsoft's signature after certification.
- Genuine report: `wack-report-2026-12-11.xml` (unmodified output of appcert.exe).

## The optional test: "Blocked executables" (OPTIONAL="TRUE")

This test only matters for Windows in S mode, where launching cmd.exe, PowerShell, reg.exe and similar tools is
blocked. It does not change the overall PASS. Its 24 messages are:

| Where | Why | Can it be removed? |
|---|---|---|
| CloudDesk.exe, d3dcompiler_47.dll, vk_swiftshader.dll, icudtl.dat, resources.pak, *.pak | Text inside Electron/Chromium's own binaries (e.g. "cmd", "reg", "bash" as byte patterns, CreateProcessW) | No – part of Electron |
| app.asar | CloudDesk's Desktop Access input helper (PowerShell fallback for mouse/keyboard on Windows), the device-information lookup, and `reg query` to find Chrome | Only by removing Desktop Access features |
| koffi.node | Native call library used for the Windows mouse/keyboard input | No – needed for Desktop Access |

Consequence: CloudDesk will not run its Desktop Access features on Windows 10/11 **in S mode**. The Store listing
should not claim S-mode support (STORE-SUBMISSION.md lists Windows 10/11 64-bit, normal mode).

## Re-run needed

The report above is from the package built with Electron 37.2.0. The app was then updated to Electron 37.10.3 and a
new test package was built and installed successfully (starts, window "CloudDesk"), but the WACK re-run on it did
not happen (the administrator prompt was cancelled). WACK must be run again on the **final** package anyway – the
one built with the Partner Center identity – before uploading it.
