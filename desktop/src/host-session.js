/*
 * One Desktop Access session on the owner's computer. Runs in the app's main process, not in the web page: it talks to
 * the CloudDesk server directly and input is only applied while the server keeps answering "valid".
 * Any "no", a time limit, or repeated silence ends it at once.
 */
const crypto = require("crypto");

const CHECK_EVERY_MS = 3000;
const MAX_NETWORK_FAILURES = 3;

function readAnswer(json, sid, nonce) {
  try {
    const part = String(json.answer.payload).replace(/-/g, "+").replace(/_/g, "/");
    const a = JSON.parse(Buffer.from(part, "base64").toString("utf8"));
    if (a.typ !== "check" || a.sid !== sid || a.nonce !== nonce) return null;     // an old or foreign answer is ignored
    return a;
  } catch { return null; }
}

class HostSession {
  constructor({ server, sid, token, fetchImpl, onEnded }) {
    this.server = server; this.sid = sid; this.token = token; this.fetch = fetchImpl; this.onEnded = onEnded;
    this.active = false; this.paused = false; this.failures = 0; this.timer = null; this.ended = false; this.expires = 0;
  }
  async call(path, extra) {
    const nonce = crypto.randomBytes(18).toString("base64url");
    const r = await this.fetch(`${this.server}/api/access/ext/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sid: this.sid, token: this.token, nonce, ...extra })
    });
    const json = await r.json().catch(() => ({}));
    return { status: r.status, answer: readAnswer(json, this.sid, nonce) };
  }
  async activate() {
    let res;
    try { res = await this.call("activate"); }
    catch (err) { return { ok: false, message: "Could not reach the CloudDesk server: " + err.message }; }
    if (!res.answer || res.answer.valid !== true) return { ok: false, message: (res.answer && res.answer.reason) || "The server did not allow this session." };
    this.active = true;
    this.expires = Number(res.answer.exp) || 0;
    this.timer = setInterval(() => this.check(), CHECK_EVERY_MS);
    return { ok: true };
  }
  async check() {
    if (!this.active) return;
    if (this.expires && Date.now() > this.expires) return this.finish("The session time limit was reached", false);
    let res;
    try { res = await this.call("check"); }
    catch { if (++this.failures >= MAX_NETWORK_FAILURES) this.finish("The connection to the CloudDesk server was lost", true); return; }
    if (!this.active) return;
    if (res.status === 429) return;                                                // only too soon after the last check
    if (!res.answer) { if (++this.failures >= MAX_NETWORK_FAILURES) this.finish("The CloudDesk server stopped answering", true); return; }
    this.failures = 0;
    if (res.answer.valid !== true) this.finish(res.answer.reason || "Desktop Access ended", false);
  }
  // notify: tell the server (the owner stopped it here). Otherwise the server already knows.
  finish(reason, notify) {
    if (this.ended) return;
    this.ended = true; this.active = false;
    clearInterval(this.timer); this.timer = null;
    if (notify) this.call("end", { reason: String(reason || "").slice(0, 200) }).catch(() => {});
    this.onEnded(reason);
  }
}

module.exports = { HostSession, readAnswer };
