/*
 * Main-process side of Desktop Access input. Runs the input engine in a separate utility process (worker.js) so remote
 * mouse/keyboard events never depend on the app's main (UI) thread - see worker.js for why (CloudDesk's own window
 * buttons, e.g. Minimize, did not respond). Where utilityProcess is not available (automated tests with a stand-in
 * Electron) the engine runs in this process as before.
 *
 *   probe(rect)            -> "" or a message: can input work on this computer?
 *   inputReady()           -> "" or a message: is the Windows helper running?
 *   warmUpInput()          start the helper early, so Allow is instant
 *   startInput(getRect)    -> { engine, backend, rendererPort } | { error }   (after Accept + Allow + server confirmation)
 *   stopInput()            on quit
 */
const path = require("path");
const local = require("./index");
let electron = null;
try { electron = require("electron"); } catch {}

const useWorker = () => !process.env.CLOUDDESK_INPUT_IN_MAIN && !!(electron && electron.utilityProcess && typeof electron.utilityProcess.fork === "function" && electron.MessageChannelMain);
let worker = null, seq = 0;
const waiting = new Map();

function ensureWorker() {
  if (worker || !useWorker()) return worker;
  worker = electron.utilityProcess.fork(path.join(__dirname, "worker.js"), [], { serviceName: "CloudDesk input", stdio: "inherit" });
  worker.on("message", m => { const w = m && waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } });
  worker.on("exit", () => {
    worker = null;
    for (const w of waiting.values()) w({ error: "The mouse and keyboard helper stopped." });
    waiting.clear();
  });
  return worker;
}
const post = (type, data = {}) => { if (worker) { try { worker.postMessage({ type, ...data }); } catch {} } };
function call(type, data = {}, ports = [], timeoutMs = 25000) {
  const w = ensureWorker();
  if (!w) return Promise.resolve({ error: "The mouse and keyboard helper is not available." });
  const id = ++seq;
  return new Promise(resolve => {
    const t = setTimeout(() => { waiting.delete(id); resolve({ error: "The mouse and keyboard helper did not answer." }); }, timeoutMs);
    waiting.set(id, m => { clearTimeout(t); resolve(m); });
    try { w.postMessage({ id, type, ...data }, ports); } catch (err) { clearTimeout(t); waiting.delete(id); resolve({ error: err.message }); }
  });
}

function warmUpInput() { if (useWorker()) { ensureWorker(); post("warmup"); } else local.warmUpInput(); }
async function inputReady() { if (!useWorker()) return local.inputReady(); const r = await call("ready", {}, [], 21000); return r.error || r.message || ""; }
async function probe(rect) { if (!useWorker()) return local.createInput(() => rect).error || ""; const r = await call("probe", { rect }); return r.error || ""; }

async function startInput(getRect) {
  if (!useWorker()) {
    const i = local.createInput(getRect);
    return i.error ? { error: i.error } : { engine: i.engine, backend: i.backend, rendererPort: null };
  }
  const { port1, port2 } = new electron.MessageChannelMain();
  const r = await call("start", { rect: getRect() }, [port2]);
  if (r.error) { try { port1.close(); } catch {} return { error: r.error }; }
  return {
    rendererPort: port1,                                   // handed to the CloudDesk page only (main.js)
    engine: {
      apply: msg => post("input", { msg }),                 // fallback route (page without the port)
      releaseAll: () => post("release"),
      setPaused: paused => post("pause", { paused: !!paused }),
      stop: () => { post("stop"); try { port1.close(); } catch {} }
    },
    backend: { refreshDisplay: () => post("rect", { rect: getRect() }) }
  };
}
function stopInput() {
  // end the worker NOW (not after a delay): a quickly reopened CloudDesk must not find a piece of the old one still
  // running. Its Windows helper (PowerShell) ends by itself when its input pipe closes.
  if (worker) { const w = worker; worker = null; try { w.kill(); } catch {} }
  else local.stopInput();
}
module.exports = { probe, inputReady, warmUpInput, startInput, stopInput, usesWorker: useWorker };
