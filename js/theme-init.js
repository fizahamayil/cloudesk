/* Runs first in <head> on every page (was an inline script; the CSP no longer allows inline scripts).
   1. the saved light/dark theme, before anything is painted. Dark is the default; a choice is remembered across
      visits (localStorage, with functional consent) or for this tab (sessionStorage, as js/app.js and js/admin.js save it);
   2. pictures marked data-remove-on-error disappear when they cannot load (was onerror="this.remove()"). */
//    2.6.3: before 2.6.0, accepting cookies saved the page's theme (then always "light", the old default) although the
//    visitor never chose it. A value is only used when the theme button saved it (clouddesk-theme-set); an older one
//    is removed once, so those visitors get the dark default. Choices made with the button are kept.
(function(){var t=null;try{if(localStorage.getItem('clouddesk-theme-set')!=='1')localStorage.removeItem('clouddesk-theme');t=localStorage.getItem('clouddesk-theme')}catch{}if(!t){try{t=sessionStorage.getItem('clouddesk-theme')}catch{}}document.documentElement.dataset.theme=t==='light'?'light':'dark';})();
document.addEventListener("error",function(e){var t=e.target;if(t&&t.tagName==="IMG"&&t.hasAttribute("data-remove-on-error"))t.remove();},true);
