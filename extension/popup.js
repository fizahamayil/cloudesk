const stateEl = document.getElementById("state");
const stopBtn = document.getElementById("stop");
const pauseBtn = document.getElementById("pause");
let current = null;

async function send(cmd, payload) {
  const res = await chrome.runtime.sendMessage({ cmd, payload });
  if (!res || !res.ok) throw new Error(res && res.error || "No response from the extension.");
  return res.result;
}

async function refresh() {
  try {
    const s = current = await send("status");
    document.getElementById("version").textContent = s.serverKid ? "" : "No CloudDesk server key: download the extension from your CloudDesk server";
    if (s.active) {
      stateEl.className = "state " + (s.paused ? "paused" : "live");
      const who = s.controllerName + (s.controllerEmail ? " (" + s.controllerEmail + ")" : "");
      const st = s.paused ? "Paused - view only." : s.state === "live" ? "Controlling: " + (s.tabTitle || "a tab") : s.state === "idle" ? "Waiting for a tab." : "Connecting…";
      const net = s.net && s.net.mode === "participant"
        ? (s.net.active ? " Network: pages load through " + s.controllerName + "'s internet connection (their IP)." : " Network: " + s.controllerName + "'s IP is chosen, but paused while you have control.")
        : " Network: your own IP.";
      stateEl.textContent = who + " has Chrome Access to this window. " + st + net;
      stopBtn.disabled = false;
      pauseBtn.disabled = false;
      pauseBtn.textContent = s.paused ? "Give control back" : "Take back control (pause)";
    } else {
      stateEl.className = "state";
      stateEl.textContent = "Not active. Nothing is being controlled.";
      stopBtn.disabled = true;
      pauseBtn.disabled = true;
    }
  } catch (err) {
    stateEl.textContent = err.message;
  }
}

stopBtn.addEventListener("click", async () => {
  stopBtn.disabled = true;
  try { await send("stop"); } catch (err) { stateEl.textContent = err.message; }
  refresh();
});
pauseBtn.addEventListener("click", async () => {
  try { await send("pause", { paused: !(current && current.paused) }); } catch (err) { stateEl.textContent = err.message; }
  refresh();
});

refresh();
setInterval(refresh, 1500);

// 2.6.0: the popup follows the website's dark / light mode. It reads the mode of an open CloudDesk tab (only that one
// word) and remembers it for the next time the popup opens; without a CloudDesk tab the last mode stays (dark at first).
(async () => {
  try {
    const tabs = (await chrome.tabs.query({})).filter(t => t.url && self.isCloudDeskUrl && self.isCloudDeskUrl(t.url));
    const tab = tabs.find(t => t.active) || tabs[0];
    if (!tab) return;
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id },
      func: () => { try { return localStorage.getItem("clouddesk-theme") || document.documentElement.getAttribute("data-theme"); } catch { return null; } } });
    const t = r && r.result;
    if (t === "dark" || t === "light") { document.documentElement.dataset.theme = t; try { localStorage.setItem("clouddesk-theme", t); } catch {} }
  } catch {}
})();
