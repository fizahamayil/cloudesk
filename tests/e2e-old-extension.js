process.env.PORT = "3000";
const path = require("path");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(require("path").resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));       // starts the REAL backend on :3000
const sites = require(path.join(__dirname, "site.js"));
const PROJECT = require("path").resolve(__dirname, "..");
const EXT = path.join(__dirname, "fixtures", "old-extension-1.1.0");
const EXT16 = path.join(__dirname, "fixtures", "old-extension-1.6.0");     // the build shipped with CloudDesk 1.6.0 - 1.7.1
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary (for example /usr/bin/google-chrome).");
const HOST_ID = "d00000000000000000000f01";                       // a real account (the server checks that it exists)
const TOKEN = jwt.sign({ id: HOST_ID }, "test-secret");
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name, extra]); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000, step = 150) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}
async function loginInit(page) {
  await page.addInitScript(({ token }) => {
    if (location.origin === "http://localhost:3000") {
      try { sessionStorage.setItem("clouddesk-token", token); sessionStorage.setItem("clouddesk-user", "Test Host"); } catch {}
    }
  }, { token: TOKEN });
}

(async () => {
  const servers = await sites.start();
  harness.userStore.push({ _id: HOST_ID, name: "Test Host", email: "test.host@example.com" });
  const userDir = require("os").tmpdir() + "/clouddesk-profile-old-" + Date.now();
  const ctx = await chromium.launchPersistentContext(userDir, {
    headless: false, executablePath: CHROME, viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-sandbox"]
  });
  await loginInit(ctx);
  await waitFor(() => ctx.serviceWorkers()[0] || ctx.waitForEvent("serviceworker", { timeout: 3000 }), 15000, 300);
  const host = await ctx.newPage();
  await host.goto("http://localhost:3000/dashboard.html");
  await sleep(2500);
  const st = await host.evaluate(() => CloudDeskExtension.check());
  // 1) the OLD extension really is what produced "Choose a browser tab first" (the error in the user's screenshot)
  const err = await host.evaluate(() => CloudDeskExtension.call("startSession", { controllerName: "x" }, 5000).then(() => "started", e => e.message));
  check("reproduced: the OLD extension answers startSession with 'Choose a browser tab first.'", /Choose a browser tab/.test(err), err);
  // 2) the site now refuses to run against it instead of showing that message
  check("site detects the old extension as OUTDATED (version " + st.version + ")", st.state === "outdated" && st.ready === false, JSON.stringify(st));
  const pill = await host.textContent("[data-ext-pill]");
  check("dashboard tells the user to update (not 'ready')", /update/i.test(pill) && !/ready/i.test(pill), pill.trim());
  await ctx.close();

  // the 1.6.0 extension (tab picker, no signed approvals) must be refused too: users upgrading from 1.7.1 still have it
  const ctx16 = await chromium.launchPersistentContext(userDir + "-16", {
    headless: false, executablePath: CHROME, viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT16}`, `--load-extension=${EXT16}`, "--no-sandbox"]
  });
  await loginInit(ctx16);
  await waitFor(() => ctx16.serviceWorkers()[0] || ctx16.waitForEvent("serviceworker", { timeout: 3000 }), 15000, 300);
  const p16 = await ctx16.newPage();
  await p16.goto("http://localhost:3000/dashboard.html");
  await sleep(2500);
  const st16 = await p16.evaluate(() => CloudDeskExtension.check());
  check("the 1.6.0 extension (no signed approvals) is detected as OUTDATED", st16.state === "outdated" && st16.ready === false && st16.version === "1.6.0", JSON.stringify(st16));
  check("dashboard asks to update it", /update/i.test(await p16.textContent("[data-ext-pill]")));
  await ctx16.close();
  const failed = results.filter(r => r[0] === "FAIL").length;
  console.log(`${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
