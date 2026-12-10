/*
 * Applies the remote person's input. Everything arriving here came from a web page over the network, so every field
 * is checked again. The engine remembers what is held down, so nothing can stay stuck when a session ends.
 *
 * Each move goes straight to the operating system in the same tick: no queue and no timers, which is what makes the
 * pointer fast. (Old builds went through nut.js, which awaits and delays between actions.)
 */
const KEYMAP = require("./keymap");

const isUnit = n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
const BUTTONS = new Set([0, 1, 2]);                // left, middle, right
const WHEEL_LIMIT = 4000;
const MAX_PER_SECOND = 2000;

function createEngine(backend) {
  const keys = new Set(), buttons = new Set();
  let sec = 0, count = 0;

  function releaseAll() {
    for (const code of [...keys].reverse()) { try { backend.key(code, false); } catch {} }
    for (const b of buttons) { try { backend.button(b, false); } catch {} }
    keys.clear(); buttons.clear();
  }

  function apply(m) {
    if (!m || typeof m !== "object") return;
    const now = Math.floor(Date.now() / 1000);
    if (now !== sec) { sec = now; count = 0; }
    if (++count > MAX_PER_SECOND) return;

    switch (m.k) {
      case "m":
        if (isUnit(m.x) && isUnit(m.y)) backend.move(m.x, m.y);
        break;
      case "d":
      case "u": {
        if (!isUnit(m.x) || !isUnit(m.y) || !BUTTONS.has(m.b)) return;
        const down = m.k === "d";
        backend.move(m.x, m.y);                    // the click always lands exactly where the person clicked
        backend.button(m.b, down);
        if (down) buttons.add(m.b); else buttons.delete(m.b);
        break;
      }
      case "w": {
        const clamp = v => (Number.isFinite(v) ? Math.max(-WHEEL_LIMIT, Math.min(WHEEL_LIMIT, Math.round(v))) : 0);
        const dx = clamp(m.dx), dy = clamp(m.dy);
        if (dx || dy) backend.wheel(dx, dy);
        break;
      }
      case "kd":
      case "ku": {
        if (typeof m.c !== "string" || !Object.prototype.hasOwnProperty.call(KEYMAP, m.c)) return;
        const down = m.k === "kd";
        backend.key(m.c, down);
        if (down) keys.add(m.c); else keys.delete(m.c);
        break;
      }
      case "t":
        if (typeof m.text === "string" && m.text) backend.text(m.text.slice(0, 2000));
        break;
      case "c": {                                  // a short key combination from the toolbar (Windows key, Alt+Tab)
        if (!Array.isArray(m.keys) || !m.keys.length || m.keys.length > 4) return;
        if (!m.keys.every(c => typeof c === "string" && Object.prototype.hasOwnProperty.call(KEYMAP, c))) return;
        m.keys.forEach(c => backend.key(c, true));
        [...m.keys].reverse().forEach(c => backend.key(c, false));
        break;
      }
      case "r":
        releaseAll();
        break;
    }
  }
  return { apply, releaseAll };
}

module.exports = { createEngine };
