/*
 * Installable web app (PWA): registers /sw.js, offers "Install CloudDesk" where the browser supports it, and shows
 * "A new version is available" when an update is ready. Not used inside the CloudDesk desktop or Android app (those
 * are already installed apps), on the admin page, or on http:// addresses other than localhost.
 */
(function () {
  "use strict";
  if (!("serviceWorker" in navigator)) return;
  var ua = navigator.userAgent || "";
  if (/Electron|CloudDeskDesktop/i.test(ua) || window.Capacitor || document.documentElement.classList.contains("in-desktop-app")) return;
  if (/^\/admin/.test(location.pathname)) return;
  if (location.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;

  var bar = null;
  function showBar(text, actionLabel, onAction) {
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "pwa-bar";
      bar.setAttribute("role", "status");
      document.body.appendChild(bar);
    }
    bar.innerHTML = "";
    var span = document.createElement("span"); span.textContent = text;
    var go = document.createElement("button"); go.type = "button"; go.className = "btn btn-primary btn-sm"; go.textContent = actionLabel;
    var no = document.createElement("button"); no.type = "button"; no.className = "btn btn-ghost btn-sm"; no.textContent = "Not now";
    go.addEventListener("click", function () { bar.hidden = true; onAction(); });
    no.addEventListener("click", function () { bar.hidden = true; try { sessionStorage.setItem("clouddesk-pwa-dismissed", "1"); } catch (e) {} });
    bar.append(span, go, no);
    bar.hidden = false;
  }

  // Update: the new worker waits; the user decides when to reload (never in the middle of a meeting by surprise).
  // Reload ONLY after the user pressed Reload (the first install also changes the controller: no reload then).
  var updateAccepted = false, reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", function () { if (updateAccepted && !reloading) { reloading = true; location.reload(); } });
  function offerUpdate(worker) {
    showBar("A new version of CloudDesk is available.", "Reload", function () { updateAccepted = true; worker.postMessage("SKIP_WAITING"); });
  }

  window.addEventListener("load", function () {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(function (reg) {
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener("updatefound", function () {
        var w = reg.installing;
        if (!w) return;
        w.addEventListener("statechange", function () {
          if (w.state === "installed" && navigator.serviceWorker.controller) offerUpdate(w);
        });
      });
      setInterval(function () { reg.update().catch(function () {}); }, 60 * 60 * 1000);
    }).catch(function () {});
  });

  // Install: only where the browser offers it, never in a meeting, and not again in this tab once dismissed.
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    var dismissed = false;
    try { dismissed = sessionStorage.getItem("clouddesk-pwa-dismissed") === "1"; } catch (err) {}
    if (dismissed || /meeting\.html$/.test(location.pathname)) return;
    showBar("Install CloudDesk for quick access from your home screen or Start menu.", "Install", function () {
      e.prompt();
    });
  });
})();
