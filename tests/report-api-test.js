// 2.2.1 Activity Reports (API): the owner's page uploads what happened, the session ends, the server builds ONE PDF
// for the session and both participants (only them) can list, view and download it; the dashboard lists it too.
process.env.PORT = process.env.PORT || "3117";
process.env.REPORT_BUILD_DELAY_MS = "600";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.2";
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const harness = require(path.join(__dirname, "harness.js"));
const makeMeeting = require(path.join(__dirname, "access-helper.js"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const BASE = "http://localhost:" + process.env.PORT;
const tok = id => jwt.sign({ id }, "test-secret");
const OWNER = "b00000000000000000000001", REQ = "b00000000000000000000002", STRANGER = "b00000000000000000000009";
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const call = async (method, p, token, body, headers = {}) => {
  const r = await fetch(BASE + p, { method, headers: { ...(body && !Buffer.isBuffer(body) ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: "Bearer " + token } : {}), ...headers }, body: Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = {}; try { json = JSON.parse(buf.toString()); } catch {}
  return { status: r.status, body: json, buf, headers: r.headers };
};
const nonce = () => crypto.randomBytes(12).toString("hex");
// a real small JPEG (8x8 grey), as a canvas would make it
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAIAAgBAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AKp//9k=", "base64");

(async () => {
  await sleep(800);
  harness.userStore.push({ _id: STRANGER, name: "Stranger", email: "x@example.com" });
  const m = await makeMeeting(BASE, harness, { owner: OWNER, requester: REQ });
  const { sid, token } = await m.grant();
  const act = await call("POST", "/api/access/ext/activate", null, { sid, token, nonce: nonce() });
  check("session activated", act.status === 200, String(act.status));

  // uploads: only the owner of the shared computer may record
  const t0 = Date.now();
  const events = [
    { t: t0, k: "start" }, { t: t0 + 1000, k: "page", url: "http://alpha.test/home", title: "Alpha Home" },
    { t: t0 + 2000, k: "click", x: 0.4, y: 0.3, button: "left", where: "Alpha Home" },
    { t: t0 + 3000, k: "type", text: "secret search words", enter: true, where: "Alpha Home" },
    { t: t0 + 3500, k: "tabopen", url: "http://beta.test/", title: "Beta" },
    { t: t0 + 4000, k: "bogus", text: "dropped" }, { t: "x", k: "click" }
  ];
  const rq = await call("POST", `/api/reports/${sid}/events`, tok(REQ), { events, tz: 300 });
  check("the person in control cannot upload to the report", rq.status === 403, String(rq.status));
  const up = await call("POST", `/api/reports/${sid}/events`, tok(OWNER), { events, tz: 300 });
  check("owner uploads events (invalid ones dropped)", up.status === 200 && up.body.saved === 5, JSON.stringify(up.body));
  const sh = await call("POST", `/api/reports/${sid}/shot?t=${t0 + 1500}&reason=Page%20opened&where=Alpha%20Home`, tok(OWNER), JPEG, { "Content-Type": "image/jpeg" });
  check("owner uploads a screenshot (JPEG)", sh.status === 200 && sh.body.n === 1, JSON.stringify(sh.body));
  const bad = await call("POST", `/api/reports/${sid}/shot`, tok(OWNER), Buffer.from("not a jpeg at all, just some text bytes................................................................................................"), { "Content-Type": "image/jpeg" });
  check("a non-JPEG upload is refused", bad.status === 400, String(bad.status));

  // no report while the session runs
  const before = await call("GET", `/api/reports?code=${m.code}`, tok(OWNER));
  check("no report while access is running", before.status === 200 && before.body.reports.length === 0);

  // revoke -> one report for both
  await m.end(sid, "owner");
  let list = null;
  for (let i = 0; i < 30 && !list; i++) { await sleep(200); const r = await call("GET", `/api/reports?code=${m.code}`, tok(OWNER)); if (r.body.reports && r.body.reports[0] && r.body.reports[0].status === "ready") list = r.body.reports; }
  check("after revoke the report is ready (one per session)", !!list && list.length === 1 && list[0].id === sid, JSON.stringify(list && list.map(x => x.status)));
  const rl = await call("GET", `/api/reports?code=${m.code}`, tok(REQ));
  check("the person in control sees the same report", rl.body.reports && rl.body.reports.length === 1 && rl.body.reports[0].id === sid && rl.body.reports[0].role === "requester");
  const sl = await call("GET", `/api/reports?code=${m.code}`, tok(STRANGER));
  check("someone else sees no report", sl.body.reports && sl.body.reports.length === 0);
  const r0 = list[0];
  check("report counts: 1 page + 1 tab, 1 click, 1 text, 1 screenshot", r0.counts.clicks === 1 && r0.counts.typed === 1 && r0.counts.screenshots === 1 && r0.counts.pages === 2, JSON.stringify(r0.counts));

  // both pages got "report-ready"
  const msgs = async (pid, who) => (await call("GET", `/api/signal/${m.code}?after=0&me=${pid}`, tok(who))).body.messages || [];
  const om = (await msgs(m.ownerPid, OWNER)).filter(x => x.type === "report-ready" && x.sender === "__server__");
  const qm = (await msgs(m.reqPid, REQ)).filter(x => x.type === "report-ready" && x.sender === "__server__");
  check("both participants are told 'report-ready'", om.length >= 1 && qm.length >= 1 && om[0].data.report.id === sid && qm[0].data.report.id === sid);

  // view / download with the ticket link
  const pdf = await call("GET", r0.viewUrl);
  check("View: the PDF opens with the link (inline)", pdf.status === 200 && pdf.headers.get("content-type") === "application/pdf" && /inline/.test(pdf.headers.get("content-disposition")) && pdf.buf.slice(0, 5).toString() === "%PDF-", pdf.headers.get("content-disposition"));
  const dl = await call("GET", r0.downloadUrl);
  check("Download: attachment with a clear file name", dl.status === 200 && /attachment; filename="CloudDesk-Activity-Report-/.test(dl.headers.get("content-disposition")));
  const text = pdf.buf.toString("latin1");
  check("the PDF holds pages and the embedded screenshot", /\/Type \/Page /.test(text) && /\/Subtype \/Image/.test(text) && /%%EOF/.test(text));
  const hexOf = s => Buffer.from(s, "latin1").toString("hex");
  check("the PDF contains the typed text and the page address", text.includes(hexOf("secret search words")) && text.includes(hexOf("http://alpha.test/home")));
  const other = await call("GET", r0.viewUrl.replace(/t=[^&]+/, "t=" + jwt.sign({ rid: sid, uid: STRANGER, typ: "report" }, "test-secret")));
  check("a ticket of another account cannot open it", other.status === 404, String(other.status));
  const noT = await call("GET", `/api/reports/${sid}/pdf`);
  check("no ticket, no login -> refused", noT.status === 401);
  const th = await call("GET", r0.thumbUrl);
  check("preview picture (first screenshot) is served", th.status === 200 && th.headers.get("content-type") === "image/jpeg");

  // a late screenshot (the last screen) rebuilds the same report
  const late = await call("POST", `/api/reports/${sid}/shot?t=${Date.now()}&reason=Last%20screen`, tok(OWNER), JPEG, { "Content-Type": "image/jpeg" });
  let rebuilt = null;
  for (let i = 0; i < 30 && !rebuilt; i++) { await sleep(250); const r = await call("GET", `/api/reports?code=${m.code}`, tok(OWNER)); if (r.body.reports[0].counts.screenshots === 2) rebuilt = r.body.reports[0]; }
  check("an upload just after the end updates the same PDF", late.status === 200 && !!rebuilt && rebuilt.version >= 2 && rebuilt.id === sid);

  // a new access session -> a new, separate report
  await sleep(400);
  const g2 = await m.grant();
  await call("POST", "/api/access/ext/activate", null, { sid: g2.sid, token: g2.token, nonce: nonce() });
  await m.end(g2.sid, "requester");
  let two = null;
  for (let i = 0; i < 30 && !two; i++) { await sleep(200); const r = await call("GET", `/api/reports?code=${m.code}`, tok(REQ)); if (r.body.reports.length === 2 && r.body.reports.every(x => x.status === "ready")) two = r.body.reports; }
  check("access again -> a NEW PDF (two reports, one per session)", !!two && two[1].id === g2.sid);

  // a request that never ran (rejected) makes no report
  await sleep(400);
  const rr = await call("POST", "/api/access/request", tok(REQ), { code: m.code, me: m.reqPid, to: m.ownerPid });
  await call("POST", `/api/access/${rr.body.session.id}/decision`, tok(OWNER), { code: m.code, me: m.ownerPid, accept: false });
  await sleep(1200);
  check("a rejected request makes no report", (await call("GET", `/api/reports?code=${m.code}`, tok(OWNER))).body.reports.length === 2);

  // dashboard: the meeting row lists its PDFs
  harness.meetingStore.push({ _id: "mt1", userId: OWNER, roomCode: m.code, startedAt: new Date(t0 - 60000), endedAt: null, lastSeenAt: new Date(), durationSeconds: 0 });
  const st = await call("GET", "/api/meetings/stats", tok(OWNER));
  const row = (st.body.recent || []).find(x => x.code === m.code);
  check("dashboard: the meeting row carries its activity reports (view + download links)", !!row && row.reports.length === 2 && /\/pdf\?t=/.test(row.reports[0].viewUrl) && /dl=1/.test(row.reports[0].downloadUrl), JSON.stringify(row && row.reports.length));

  m.stop();
  const failed = results.filter(x => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  try { fs.rmSync(process.env.REPORTS_DIR, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
