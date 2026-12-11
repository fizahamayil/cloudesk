/* cookie-policy.html: moved out of the page (the CSP no longer allows inline scripts). */
(async () => {   // the list comes from the server (backend/lib/consent.js): exactly what CloudDesk stores
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  try {
    const p = await (await fetch("/api/consent", { cache: "no-store" })).json();
    document.getElementById("cpVersion").textContent = "Policy version " + p.policyVersion;
    document.getElementById("cpCats").innerHTML = p.categories.map(c => { const items = p.items.filter(i => i.category === c.id); return `<h3>${esc(c.name)} ${c.required ? '<span class="pill">Always on</span>' : '<span class="pill scheduled">Only with your consent</span>'}</h3><p>${esc(c.description)}</p>` + (items.length ? `<div class="admin-table-wrap"><table class="admin-table cp-table"><thead><tr><th>Name</th><th>Type</th><th>Purpose</th><th>Duration</th><th>Security</th></tr></thead><tbody>${items.map(i => `<tr><td class="mono">${esc(i.name)}</td><td>${esc(i.type)}</td><td>${esc(i.purpose)}</td><td>${esc(i.duration)}</td><td>${esc(i.security)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted small">Nothing in this category is used by CloudDesk.</p>'); }).join("");
  } catch { document.getElementById("cpCats").innerHTML = '<p class="muted">The list could not be loaded.</p>'; }
})();
