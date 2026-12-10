// Browser Access isolation and authorization, end to end through the real backend and real (headless) Chrome:
//   Meeting A: Alex (host) + Hamal. Hamal asks Alex -> Alex accepts -> Hamal controls A's session.
//   Meeting B: Alex (SAME account, second meeting) + Sister. Alex asks Sister -> Sister accepts -> Alex controls B's.
// Both sessions run at the same time. Every request goes through the HTTP API exactly like the web page does.
process.env.PORT = process.env.PORT || "3103";
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to Chrome / Chromium / Edge");
process.env.BROWSER_SESSION_CHROME = CHROME;
process.env.BROWSER_SESSION_TEST_HOSTS = "site-a.test:127.0.0.1,site-b.test:127.0.0.1";   // test-only names for the local test site
const http = require("http");
const path = require("path");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const { roomStore } = require("./harness.js");
const BASE = "http://127.0.0.1:" + process.env.PORT;
const results = [];
const check = (name, cond, extra = "") => { results.push([cond ? "PASS" : "FAIL", name, extra]); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000, step = 150) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const tok = id => jwt.sign({ id }, "test-secret");
const T = { alex: tok("user-alex"), hamal: tok("user-hamal"), sister: tok("user-sister"), stranger: tok("user-stranger") };

// test website: the page title reports what happened inside the page (clicks, typed text, scroll, cookies)
const PAGE = p => `<!doctype html><title>init</title><style>body{margin:0;height:3000px;font-family:sans-serif}#b{position:absolute;left:0;top:0;width:640px;height:200px}#t{position:absolute;left:0;top:220px;width:400px;height:40px}#l{position:absolute;left:700px;top:20px;font-size:30px}#w{position:absolute;left:700px;top:100px;font-size:30px}</style>
<button id=b>btn</button><input id=t><a id=l href="/next">next</a><a id=w href="/popup" target="_blank">popup</a>
<script>let c=0;const u=()=>document.title='P:${p} c:'+c+' v:'+document.getElementById('t').value+' s:'+Math.round(scrollY)+' k:'+document.cookie;
document.getElementById('b').onclick=()=>{c++;u()};document.getElementById('t').oninput=u;onscroll=u;u();</script>`;
const site = http.createServer((q, r) => {
  const p = q.url.split("?")[0];
  const headers = { "content-type": "text/html; charset=utf-8" };
  if (p === "/setcookie") headers["set-cookie"] = "who=A; Path=/";
  r.writeHead(200, headers); r.end(PAGE(p));
}).listen(4030, "127.0.0.1");

async function api(method, p, token, body) {
  const r = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const sig = (code, token, sender, type, data) => api("POST", "/api/signal/" + code, token, { type, sender, data });
const poll = (code, token, me) => api("GET", `/api/signal/${code}?after=0&me=${me}`, token);

// a stream reader like the web page's (fetch + Authorization header + server-sent events)
function openStream(sid, token, me, frames = 1) {
  const st = { events: [], frames: 0, tabs: null, state: "", ended: null, status: 0, ctl: new AbortController() };
  (async () => {
    try {
      const r = await fetch(`${BASE}/api/browser/${sid}/stream?me=${me}&frames=${frames}`, { headers: { Authorization: "Bearer " + token }, signal: st.ctl.signal });
      st.status = r.status;
      if (!r.ok) { st.ended = { http: r.status }; return; }
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = (/^event: (.*)$/m.exec(block) || [])[1], data = (/^data: (.*)$/m.exec(block) || [])[1];
          if (!ev || !data) continue;
          const d = JSON.parse(data);
          st.events.push(ev);
          if (ev === "frame") st.frames++;
          if (ev === "tabs") st.tabs = d;
          if (ev === "state") st.state = d.state;
          if (ev === "ended") st.ended = d;
        }
      }
    } catch {}
  })();
  return st;
}
const activeTitle = st => { const t = st.tabs && st.tabs.tabs.find(x => x.id === st.tabs.activeId); return t ? t.title : ""; };
const titleIs = (st, re, timeout = 8000) => waitFor(() => re.test(activeTitle(st)), timeout);

(async () => {
  await sleep(800);
  // ---- two meetings, created by the same account
  for (const code of ["MEETA1", "MEETB1"]) roomStore.push({ _id: code, name: code, code, options: { browserControl: true }, ownerId: "user-alex", createdAt: new Date() });
  const A = "MEETA1", B = "MEETB1";
  await sig(A, T.alex, "pHA", "peer-join", { name: "Alex", role: "host" });
  await sig(A, T.hamal, "pM", "peer-join", { name: "Hamal", role: "guest" });
  await sig(B, T.alex, "pHB", "peer-join", { name: "Alex", role: "host" });
  await sig(B, T.sister, "pS", "peer-join", { name: "Sister", role: "guest" });
  const keepAlive = setInterval(() => { poll(A, T.alex, "pHA"); poll(A, T.hamal, "pM"); poll(B, T.alex, "pHB"); poll(B, T.sister, "pS"); }, 3000);

  // ---- membership is enforced by the server
  let r = await sig(A, T.stranger, "pX", "peer-join", { name: "Stranger", role: "guest" });
  check("a third person cannot join a 2-person meeting (409)", r.status === 409 && r.body.code === "ROOM_FULL", r.status);
  r = await poll(A, T.stranger, "pX");
  check("someone who is not in the meeting cannot read its messages (403)", r.status === 403, r.status);
  r = await sig("NOSUCH", T.stranger, "pY", "peer-join", { name: "X", role: "guest" });
  check("joining a meeting that does not exist is refused (404)", r.status === 404, r.status);

  // ---- a rejected request never grants anything
  await sig(A, T.hamal, "pM", "access-request", { to: "pHA", name: "Hamal" });
  await sig(A, T.alex, "pHA", "access-response", { to: "pM", accepted: false });
  r = await sig(A, T.alex, "pHA", "access-response", { to: "pM", accepted: true });
  check("after Reject, a later 'accepted' is refused (no pending request, 409)", r.status === 409 && !r.body.browserSessionId, r.status);
  r = await api("GET", `/api/signal/${A}/grant?me=pHA&peer=pM`, T.alex);
  check("after Reject there is no grant", r.body.granted === false);
  await sleep(1600);

  // ---- Meeting A: participant -> host
  await sig(A, T.hamal, "pM", "access-request", { to: "pHA", name: "Hamal", site: "http://site-a.test:4030/a1" });
  r = await sig(A, T.alex, "pHA", "access-response", { to: "pM", accepted: true, hostName: "Alex" });
  const sidA = r.body.browserSessionId;
  check("Meeting A: host accepts the participant's request -> isolated session created", r.status === 200 && /^[0-9a-f-]{36}$/.test(sidA || ""), r.status + " " + (r.body.message || ""));
  const relay = (await poll(A, T.hamal, "pM")).body.messages.find(m => m.type === "access-response" && m.data.accepted);
  check("the participant is told the session id (and only the server sets it)", relay && relay.data.browserSessionId === sidA);
  // ---- Meeting B: host -> participant (reverse direction)
  await sig(B, T.alex, "pHB", "access-request", { to: "pS", name: "Alex" });
  r = await sig(B, T.sister, "pS", "access-response", { to: "pHB", accepted: true, hostName: "Sister" });
  const sidB = r.body.browserSessionId;
  check("Meeting B: participant accepts the HOST's request -> a second, separate session", r.status === 200 && sidB && sidB !== sidA, r.status + " " + (r.body.message || ""));

  const ctlA = openStream(sidA, T.hamal, "pM");          // Hamal controls A
  const ctlB = openStream(sidB, T.alex, "pHB");         // Alex (same account!) controls B from his Meeting B tab
  const ownA = openStream(sidA, T.alex, "pHA", 0);      // Alex owns A (status only)
  check("both sessions start and send real pictures", !!(await waitFor(() => ctlA.state === "live" && ctlB.state === "live" && ctlA.frames > 0 && ctlB.frames > 0, 20000)), `${ctlA.state}/${ctlB.state} frames ${ctlA.frames}/${ctlB.frames}`);
  check("Meeting A's session opened the website the participant asked for", !!(await titleIs(ctlA, /^P:\/a1 /)), activeTitle(ctlA));
  check("the owner's status stream gets state but no pictures (frames=0)", ownA.state === "live" && ownA.frames === 0);

  // ---- authorization: every command is checked against meeting, session, role and grant
  const input = (sid, token, me, events) => api("POST", `/api/browser/${sid}/input`, token, { me, events });
  const nav = (sid, token, me, op, q, tabId) => api("POST", `/api/browser/${sid}/nav`, token, { me, op, q, tabId });
  const click = (x, y) => [{ k: "mouse", type: "down", x, y, button: "left", mods: 0 }, { k: "mouse", type: "up", x, y, button: "left", mods: 0 }];
  check("no login -> 401", (await input(sidA, null, "pM", click(.1, .1))).status === 401);
  check("tampered login token -> 401", (await input(sidA, T.hamal + "x", "pM", click(.1, .1))).status === 401);
  check("unknown session id -> 404", (await input("00000000-0000-4000-8000-000000000000", T.hamal, "pM", click(.1, .1))).status === 404);
  check("Meeting B's controller cannot touch Meeting A's session (403)", (await input(sidA, T.alex, "pHB", click(.1, .1))).status === 403);
  check("Meeting A's controller cannot touch Meeting B's session (403)", (await input(sidB, T.hamal, "pM", click(.1, .1))).status === 403);
  check("Sister (Meeting B) cannot touch Meeting A's session (403)", (await input(sidA, T.sister, "pS", click(.1, .1))).status === 403);
  check("using someone else's participant id is refused (403)", (await input(sidA, T.sister, "pM", click(.1, .1))).status === 403);
  check("the owner can watch but not control (403 for input)", (await input(sidA, T.alex, "pHA", click(.1, .1))).status === 403);
  check("a stranger cannot even watch (403)", openStream(sidB, T.stranger, "pX").status === 0 && (await waitFor(async () => { const s = openStream(sidB, T.stranger, "pX"); await sleep(400); return s.status === 403 ? true : null; }, 3000)) === true);

  // ---- control works, and each meeting has its own pages, tabs and cookies
  await nav(sidB, T.alex, "pHB", "go", "http://site-b.test:4030/b1");
  check("B navigates to its own site while A stays on its page", !!(await titleIs(ctlB, /^P:\/b1 /)) && /^P:\/a1 /.test(activeTitle(ctlA)), activeTitle(ctlA) + " | " + activeTitle(ctlB));
  r = await input(sidA, T.hamal, "pM", click(0.1, 0.1));
  check("a click in A reaches A's page", r.status === 200 && !!(await titleIs(ctlA, /c:1 /)), activeTitle(ctlA));
  check("...and does nothing in B", /c:0 /.test(activeTitle(ctlB)), activeTitle(ctlB));
  await input(sidB, T.alex, "pHB", click(0.1, 0.3));
  await input(sidB, T.alex, "pHB", [..."hi B"].map(ch => ({ k: "key", type: "down", key: ch, code: "", keyCode: ch.toUpperCase().charCodeAt(0), mods: ch === "B" ? 8 : 0 })).flatMap(e => [e, { ...e, type: "up" }]));
  check("typing in B reaches B's text box", !!(await titleIs(ctlB, /v:hi B /)), activeTitle(ctlB));
  check("...and A's text box stays empty", /v: /.test(activeTitle(ctlA)), activeTitle(ctlA));
  await input(sidA, T.hamal, "pM", [{ k: "mouse", type: "wheel", x: 0.5, y: 0.6, dx: 0, dy: 700, mods: 0 }]);
  check("scrolling A scrolls A's page", !!(await waitFor(() => { const m = /s:(\d+)/.exec(activeTitle(ctlA)); return m && Number(m[1]) > 100; })), activeTitle(ctlA));
  await nav(sidA, T.hamal, "pM", "go", "http://site-a.test:4030/setcookie");
  await titleIs(ctlA, /^P:\/setcookie .*k:who=A/);
  await nav(sidB, T.alex, "pHB", "go", "http://site-a.test:4030/check");
  check("cookies are separate: A's login cookie does not exist in B's session", !!(await titleIs(ctlB, /^P:\/check /)) && /k:$/.test(activeTitle(ctlB)), activeTitle(ctlB));
  await nav(sidA, T.hamal, "pM", "go", "http://site-a.test:4030/check");
  check("...while A still has it", !!(await titleIs(ctlA, /^P:\/check .*k:who=A/)), activeTitle(ctlA));

  // ---- links, back, forward, reload, tabs, popups
  await nav(sidA, T.hamal, "pM", "go", "http://site-a.test:4030/a1");
  await titleIs(ctlA, /^P:\/a1 /);
  await input(sidA, T.hamal, "pM", click(0.57, 0.04));          // the "next" link at x=700..., y=20
  check("clicking a link navigates A", !!(await titleIs(ctlA, /^P:\/next /)), activeTitle(ctlA));
  await nav(sidA, T.hamal, "pM", "back");
  check("Back works", !!(await titleIs(ctlA, /^P:\/a1 /)), activeTitle(ctlA));
  await nav(sidA, T.hamal, "pM", "forward");
  check("Forward works", !!(await titleIs(ctlA, /^P:\/next /)), activeTitle(ctlA));
  r = await nav(sidA, T.hamal, "pM", "reload");
  check("Reload works", r.status === 200 && !!(await titleIs(ctlA, /^P:\/next /)));
  await sleep(1000);                                            // let the reloaded page finish before clicking
  await input(sidA, T.hamal, "pM", click(0.57, 0.15));          // target=_blank link
  check("a link that opens a new tab becomes a tab of THIS session (and is shown)", !!(await waitFor(() => ctlA.tabs.tabs.length === 2 && /^P:\/popup /.test(activeTitle(ctlA)))), JSON.stringify(ctlA.tabs.tabs.map(t => t.title)));
  check("B's tabs are unaffected", ctlB.tabs.tabs.length === 1);
  const first = ctlA.tabs.tabs.find(t => !t.active);
  await nav(sidA, T.hamal, "pM", "switchTab", "", first.id);
  check("switching tabs works", !!(await waitFor(() => ctlA.tabs.activeId === first.id)));
  await nav(sidA, T.hamal, "pM", "newTab", "http://site-a.test:4030/third");
  check("the participant can open a new tab inside the session", !!(await waitFor(() => ctlA.tabs.tabs.length === 3 && /^P:\/third /.test(activeTitle(ctlA)))));
  await nav(sidA, T.hamal, "pM", "closeTab", "", ctlA.tabs.activeId);
  check("closing a tab works", !!(await waitFor(() => ctlA.tabs.tabs.length === 2)));

  // ---- the session cannot reach the server computer or local files
  await nav(sidA, T.hamal, "pM", "go", `http://127.0.0.1:${process.env.PORT}/api/health`);
  check("127.0.0.1 (the CloudDesk server itself) is blocked", !!(await titleIs(ctlA, /Blocked by CloudDesk/)), activeTitle(ctlA));
  await nav(sidA, T.hamal, "pM", "go", "http://localhost:4030/a1");
  check("localhost is blocked", !!(await titleIs(ctlA, /Blocked by CloudDesk/)));
  await nav(sidA, T.hamal, "pM", "go", "http://192.168.1.1/");
  check("the local network (192.168.x.x) is blocked", !!(await titleIs(ctlA, /Blocked by CloudDesk/)));
  r = await nav(sidA, T.hamal, "pM", "go", "file:///etc/passwd");
  const r2 = await nav(sidA, T.hamal, "pM", "go", "javascript:alert(1)");
  const r3 = await nav(sidA, T.hamal, "pM", "go", "chrome://settings");
  check("file:, javascript: and chrome: addresses are refused", r.status === 400 && r2.status === 400 && r3.status === 400);

  // ---- one session per meeting; a second grant in the same meeting is refused
  await sig(A, T.alex, "pHA", "access-request", { to: "pM", name: "Alex" });
  r = await sig(A, T.hamal, "pM", "access-response", { to: "pHA", accepted: true });
  check("a second Browser Access session in the same meeting is refused while one runs (409)", r.status === 409, r.status + " " + r.body.message);
  await sig(A, T.hamal, "pM", "access-response", { to: "pHA", accepted: false });

  // ---- ending Meeting A leaves Meeting B working
  r = await api("POST", `/api/browser/${sidA}/end`, T.alex, { me: "pHA" });
  check("the owner ends Meeting A's session", r.status === 200 && !!(await waitFor(() => ctlA.ended && ownA.ended)), JSON.stringify(ctlA.ended));
  check("A's controller sees why it ended", /owner/i.test(ctlA.ended && ctlA.ended.reason || ""));
  check("A's old session id is dead (404) - no way back in", (await input(sidA, T.hamal, "pM", click(.1, .1))).status === 404);
  const msgs = (await poll(A, T.hamal, "pM")).body.messages;
  check("the server tells both people of A that the session ended", msgs.some(m => m.type === "browser-session-ended" && m.data.browserSessionId === sidA));
  r = await input(sidB, T.alex, "pHB", click(0.1, 0.1));
  check("Meeting B keeps working after A ended", r.status === 200 && ctlB.state === "live" && !ctlB.ended && !!(await titleIs(ctlB, /c:1 /)), activeTitle(ctlB));

  // ---- a new request in A gets a NEW session (the old one never comes back)
  await sleep(1600);
  await sig(A, T.hamal, "pM", "access-request", { to: "pHA", name: "Hamal" });
  r = await sig(A, T.alex, "pHA", "access-response", { to: "pM", accepted: true });
  const sidA2 = r.body.browserSessionId;
  check("a new approval creates a new, different session", r.status === 200 && sidA2 && sidA2 !== sidA);
  const ctlA2 = openStream(sidA2, T.hamal, "pM");
  await waitFor(() => ctlA2.state === "live", 15000);
  await nav(sidA2, T.hamal, "pM", "go", "http://site-a.test:4030/check");
  check("the new session starts EMPTY (no cookies from the ended one)", !!(await titleIs(ctlA2, /^P:\/check /)) && /k:$/.test(activeTitle(ctlA2)), activeTitle(ctlA2));

  // ---- revoking: the controller ends it with the meeting signal; leaving ends it too
  await sig(A, T.hamal, "pM", "remote-browser-close", { who: "controller" });
  check("'End Access' (meeting signal) ends the session at once", !!(await waitFor(() => ctlA2.ended)) && (await input(sidA2, T.hamal, "pM", click(.1, .1))).status === 404);
  await sig(B, T.sister, "pS", "peer-left", {});
  check("the owner leaving Meeting B ends B's session", !!(await waitFor(() => ctlB.ended)) && (await input(sidB, T.alex, "pHB", click(.1, .1))).status === 404, JSON.stringify(ctlB.ended));

  const failed = results.filter(x => x[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  clearInterval(keepAlive);
  for (const s of [ctlA, ctlB, ownA, ctlA2]) s.ctl.abort();
  site.close();
  setTimeout(() => process.exit(failed ? 1 : 0), 500);
})().catch(e => { console.error("BROWSER SESSIONS TEST crashed:", e); process.exit(2); });
