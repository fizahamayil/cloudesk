/* CloudX 2.3.1 - Cookie consent (website AND desktop app: the app shows these same pages).
   - First visit (or a new policy version): the "We Value Your Privacy" banner. Optional categories are OFF until the
     visitor allows them.
   - "Customize Preferences": one switch per optional category (Functional, Analytics, Marketing); Strictly necessary
     is always on. Save My Preferences / Accept All / Reject Optional Cookies / Close.
   - "Cookie settings" is always reachable: footer, account menu, and the desktop app's menu.
   - The choice is saved on the device (localStorage "cloudx-consent"), in the server's consent cookie (POST
     /api/consent, validated on the server) and - when logged in - in the account, so website and app agree.
   - Withdrawing functional consent deletes what it allowed to be remembered on this device (theme, recent sign-in
     emails, Desktop Access pointer setting). CloudX has no analytics / marketing scripts; CloudXConsent.loadScript()
     is the only way one could ever be loaded, and it refuses without consent.
   API for the other scripts: CloudXConsent.allows("functional"), .open(), .onChange(fn), .loadScript(cat, src). */
(() => {
  if (window.CloudXConsent) return;
  const KEY = "cloudx-consent";
  const FUNCTIONAL_KEYS = ["clouddesk-theme", "clouddesk-recent-emails", "clouddesk-rd-pointer"];
  const OPTIONAL = ["functional", "analytics", "marketing"];
  const API = (location.protocol === "file:" || !location.hostname) ? "http://localhost:3000" : (location.port && location.port !== "3000" ? `${location.protocol}//${location.hostname}:3000` : "");
  const isApp = /\bElectron\/\d|\bCloudDesk\/\d/.test(navigator.userAgent);
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const listeners = [];
  const S = { policy: null, record: null, ready: false };
  const token = () => { try { return sessionStorage.getItem("clouddesk-token") || localStorage.getItem("clouddesk-token") || ""; } catch { return ""; } };
  const readLocal = () => { try { const r = JSON.parse(localStorage.getItem(KEY) || "null"); return r && typeof r === "object" ? r : null; } catch { return null; } };
  const writeLocal = r => { try { localStorage.setItem(KEY, JSON.stringify(r)); } catch {} };
  const valid = r => !!r && !!S.policy && r.version === S.policy.policyVersion;

  // Until a choice exists, only strictly necessary storage is used.
  function allows(cat) { if (cat === "necessary") return true; const r = S.record || readLocal(); return !!r && (!S.policy || r.version === S.policy.policyVersion) && r[cat] === true; }

  function apply(r, { quiet } = {}) {
    S.record = r;
    writeLocal(r);
    if (!r.functional) for (const k of FUNCTIONAL_KEYS) { try { localStorage.removeItem(k); } catch {} }
    else { try { const t = document.documentElement.dataset.theme; if (t) localStorage.setItem("clouddesk-theme", t); } catch {} }
    if (!quiet) listeners.forEach(fn => { try { fn(r); } catch {} });
  }
  async function save(choice) {
    const body = { functional: !!choice.functional, analytics: !!choice.analytics, marketing: !!choice.marketing, source: isApp ? "desktop" : "web" };
    const local = { version: S.policy ? S.policy.policyVersion : "", necessary: true, ...body, at: new Date().toISOString() };
    apply(local);
    try {
      const h = { "Content-Type": "application/json" }; if (token()) h.Authorization = "Bearer " + token();
      const r = await fetch(API + "/api/consent", { method: "POST", headers: h, credentials: "include", body: JSON.stringify(body) });
      const j = await r.json();
      if (r.ok && j.record) apply(j.record, { quiet: true });
    } catch {}
    hideBanner();
  }

  /* ---------------- UI ---------------- */
  function banner() {
    let b = document.getElementById("cxConsent");
    if (b) return b;
    b = document.createElement("section");
    b.id = "cxConsent"; b.className = "cx-consent"; b.setAttribute("role", "dialog"); b.setAttribute("aria-labelledby", "cxConsentTitle"); b.setAttribute("aria-live", "polite");
    b.innerHTML = `<h2 id="cxConsentTitle">We Value Your Privacy</h2>
      <p>CloudDesk uses strictly necessary storage to sign you in, keep meetings working and keep your account safe. With your permission we also remember your preferences, such as dark or light mode. We do not use analytics or advertising cookies.</p>
      <p class="cx-consent-links"><a href="cookie-policy.html#privacy">Privacy Policy</a> · <a href="cookie-policy.html">Cookie Policy</a></p>
      <div class="cx-consent-actions"><button type="button" class="btn btn-primary btn-sm" data-cx="accept">Accept All</button><button type="button" class="btn btn-outline btn-sm" data-cx="reject">Reject Optional Cookies</button><button type="button" class="btn btn-outline btn-sm" data-cx="customize">Customize Preferences</button></div>`;
    document.body.append(b);
    b.addEventListener("click", e => { const a = e.target.closest("[data-cx]"); if (!a) return; const k = a.dataset.cx; if (k === "accept") save({ functional: true, analytics: true, marketing: true }); if (k === "reject") save({}); if (k === "customize") open(); });
    return b;
  }
  function showBanner() { banner().hidden = false; }
  function hideBanner() { const b = document.getElementById("cxConsent"); if (b) b.hidden = true; }

  function panel() {
    let m = document.getElementById("cxPrefs");
    if (m) return m;
    m = document.createElement("div");
    m.id = "cxPrefs"; m.className = "cx-prefs"; m.hidden = true;
    m.innerHTML = `<div class="cx-prefs-box" role="dialog" aria-modal="true" aria-labelledby="cxPrefsTitle">
      <div class="cx-prefs-head"><h2 id="cxPrefsTitle">Cookie preferences</h2><button type="button" class="icon-btn" data-cxp="close" aria-label="Close"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
      <p class="cx-prefs-intro">Choose what CloudDesk may store on this device. You can change this at any time from "Cookie settings". <a href="cookie-policy.html">Cookie Policy</a></p>
      <div class="cx-cats" id="cxCats"></div>
      <p class="cx-prefs-meta" id="cxMeta"></p>
      <div class="cx-consent-actions"><button type="button" class="btn btn-primary btn-sm" data-cxp="save">Save My Preferences</button><button type="button" class="btn btn-outline btn-sm" data-cxp="accept">Accept All</button><button type="button" class="btn btn-outline btn-sm" data-cxp="reject">Reject Optional Cookies</button></div>
    </div>`;
    document.body.append(m);
    m.addEventListener("click", e => {
      if (e.target === m) return close();
      const a = e.target.closest("[data-cxp]"); if (!a) return;
      const k = a.dataset.cxp;
      if (k === "close") return close();
      if (k === "accept") { save({ functional: true, analytics: true, marketing: true }); return close(); }
      if (k === "reject") { save({}); return close(); }
      if (k === "save") { const c = {}; m.querySelectorAll("[data-cat]").forEach(i => { c[i.dataset.cat] = i.checked; }); save(c); close(); }
    });
    m.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    return m;
  }
  function renderPanel() {
    const m = panel(), cats = (S.policy && S.policy.categories) || [], items = (S.policy && S.policy.items) || [];
    const r = S.record && valid(S.record) ? S.record : null;
    m.querySelector("#cxCats").innerHTML = cats.map(c => {
      const own = items.filter(i => i.category === c.id);
      const on = c.required || (r ? r[c.id] === true : false);
      return `<section class="cx-cat"><label class="cx-cat-head"><input type="checkbox" ${c.required ? "checked disabled" : `data-cat="${esc(c.id)}"${on ? " checked" : ""}`}><span><b>${esc(c.name)}</b>${c.required ? '<em>Always on</em>' : ""}</span></label>
        <p>${esc(c.description)}</p>
        ${own.length ? `<details><summary>What is stored (${own.length})</summary><ul>${own.map(i => `<li><b>${esc(i.name)}</b> — ${esc(i.type)}. ${esc(i.purpose)} <span>${esc(i.duration)}</span></li>`).join("")}</ul></details>` : '<p class="cx-none">Nothing is stored in this category today.</p>'}</section>`;
    }).join("");
    m.querySelector("#cxMeta").textContent = r ? `Your choice was saved ${new Date(r.at).toLocaleString()} (policy ${r.version}${r.source === "desktop" ? ", desktop app" : ""}).` : "You have not chosen yet: only strictly necessary storage is used.";
  }
  let lastFocus = null;
  function open() { lastFocus = document.activeElement; renderPanel(); const m = panel(); m.hidden = false; const f = m.querySelector("input:not([disabled]), button"); if (f) f.focus(); }
  function close() { const m = document.getElementById("cxPrefs"); if (m) m.hidden = true; if (lastFocus && lastFocus.focus) lastFocus.focus(); }

  // "Cookie settings": footer of every page + the account menu
  function addEntryPoints() {
    const foot = document.querySelector(".site-footer-bottom, .admin-footer");
    if (foot && !foot.querySelector("[data-cookie-settings]")) { const b = document.createElement("button"); b.type = "button"; b.className = "link-btn cx-footer-link"; b.dataset.cookieSettings = ""; b.textContent = "Cookie settings"; foot.append(b); }
    const menu = document.getElementById("userMenuList");
    if (menu && !menu.querySelector("[data-cookie-settings]")) { const b = document.createElement("button"); b.setAttribute("role", "menuitem"); b.type = "button"; b.dataset.cookieSettings = ""; b.innerHTML = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5"/><path d="M8.5 8.5v.01M16 15.5v.01M12 12v.01M11 17v.01M7 14v.01"/></svg>Cookie settings'; const hr = menu.querySelector("hr"); menu.insertBefore(b, hr || null); }
  }
  document.addEventListener("click", e => { if (e.target.closest("[data-cookie-settings]")) { e.preventDefault(); open(); } });

  /* ---------------- start ---------------- */
  async function init() {
    addEntryPoints();
    const local = readLocal();
    if (local) S.record = local;
    try {
      const h = {}; if (token()) h.Authorization = "Bearer " + token();
      const r = await fetch(API + "/api/consent", { headers: h, credentials: "include", cache: "no-store" });
      S.policy = await r.json();
    } catch { S.policy = null; }
    S.ready = true;
    if (!S.policy) { if (!local) showBanner(); return; }
    const v = S.policy.policyVersion;
    const candidates = [local, S.policy.record, S.policy.accountRecord].filter(x => x && x.version === v);
    const best = candidates.sort((a, b) => new Date(b.at) - new Date(a.at))[0];
    if (!best) { if (local) { S.record = null; try { localStorage.removeItem(KEY); } catch {} } showBanner(); return; }   // new policy: ask again
    apply(best, { quiet: true });
    // keep device cookie and account in step with the newest choice (e.g. chosen in the desktop app, now on the website)
    const acc = S.policy.accountRecord, dev = S.policy.record;
    const newer = x => !x || x.version !== v || new Date(x.at) < new Date(best.at);
    if ((token() && newer(acc)) || newer(dev)) {
      try { const h = { "Content-Type": "application/json" }; if (token()) h.Authorization = "Bearer " + token(); await fetch(API + "/api/consent", { method: "POST", headers: h, credentials: "include", body: JSON.stringify({ functional: best.functional, analytics: best.analytics, marketing: best.marketing, source: best.source || (isApp ? "desktop" : "web") }) }); } catch {}
    }
  }
  window.CloudXConsent = {
    allows, open, close,
    get: () => (S.record ? { ...S.record } : null),
    onChange: fn => listeners.push(fn),
    // the ONLY way an optional (analytics / marketing) script could be loaded: refused without consent
    loadScript(category, src) { if (!OPTIONAL.includes(category) || !allows(category)) return false; const s = document.createElement("script"); s.src = src; s.async = true; document.head.append(s); return true; },
    _state: S
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
