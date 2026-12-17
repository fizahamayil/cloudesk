/* Runs first in <head> on every page (was an inline script; the CSP no longer allows inline scripts).
   1. the saved light/dark theme, before anything is painted. Dark is the default; a choice is remembered across
      visits (localStorage, with functional consent) or for this tab (sessionStorage, as js/app.js and js/admin.js save it);
   2. pictures marked data-remove-on-error disappear when they cannot load (was onerror="this.remove()"). */
(function(){var t=null;try{t=localStorage.getItem('clouddesk-theme')}catch{}if(!t){try{t=sessionStorage.getItem('clouddesk-theme')}catch{}}document.documentElement.dataset.theme=t==='light'?'light':'dark';})();
document.addEventListener("error",function(e){var t=e.target;if(t&&t.tagName==="IMG"&&t.hasAttribute("data-remove-on-error"))t.remove();},true);
