// A small local SMTP server for the automated email tests. It accepts AUTH PLAIN with one user/password,
// refuses recipients that start with "reject", and keeps every received message in memory.
const net = require("net");
function start({ port = 2525, user = "mailer", pass = "secret" } = {}) {
  const messages = [];
  const server = net.createServer(sock => {
    let buf = "", inData = false, data = "", mail = {}, authed = false;
    const say = l => sock.write(l + "\r\n");
    say("220 clouddesk-test-smtp ready");
    sock.on("data", d => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) {
          if (line === ".") { inData = false; messages.push({ ...mail, data }); say("250 OK queued"); data = ""; mail = {}; }
          else data += line.replace(/^\.\./, ".") + "\n";
          continue;
        }
        const up = line.toUpperCase();
        if (up.startsWith("EHLO") || up.startsWith("HELO")) say("250-hello\r\n250 AUTH PLAIN");
        else if (up.startsWith("AUTH PLAIN")) {
          const [, u, p] = Buffer.from(line.slice(11), "base64").toString().split("\0");
          if (u === user && p === pass) { authed = true; say("235 Authentication successful"); } else say("535 Authentication failed");
        }
        else if (up.startsWith("MAIL FROM")) { if (!authed) say("530 Authentication required"); else { mail.from = line.slice(10); say("250 OK"); } }
        else if (up.startsWith("RCPT TO")) { const to = (/<([^>]+)>/.exec(line) || [])[1] || ""; if (/^reject/i.test(to)) say("550 No such user"); else { mail.to = to; say("250 OK"); } }
        else if (up === "DATA") { inData = true; say("354 End data with <CR><LF>.<CR><LF>"); }
        else if (up === "QUIT") { say("221 Bye"); sock.end(); }
        else say("250 OK");
      }
    });
    sock.on("error", () => {});
  });
  return new Promise(r => server.listen(port, "127.0.0.1", () => r({ server, messages, close: () => server.close() })));
}
module.exports = { start };
