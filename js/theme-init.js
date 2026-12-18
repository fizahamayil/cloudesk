/* Runs first in <head> on every page (was an inline script; the CSP no longer allows inline scripts).
   1. the light/dark theme, before anything is painted. Dark is the default. The only other theme is the one the visitor
      chose with the theme button: js/app.js and js/admin.js save it with the marker clouddesk-theme-set. Values without
      the marker are left over from older versions (before 2.6.0, accepting cookies saved the old default "light" although
      nobody chose it; a tab could keep its own copy) and are removed once. The tab's copy (sessionStorage) is only used
      where the browser blocks localStorage. This file alone decides the theme of a page (until 2.6.4 js/app.js set it
      again from the tab's copy, which brought an old "light" back);
   2. pictures marked data-remove-on-error disappear when they cannot load (was onerror="this.remove()"). */
(function(){
  var KEY="clouddesk-theme",t=null;
  try{
    if(localStorage.getItem(KEY+"-set")!=="1"){localStorage.removeItem(KEY);try{sessionStorage.removeItem(KEY)}catch{}}
    t=localStorage.getItem(KEY);
  }catch{try{t=sessionStorage.getItem(KEY)}catch{}}
  document.documentElement.dataset.theme=t==="light"?"light":"dark";
})();
document.addEventListener("error",function(e){var t=e.target;if(t&&t.tagName==="IMG"&&t.hasAttribute("data-remove-on-error"))t.remove();},true);
