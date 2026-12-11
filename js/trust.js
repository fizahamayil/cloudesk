/*
 * "Certified & Verified" in the website footer.
 *
 * Lists ONLY certifications / verifications that an organization has really approved. Each entry links to that
 * organization's own public verification page. Pending applications are tracked in CERTIFICATIONS.md and are never
 * listed here. While this list is empty the footer section is not shown at all.
 *
 * Entry: { name: "Microsoft Store", issuer: "Microsoft", url: "https://apps.microsoft.com/detail/<id>",
 *          img: "img/badge-microsoft-store.svg" (optional, official artwork only), expires: "2027-12-31" (optional) }
 * An entry whose "expires" date has passed is hidden automatically.
 */
(function () {
  "use strict";
  var APPROVED = [   // see CERTIFICATIONS.md
    // awarded 2026-12-11 (project 17999, badge_level "passing" on bestpractices.dev)
    { name: "OpenSSF Best Practices (passing)", issuer: "OpenSSF", url: "https://www.bestpractices.dev/en/projects/17999/passing", img: "https://www.bestpractices.dev/projects/17999/badge" }
  ];

  // "Security scan": public scan RESULTS (not certifications), each with the date it was checked and a link to the
  // live result. Shown as one small line, separate from "Certified & Verified". Update the grade and date after a
  // re-scan; never list a result that has not been checked. Evidence: certification-evidence/.
  var SCANS = [
    { text: "SSL Labs grade A+ (checked 11 Dec 2026)", url: "https://www.ssllabs.com/ssltest/analyze.html?d=clouddesksite.com" },
    { text: "OpenSSF Scorecard 3.3/10 (checked 11 Dec 2026)", url: "https://scorecard.dev/viewer/?uri=github.com/fizahamayil/cloudesk" }
  ];

  function renderScans(footer) {
    var list = SCANS.filter(function (s) { return s && s.text && /^https:\/\//.test(String(s.url || "")); });
    if (!footer || !list.length || footer.querySelector(".site-scan")) return;
    var p = document.createElement("p");
    p.className = "site-scan";
    p.appendChild(document.createTextNode("Security scan: "));
    list.forEach(function (s, i) {
      if (i) p.appendChild(document.createTextNode(" · "));
      var a = document.createElement("a");
      a.href = s.url; a.target = "_blank"; a.rel = "noopener";
      a.textContent = s.text;
      p.appendChild(a);
    });
    footer.insertBefore(p, footer.querySelector(".site-footer-bottom"));
  }

  function current(list, now) {
    return list.filter(function (b) {
      if (!b || !b.name || !/^https:\/\//.test(String(b.url || ""))) return false;
      if (b.expires && new Date(b.expires + "T23:59:59") < now) return false;
      return true;
    });
  }

  function render() {
    var footer = document.querySelector(".site-footer");
    renderScans(footer);
    var list = current(APPROVED, new Date());
    if (!footer || !list.length || footer.querySelector(".site-trust")) return;
    var box = document.createElement("section");
    box.className = "site-trust";
    box.setAttribute("aria-label", "Certified and verified");
    var h = document.createElement("h4");
    h.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-shield"/></svg>';
    h.appendChild(document.createTextNode("Certified & Verified"));
    var ul = document.createElement("ul");
    ul.className = "trust-badges";
    list.forEach(function (b) {
      var li = document.createElement("li");
      var a = document.createElement("a");
      a.className = "trust-badge";
      a.href = b.url;
      a.target = "_blank";
      a.rel = "noopener";
      a.title = "Verify on " + (b.issuer || b.name) + "'s website";
      if (b.img) { var img = document.createElement("img"); img.src = b.img; img.alt = ""; a.appendChild(img); }
      a.appendChild(document.createTextNode(b.name));
      if (b.expires) { var s = document.createElement("small"); s.textContent = "valid until " + b.expires; a.appendChild(s); }
      li.appendChild(a);
      ul.appendChild(li);
    });
    box.appendChild(h);
    box.appendChild(ul);
    footer.insertBefore(box, footer.querySelector(".site-footer-bottom"));
  }

  window.CloudDeskTrust = { current: current, scans: SCANS };   // for tests
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render); else render();
})();
