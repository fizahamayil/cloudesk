// Microsoft Store screenshots taken from the REAL CloudDesk desktop app (no mockups): 1366 x 768 PNGs of the app window
// - login, dashboard, create meeting, a meeting with Chrome (camera, chat) and a Desktop Access request.
// The server is the test harness (in-memory data, sample names "Alex" and "Jamie"); camera pictures are Chromium's
// built-in test pattern. Nobody's real screen is captured (the access request is shown, not accepted).
// Needs CHROME_PATH and ELECTRON_PATH (the built app: desktop/release/.../win-unpacked/CloudDesk.exe). Output: STORE_SHOT_DIR.
process.env.PORT = "3000";
const path = require("path"), fs = require("fs"), os = require("os");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
const OUT = process.env.STORE_SHOT_DIR || path.join(__dirname, "..", "desktop", "store", "screenshots");
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-store-"));
const token = id => jwt.sign({ id }, "test-secret");
const W = 1366, H = 768;
let n = 0;
async function shot(page, name) { await sleep(900); const f = path.join(OUT, `${String(++n).padStart(2, "0")}-${name}.png`); await page.screenshot({ path: f, scale: "css" }); console.log("shot", path.basename(f)); }

(async () => {
  const OWNER = "c00000000000000000000001", CTRL = "c00000000000000000000002";
  harness.userStore.push({ _id: OWNER, name: "Alex", email: "alex@gmail.com" }, { _id: CTRL, name: "Jamie", email: "jamie@gmail.com" });
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", "--force-device-scale-factor=1"],   // exact 1366 x 768 on any display scaling
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "ud"), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_TEST_FAKE_MEDIA: "1" } });
  await app.context().addInitScript(require("./consent-accepted"));
  const w = await app.firstWindow();
  await w.waitForLoadState("load");
  await app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.unmaximize(); b.setContentSize(w, h); b.center(); }, [W, H]);
  await w.goto("http://localhost:3000/login.html"); await shot(w, "login");
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Alex"); }, token(OWNER));
  await w.goto("http://localhost:3000/dashboard.html"); await sleep(1500); await shot(w, "dashboard");
  await w.goto("http://localhost:3000/create.html"); await w.fill("#meetingName", "Help with printer settings"); await sleep(1500); await shot(w, "create-meeting");
  await w.click("#createSubmit"); await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));

  const ctx = await chromium.launchPersistentContext(path.join(TMP, "chrome"), { headless: true, executablePath: CHROME, viewport: { width: 1280, height: 800 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Jamie"); } }, [token(CTRL)]);
  const c = await ctx.newPage();
  await c.goto("http://localhost:3000/join.html"); await c.fill("#joinCode", code); await c.click("#joinForm button[type=submit]");
  await c.waitForURL(/meeting\.html/, { timeout: 15000 });
  await waitFor(() => w.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject && v.srcObject.getVideoTracks().length); }), 30000);
  for (const p of [w, c]) await p.click('[data-action="cam"]').catch(() => {});
  await sleep(3000); await shot(w, "meeting");
  await c.click('[data-action="chat"]'); await c.waitForSelector("#chatInput", { state: "visible" });
  await c.fill("#chatInput", "Hi Alex! I can see your screen share now."); await c.press("#chatInput", "Enter");
  await w.click('[data-action="chat"]'); await w.waitForSelector("#chatInput", { state: "visible" });
  await waitFor(() => w.evaluate(() => /I can see/.test(document.getElementById("chatMessages").textContent)), 10000);
  await w.fill("#chatInput", "Great, thanks Jamie. Could you check the printer settings?"); await w.press("#chatInput", "Enter");
  await shot(w, "meeting-chat");
  await w.click('[data-action="close-chat"]').catch(() => {});
  await c.click('[data-action="request-desktop"]');
  await waitFor(() => w.evaluate(() => !document.getElementById("accessCard").hidden), 15000);
  await shot(w, "desktop-access-request");
  await app.close(); await ctx.close();
  console.log("screenshots in", OUT);
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
