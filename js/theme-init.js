/* Runs first in <head> on every page (was an inline script; the CSP no longer allows inline scripts).
   1. the saved light/dark theme, before anything is painted;
   2. pictures marked data-remove-on-error disappear when they cannot load (was onerror="this.remove()"). */
try{document.documentElement.dataset.theme=localStorage.getItem('clouddesk-theme')||'light'}catch{}
document.addEventListener("error",function(e){var t=e.target;if(t&&t.tagName==="IMG"&&t.hasAttribute("data-remove-on-error"))t.remove();},true);
