/*
 * Windows input through SendInput in user32.dll, called directly from this process (no helper program).
 *
 * INPUT is 40 bytes on 64-bit Windows and is written by hand into a Buffer, so nothing is converted per call:
 *   0 type | mouse: 8 dx, 12 dy, 16 mouseData, 20 dwFlags | keyboard: 8 wVk, 10 wScan, 12 dwFlags
 *
 * Moves use absolute coordinates over the whole virtual desktop, which is the real system cursor: there is no drawn
 * cursor, so no second cursor can appear.
 */
const KEYMAP = require("./keymap");

const INPUT_SIZE = 40, TYPE_MOUSE = 0, TYPE_KEYBOARD = 1;
const M_MOVE = 0x0001, M_WHEEL = 0x0800, M_HWHEEL = 0x1000, M_VIRTUALDESK = 0x4000, M_ABSOLUTE = 0x8000;
const BUTTON_FLAGS = { 0: [0x0002, 0x0004], 1: [0x0020, 0x0040], 2: [0x0008, 0x0010] };   // [down, up]
const K_EXTENDED = 0x0001, K_KEYUP = 0x0002, K_UNICODE = 0x0004, K_SCANCODE = 0x0008;
const SM_XVIRTUALSCREEN = 76, SM_YVIRTUALSCREEN = 77, SM_CXVIRTUALSCREEN = 78, SM_CYVIRTUALSCREEN = 79;
const WHEEL_UNITS_PER_PIXEL = 1.2;                 // browsers report 100 px per notch; Windows uses 120 units

function writeMouse(buf, at, dx, dy, data, flags) {
  buf.fill(0, at, at + INPUT_SIZE);
  buf.writeUInt32LE(TYPE_MOUSE, at);
  buf.writeInt32LE(dx, at + 8);
  buf.writeInt32LE(dy, at + 12);
  buf.writeInt32LE(data, at + 16);
  buf.writeUInt32LE(flags >>> 0, at + 20);
}
function writeKey(buf, at, scan, flags) {
  buf.fill(0, at, at + INPUT_SIZE);
  buf.writeUInt32LE(TYPE_KEYBOARD, at);
  buf.writeUInt16LE(scan, at + 10);
  buf.writeUInt32LE(flags >>> 0, at + 12);
}

// rect: the shared display in physical pixels. virtualRect: the whole virtual desktop in physical pixels.
function toAbsolute(nx, ny, rect, virt) {
  const px = rect.x + nx * Math.max(rect.width - 1, 0);
  const py = rect.y + ny * Math.max(rect.height - 1, 0);
  return {
    dx: Math.round(((px - virt.x) * 65535) / Math.max(virt.width - 1, 1)),
    dy: Math.round(((py - virt.y) * 65535) / Math.max(virt.height - 1, 1))
  };
}

function createWin32Backend(koffi, getDisplayRect) {
  const user32 = koffi.load("user32.dll");
  const SendInput = user32.func("__stdcall", "SendInput", "uint32", ["uint32", "void *", "int32"]);
  const GetSystemMetrics = user32.func("__stdcall", "GetSystemMetrics", "int32", ["int32"]);

  const one = Buffer.alloc(INPUT_SIZE);
  const sendOne = () => SendInput(1, one, INPUT_SIZE);
  const virtualRect = () => ({
    x: GetSystemMetrics(SM_XVIRTUALSCREEN), y: GetSystemMetrics(SM_YVIRTUALSCREEN),
    width: GetSystemMetrics(SM_CXVIRTUALSCREEN), height: GetSystemMetrics(SM_CYVIRTUALSCREEN)
  });
  let rect = getDisplayRect(), virt = virtualRect();

  return {
    refreshDisplay() { rect = getDisplayRect(); virt = virtualRect(); },
    move(x, y) {
      const a = toAbsolute(x, y, rect, virt);
      writeMouse(one, 0, a.dx, a.dy, 0, M_MOVE | M_ABSOLUTE | M_VIRTUALDESK);
      sendOne();
    },
    button(b, down) {
      writeMouse(one, 0, 0, 0, 0, BUTTON_FLAGS[b][down ? 0 : 1]);
      sendOne();
    },
    wheel(dx, dy) {
      if (dy) { writeMouse(one, 0, 0, 0, Math.round(-dy * WHEEL_UNITS_PER_PIXEL), M_WHEEL); sendOne(); }
      if (dx) { writeMouse(one, 0, 0, 0, Math.round(dx * WHEEL_UNITS_PER_PIXEL), M_HWHEEL); sendOne(); }
    },
    key(code, down) {
      const k = KEYMAP[code];
      writeKey(one, 0, k.scan, K_SCANCODE | (k.ext ? K_EXTENDED : 0) | (down ? 0 : K_KEYUP));
      sendOne();
    },
    text(str) {
      const buf = Buffer.alloc(str.length * 2 * INPUT_SIZE);
      for (let i = 0; i < str.length; i++) {
        const unit = str.charCodeAt(i);
        writeKey(buf, i * 2 * INPUT_SIZE, unit, K_UNICODE);
        writeKey(buf, (i * 2 + 1) * INPUT_SIZE, unit, K_UNICODE | K_KEYUP);
      }
      SendInput(str.length * 2, buf, INPUT_SIZE);
    }
  };
}

module.exports = { createWin32Backend, toAbsolute, INPUT_SIZE };
