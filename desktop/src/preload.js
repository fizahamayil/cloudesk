// The only desktop features the CloudDesk website can reach. No Node.js, no direct operating-system access.
const { contextBridge, ipcRenderer } = require("electron");

// Desktop Access input goes over a private channel straight to the app's input worker (not through the app's UI
// thread, which Windows can block while CloudDesk's own window buttons are pressed). The page never sees the channel.
let inputPort = null;
ipcRenderer.on("cd:input-port", e => { try { if (inputPort) inputPort.close(); } catch {} inputPort = (e.ports && e.ports[0]) || null; });
ipcRenderer.on("cd:input-port-close", () => { try { if (inputPort) inputPort.close(); } catch {} inputPort = null; });

contextBridge.exposeInMainWorld("CloudDeskDesktop", {
  isApp: true,
  platform: process.platform,
  prepareHost: details => ipcRenderer.invoke("cd:prepare", details),
  cancelPrepare: () => ipcRenderer.invoke("cd:cancel-prepare"),
  startHost: details => ipcRenderer.invoke("cd:start", details),
  stopHost: details => ipcRenderer.invoke("cd:stop", details),
  setPaused: paused => ipcRenderer.invoke("cd:pause", !!paused),
  systemAudioSource: () => ipcRenderer.invoke("cd:system-audio"),   // Desktop Access "Share audio" (only while it runs)
  input: message => { if (inputPort) { try { inputPort.postMessage(message); return; } catch {} } ipcRenderer.send("cd:input", message); },
  onHostEvent: callback => ipcRenderer.on("cd:event", (_e, data) => callback(data)),
  // Google sign-in in the normal browser, and the window coming back to the front afterwards
  openSignIn: url => ipcRenderer.invoke("cd:open-signin", String(url)),
  focusWindow: () => ipcRenderer.invoke("cd:focus"),
  // Chrome Access is accepted in Google Chrome: opens this meeting there (already logged in, one-time link)
  openInChrome: url => ipcRenderer.invoke("cd:open-chrome", String(url)),
  // Chrome Access "My IP" when the person in control uses the app (the extension does this in Chrome)
  relay: {
    enable: on => ipcRenderer.invoke("cd:relay-enable", !!on),
    fetch: req => ipcRenderer.invoke("cd:relay-fetch", req)
  },
  // This computer's IP addresses: public IPv4 and IPv6 (looked up directly, not through the "My IP" proxy) and the
  // local network addresses. force = skip the 1-minute cache.
  ipInfo: force => ipcRenderer.invoke("cd:ip-info", !!force),
  // 2.2.0 online status: this computer's MAC address (adapter used for the internet), other adapters, local IP,
  // computer name, Windows version and app version. Read-only; sent with the heartbeat to this CloudDesk server.
  deviceInfo: () => ipcRenderer.invoke("cd:device-info"),
  // the one-time notice on first start that the app saves the online status, IP, computer name and MAC address
  privacyNotice: { state: () => ipcRenderer.invoke("cd:notice-state"), ack: () => ipcRenderer.invoke("cd:notice-ack") },
  // Desktop Access "My IP": owner side (Windows proxy) and controller side (connections on this computer)
  net: {
    setMode: mode => ipcRenderer.invoke("cd:net-mode", mode === "participant" ? "participant" : "owner"),
    state: () => ipcRenderer.invoke("cd:net-state"),
    opened: (id, ok, err) => ipcRenderer.send("cd:net-opened", String(id), !!ok, String(err || "")),
    data: (id, data) => ipcRenderer.send("cd:net-data", String(id), String(data)),
    close: id => ipcRenderer.send("cd:net-close", String(id)),
    flow: go => ipcRenderer.send("cd:net-flow", !!go),
    onEvent: cb => ipcRenderer.on("cd:net-event", (_e, d) => cb(d))
  },
  tunnel: {
    enable: on => ipcRenderer.invoke("cd:tun-enable", !!on),
    open: (id, host, port) => ipcRenderer.send("cd:tun-open", String(id), String(host), Number(port)),
    data: (id, data) => ipcRenderer.send("cd:tun-data", String(id), String(data)),
    close: id => ipcRenderer.send("cd:tun-close", String(id)),
    flow: go => ipcRenderer.send("cd:tun-flow", !!go),
    onEvent: cb => ipcRenderer.on("cd:tun-event", (_e, d) => cb(d))
  }
});

// 2.6.0: the app's own screens (startup, setup, screen picker) use the same dark / light mode as the website. The page
// keeps it in <html data-theme> (js/theme-init.js, the theme button); only that one word is passed on.
if (location.protocol !== "file:") {
  let last = "";
  const sendTheme = () => {
    const t = document.documentElement && document.documentElement.getAttribute("data-theme");
    if ((t === "dark" || t === "light") && t !== last) { last = t; ipcRenderer.send("cd:theme", t); }
  };
  document.addEventListener("DOMContentLoaded", () => {
    sendTheme();
    new MutationObserver(sendTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  });
}

// The app's own pages shown in this same window (first-run "Server address" page). Without this the page had no way
// to read or save the address, so the field stayed empty and Connect did nothing. The main process accepts these
// calls only from the app's own files.
if (location.protocol === "file:") {
  const UI_CHANNELS = new Set(["ui:setup-info", "ui:save-server"]);
  contextBridge.exposeInMainWorld("ui", {
    call: (channel, data) => (UI_CHANNELS.has(channel) ? ipcRenderer.invoke(channel, data) : Promise.reject(new Error("Unknown call")))
  });
}
