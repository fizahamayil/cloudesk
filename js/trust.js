/*
 * "Why trust CloudDesk" in the shared website footer (every page with .site-footer).
 *
 * ONE list of independent security checks / verification results. Only entries with show: true appear, each as an
 * equal-size badge (icon, issuer, result) that opens the issuer's own live verification page in a new tab. These are
 * public checks, not certifications: see CERTIFICATIONS.md for what each one is and the date it was checked.
 *
 * Rules: the text of a badge states a result only when that result is verified on the issuer's page; otherwise it
 * names the check without a result. Never invent a URL. Icons are generic line icons: no issuer logos. Microsoft
 * Store, once approved, uses Microsoft's own badge artwork.
 */
(function () {
  "use strict";
  var CHECKS = [
    { label: "OpenSSF", text: "Best Practices: Passing", icon: "shield-check", show: true,      // awarded 11 Dec 2026
      url: "https://www.bestpractices.dev/en/projects/17999/passing" },
    { label: "OpenSSF", text: "Baseline Level 1", icon: "shield", show: true,                    // achieved 11 Dec 2026
      url: "https://www.bestpractices.dev/en/projects/17999/baseline-1" },
    { label: "Qualys SSL Labs", text: "A+ Encryption", icon: "lock", show: true,                 // grade A+, 11 Dec 2026
      url: "https://www.ssllabs.com/ssltest/analyze.html?d=clouddesksite.com" },
    { label: "SecurityHeaders", text: "Grade A Headers", icon: "shield-check", show: true,       // grade A, 11 Dec 2026
      url: "https://securityheaders.com/?q=clouddesksite.com&followRedirects=on" },
    // The next three link to a public check WITHOUT claiming a result: Observatory's live grade is B+ (not A), the
    // Safe Browsing page is a status lookup (not a Google certification) and DNSSEC is not enabled yet. Change the text
    // to a result ("Secure Configuration", "No Unsafe Content", "Signed Domain") only once that result is verified.
    { label: "Mozilla Observatory", text: "HTTP Security Scan", icon: "search-check", show: true,
      url: "https://developer.mozilla.org/en-US/observatory/analyze?host=clouddesksite.com" },
    { label: "Google Safe Browsing", text: "Site Status Lookup", icon: "check-circle", show: true,
      url: "https://transparencyreport.google.com/safe-browsing/search?url=clouddesksite.com" },
    { label: "Verisign DNSSEC", text: "Domain Signing Check", icon: "globe-lock", show: true,
      url: "https://dnssec-analyzer.verisignlabs.com/clouddesksite.com" },
    // No Store listing yet: shown as "Coming Soon", not a link. Once Microsoft publishes the app, set url to the real
    // https://apps.microsoft.com/detail/... listing, text to "Get it from Microsoft" and remove soon (official artwork then).
    { label: "Microsoft Store", text: "Coming Soon", icon: "store", show: true, soon: true,
      url: "" }
  ];

  var ICONS = {   // generic line icons (fixed strings, never page data)
    "shield-check": '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    "search-check": '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/><path d="M8.3 11l1.8 1.8 3.4-3.4"/>',
    "check-circle": '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 10"/>',
    "globe-lock": '<path d="M20.5 11.5A8.5 8.5 0 1 0 11.5 20.5"/><path d="M3.5 12h11"/><path d="M12 3.5c2 2.3 3 5 3 8"/><path d="M12 3.5c-2 2.3-3 5-3 8.5s1 6.2 3 8.5"/><rect x="15" y="16.5" width="6.5" height="5" rx="1"/><path d="M16.5 16.5V15a1.75 1.75 0 0 1 3.5 0v1.5"/>',
    store: '<path d="M4 8h16l-1.2 12H5.2L4 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'
  };

  // shown entries: a real https link, or explicitly "coming soon" with no link at all (never a made-up URL)
  function visible(list) {
    return list.filter(function (c) {
      if (!c || c.show !== true || !c.label || !c.text) return false;
      return c.soon === true ? !c.url : /^https:\/\//.test(String(c.url || ""));
    });
  }

  function badge(c) {
    var li = document.createElement("li");
    var a;
    if (c.soon === true) {   // not clickable until there is a real listing
      a = document.createElement("div");
      a.className = "trust-badge is-soon";
      a.setAttribute("aria-label", c.label + ": " + c.text);
    } else {
      a = document.createElement("a");
      a.className = "trust-badge";
      a.href = c.url; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.title = c.label + ": " + c.text + " - see the live result";
    }
    var ic = document.createElement("span");
    ic.className = "trust-badge-ic";
    ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[c.icon] || ICONS["check-circle"]) + "</svg>";
    var txt = document.createElement("span");
    txt.className = "trust-badge-txt";
    var small = document.createElement("small"); small.textContent = c.label;
    var strong = document.createElement("strong"); strong.textContent = c.text;
    txt.appendChild(small); txt.appendChild(strong);
    a.appendChild(ic); a.appendChild(txt);
    li.appendChild(a);
    return li;
  }

  function render() {
    var footer = document.querySelector(".site-footer");
    if (!footer || footer.querySelector(".site-trust")) return;
    var list = visible(CHECKS);
    if (!list.length) return;
    var box = document.createElement("section");
    box.className = "site-trust";
    box.setAttribute("aria-label", "Why trust CloudDesk");
    var h = document.createElement("h4"); h.textContent = "Why trust CloudDesk";
    var p = document.createElement("p"); p.className = "site-trust-sub"; p.textContent = "Independent, public checks. Click any badge to see the live result.";
    var ul = document.createElement("ul"); ul.className = "trust-badges";
    list.forEach(function (c) { ul.appendChild(badge(c)); });
    box.appendChild(h); box.appendChild(p); box.appendChild(ul);
    footer.insertBefore(box, footer.querySelector(".site-footer-bottom"));
  }

  window.CloudDeskTrust = { checks: CHECKS, visible: visible };   // for tests
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render); else render();
})();
