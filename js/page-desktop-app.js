/* desktop-app.html: moved out of the page (the CSP no longer allows inline scripts). */
document.getElementById("openInApp").href="clouddesk://connect?server="+encodeURIComponent(location.origin);
fetch("/api/desktop/available").then(r=>r.json()).then(a=>{
  const ok=!!a.windows; document.getElementById("winLink").hidden=!ok; document.getElementById("winNone").hidden=ok;
  if(a.store){const s=document.getElementById("storeLink");s.href=a.store;s.hidden=false;}   // only with a real Store listing (MSSTORE_URL on the server)
  if(ok&&a.file){const i=document.getElementById("winInfo");
    i.textContent="Installer · "+Math.round((a.size||0)/1048576)+" MB"+(a.sha256?" · SHA-256 "+a.sha256:"");i.hidden=false;}
}).catch(()=>{});
