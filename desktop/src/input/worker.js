/*
 * CloudDesk input worker (Electron utility process) - applies the remote person's mouse and keyboard during Desktop
 * Access, OUTSIDE the app's main (UI) thread.
 *
 * Why (session 9, "the meeting window does not minimize"): before, every remote event went page -> main process ->
 * SendInput. The main process is also the UI thread of CloudDesk's own windows. A click on CloudDesk's own Minimize /
 * Maximize / Close button makes Windows run a modal "track the caption button" loop ON THAT THREAD until the mouse button
 * is released - but the release is the controller's next event, which that same blocked thread had to apply. So the
 * click never completed. Here the events come straight from the page over a private MessagePort and are applied by
 * this separate process, so nothing CloudDesk's windows do can hold them up.
 *
 * The main process stays in charge of WHEN input is allowed: it sends "start" (after Accept + Allow and the server's
 * confirmation), "pause" (owner took back control), "stop" (access ended). Nothing is applied outside start..stop or
 * while paused. Every event is checked again by the engine (engine.js).
 */
const local = require("./index");

let rect = { x: 0, y: 0, width: 1, height: 1 };      // the shared screen, physical pixels (from the main process)
let input = null, paused = false, port = null;

const reply = (id, data) => { try { process.parentPort.postMessage({ id, ...data }); } catch {} };
function closePort() { if (port) { try { port.close(); } catch {} port = null; } }
function apply(msg) {
  if (!input || paused) return;
  try { input.engine.apply(msg); } catch (err) { console.error("[input]", err && err.message); }
}

process.parentPort.on("message", async e => {
  const m = (e && e.data) || {};
  try {
    switch (m.type) {
      case "warmup": local.warmUpInput(); return;
      case "ready": reply(m.id, { message: await local.inputReady() }); return;
      case "probe": if (m.rect) rect = m.rect; reply(m.id, { error: local.createInput(() => rect).error || "" }); return;
      case "start": {
        if (m.rect) rect = m.rect;
        if (input) { try { input.engine.releaseAll(); } catch {} }
        closePort();
        const created = local.createInput(() => rect);
        if (created.error) { input = null; reply(m.id, { error: created.error }); return; }
        input = created; paused = false;
        port = (e.ports && e.ports[0]) || null;
        if (port) { port.on("message", ev => apply(ev.data)); port.start(); }
        reply(m.id, { ok: true });
        return;
      }
      case "input": apply(m.msg); return;                              // fallback route through the main process
      case "rect": if (m.rect) rect = m.rect; if (input) input.backend.refreshDisplay(); return;
      case "pause": paused = !!m.paused; if (paused && input) input.engine.releaseAll(); return;
      case "release": if (input) input.engine.releaseAll(); return;
      case "stop": if (input) { try { input.engine.releaseAll(); } catch {} } input = null; paused = false; closePort(); return;
      case "quit": try { local.stopInput(); } catch {} process.exit(0); return;
      default: return;
    }
  } catch (err) { if (m.id) reply(m.id, { error: String((err && err.message) || err) }); }
});
