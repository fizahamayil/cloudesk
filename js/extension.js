/* ================================
   CloudDesk - Browser Control extension bridge (runs in the CloudDesk page)
   Talks to the content script of the CloudDesk Chrome extension through window.postMessage.
   Nothing here grants control by itself: the extension checks every command again.
================================ */
(function () {
  "use strict";

  const REQUIRED_VERSION = "1.8.0";                       // oldest extension version this site works with
  const EXTENSION_ID = "omakekhcanddbmndagcibjkgpialjihc"; // fixed by the "key" in extension/manifest.json
  const INSTALL_PAGE = "extension-install.html";
  const EXTENSION_DOWNLOAD = "downloads/clouddesk-browser-control.zip";

  let seq = 0;
  const pending = new Map();
  const pushListeners = new Set();

  window.addEventListener("message", ev => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const d = ev.data;
    if (!d || typeof d !== "object") return;
    if (d.__cd === "res" && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      clearTimeout(p.timer);
      if (d.ok) p.resolve(d.result);
      else p.reject(new Error(d.error || "The extension returned an error."));
    } else if (d.__cd === "push") {
      pushListeners.forEach(fn => { try { fn(d); } catch (err) { console.error(err); } });
    }
  });

  // true when the content script of the extension has run on this page (set synchronously at page start)
  function markerVersion() {
    return document.documentElement.getAttribute("data-clouddesk-extension");
  }

  function call(cmd, payload, timeout = 8000) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        const e = new Error("The CloudDesk Browser Control extension did not respond. Reload this page and check that the extension is turned on in chrome://extensions.");
        e.code = "timeout";
        reject(e);
      }, timeout);
      pending.set(id, { resolve, reject, timer });
      window.postMessage({ __cd: "req", id, cmd, payload: payload || {} }, location.origin);
    });
  }

  function compareVersions(a, b) {
    const pa = String(a).split(".").map(n => parseInt(n, 10) || 0);
    const pb = String(b).split(".").map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  // The extension only runs on these sites (see extension/manifest.json and extension/config.js):
  // localhost / 127.0.0.1 on any port, and https://*.devtunnels.ms.
  function siteIsSupported() {
    const { protocol, hostname } = location;
    return (protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1")) ||
           (protocol === "https:" && hostname.endsWith(".devtunnels.ms")) ||
           (protocol === "https:" && (hostname === "clouddesksite.com" || hostname === "www.clouddesksite.com"));
  }

  // Asks the extension directly (externally_connectable), without the content script. This answers even when Chrome
  // does not let the extension run on this site (site access "On click" / restricted), which is exactly the case
  // this is used to recognise. Resolves the extension's version, or "" when nothing answers.
  function externalPing(timeout = 1500) {
    return new Promise(resolve => {
      const rt = window.chrome && window.chrome.runtime;
      if (!rt || typeof rt.sendMessage !== "function") return resolve("");
      const timer = setTimeout(() => resolve(""), timeout);
      try {
        rt.sendMessage(EXTENSION_ID, { cmd: "ping" }, res => {
          clearTimeout(timer);
          void (window.chrome.runtime && window.chrome.runtime.lastError);
          resolve(res && res.ok && res.result ? String(res.result.version || "?") : "");
        });
      } catch {
        clearTimeout(timer);
        resolve("");
      }
    });
  }

  // Newest extension version offered by this site (the ZIP is built from extension/manifest.json). "" if unknown.
  async function latestVersion() {
    try {
      const res = await fetch("extension/manifest.json?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) return "";
      const m = await res.json();
      return String(m.version || "");
    } catch {
      return "";
    }
  }

  /* Result states:
     ready          extension installed, running on this page and new enough -> "Installed - ready"
     outdated       installed but older than REQUIRED_VERSION (an old unpacked copy is still loaded)
     blocked        installed, but Chrome does not let it run on THIS website (site access restricted)
     key-mismatch   installed and new enough, but it was downloaded from ANOTHER CloudDesk server (or this server's
                    signing key changed): it would refuse every approval from this server
     not-connected  the content script is on the page, but the extension does not answer (reloaded / turned off)
     wrong-site     this page is opened at an address the extension is not made for
     not-installed  no extension answers at all  */
  async function check() {
    if (!markerVersion()) {
      if (!siteIsSupported()) {
        return {
          state: "wrong-site", ready: false, version: "", extensionId: "",
          hint: "This page is open at " + location.origin + ". The extension only works when CloudDesk is opened at http://localhost:<port>, http://127.0.0.1:<port> or a https://...devtunnels.ms address (file:// pages and other domains will not work)."
        };
      }
      const v = await externalPing();
      if (v) {
        if (compareVersions(v, REQUIRED_VERSION) < 0) return { state: "outdated", ready: false, version: v, extensionId: EXTENSION_ID };
        return { state: "blocked", ready: false, version: v, extensionId: EXTENSION_ID, origin: location.origin };
      }
      return { state: "not-installed", ready: false, version: "", extensionId: "" };
    }
    try {
      const info = await call("ping", {}, 3000);
      const version = String(info.version || "");
      // windowScope + tokenAuth = the 1.8 Chrome Access flow (signed approvals, server-confirmed sessions)
      const outdated = compareVersions(version, REQUIRED_VERSION) < 0 || info.windowScope !== true || info.tokenAuth !== true;
      const base = { version, extensionId: String(info.extensionId || ""), active: !!info.active };
      if (outdated) return { ...base, state: "outdated", ready: false };
      const kid = await serverKeyId();
      if (kid && info.serverKid !== kid) return { ...base, state: "key-mismatch", ready: false };
      const latest = await latestVersion();
      return { ...base, state: "ready", ready: true, latestVersion: latest, updateAvailable: !!latest && compareVersions(version, latest) < 0 };
    } catch (err) {
      return { state: "not-connected", ready: false, version: markerVersion() || "", extensionId: "", error: err.message };
    }
  }

  // The CloudDesk server address (app.js defines API_URL; "" = this page's own server).
  function apiBase() {
    try { if (typeof API_URL === "string" && API_URL) return API_URL; } catch {}
    return location.origin;
  }

  // Id of this server's Chrome Access signing key ("" when the server cannot be asked, e.g. a page opened from a file).
  let kidCache = null;
  async function serverKeyId() {
    if (kidCache !== null) return kidCache;
    try {
      const res = await fetch(apiBase() + "/api/access/key", { cache: "no-store" });
      kidCache = res.ok ? String((await res.json()).kid || "") : "";
    } catch { kidCache = ""; }
    return kidCache;
  }

  // Proof sent to the server with room creation, meeting start and browser-access approval.
  function proofOf(result) {
    return result && result.ready ? { extensionId: result.extensionId, version: result.version } : null;
  }

  function onPush(fn) { pushListeners.add(fn); return () => pushListeners.delete(fn); }

  window.CloudDeskExtension = {
    REQUIRED_VERSION,
    EXTENSION_ID,
    INSTALL_PAGE,
    EXTENSION_DOWNLOAD,
    call,
    check,
    proofOf,
    apiBase,
    onPush,
    isInstalledMarker: () => !!markerVersion()
  };
})();
