/* CloudDesk 2.4.0 - meeting page: silent admin live monitoring (office view).
   When an administrator views this meeting, this page sends ONLY its camera picture and the system view it is ALREADY
   sharing (screen share / Desktop Access / Chrome Access) to the admin's browser directly (WebRTC, peer to peer,
   video only). The microphone is never added and the server refuses any audio part, so sound can never reach the admin.
   The camera is never switched on for the admin: when it is off, this page sends nothing and the admin sees "camera off".
   No consent card and no "administrator is viewing" indicator are shown - the organisation's admin may monitor meetings.
   Uses from app.js: API_URL, authStore, cameraStream, micStream, screenStream, window.__cdMeetingId(), window.__cdSystemSource(). */
(() => {
  if (!document.getElementById("localVideo")) return;
  const POLL_MS = 2000;
  const code = () => { try { return (sessionStorage.getItem("clouddesk-room-code") || "").toUpperCase(); } catch { return ""; } };
  const me = () => { try { return window.__cdMeetingId ? window.__cdMeetingId() : ""; } catch { return ""; } };
  const token = () => { try { return authStore.get("clouddesk-token") || ""; } catch { return ""; } };
  const base = () => { try { return API_URL; } catch { return ""; } };
  const live = t => !!t && t.readyState === "live";
  const camTrack = () => { try { const t = cameraStream && cameraStream.getVideoTracks()[0]; return live(t) && t.enabled ? t : null; } catch { return null; } };
  const micOn = () => { try { return !!micStream && micStream.getAudioTracks().some(t => live(t) && t.enabled); } catch { return false; } };
  const screenOn = () => { try { return !!screenStream && screenStream.getVideoTracks().some(live); } catch { return false; } };
  const sysSource = () => { try { const x = window.__cdSystemSource ? window.__cdSystemSource() : null; return x && live(x.track) ? x : null; } catch { return null; } };

  async function api(path, body, raw) {
    const headers = { Authorization: "Bearer " + token() };
    if (body !== undefined && !raw) headers["Content-Type"] = "application/json";
    if (raw) headers["Content-Type"] = "application/octet-stream";
    const r = await fetch(base() + path, { method: body === undefined ? "GET" : "POST", headers, body: raw ? raw : body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, body: j };
  }

  const S = { monitor: null, monitorId: "", early: [], after: 0, polling: false, pc: null, pcMonitor: "", sender: null, sentTrack: null, sysSender: null, sentSys: null };

  let rtcConfig = null;
  async function iceConfig() {
    if (rtcConfig) return rtcConfig;
    try { const r = await fetch(base() + "/api/rtc-config", { headers: { Authorization: "Bearer " + token() } }); const j = await r.json(); rtcConfig = { iceServers: Array.isArray(j.iceServers) ? j.iceServers : [] }; }
    catch { rtcConfig = { iceServers: [] }; }
    return rtcConfig;
  }
  function closeMonitorPc() {
    if (S.pc) { try { S.pc.getSenders().forEach(s => { try { s.replaceTrack(null); } catch {} }); S.pc.close(); } catch {} }
    S.pc = null; S.pcMonitor = ""; S.sender = null; S.sentTrack = null; S.sysSender = null; S.sentSys = null;
  }
  async function syncMonitorTrack() {
    if (S.sender) { const t = camTrack(); if (t !== S.sentTrack) { S.sentTrack = t; try { await S.sender.replaceTrack(t); } catch { S.sentTrack = undefined; } } }  // camera off -> replaceTrack(null): the admin's picture stops
    if (S.sysSender) { const x = sysSource(), t = x ? x.track : null; if (t !== S.sentSys) { S.sentSys = t; try { await S.sysSender.replaceTrack(t); } catch { S.sentSys = undefined; } } }   // not taken: tried again
  }
  async function onMonitorSignal(msg, monitorId) {
    if (msg.type === "offer") {
      closeMonitorPc();
      const sdp = String((msg.data && msg.data.sdp) || "");
      if (/\nm=audio/.test(sdp)) return;                                 // never: the server refuses these too
      const pc = new RTCPeerConnection(await iceConfig());
      S.pc = pc; S.pcMonitor = monitorId;
      pc.onicecandidate = e => { if (S.pc === pc) api(`/api/monitor/${encodeURIComponent(code())}/signal`, { me: me(), monitorId, type: "ice", data: { candidate: e.candidate ? e.candidate.toJSON() : null } }); };
      await pc.setRemoteDescription({ type: "offer", sdp });
      for (const c of S.early.splice(0)) { try { await pc.addIceCandidate(c); } catch {} }
      // the admin's offer has 1 or 2 receive-only video parts: [0] = camera, [1] = system view
      const vids = pc.getTransceivers().filter(t => t.receiver && t.receiver.track && t.receiver.track.kind === "video");
      if (!vids.length) { closeMonitorPc(); return; }
      vids.forEach(t => { t.direction = "sendonly"; });
      S.sender = vids[0].sender; S.sentTrack = undefined;
      S.sysSender = vids[1] ? vids[1].sender : null; S.sentSys = undefined;
      await syncMonitorTrack();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const limit = async (snd, bitrate, scale, fps) => {                 // small pictures: the meeting keeps its bandwidth
        if (!snd) return;
        try { const p = snd.getParameters(); p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}]; p.encodings[0].maxBitrate = bitrate; p.encodings[0].scaleResolutionDownBy = scale; p.encodings[0].maxFramerate = fps; await snd.setParameters(p); } catch {}
      };
      await limit(S.sender, 250000, 2, 15);
      await limit(S.sysSender, 600000, 1.5, 10);
      const r = await api(`/api/monitor/${encodeURIComponent(code())}/signal`, { me: me(), monitorId, type: "answer", data: { sdp: pc.localDescription.sdp } });
      if (!r.ok) closeMonitorPc();
    } else if (msg.type === "ice" && !(S.pc && S.pcMonitor === monitorId)) {
      if (S.early.length < 50) S.early.push(msg.data && msg.data.candidate ? msg.data.candidate : null);   // overtook its offer: kept for it
    } else if (msg.type === "ice") {
      try { await S.pc.addIceCandidate(msg.data && msg.data.candidate ? msg.data.candidate : null); } catch {}
    }
  }

  async function poll() {
    if (S.polling || !code() || !me() || !token()) return;
    S.polling = true;
    try {
      const sx = sysSource();
      const q = `me=${encodeURIComponent(me())}&after=${S.after}&cam=${camTrack() ? 1 : 0}&mic=${micOn() ? 1 : 0}&screen=${screenOn() ? 1 : 0}&sys=${sx ? sx.kind : ""}`;
      const r = await api(`/api/monitor/${encodeURIComponent(code())}/state?${q}`);
      if (!r.ok) return;
      const m = r.body.monitor;
      if (!m || m.status !== "active") { closeMonitorPc(); S.monitorId = ""; S.after = 0; S.early = []; }   // no admin watching: tear the connection down
      else if (m.id !== S.monitorId) {
        // Another admin view: its messages are numbered from 1 again. This is the ONLY place that starts over: starting
        // over for every offer read the same offer twice, and the second answer left the admin with a dead connection.
        const asked = S.after;
        closeMonitorPc(); S.monitorId = m.id; S.after = 0; S.early = [];
        if (asked) { S.monitor = m; return; }                            // asked with the old number: the next poll gets them all
      }
      S.monitor = m;
      for (const s of r.body.signals || []) { S.after = Math.max(S.after, s.id); if (m && m.status === "active") await onMonitorSignal(s, m.id); }
      await syncMonitorTrack();
    } catch { /* the next poll tries again */ }
    finally { S.polling = false; }
  }

  setInterval(poll, POLL_MS);
  setInterval(() => { if (S.pc) syncMonitorTrack(); }, 500);            // camera switched off / on / changed: follow it quickly
  setTimeout(poll, 1500);
  window.addEventListener("pagehide", () => { closeMonitorPc(); });
  window.__cdPrivacy = { state: S, poll };                              // for the automated tests
})();
