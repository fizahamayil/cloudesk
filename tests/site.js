// Target sites on OTHER origins (no CloudDesk content script). alpha = controlled tab, decoy = must stay untouched.
// The tests map the host names alpha.test / decoy.test / foreign.test to 127.0.0.1 (Chrome --host-resolver-rules),
// so the target pages are real foreign websites for the extension, exactly like a normal site on the internet.
const http = require("http");
const page = (title, extra = "") => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;height:4000px;font-family:sans-serif}#btn{position:absolute;left:40px;top:40px;width:200px;height:60px;font-size:18px}
#txt{position:absolute;left:40px;top:140px;width:300px;height:40px;font-size:18px}#lnk{position:absolute;left:400px;top:40px;font-size:22px}</style></head>
<body><button id="btn">Press me</button><input id="txt" autocomplete="off"><a id="lnk" href="/slow.html" tabindex="-1">slow link</a><div id="out" style="position:absolute;left:40px;top:200px"></div>
<script>window.clicks=0;window.dbl=0;window.keys=[];document.getElementById('btn').addEventListener('click',()=>{window.clicks++;document.getElementById('out').textContent='clicks:'+window.clicks});
document.getElementById('btn').addEventListener('dblclick',()=>{window.dbl++});
document.addEventListener('keydown',e=>window.keys.push(e.key));</script>${extra}</body></html>`;
function serve(port, routes) {
  return new Promise(res => {
    const s = http.createServer((req, r) => {
      const p = req.url.split("?")[0];
      const body = routes[p] || routes["*"];
      if (!body) { r.writeHead(404); return r.end("nope"); }
      const send = () => { r.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); r.end(body); };
      if (p === "/slow.html") setTimeout(send, 1800); else send();   // a slow server: the navigation stays uncommitted for 1.8 s
    });
    s.listen(port, "127.0.0.1", () => res(s));
  });
}
const HOST_RULES = "--host-resolver-rules=MAP alpha.test 127.0.0.1, MAP decoy.test 127.0.0.1, MAP foreign.test 127.0.0.1, MAP beta.test 127.0.0.1";
module.exports = {
  HOST_RULES,
  start: async () => ({
    alpha: await serve(4000, { "/alpha.html": page("Target Alpha"), "/beta.html": page("Target Beta"), "/": page("Target Alpha"), "/slow.html": page("Slow Page"), "/tone.html": page("Tone Page", "<script>const c=new AudioContext();const o=c.createOscillator();o.frequency.value=440;const g=c.createGain();g.gain.value=0.5;o.connect(g);g.connect(c.destination);o.start();</script>"), "/clock.html": page("Clock Page", "<script>setInterval(()=>{document.body.style.background='hsl('+(Date.now()/5%360)+',70%,60%)'},50)</script>") }),
    decoy: await serve(4001, { "*": page("Decoy Site") })
  }),
  pages: { page }
};
