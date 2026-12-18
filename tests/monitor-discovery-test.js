// 2.4.0 Admin live monitoring: three views per meeting, CHROME VIEW / DESKTOP VIEW identification, discovery of
// EVERY active meeting (no fixed number), search + filters + paging, security, audit, recording removed.
// Runs the REAL backend/server.js on the in-memory database stand-in (harness.js), over HTTP like the pages do.
// The browser side (real video in the three tiles) is checked by e2e-three-views.js.
// Run: node monitor-discovery-test.js            (MEETINGS=n to change the large run, default 1200)
const path = require("path"), http = require("http");
process.env.PORT = process.env.PORT || "3131";
process.env.GEOIP_DISABLED = "1";
delete process.env.RECORDING_ENABLED;
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;

const harness = require("./harness.js");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const PORT = Number(process.env.PORT);
const LARGE = Number(process.env.MEETINGS || 1200);
const tok = id => jwt.sign({ id }, "test-secret");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 300) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) CloudDesk/2.2.0 Chrome/138.0.0.0 Electron/37.2.0 Safari/537.36";

function req(method, p, { admin, user, body, ua } = {}) {
  // admin API calls carry the admin account's CloudDesk login unless another one is given (user: "" = not logged in)
  if (user === undefined && p.startsWith("/api/admin/")) user = harness.adminLogin();
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const h = { "User-Agent": ua || CHROME_UA, ...(data.length ? { "Content-Type": "application/json", "Content-Length": data.length } : {}), ...(admin ? { "X-Admin-Token": admin } : {}), ...(user ? { Authorization: "Bearer " + user } : {}) };
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: h, agent }, res => {
      const parts = []; res.on("data", c => parts.push(c));
      res.on("end", () => { let j = {}; try { j = JSON.parse(Buffer.concat(parts).toString()); } catch {} resolve({ status: res.statusCode, body: j }); });
    });
    r.on("error", reject); r.end(data);
  });
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } })); }

(async () => {
  await sleep(700);
  const OFFER2 = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0 1\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nc=IN IP4 0.0.0.0\r\na=mid:0\r\na=recvonly\r\na=rtpmap:96 VP8/90000\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nc=IN IP4 0.0.0.0\r\na=mid:1\r\na=recvonly\r\na=rtpmap:96 VP8/90000\r\n";
  const ANSWER2 = OFFER2.replace(/a=recvonly/g, "a=sendonly");
  const UA = "e00000000000000000000001", UB = "e00000000000000000000002";
  harness.userStore.push({ _id: UA, name: "Haram Atif", email: "haram@example.com", password: "x" }, { _id: UB, name: "Fiza Hamayil", email: "fiza@example.com", password: "x" });
  const TA = tok(UA), TB = tok(UB);
  const join = (T, code, pid, name, ua) => req("POST", "/api/signal/" + code, { user: T, ua, body: { type: "peer-join", sender: pid, data: { name, participantId: pid, role: "guest" } } });
  const state = (T, code, pid, q, ua) => req("GET", `/api/monitor/${code}/state?me=${pid}&after=0&${q}`, { user: T, ua });

  let r = await req("POST", "/api/admin/setup", { body: { username: "site.owner", password: "Str0ng#Owner-Pass", name: "Owner" } });
  const A = r.body.token;
  check("admin signed in", r.status === 200 && !!A, r.status);

  // ---------- security: only admins ----------
  const paths = ["/api/admin/monitor/meetings", "/api/admin/monitor/meetings?page=1", "/api/admin/monitor/rtc-config"];
  let blocked = true;
  for (const p of paths) for (const o of [{}, { user: "" }, { user: TA }, { admin: TA }]) { const x = await req("GET", p, o); if (x.status !== (o.user ? 403 : 401)) blocked = false; }
  check("SEC ordinary users (403) / no login (401) cannot use the admin monitoring APIs", blocked);
  r = await req("POST", "/api/admin/monitor/request", { user: TA, body: { code: "TV0001" } });
  check("SEC a normal user cannot request an admin live view (403)", r.status === 403, r.status);

  // ---------- one mixed meeting: Chrome participant + Desktop app participant ----------
  harness.roomStore.push({ _id: "tv1", name: "Mixed clients", code: "TV0001", options: {}, ownerId: UA });
  await join(TA, "TV0001", "tvA", "Haram Atif", CHROME_UA);
  await join(TB, "TV0001", "tvB", "Fiza Hamayil", DESKTOP_UA);
  await state(TA, "TV0001", "tvA", "cam=1&mic=1&screen=0&sys=", CHROME_UA);
  await state(TB, "TV0001", "tvB", "cam=0&mic=1&screen=0&sys=", DESKTOP_UA);
  await sleep(1300);
  r = await req("GET", "/api/admin/monitor/meetings?page=1&pageSize=10&status=active&q=TV0001", { admin: A });
  let m = (r.body.items || [])[0] || {};
  const pa = (m.participants || []).find(p => p.pid === "tvA") || {}, pb = (m.participants || []).find(p => p.pid === "tvB") || {};
  check("ID the server identifies the Chrome participant as a browser client", pa.clientType === "browser" && /Chrome/.test(pa.client), JSON.stringify(pa));
  check("ID the server identifies the Windows app participant as desktop-app", pb.clientType === "desktop-app", JSON.stringify(pb));
  await req("POST", "/api/signal/TV0001", { user: TA, ua: CHROME_UA, body: { type: "peer-info", sender: "tvA", data: { name: "Haram Atif", client: { client: "desktop-app", label: "Desktop app" } } } });
  await state(TA, "TV0001", "tvA", "cam=1&mic=1&screen=0&sys=&client=desktop-app", CHROME_UA);
  r = await req("GET", "/api/admin/monitor/meetings?page=1&q=TV0001", { admin: A });
  const pa2 = r.body.items[0].participants.find(p => p.pid === "tvA");
  check("ID a page cannot claim to be the desktop app: a Chrome request saying 'desktop-app' stays browser", pa2.clientType === "browser" && pa2.client !== "Desktop app", JSON.stringify(pa2));
  check("3V names + meeting code reported, camera states (on / off)", m.code === "TV0001" && pa.name === "Haram Atif" && pb.name === "Fiza Hamayil" && pa.cam === true && pb.cam === false, JSON.stringify(m.participants));
  check("3V nobody shares: system view = none (admin shows Not sharing)", m.systemView === null, JSON.stringify(m.systemView));

  // the Chrome participant shares the screen -> CHROME VIEW
  await state(TA, "TV0001", "tvA", "cam=1&mic=1&screen=1&sys=screen", CHROME_UA);
  r = await req("GET", "/api/admin/monitor/meetings?page=1&q=TV0001", { admin: A });
  m = r.body.items[0];
  check("CV screen share from Chrome -> CHROME VIEW, owner Haram Atif", m.systemView && m.systemView.label === "CHROME VIEW" && m.systemView.ownerName === "Haram Atif" && m.systemView.senderPid === "tvA", JSON.stringify(m.systemView));
  // sharing stops, the desktop participant starts Desktop Access hosting -> DESKTOP VIEW
  await state(TA, "TV0001", "tvA", "cam=1&mic=1&screen=0&sys=", CHROME_UA);
  await state(TB, "TV0001", "tvB", "cam=0&mic=1&screen=0&sys=desktop-access", DESKTOP_UA);
  r = await req("GET", "/api/admin/monitor/meetings?page=1&q=TV0001", { admin: A });
  m = r.body.items[0];
  check("DV Desktop Access from the Windows app -> DESKTOP VIEW, owner Fiza Hamayil", m.systemView && m.systemView.label === "DESKTOP VIEW" && m.systemView.ownerName === "Fiza Hamayil" && /Desktop Access/.test(m.systemView.source), JSON.stringify(m.systemView));
  // screen share from the desktop app (plain Share button) -> DESKTOP VIEW
  await state(TB, "TV0001", "tvB", "cam=0&mic=1&screen=1&sys=screen", DESKTOP_UA);
  r = await req("GET", "/api/admin/monitor/meetings?page=1&q=TV0001", { admin: A });
  check("DV screen share from the Windows app -> DESKTOP VIEW", r.body.items[0].systemView && r.body.items[0].systemView.label === "DESKTOP VIEW", JSON.stringify(r.body.items[0].systemView));
  // Chrome Access: Fiza (desktop) controls Haram's Chrome -> the picture comes from Fiza's page, belongs to Haram -> CHROME VIEW
  await state(TB, "TV0001", "tvB", "cam=0&mic=1&screen=0&sys=chrome-access", DESKTOP_UA);
  r = await req("GET", "/api/admin/monitor/meetings?page=1&q=TV0001", { admin: A });
  const sv = r.body.items[0].systemView || {};
  check("CV Chrome Access (shown from the controller's page) -> CHROME VIEW, owner = Chrome host Haram Atif", sv.label === "CHROME VIEW" && sv.ownerName === "Haram Atif" && sv.senderPid === "tvB", JSON.stringify(sv));
  // an unknown kind is ignored by the server
  await state(TB, "TV0001", "tvB", "cam=0&mic=1&screen=0&sys=hacked", DESKTOP_UA);
  r = await req("GET", "/api/admin/monitor/meetings?page=1&q=TV0001", { admin: A });
  check("3V stopping (or an unknown source kind) -> system view unavailable / Not sharing", r.body.items[0].systemView === null, JSON.stringify(r.body.items[0].systemView));

  // ---------- admin live view: offer with TWO receive-only video parts (camera + system view) ----------
  r = await req("POST", "/api/admin/monitor/request", { admin: A, body: { code: "TV0001" } });
  const mid = r.body.monitor && r.body.monitor.id;
  check("NC the admin starts viewing straight away - no consent, status active at once", r.status === 201 && !!mid && r.body.monitor.status === "active", r.status + " " + (r.body.monitor && r.body.monitor.status));
  check("NC the view already carries both participants with their client types (auto-granted, nobody asked)", r.body.monitor.participants.map(p => p.clientType).join(",") === "browser,desktop-app" && r.body.monitor.participants.every(p => p.consent === "granted"), JSON.stringify(r.body.monitor.participants));
  const sigA = await req("GET", "/api/signal/TV0001/latest", { user: TA });
  const accessMsgs = JSON.stringify(sigA.body || {}).match(/access-request|rb-request|rd-request/g);
  check("SEC opening admin monitoring creates NO Chrome/Desktop Access request in the meeting", !accessMsgs, accessMsgs);
  r = await req("POST", `/api/admin/monitor/${mid}/signal`, { admin: A, body: { to: "tvA", type: "offer", data: { sdp: OFFER2 } } });
  check("3V an offer with camera + system view parts (both receive-only video) is accepted", r.status === 200, r.status);
  r = await req("POST", `/api/admin/monitor/${mid}/signal`, { admin: A, body: { to: "tvA", type: "offer", data: { sdp: OFFER2 + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:2\r\na=recvonly\r\n" } } });
  check("SEC an offer with an audio part is still refused", r.status === 400, r.status);
  const stTvA = await state(TA, "TV0001", "tvA", "cam=1&mic=1&screen=0&sys=", CHROME_UA);
  check("NC the participant page silently receives the admin's offer (no consent step)", (stTvA.body.signals || []).some(x => x.type === "offer"), JSON.stringify((stTvA.body.signals || []).map(x => x.type)));
  r = await req("POST", "/api/monitor/TV0001/signal", { user: TA, body: { me: "tvA", monitorId: mid, type: "answer", data: { sdp: ANSWER2 } } });
  check("3V the participant's answer sending camera + system view is accepted", r.status === 200, r.status);
  r = await req("GET", "/api/admin/monitor/" + mid, { admin: A });
  check("3V the admin receives the answer only from that participant (streams not mixed)", (r.body.signals || []).every(s => s.from === "tvA") && r.body.signals.length >= 1, JSON.stringify(r.body.signals.map(s => s.from)));
  await req("POST", `/api/admin/monitor/${mid}/stop`, { admin: A, body: {} });
  const audit = harness.auditStore || [];
  const acts = audit.map(a => a.action);
  check("AUD admin monitoring is in the audit log (started, view, ended) - no consent events", ["monitor.started", "monitor.view", "monitor.ended"].every(a => acts.includes(a)) && !acts.includes("monitor.consent_granted"), acts.filter(a => /^monitor/.test(a)).join(","));

  // ---------- recording removed ----------
  r = await req("POST", "/api/recordings/TV0001/request", { user: TA, body: { me: "tvA" } });
  check("REC a participant can no longer start a recording (410 RECORDING_REMOVED)", r.status === 410 && r.body.code === "RECORDING_REMOVED", r.status + " " + r.body.code);

  // ---------- many meetings: discovery without a fixed limit ----------
  const users = [];
  for (let i = 0; i < 40; i++) { const id = "f" + String(i).padStart(23, "0"); harness.userStore.push({ _id: id, name: "User " + i, email: `u${i}@example.com`, password: "x", subscriptionStatus: "active", premiumUntil: new Date(Date.now() + 30 * 86400e3) }); users.push(tok(id)); }
  async function makeMeetings(from, n) {
    const codes = [];
    for (let i = from; i < from + n; i++) { const code = "DM" + String(i).padStart(5, "0"); codes.push(code); harness.roomStore.push({ _id: "dm" + i, name: "Meeting " + i, code, options: {}, ownerId: UA }); }
    await pool(codes, 32, async code => {
      const i = Number(code.slice(2));
      await join(users[i % 40], code, "h" + i, "Host " + i, i % 3 === 0 ? DESKTOP_UA : CHROME_UA);
      await join(users[(i + 1) % 40], code, "g" + i, "Guest " + i, CHROME_UA);
    });
    return codes;
  }
  async function discoverAll(pageSize, extra = "") {
    const seen = new Set(); let page = 1, pages = 1, total = 0, calls = 0;
    do {
      const x = await req("GET", `/api/admin/monitor/meetings?page=${page}&pageSize=${pageSize}&status=active${extra}`, { admin: A });
      calls++; pages = x.body.pages; total = x.body.total;
      (x.body.items || []).forEach(it => seen.add(it.code));
      page++;
    } while (page <= pages && calls < 10000);
    return { seen, total, pages, calls };
  }
  // small
  let small = await makeMeetings(0, 7);
  await sleep(1300);
  let d = await discoverAll(5);
  check(`DISC small: all ${small.length + 1} active meetings found across ${d.pages} pages of 5 (more than one page)`, d.total === small.length + 1 && small.every(c => d.seen.has(c)) && d.pages === 2, `total ${d.total} pages ${d.pages}`);
  // large
  await state(TA, "TV0001", "tvA", "cam=1&mic=1&screen=0&sys=", CHROME_UA); await state(TB, "TV0001", "tvB", "cam=0&mic=1&screen=0&sys=", DESKTOP_UA);  // keep TV0001 active during the large run
  const t0 = Date.now();
  const big = await makeMeetings(7, LARGE - 7);
  const allCodes = small.concat(big);
  await sleep(1500);
  const mem0 = process.memoryUsage().rss;
  const t1 = Date.now();
  d = await discoverAll(24);
  const dt = Date.now() - t1;
  check(`DISC large: all ${LARGE + 1} active meetings discoverable page by page (24 per page, ${d.pages} pages)`, d.total === LARGE + 1 && allCodes.every(c => d.seen.has(c)) && d.seen.has("TV0001"), `total ${d.total}, seen ${d.seen.size}`);
  check("DISC no fixed maximum: total = every running meeting, no meeting dropped after page 1", d.seen.size === LARGE + 1, d.seen.size);
  r = await req("GET", "/api/admin/monitor/meetings", { admin: A });
  check(`DISC the unpaged list (old API) also returns all ${LARGE + 1}`, (r.body.meetings || []).length === LARGE + 1, (r.body.meetings || []).length);
  r = await req("GET", `/api/admin/monitor/meetings?page=${d.pages}&pageSize=24&status=active`, { admin: A });
  check("DISC the last page can be opened directly", r.status === 200 && r.body.items.length === ((LARGE + 1) % 24 || 24), r.body.items.length);
  r = await req("GET", `/api/admin/monitor/meetings?page=1&pageSize=100000`, { admin: A });
  check("DISC one response is capped at 100 cards (page size only) while total stays complete", r.body.items.length === 100 && r.body.total === LARGE + 1 && r.body.pages === Math.ceil((LARGE + 1) / 100), `${r.body.items.length} ${r.body.total}`);
  console.log(`      timing: ${LARGE} meetings created in ${Date.now() - t0} ms; all ${d.pages} pages read in ${dt} ms (${(dt / d.pages).toFixed(1)} ms/page); test process RSS ${(mem0 / 1048576).toFixed(0)} MB`);
  // search
  const target = big[Math.floor(big.length * 0.9)], ti = Number(target.slice(2));
  r = await req("GET", `/api/admin/monitor/meetings?page=1&q=${target}`, { admin: A });
  check("SEARCH by meeting code finds a meeting far beyond the first page", r.body.total === 1 && r.body.items[0].code === target, JSON.stringify(r.body.items.map(x => x.code)));
  r = await req("GET", `/api/admin/monitor/meetings?page=1&q=${encodeURIComponent("Guest " + ti)}`, { admin: A });
  check("SEARCH by participant name finds it", r.body.items.some(x => x.code === target), r.body.total);
  r = await req("GET", `/api/admin/monitor/meetings?page=1&q=zzzz-nothing`, { admin: A });
  check("SEARCH no match -> empty page, totals still shown", r.body.total === 0 && r.body.items.length === 0 && r.body.totalActive === LARGE + 1, JSON.stringify({ t: r.body.total, a: r.body.totalActive }));
  // meetings end while the admin pages through: everyone leaves 5 meetings
  const leaving = big.slice(0, 5);
  for (const code of leaving) { const i = Number(code.slice(2)); await req("POST", "/api/signal/" + code, { user: users[i % 40], body: { type: "peer-left", sender: "h" + i, data: {} } }); await req("POST", "/api/signal/" + code, { user: users[(i + 1) % 40], body: { type: "peer-left", sender: "g" + i, data: {} } }); }
  // a new meeting starts
  const added = await makeMeetings(LARGE + 50, 1);
  await sleep(1500);
  d = await discoverAll(50);
  check("LIVE meetings that ended disappear from Active, a new meeting appears", leaving.every(c => !d.seen.has(c)) && d.seen.has(added[0]) && d.total === LARGE + 1 - 5 + 1, `total ${d.total}`);
  r = await req("GET", `/api/admin/monitor/meetings?page=1&pageSize=50&status=ended`, { admin: A });
  check("FILTER Ended lists the meetings that just ended (with participant names)", leaving.every(c => r.body.items.some(x => x.code === c)) && r.body.items.every(x => x.status === "ended") && (r.body.items.find(x => x.code === leaving[0]).participants || []).length === 2, r.body.total);
  r = await req("GET", `/api/admin/monitor/meetings?page=1&pageSize=50&status=all&q=${leaving[0]}`, { admin: A });
  check("FILTER All includes ended meetings in search", r.body.items.some(x => x.code === leaving[0] && x.status === "ended"), r.body.total);
  r = await req("GET", `/api/admin/monitor/meetings?page=1&pageSize=50&status=ended`, { user: TA });
  check("SEC paging API refuses a normal user (403)", r.status === 403, r.status);

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
