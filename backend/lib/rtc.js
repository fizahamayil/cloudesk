// 2.3.0 WebRTC servers (STUN + optional TURN from backend/.env), shared by the meeting page and admin monitoring.
function iceServers() {
  const list = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
  const urls = String(process.env.TURN_URLS || "").split(",").map(s => s.trim()).filter(u => /^turns?:/i.test(u));
  if (urls.length) list.push({ urls, username: process.env.TURN_USERNAME || "", credential: process.env.TURN_CREDENTIAL || "" });
  return { iceServers: list, turn: urls.length > 0 };
}
module.exports = { iceServers };
