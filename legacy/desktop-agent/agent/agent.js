/**
 * CloudDesk Agent
 * ---------------
 * Ye chhota program us computer par chalta hai JIS KI SCREEN SHARE ho rahi hai (sharer).
 * Browser (CloudDesk website) is se ws://127.0.0.1:8765 par judta hai aur jab sharer "Yes" kare
 * to dusre bande ke mouse/keyboard events yahan aate hain, aur agent unhe asli computer par chalata hai.
 *
 * Safety:
 *  - Sirf 127.0.0.1 par sunta hai (network se koi connect nahi kar sakta)
 *  - Sirf allowed website (Origin) se connection leta hai
 *  - Jab tak website "enable" na bheje (sharer ne Yes kiya ho), koi event nahi chalta
 *  - Terminal me Ctrl+C dabane se foran band
 *
 * Chalane ka tareeqa:  npm install && npm start
 *   Dusre device se test: ALLOWED_ORIGINS="http://192.168.1.5:3000" npm start
 *   Bina asli control ke test: DRY_RUN=1 npm start
 */

const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT || 8765);
const DRY_RUN = process.env.DRY_RUN === "1";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map(s => s.trim())
  .filter(Boolean);

let nut = null;
if (!DRY_RUN) {
  nut = require("@nut-tree-fork/nut-js");
  nut.mouse.config.autoDelayMs = 0;
  nut.keyboard.config.autoDelayMs = 0;
}

/* ---------- Origin check ---------- */
function originAllowed(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.includes(origin);
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

/* ---------- Key map (browser KeyboardEvent.code -> nut-js Key) ---------- */
function buildKeyMap() {
  const map = {};
  if (!nut) return map;
  const K = nut.Key;
  const add = (code, name) => { if (K[name] !== undefined) map[code] = K[name]; };

  for (let c = 65; c <= 90; c++) {
    const L = String.fromCharCode(c);
    add("Key" + L, L);
  }
  for (let d = 0; d <= 9; d++) {
    add("Digit" + d, "Num" + d);
    add("Numpad" + d, "NumPad" + d);
  }
  for (let f = 1; f <= 12; f++) add("F" + f, "F" + f);

  Object.entries({
    ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
    Enter: "Enter", NumpadEnter: "Enter", Escape: "Escape", Tab: "Tab", Space: "Space",
    Backspace: "Backspace", Delete: "Delete", Insert: "Insert",
    Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
    ShiftLeft: "LeftShift", ShiftRight: "RightShift",
    ControlLeft: "LeftControl", ControlRight: "RightControl",
    AltLeft: "LeftAlt", AltRight: "RightAlt",
    MetaLeft: "LeftSuper", MetaRight: "RightSuper",
    CapsLock: "CapsLock",
    Minus: "Minus", Equal: "Equal", BracketLeft: "LeftBracket", BracketRight: "RightBracket",
    Backslash: "Backslash", Semicolon: "Semicolon", Quote: "Quote", Comma: "Comma",
    Period: "Period", Slash: "Slash", Backquote: "Grave",
    NumpadAdd: "Add", NumpadSubtract: "Subtract", NumpadMultiply: "Multiply",
    NumpadDivide: "Divide", NumpadDecimal: "Decimal"
  }).forEach(([code, name]) => add(code, name));

  return map;
}
const KEYMAP = buildKeyMap();

/* ---------- State ---------- */
let enabled = false;
let screenSize = { w: 1920, h: 1080 };
const pressedKeys = new Set();
const pressedButtons = new Set();
let activeSocket = null;

const isUnit = n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

async function refreshScreenSize() {
  if (DRY_RUN) return;
  try {
    screenSize = { w: await nut.screen.width(), h: await nut.screen.height() };
  } catch (err) {
    console.error("Screen size nahi mili, default use ho raha hai:", err.message);
  }
}

async function releaseEverything() {
  if (DRY_RUN) { pressedKeys.clear(); pressedButtons.clear(); return; }
  for (const key of pressedKeys) {
    try { await nut.keyboard.releaseKey(key); } catch {}
  }
  for (const button of pressedButtons) {
    try { await nut.mouse.releaseButton(button); } catch {}
  }
  pressedKeys.clear();
  pressedButtons.clear();
}

function toButton(b) {
  if (!nut) return b;
  return b === 2 ? nut.Button.RIGHT : b === 1 ? nut.Button.MIDDLE : nut.Button.LEFT;
}

async function moveTo(x, y) {
  if (!isUnit(x) || !isUnit(y)) return;

  const px = Math.round(x * (screenSize.w - 1));
  const py = Math.round(y * (screenSize.h - 1));

  if (DRY_RUN) {
    console.log(`[dry] move ${px},${py}`);
    return;
  }

  await nut.mouse.setPosition(new nut.Point(px, py));
}

/* ---------- Event execute ---------- */
async function perform(m) {
  switch (m.t) {
    case "mm":
      if (isUnit(m.x) && isUnit(m.y)) await moveTo(m.x, m.y);
      break;

    case "md":
    case "mu": {
      if (isUnit(m.x) && isUnit(m.y)) await moveTo(m.x, m.y);
      const button = toButton(m.b);
      if (m.t === "md") {
        pressedButtons.add(button);
        if (DRY_RUN) console.log("[dry] mouse down", m.b);
        else await nut.mouse.pressButton(button);
      } else {
        pressedButtons.delete(button);
        if (DRY_RUN) console.log("[dry] mouse up", m.b);
        else await nut.mouse.releaseButton(button);
      }
      break;
    }

    case "wh": {
      const dy = Number(m.dy) || 0;
      const dx = Number(m.dx) || 0;
      const sy = clamp(Math.round(Math.abs(dy) / 40) || (dy ? 1 : 0), 0, 20);
      const sx = clamp(Math.round(Math.abs(dx) / 40) || (dx ? 1 : 0), 0, 20);
      if (DRY_RUN) return console.log(`[dry] wheel dx=${dx} dy=${dy}`);
      if (sy) await (dy > 0 ? nut.mouse.scrollDown(sy) : nut.mouse.scrollUp(sy));
      if (sx) await (dx > 0 ? nut.mouse.scrollRight(sx) : nut.mouse.scrollLeft(sx));
      break;
    }

    case "kd":
    case "ku": {
      if (typeof m.c !== "string") break;
      const key = DRY_RUN ? m.c : KEYMAP[m.c];
      if (key === undefined) break;
      if (m.t === "kd") {
        pressedKeys.add(key);
        if (DRY_RUN) console.log("[dry] key down", m.c);
        else await nut.keyboard.pressKey(key);
      } else {
        pressedKeys.delete(key);
        if (DRY_RUN) console.log("[dry] key up", m.c);
        else await nut.keyboard.releaseKey(key);
      }
      break;
    }

    case "ka": // sab keys/buttons chhod do (focus gum hone par atke na)
      await releaseEverything();
      break;
  }
}

/* ---------- Ordered queue (mouse move coalesce) ---------- */
let chain = Promise.resolve();
let pendingMove = null;

function enqueue(m) {
  if (m.t === "mm") {
    const alreadyQueued = pendingMove !== null;
    pendingMove = m; // sirf latest position rakho
    if (alreadyQueued) return;
    chain = chain.then(async () => {
      const mv = pendingMove;
      pendingMove = null;
      if (mv) await perform(mv);
    }).catch(err => console.error(err.message));
    return;
  }
  chain = chain.then(() => perform(m)).catch(err => console.error(err.message));
}

/* ---------- WebSocket server ---------- */
const wss = new WebSocketServer({
  host: "127.0.0.1",
  port: PORT,
  maxPayload: 1024,
  verifyClient: ({ origin }) => {
    const ok = originAllowed(origin);
    if (!ok) console.warn("Blocked connection from origin:", origin || "(none)");
    return ok;
  }
});

wss.on("connection", ws => {
  if (activeSocket && activeSocket.readyState === 1) activeSocket.close();
  activeSocket = ws;

  ws.on("message", async raw => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.t !== "string") return;

    if (m.t === "enable") {
      await refreshScreenSize();
      enabled = true;
      console.log(`\n🔴 REMOTE CONTROL ON  (screen ${screenSize.w}x${screenSize.h})`);
      return;
    }
    if (m.t === "disable") {
      enabled = false;
      await releaseEverything();
      console.log("⚪ Remote control OFF");
      return;
    }
    if (!enabled) return; // ijazat ke baghair kuch nahi chalega
    enqueue(m);
  });

  ws.on("close", async () => {
    if (activeSocket === ws) {
      activeSocket = null;
      enabled = false;
      await releaseEverything();
      console.log("⚪ Browser disconnected, control OFF");
    }
  });
});

process.on("SIGINT", async () => {
  enabled = false;
  await releaseEverything();
  process.exit(0);
});

console.log(`CloudDesk Agent chal raha hai: ws://127.0.0.1:${PORT}${DRY_RUN ? "  (DRY RUN: asli control nahi hoga)" : ""}`);
console.log(
  ALLOWED_ORIGINS.length
    ? "Allowed origins: " + ALLOWED_ORIGINS.join(", ")
    : "Allowed origins: http://localhost:* aur http://127.0.0.1:* (dusre device ke liye ALLOWED_ORIGINS set karo)"
);
console.log("Band karne ke liye Ctrl+C dabao.");
