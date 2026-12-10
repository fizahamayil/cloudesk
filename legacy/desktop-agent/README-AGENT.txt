CloudDesk Agent setup (Windows)

1. Install current Node.js LTS if not already installed.
2. Extract this ZIP into a normal folder (not inside the browser).
3. Double-click START-AGENT.bat.
4. On first launch, paste the CloudDesk website origin only, for example:
   https://your-cloud-desk-domain.example
   Do not include /login.html or any path. For local testing, press Enter to use http://localhost:3000. The origin is saved in agent-origin.txt for future launches.
5. Keep the Agent window open while your computer may be controlled.
6. In the CloudDesk meeting, the other participant sends Request Browser Access. Press Accept only if you agree, then choose Entire Screen. If the browser offers Share system audio, enable it.
7. Press End Access or stop screen sharing to end the session. Close the Agent window when finished.

The Agent controls this computer's visible desktop after you approve access. Do not accept requests from people you do not trust. The Agent listens only on this computer's localhost; do not expose port 8765 to the internet.

First run downloads required packages, so internet is needed. You do not need to reinstall the Agent for each meeting, but it must be running while access is active. If your website URL changes, stop the Agent, delete agent-origin.txt, then start it again and enter the new origin. To auto-start after Windows login, press Win+R, type shell:startup, and put a shortcut to START-AGENT.bat there.
