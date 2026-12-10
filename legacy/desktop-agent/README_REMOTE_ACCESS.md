# CloudDesk remote browser / desktop access — Agent mode

This build uses the local CloudDesk Agent, not a Chrome extension. It keeps the existing CloudDesk meeting, account, camera, microphone, screen share and request/accept UI.

## What this setup does
- Either meeting participant can request access to the other participant's shared screen.
- The screen owner must press **Accept** and approve the browser's screen-share picker. Nothing starts silently.
- The controller can use mouse, keyboard, scroll and browser shortcuts against the visible desktop/browser.
- The screen owner's mic and camera controls remain separate.
- When Browser Access ends, the Agent is disabled and the meeting returns to the normal camera/mic view.
- When the browser provides system-audio capture, CloudDesk attempts to relay it together with the microphone. On Windows/Chrome, choose **Entire Screen** and enable **Share system audio** if the browser offers that checkbox. Audio capture support varies by browser/OS/site; this is not guaranteed for every website or protected video.

## One-time setup requirements
1. Install current Node.js LTS on each computer that may be controlled.
2. On each such computer, extract this project and run `START-AGENT.bat` once to install Agent packages. On first launch, paste the CloudDesk website **origin only** (scheme + host, no path). It is saved in `agent-origin.txt`, so future starts do not ask again. For example:
   `https://zhk1pk1p-3000.inc1.devtunnels.ms`
3. Keep the Agent running while you want that computer to be controllable. You do not reinstall it for every meeting. For each Windows login/restart, the Agent must be running; you can add the batch file to Windows Startup later if you want it to start automatically after login.
4. Both people sign in and join the same meeting. If either person may control the other, both computers need their own Agent running. To start it automatically after Windows login, press `Win+R`, type `shell:startup`, and place a shortcut to `START-AGENT.bat` in that folder. Keep in mind the Agent window will stay open while it runs.
5. The requester clicks **Request Browser Access**. The other person clicks **Accept**, then chooses **Entire Screen** in the browser's sharing picker. If offered, enable **Share system audio**.
6. Click **End Access** to stop remote control. The screen owner can also stop sharing from the browser's own share indicator or close the Agent.

## Starting the main website
- On the computer/server hosting CloudDesk, run `START-CLOUDDESK.bat` and keep the Backend window open.
- If the website is already deployed/served through a public HTTPS URL or Dev Tunnel, do **not** run the backend again on the friend's computer. The friend only needs the Agent on their own computer and the public meeting link.
- A Dev Tunnel URL can change. If the origin changes, stop the Agent, delete `agent-origin.txt`, start `START-AGENT.bat` again, and enter the new exact origin.

## Security notes
- The Agent listens only on `127.0.0.1:8765`; do not change it to `0.0.0.0`, port-forward it, or expose port 8765 to the internet.
- The Agent checks the website origin and only performs input after the local participant accepts Browser Access.
- This controls the visible desktop, not only an isolated tab. Keep private apps/files closed and only accept people you trust.
- It does not silently install itself or auto-grant permissions. Users must install/run it and approve screen sharing.
- Browser access across different networks requires the CloudDesk site/backend to be reachable by both people and WebRTC connectivity (a TURN server may be needed on restrictive networks).

## Troubleshooting
- **Blocked connection from origin:** restart the Agent and enter the exact origin shown in the address bar, with no `/login.html` path.
- **Agent not reachable:** make sure `START-AGENT.bat` is still running on the computer whose screen is being shared.
- **Screen or audio not shared:** use a supported browser, accept the share picker, choose Entire Screen, and enable Share system audio if available.
- **Mouse coordinates wrong:** share Entire Screen, not a single app window or tab, because the Agent moves the real desktop pointer.
- **Control ends:** stop screen sharing or press End Access, then send a new request to start again.
