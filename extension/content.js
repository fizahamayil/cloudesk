/*
 * CloudDesk Browser Control - content script (runs ONLY on the CloudDesk website, see manifest.json).
 * It is a thin relay between the CloudDesk page and the extension's background worker.
 * The background worker re-checks the sender's origin, so this script grants nothing by itself.
 */
(() => {
  // Injected twice (page load + "already open tab" injection)? Only the newest copy may answer the page.
  const INSTANCE = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random();
  const root = document.documentElement;
  root.setAttribute("data-clouddesk-extension", chrome.runtime.getManifest().version);
  root.setAttribute("data-clouddesk-extension-instance", INSTANCE);
  const isCurrent = () => root.getAttribute("data-clouddesk-extension-instance") === INSTANCE;

  const post = obj => window.postMessage(obj, location.origin);

  window.addEventListener("message", ev => {
    if (!isCurrent()) return;                            // an older copy (e.g. before the extension was reloaded) stays silent
    if (ev.source !== window || ev.origin !== location.origin) return;
    const d = ev.data;
    if (!d || d.__cd !== "req" || typeof d.cmd !== "string") return;
    let pending;
    try {
      pending = chrome.runtime.sendMessage({ cmd: d.cmd, payload: d.payload || {} });
    } catch (err) {
      post({ __cd: "res", id: d.id, ok: false, error: "Extension was reloaded. Reload this page." });
      return;
    }
    Promise.resolve(pending).then(
      res => post({ __cd: "res", id: d.id, ok: !!(res && res.ok), result: res && res.result, error: res && res.error || "" }),
      () => post({ __cd: "res", id: d.id, ok: false, error: "The CloudDesk Browser Control extension is not responding. Reload this page." })
    );
  });

  // Frames, stop notices and other pushes from the background worker to this CloudDesk page.
  try {
    chrome.runtime.onMessage.addListener(msg => {
      if (isCurrent() && msg && msg.__cd === "push") post(msg);
    });
  } catch {}
})();
