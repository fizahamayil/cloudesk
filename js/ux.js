/* Rose Gold Espresso theme: visual helpers only (no app behaviour).
   1. Reveal on scroll: content that starts below the fold fades in and rises a few pixels as it enters the screen
      (classes "ux-reveal" / "ux-in", styled in css/theme.css), siblings in a row slightly staggered. Each element
      animates once; content already on screen is never hidden; without JavaScript, or with reduced motion, nothing
      is hidden at all. One IntersectionObserver, no scroll listeners.
   2. Theme switch: while light/dark changes, colours cross-fade briefly (class "ux-theme-fade" on <html>). */
(function () {
  "use strict";
  try {
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    var root = document.documentElement;

    // --- 2. smooth light <-> dark ---
    if ("MutationObserver" in window) {
      var fadeTimer = 0;
      new MutationObserver(function () {
        root.classList.add("ux-theme-fade");
        clearTimeout(fadeTimer);
        fadeTimer = setTimeout(function () { root.classList.remove("ux-theme-fade"); }, 450);
      }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    }

    // --- 1. reveal on scroll ---
    if (!("IntersectionObserver" in window)) return;
    var SELECTOR = [
      ".section-head", ".feature-card", ".step-card", ".lp-split-copy", ".lp-split-visual",
      ".faq-list details", ".cta-band", ".lp-strip", ".value-grid > *", ".contact-grid > *",
      ".platform-grid > *", ".creators-grid > *", ".prose > .card", ".lp-mini-grid > *", ".pdf-mock",
      ".site-trust h4", ".site-trust-sub", ".trust-badges > li", ".site-footer-inner > *"
    ].join(",");

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        io.unobserve(el);
        el.classList.add("ux-in");
        // once shown, hand the element back to its normal styles (hover lift etc.); never hidden again
        setTimeout(function () {
          el.classList.remove("ux-reveal", "ux-in");
          el.style.transitionDelay = "";
        }, 1000);
      });
    }, { rootMargin: "0px 0px -6% 0px", threshold: 0.06 });

    function scan() {
      var fold = window.innerHeight || root.clientHeight;
      Array.prototype.forEach.call(document.querySelectorAll(SELECTOR), function (el) {
        if (el.hasAttribute("data-ux-seen")) return;
        el.setAttribute("data-ux-seen", "");
        if (el.getBoundingClientRect().top <= fold) return;          // already visible: leave it alone
        // small stagger between siblings of the same row (max 4 steps)
        var i = Array.prototype.indexOf.call(el.parentNode.children, el) % 4;
        if (i) el.style.transitionDelay = (i * 0.07) + "s";
        el.classList.add("ux-reveal");
        io.observe(el);
      });
    }

    // keyboard: focus moving into content that has not been revealed yet shows it at once (no half-faded focus target)
    document.addEventListener("focusin", function (e) {
      for (var el = e.target.closest && e.target.closest(".ux-reveal"); el; el = el.parentElement && el.parentElement.closest(".ux-reveal")) {
        io.unobserve(el);
        el.style.transition = "none";
        el.classList.remove("ux-reveal", "ux-in");
        el.style.transitionDelay = "";
        void el.offsetWidth;          // apply the visible state now, then give the element its own transitions back
        el.style.transition = "";
      }
    });

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan); else scan();
    window.addEventListener("load", scan);   // sections added after DOMContentLoaded (e.g. the footer trust badges)
  } catch { /* purely decorative: never break the page */ }
})();
