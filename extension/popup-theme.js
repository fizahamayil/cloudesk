/* CloudDesk Browser Control popup - dark / light mode (2.6.0, Slate & Sage like the website).
   Runs before the popup is drawn: the mode last seen on the CloudDesk website, dark until one was chosen.
   popup.js then reads the current mode from an open CloudDesk tab and remembers it for next time. */
try { document.documentElement.dataset.theme = localStorage.getItem("clouddesk-theme") === "light" ? "light" : "dark"; }
catch { document.documentElement.dataset.theme = "dark"; }
