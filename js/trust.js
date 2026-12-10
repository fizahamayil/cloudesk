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
  var APPROVED = [];   // nothing approved yet (2026-12-10). See CERTIFICATIONS.md.

  function current(list, now) {
    return list.filter(function (b) {
      if (!b || !b.name || !/^https:\/\//.test(String(b.url || ""))) return false;
      if (b.expires && new Date(b.expires + "T23:59:59") < now) return false;
      return true;
    });
  }

  function render() {
    var footer = document.querySelector(".site-footer");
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

  window.CloudDeskTrust = { current: current };   // for tests
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render); else render();
})();
