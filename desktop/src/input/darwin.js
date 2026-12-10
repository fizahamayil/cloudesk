/*
 * macOS input through CoreGraphics, called directly from this process. Needs the Accessibility permission, which
 * macOS grants per app (src/main.js checks it and opens the right settings page).
 */
const KEYMAP = require("./keymap");

const CG_HID_TAP = 0;
const LEFT_DOWN = 1, LEFT_UP = 2, RIGHT_DOWN = 3, RIGHT_UP = 4, MOVED = 5, LEFT_DRAG = 6, RIGHT_DRAG = 7, OTHER_DOWN = 25, OTHER_UP = 26, OTHER_DRAG = 27;
const CLICK_STATE_FIELD = 1;
const CG_BUTTON = { 0: 0, 2: 1, 1: 2 };            // browser button -> CoreGraphics button
const DOWN = { 0: LEFT_DOWN, 2: RIGHT_DOWN, 1: OTHER_DOWN }, UP = { 0: LEFT_UP, 2: RIGHT_UP, 1: OTHER_UP };
const DRAG = { 0: LEFT_DRAG, 2: RIGHT_DRAG, 1: OTHER_DRAG };
const MOD_FLAGS = { ShiftLeft: 0x20000, ShiftRight: 0x20000, ControlLeft: 0x40000, ControlRight: 0x40000, AltLeft: 0x80000, AltRight: 0x80000, MetaLeft: 0x100000, MetaRight: 0x100000 };
const DOUBLE_CLICK_MS = 400;
let CGPoint = null;

function createDarwinBackend(koffi, getDisplayRect) {
  const cg = koffi.load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices");
  CGPoint = CGPoint || koffi.struct("CGPoint", { x: "double", y: "double" });   // a named type can be defined only once
  const CGEventCreateMouseEvent = cg.func("CGEventCreateMouseEvent", "void *", ["void *", "uint32", CGPoint, "uint32"]);
  const CGEventCreateKeyboardEvent = cg.func("CGEventCreateKeyboardEvent", "void *", ["void *", "uint16", "bool"]);
  const CGEventCreateScrollWheelEvent = cg.func("CGEventCreateScrollWheelEvent", "void *", ["void *", "uint32", "uint32", "int32", "..."]);
  const CGEventKeyboardSetUnicodeString = cg.func("CGEventKeyboardSetUnicodeString", "void", ["void *", "ulong", "void *"]);
  const CGEventSetIntegerValueField = cg.func("CGEventSetIntegerValueField", "void", ["void *", "uint32", "int64"]);
  const CGEventSetFlags = cg.func("CGEventSetFlags", "void", ["void *", "uint64"]);
  const CGEventPost = cg.func("CGEventPost", "void", ["uint32", "void *"]);
  const CFRelease = cg.func("CFRelease", "void", ["void *"]);

  let rect = getDisplayRect();
  let last = { x: rect.x, y: rect.y };
  const held = new Set();
  const modifiers = new Set();
  let lastClick = { b: -1, at: 0, count: 0 };
  const post = ev => { CGEventPost(CG_HID_TAP, ev); CFRelease(ev); };
  const flags = () => { let f = 0; for (const c of modifiers) f |= MOD_FLAGS[c]; return f; };

  return {
    refreshDisplay() { rect = getDisplayRect(); },
    move(nx, ny) {
      last = { x: rect.x + nx * Math.max(rect.width - 1, 0), y: rect.y + ny * Math.max(rect.height - 1, 0) };
      const b = held.values().next().value;
      const type = b === undefined ? MOVED : DRAG[b];
      const ev = CGEventCreateMouseEvent(null, type, last, b === undefined ? 0 : CG_BUTTON[b]);
      CGEventSetFlags(ev, flags());
      post(ev);
    },
    button(b, down) {
      if (down) {
        const now = Date.now();
        lastClick = { b, at: now, count: lastClick.b === b && now - lastClick.at < DOUBLE_CLICK_MS ? lastClick.count + 1 : 1 };
        held.add(b);
      } else held.delete(b);
      const ev = CGEventCreateMouseEvent(null, down ? DOWN[b] : UP[b], last, CG_BUTTON[b]);
      CGEventSetIntegerValueField(ev, CLICK_STATE_FIELD, lastClick.count);
      CGEventSetFlags(ev, flags());
      post(ev);
    },
    wheel(dx, dy) {
      post(CGEventCreateScrollWheelEvent(null, 0, 2, -dy, "int32", -dx));
    },
    key(code, down) {
      if (MOD_FLAGS[code]) { if (down) modifiers.add(code); else modifiers.delete(code); }
      const ev = CGEventCreateKeyboardEvent(null, KEYMAP[code].mac, down);
      CGEventSetFlags(ev, flags());
      post(ev);
    },
    text(str) {
      for (const ch of str) {
        const u = Buffer.from(ch, "utf16le");
        for (const down of [true, false]) {
          const ev = CGEventCreateKeyboardEvent(null, 0, down);
          CGEventKeyboardSetUnicodeString(ev, u.length / 2, u);
          post(ev);
        }
      }
    }
  };
}

module.exports = { createDarwinBackend };
