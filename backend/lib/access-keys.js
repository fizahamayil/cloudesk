/*
 * Signing key for Chrome Access grants.
 *
 * The CloudDesk Browser Control extension does not trust a web page, and it does not trust a server just because it
 * runs on localhost. Before it controls anything it checks that the grant was signed by THIS CloudDesk server:
 *
 *   - On first start the server creates an ECDSA P-256 key pair. The private key stays in
 *     backend/data/access-signing-key.pem (never shipped, never sent anywhere).
 *   - The public key is written to extension/server-key.js. The extension ZIP that this server hands out
 *     (/downloads/clouddesk-browser-control.zip) is built from that folder, so the extension knows which server to
 *     trust. A different program on the computer (another localhost port) cannot produce a valid signature.
 *   - Signed: the grant given to the owner's page on Accept, and every answer to the extension's activate / check
 *     calls (which include a fresh random challenge from the extension, so old answers cannot be replayed).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA_DIR = path.join(__dirname, "..", "data");
const KEY_FILE = path.join(DATA_DIR, "access-signing-key.pem");
const EXTENSION_KEY_FILE = path.join(__dirname, "..", "..", "extension", "server-key.js");

let privateKey = null;
let publicJwk = null;
let keyId = "";

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function load() {
  if (privateKey) return;
  let pem = "";
  try { pem = fs.readFileSync(KEY_FILE, "utf8"); } catch { /* first start */ }
  if (pem) {
    try { privateKey = crypto.createPrivateKey(pem); } catch (err) {
      console.warn("[access] the signing key file is unreadable (" + err.message + "); creating a new one. Download the extension again.");
      privateKey = null;
    }
  }
  if (!privateKey) {
    const pair = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    privateKey = pair.privateKey;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(KEY_FILE, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
      console.log("[access] created the Chrome Access signing key (backend/data/access-signing-key.pem).");
    } catch (err) {
      console.warn("[access] could not save the signing key (" + err.message + "). Extensions must be downloaded again after every restart.");
    }
  }
  const jwk = crypto.createPublicKey(privateKey).export({ format: "jwk" });
  publicJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  keyId = b64url(crypto.createHash("sha256").update(JSON.stringify(publicJwk)).digest()).slice(0, 16);
  writeExtensionKey();
}

// extension/server-key.js holds only the PUBLIC key. Rewritten only when it differs.
function writeExtensionKey() {
  const body = "/* Written by the CloudDesk server (backend/lib/access-keys.js). PUBLIC key only - the extension uses it to\n" +
    "   check that a Chrome Access grant really comes from this CloudDesk server. Do not edit. */\n" +
    "self.CLOUDDESK_SERVER_KEY = " + JSON.stringify({ kid: keyId, jwk: publicJwk }) + ";\n";
  try {
    let current = "";
    try { current = fs.readFileSync(EXTENSION_KEY_FILE, "utf8"); } catch {}
    if (current !== body) {
      fs.writeFileSync(EXTENSION_KEY_FILE, body);
      if (current) console.log("[access] extension/server-key.js updated: reload the extension in chrome://extensions (or download it again).");
    }
  } catch (err) {
    console.warn("[access] could not write extension/server-key.js (" + err.message + ").");
  }
}

// Returns { payload, sig }: payload = base64url(JSON), sig = base64url(ECDSA P-256 / SHA-256, r||s).
function sign(obj) {
  load();
  const payload = b64url(Buffer.from(JSON.stringify({ ...obj, kid: keyId })));
  const sig = crypto.sign("sha256", Buffer.from(payload), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return { payload, sig: b64url(sig) };
}

module.exports = {
  load,
  sign,
  publicKey: () => { load(); return { kid: keyId, jwk: publicJwk }; },
  keyId: () => { load(); return keyId; }
};
