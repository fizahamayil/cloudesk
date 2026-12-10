// Tests the CloudDesk Browser Control extension on the HTTPS TUNNEL address (not only localhost).
// Chrome is told that the tunnel host points at a local HTTPS proxy (host-resolver-rules); the proxy forwards to the real backend on :3000.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.2";
const path = require("path");
const os = require("os");
const fs = require("fs");
const http = require("http");
const https = require("https");
const { execSync } = require("child_process");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const sites = require(path.join(__dirname, "site.js"));
const EXT = path.resolve(__dirname, "../extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH");
const TUNNEL_HOST = "zhk1pk1p-3000.inc1.devtunnels.ms";
const TUNNEL = `https://${TUNNEL_HOST}`;
const PROXY_PORT = 8443;
const HOST_ID = "d00000000000000000000f01";                       // a real account (the server checks that it exists)
const TOKEN = jwt.sign({ id: HOST_ID }, "test-secret");
harness.userStore.push({ _id: HOST_ID, name: "Test Host", email: "test.host@example.com" });
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000, step = 200) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}

function startTunnelProxy() {
  const dir = path.join(os.tmpdir(), "clouddesk-tunnel-" + process.pid);
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, "k.pem"), crt = path.join(dir, "c.pem");
  execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${key}" -out "${crt}" -days 1 -subj "/CN=${TUNNEL_HOST}"`, { stdio: "ignore" });
  return new Promise(resolve => {
    const srv = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(crt) }, (req, res) => {
      const up = http.request({ host: "127.0.0.1", port: 3000, path: req.url, method: req.method, headers: { ...req.headers, host: "localhost:3000" } }, r => {
        res.writeHead(r.statusCode, r.headers); r.pipe(res);
      });
      up.on("error", () => { res.writeHead(502); res.end("upstream down"); });
      req.pipe(up);
    }).listen(PROXY_PORT, "127.0.0.1", () => resolve(srv));
  });
}

(async () => {
  const servers = await sites.start();
  const proxy = await startTunnelProxy();
  const userDir = path.join(os.tmpdir(), "clouddesk-tunnel-profile-" + Date.now());
  const ctx = await chromium.launchPersistentContext(userDir, {
    headless: false, executablePath: CHROME, viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-sandbox", "--no-proxy-server",
      `--host-resolver-rules=MAP ${TUNNEL_HOST} 127.0.0.1:${PROXY_PORT}, MAP alpha.test 127.0.0.1`, "--ignore-certificate-errors"]
  });
  await ctx.addInitScript(({ token, origin }) => {
    if (location.origin === origin) { try { sessionStorage.setItem("clouddesk-token", token); sessionStorage.setItem("clouddesk-user", "Tunnel Host"); } catch {} }
  }, { token: TOKEN, origin: TUNNEL });

  const sw = await waitFor(() => ctx.serviceWorkers()[0] || ctx.waitForEvent("serviceworker", { timeout: 3000 }), 15000, 300);
  const EXT_ID = sw ? sw.url().split("/")[2] : "";
  check("extension loads from the manifest (service worker running)", !!EXT_ID, EXT_ID);
  check("extension ID is the fixed key ID on the tunnel build", EXT_ID === "omakekhcanddbmndagcibjkgpialjihc", EXT_ID);

  const host = await ctx.newPage();
  const resp = await host.goto(TUNNEL + "/dashboard.html", { waitUntil: "domcontentloaded", timeout: 20000 }).catch(e => null);
  check("tunnel address loads the CloudDesk dashboard", !!resp && resp.status() === 200, resp ? String(resp.status()) : "no response");
  const marker = await waitFor(async () => host.evaluate(() => document.documentElement.getAttribute("data-clouddesk-extension")), 10000);
  check("content script injects on the exact tunnel URL (marker attribute set)", !!marker, marker || "missing");
  const pill = await waitFor(async () => (await host.textContent("[data-ext-pill]")).includes("Installed"), 10000);
  check("webpage detects the extension on the tunnel (Installed · ready)", !!pill, await host.textContent("[data-ext-pill]").catch(() => ""));

  const ping = await host.evaluate(() => CloudDeskExtension.call("ping", {}, 8000)).catch(e => ({ error: e.message }));
  check("content script <-> background worker communication works on the tunnel", !!(ping && ping.version), JSON.stringify(ping).slice(0, 120));

  // Control must work through the tunnel too: a server-signed approval, confirmed by the extension THROUGH the
  // tunnel address (the extension calls the same https://…devtunnels.ms server the page uses).
  const makeMeeting = require(path.join(__dirname, "access-helper.js"));
  const meeting = await makeMeeting("http://127.0.0.1:3000", harness);
  const target = await ctx.newPage(); await target.goto("http://alpha.test:4000/alpha.html");
  await host.bringToFront();
  const g = await meeting.grant();
  const s = await host.evaluate(p => CloudDeskExtension.call("startSession", p, 30000), { grant: g.grant, token: g.token }).catch(e => ({ error: e.message }));
  check("on the tunnel the extension verifies the approval and confirms it with the server through the tunnel", !!(s && s.active), JSON.stringify(s).slice(0, 160));
  const tabs = s && s.active ? (await host.evaluate(sid => CloudDeskExtension.call("tabs", { sessionId: sid }, 8000), s.sessionId)).tabs : [];
  check("on the tunnel the window's website tab is in scope and the tunnel (CloudDesk) tab is not", tabs.some(t => /alpha\.test:4000/.test(t.url)) && !tabs.some(t => t.url.includes(TUNNEL_HOST)), tabs.map(t => t.title).join(" | "));
  if (s && s.active) {
    const stop = await host.evaluate(sid => CloudDeskExtension.call("stop", { sessionId: sid }, 8000), s.sessionId).catch(e => ({ error: e.message }));
    check("host on tunnel can stop control immediately", !!(stop && stop.stopped === true), JSON.stringify(stop).slice(0, 80));
    check("... and the server records it (through the tunnel)", !!(await waitFor(async () => (await meeting.state(g.sid)) === "revoked", 5000)));
    const after = await host.evaluate(sid => CloudDeskExtension.call("input", { sessionId: sid, events: [{ k: "mouse", type: "down", x: 0.1, y: 0.1, button: "left", mods: 0 }] }, 5000).then(() => "accepted", e => e.message), s.sessionId);
    check("input after stop is refused on the tunnel", after !== "accepted", after);
  }
  meeting.stop();

  // installed-but-blocked diagnosis also works on the tunnel origin (externally_connectable matches *.devtunnels.ms)
  const blocked = await host.evaluate(() => { document.documentElement.removeAttribute("data-clouddesk-extension"); return CloudDeskExtension.check(); });
  check("on the tunnel, 'installed but blocked on this site' is recognised", blocked.state === "blocked", JSON.stringify(blocked).slice(0, 120));

  // Other origin: must still be refused (only localhost and the tunnel are allowed).
  const bad = await target.evaluate(() => new Promise(res => {
    window.addEventListener("message", ev => { if (ev.data && ev.data.__cd === "res") res(ev.data); });
    window.postMessage({ __cd: "req", id: 1, cmd: "ping", payload: {} }, "*");
    setTimeout(() => res({ timeout: true }), 2000);
  }));
  check("a non-CloudDesk page gets no answer from the extension", !!bad.timeout || !bad.ok, JSON.stringify(bad).slice(0, 80));

  await ctx.close(); proxy.close(); Object.values(servers).forEach(s => s.close());
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} tunnel checks passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error("ERROR", e); process.exit(1); });
