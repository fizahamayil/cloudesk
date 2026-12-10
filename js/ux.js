/* Plum Night theme — visual helper only (no app behaviour).
   Sections that start below the fold rise into view as you scroll (classes "ux-reveal" / "ux-in", styled in css/theme.css).
   Content already on screen is never hidden; without JavaScript, or with reduced motion, nothing is hidden at all. */
(function () {
  "use strict";
  try {
    if (!("IntersectionObserver" in window)) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    var SELECTOR = [
      ".section-head", ".feature-card", ".step-card", ".lp-split-copy", ".lp-split-visual",
      ".faq-list details", ".cta-band", ".lp-strip", ".value-grid > *", ".contact-grid > *",
      ".platform-grid > *", ".creators-grid > *", ".prose > .card"
    ].join(",");

    function start() {
      var fold = window.innerHeight || document.documentElement.clientHeight;
      var items = Array.prototype.slice.call(document.querySelectorAll(SELECTOR)).filter(function (el) {
        return el.getBoundingClientRect().top > fold;
      });
      if (!items.length) return;

      items.forEach(function (el) {
        // small stagger between siblings of the same row
        var i = Array.prototype.indexOf.call(el.parentNode.children, el) % 4;
        if (i) el.style.transitionDelay = (i * 0.08) + "s";
        el.classList.add("ux-reveal");
      });

      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          var el = entry.target;
          io.unobserve(el);
          el.classList.add("ux-in");
          // once shown, hand the element back to its normal styles (hover lift etc.)
          setTimeout(function () {
            el.classList.remove("ux-reveal", "ux-in");
            el.style.transitionDelay = "";
          }, 1100);
        });
      }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });

      items.forEach(function (el) { io.observe(el); });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
  } catch (e) { /* purely decorative: never break the page */ }
})();
