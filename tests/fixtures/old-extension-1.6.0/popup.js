const stateEl = document.getElementById("state");
const stopBtn = document.getElementById("stop");

async function send(cmd) {
  const res = await chrome.runtime.sendMessage({ cmd });
  if (!res || !res.ok) throw new Error(res && res.error || "No response from the extension.");
  return res.result;
}

async function refresh() {
  try {
    const s = await send("status");
    document.getElementById("version").textContent = "Version " + s.version;
    if (s.active) {
      stateEl.className = "state live";
      const st = s.state === "reconnecting" ? " - reconnecting…" : s.state === "starting" ? " - connecting…" : "";
      stateEl.textContent = "Controlling: " + (s.tabTitle || "a tab") + " (requested by " + s.controllerName + ")" + st;
      stopBtn.disabled = false;
    } else {
      stateEl.className = "state";
      stateEl.textContent = "Not active. Nothing is being controlled.";
      stopBtn.disabled = true;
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

refresh();
