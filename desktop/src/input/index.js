const fs = require("fs");
const { createEngine } = require("./engine");

/*
 * Returns { engine, backend } for this operating system, or { error } with a message for the person.
 *   Windows: koffi (native library) when it is shipped, otherwise the built-in PowerShell route (win32ps.js), which
 *            needs nothing installed. The normal installer uses the PowerShell route.
 *   macOS:   koffi (CoreGraphics).
 *   Tests:   CLOUDDESK_INPUT_LOG=<file> writes every applied command to that file (any operating system).
 */
function logBackend(file, getDisplayRect) {
  let rect = getDisplayRect();
  const w = line => { try { fs.appendFileSync(file, line + "\n"); } catch {} };
  const px = (x, y) => `${Math.round(rect.x + x * Math.max(rect.width - 1, 0))} ${Math.round(rect.y + y * Math.max(rect.height - 1, 0))}`;
  return {
    kind: "log",
    refreshDisplay() { rect = getDisplayRect(); },
    move: (x, y) => w("M " + px(x, y)),
    button: (b, down) => w(`B ${b} ${down ? "down" : "up"}`),
    wheel: (dx, dy) => w(`W ${dx} ${dy}`),
    key: (code, down) => w(`K ${code} ${down ? "down" : "up"}`),
    text: s => w("T " + s)
  };
}

function createInput(getDisplayRect) {
  if (process.env.CLOUDDESK_INPUT_LOG) { const backend = logBackend(process.env.CLOUDDESK_INPUT_LOG, getDisplayRect); return { engine: createEngine(backend), backend }; }
  if (process.platform !== "win32" && process.platform !== "darwin") return { error: "Desktop Access can share Windows and macOS computers only." };
  let koffi = null;
  try { koffi = require("koffi"); } catch (err) {
    if (process.platform === "darwin") return { error: "The input component could not be loaded: " + err.message };
  }
  try {
    const backend = process.platform === "win32"
      ? (koffi ? require("./win32").createWin32Backend(koffi, getDisplayRect) : require("./win32ps").createWin32PsBackend(getDisplayRect))
      : require("./darwin").createDarwinBackend(koffi, getDisplayRect);
    return { engine: createEngine(backend), backend };
  } catch (err) {
    return { error: "Remote input is not available on this computer: " + err.message };
  }
}

const hasKoffi = () => { try { require("koffi"); return true; } catch { return false; } };
// "" when input can be applied now, otherwise a message for the person (Windows without koffi: waits for PowerShell).
async function inputReady() {
  if (process.env.CLOUDDESK_INPUT_LOG || process.platform !== "win32" || hasKoffi()) return "";
  return require("./win32ps").ready();
}
function warmUpInput() {
  if (process.env.CLOUDDESK_INPUT_LOG || process.platform !== "win32" || hasKoffi()) return;
  require("./win32ps").warmUp();
}
function stopInput() { if (process.platform === "win32" && !hasKoffi()) { try { require("./win32ps").stop(); } catch {} } }

module.exports = { createInput, inputReady, warmUpInput, stopInput };
