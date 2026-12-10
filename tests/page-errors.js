process.env.PORT = "3000";
const EXT = require("path").resolve(__dirname, "..", "extension");
const path = require("path");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(require("path").resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const HOST_ID = "d00000000000000000000f01";                       // a real account (the server checks that it exists)
const TOKEN = jwt.sign({ id: HOST_ID }, "test-secret");
harness.userStore.push({ _id: HOST_ID, name: "Test Host", email: "test.host@example.com" });
(async () => {
  const dir = require("os").tmpdir() + "/clouddesk-pc-" + Date.now();
  const ctx = await chromium.launchPersistentContext(dir, { headless: false, executablePath: process.env.CHROME_PATH, args: ["--no-sandbox", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  await ctx.addInitScript(({ token }) => { if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", token); sessionStorage.setItem("clouddesk-user", "Host Person"); } catch {} } }, { token: TOKEN });
  const pages = ["index.html", "login.html", "signup.html", "dashboard.html", "create.html", "join.html", "meeting.html", "extension-install.html", "about.html", "contact.html", "forgot-password.html", "verify-code.html", "reset-password.html"];
  const problems = {};
  for (const p of pages) {
    const pg = await ctx.newPage();
    const errs = [];
    pg.on("pageerror", e => errs.push("pageerror: " + e.message));
    pg.on("console", m => { if (m.type() === "error" && !/Failed to load resource|fonts.googleapis|net::ERR/.test(m.text())) errs.push("console: " + m.text()); });
    await pg.goto("http://localhost:3000/" + p, { waitUntil: "load" }).catch(e => errs.push("goto: " + e.message));
    await pg.waitForTimeout(1500);
    problems[p] = errs;
    await pg.close();
  }
  for (const [p, e] of Object.entries(problems)) console.log((e.length ? "ERR " : "ok  ") + p + (e.length ? "  " + e.slice(0, 3).join(" || ").slice(0, 400) : ""));
  await ctx.close(); process.exit(0);
})().catch(e => { console.error("crash", e); process.exit(2); });
