// Test helper: a real meeting on the test server with two members kept "in the meeting", and real Chrome Access
// approvals made through the API exactly as the meeting pages make them. Returns the signed grant + token that the
// owner's page would hand to its extension.
const path = require("path");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const GOOD_PROOF = { extensionId: "omakekhcanddbmndagcibjkgpialjihc", version: "1.8.0" };
const tok = id => jwt.sign({ id }, "test-secret");

module.exports = async function makeMeeting(BASE, harness, { owner = "b00000000000000000000001", requester = "b00000000000000000000002" } = {}) {
  harness.userStore.push({ _id: owner, name: "Owner Person", email: "owner@example.com" }, { _id: requester, name: "Helper Person", email: "helper@example.com" });
  const call = async (method, p, token, body) => {
    const r = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const code = "EX" + Math.random().toString(36).slice(2, 6).toUpperCase();
  await call("POST", "/api/rooms", tok(owner), { name: "Ext test", code, options: { browserControl: true }, extensionProof: GOOD_PROOF });
  const ownerPid = "own-" + Date.now(), reqPid = "req-" + Date.now();
  await call("POST", "/api/signal/" + code, tok(owner), { type: "peer-join", sender: ownerPid, data: { role: "host" } });
  await call("POST", "/api/signal/" + code, tok(requester), { type: "peer-join", sender: reqPid, data: { role: "guest" } });
  const keep = setInterval(() => {
    call("GET", `/api/signal/${code}?after=0&me=${ownerPid}`, tok(owner));
    call("GET", `/api/signal/${code}?after=0&me=${reqPid}`, tok(requester));
  }, 1000);
  return {
    code, ownerPid, reqPid,
    async grant() {
      let r = await call("POST", "/api/access/request", tok(requester), { code, me: reqPid, to: ownerPid });
      for (let i = 0; i < 20 && r.status === 429; i++) { await new Promise(res => setTimeout(res, 250)); r = await call("POST", "/api/access/request", tok(requester), { code, me: reqPid, to: ownerPid }); }
      if (r.status !== 201) throw new Error("request failed: " + r.status + " " + JSON.stringify(r.body));
      const d = await call("POST", `/api/access/${r.body.session.id}/decision`, tok(owner), { code, me: ownerPid, accept: true, extensionProof: GOOD_PROOF });
      if (d.status !== 200) throw new Error("decision failed: " + d.status + " " + JSON.stringify(d.body));
      return { sid: r.body.session.id, grant: d.body.grant, token: d.body.token };
    },
    end: (sid, who = "owner") => call("POST", `/api/access/${sid}/end`, tok(who === "owner" ? owner : requester), { code, me: who === "owner" ? ownerPid : reqPid }),
    state: async sid => {
      const r = await call("GET", `/api/access/current?code=${code}&me=${ownerPid}`, tok(owner));
      const s = (r.body.sessions || []).find(x => x.id === sid);
      return s ? s.state : "";
    },
    stop: () => clearInterval(keep)
  };
};
