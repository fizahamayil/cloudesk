/* dashboard.html: moved out of the page (the CSP no longer allows inline scripts). */
// Show the Windows download only when the installer really exists on this server.
// The file name, size and SHA-256 come from the server (/api/desktop/available), which reads desktop/dist.
fetch("/api/desktop/available").then(r=>r.json()).then(a=>{
  const ok=!!a.windows;
  const b=document.getElementById("desktopDownloadBtn");
  if(b){ b.hidden=!ok; }
  const n=document.getElementById("desktopNotBuilt"); if(n) n.hidden=ok;
  const info=document.getElementById("desktopInstallerInfo");
  if(info&&ok){
    const mb=a.size?(a.size/1048576).toFixed(1)+" MB":"";
    info.textContent=["Windows 10 and 11", mb].filter(Boolean).join(" · ")+(a.sha256?" · SHA-256 "+String(a.sha256).slice(0,16)+"…":"");
    if(a.sha256) info.title="SHA-256 "+a.sha256;
    info.hidden=false;
  }
}).catch(()=>{
  const n=document.getElementById("desktopNotBuilt");
  if(n){ n.textContent="Could not check the Windows installer on this server right now. Reload the page to try again."; n.hidden=false; }
});

// "Open Desktop App": starts the installed CloudDesk app (or brings it to the front) through its clouddesk:// link,
// signed in as the same account with a one-time code (valid 2 minutes, usable once). If the code cannot be made, the
// app is only started / brought to the front. Inside the app this whole section is hidden.
(() => {
  const btn = document.getElementById("desktopLaunchBtn"), msg = document.getElementById("desktopLaunchMsg");
  if (!btn || !msg || window.CloudDeskDesktop) return;
  const say = html => { msg.hidden = !html; msg.innerHTML = html || ""; };
  let busy = false;
  btn.addEventListener("click", async () => {
    if (busy) return;
    busy = true; btn.disabled = true;
    say("Opening the CloudDesk app…");
    let link = "clouddesk://open";
    try {
      const r = await fetch(API_URL + "/api/auth/handoff", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (authStore.get("clouddesk-token") || "") }, body: JSON.stringify({ remember: authStore.remembered() }) });
      const b = await r.json().catch(() => ({}));
      if (r.ok && b.code) link = "clouddesk://open?url=" + encodeURIComponent(location.origin + "/dashboard.html?handoff=" + encodeURIComponent(b.code));
    } catch {}
    let left = false;
    const away = () => { left = true; };
    window.addEventListener("blur", away, { once: true });
    document.addEventListener("visibilitychange", away, { once: true });
    (window.CloudDeskLaunchApp || (u => { location.href = u; }))(link);
    setTimeout(() => {
      window.removeEventListener("blur", away); document.removeEventListener("visibilitychange", away);
      busy = false; btn.disabled = false;
      say(left ? "The CloudDesk app was asked to open — continue there."
        : 'If Chrome asks, choose <b>Open CloudDesk</b>. Nothing opened? The CloudDesk app is probably not installed on this computer: <a href="desktop-app.html">install it</a>, open it once, then press <b>Open Desktop App</b> again.');
    }, 3500);
  });
})();
