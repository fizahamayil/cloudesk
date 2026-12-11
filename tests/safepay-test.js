// Safepay card checkout: the REAL server (harness, in-memory data) + a local stand-in for Safepay's sandbox API that
// implements the documented session call (POST /order/v1/init). Webhooks are signed exactly as Safepay signs them
// (HMAC-SHA512 of JSON.stringify(data)) with a TEST secret. No real Safepay account or money is involved.
process.env.PORT = process.env.PORT || "3101";
// isolate from any real credentials in backend/.env (dotenv never overrides variables that already exist)
for (const k of ["SAFEPAY_ENV", "SAFEPAY_API_KEY", "SAFEPAY_SECRET_KEY", "SAFEPAY_WEBHOOK_SECRET", "APP_BASE_URL", "SAFEPAY_API_BASE", "SAFEPAY_CHECKOUT_BASE"]) process.env[k] = "";
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const MOCK_PORT = 3199;
const harness = require("./harness");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const sub = require(path.resolve(__dirname, "../backend/lib/subscription"));
const User = require(path.resolve(__dirname, "../backend/models/user"));
const Payment = require(path.resolve(__dirname, "../backend/models/payment"));
const BASE = "http://127.0.0.1:" + process.env.PORT;
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) { pass++; console.log("PASS " + name); } else { fail++; console.log("FAIL " + name + (detail !== undefined ? "  [" + JSON.stringify(detail).slice(0, 300) + "]" : "")); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tok = id => jwt.sign({ id }, "test-secret");
async function req(method, p, { user, body, headers = {} } = {}) {
  const h = { ...headers };
  if (user) h.Authorization = "Bearer " + tok(user);
  if (body !== undefined) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  let b = {}; try { b = await r.json(); } catch {}
  return { status: r.status, body: b };
}
const SECRET = "whsec_test_only_" + crypto.randomBytes(8).toString("hex");
const sign = data => crypto.createHmac("sha512", SECRET).update(JSON.stringify(data)).digest("hex");
const hook = (data, sig) => req("POST", "/api/subscription/safepay/webhook", { body: { type: "payment.succeeded", data }, headers: { "x-sfpy-signature": sig === undefined ? sign(data) : sig } });

// stand-in for https://sandbox.api.getsafepay.com (session creation only)
const inits = []; let mockFail = false, n = 0;
http.createServer((rq, rs) => {
  let raw = ""; rq.on("data", c => { raw += c; }); rq.on("end", () => {
    if (rq.method === "POST" && rq.url === "/order/v1/init" && !mockFail) {
      inits.push(JSON.parse(raw)); rs.writeHead(200, { "Content-Type": "application/json" });
      return rs.end(JSON.stringify({ data: { token: "track_test_" + (++n) + "_" + crypto.randomBytes(4).toString("hex") } }));
    }
    rs.writeHead(500); rs.end("{}");
  });
}).listen(MOCK_PORT, "127.0.0.1");

const A = "a20000000000000000000001", B = "b20000000000000000000002";
const plan = async id => sub.planOfDoc(await User.findOne({ _id: id }).lean());

(async () => {
  harness.userStore.push({ _id: A, name: "Card A", email: "carda@example.com", password: "x" }, { _id: B, name: "Card B", email: "cardb@example.com", password: "x" });
  await sleep(2500);

  let r = await req("GET", "/api/subscription/plans");
  check("without merchant credentials card checkout is unavailable (nothing simulated)", r.body.cardCheckout.available === false && r.body.cardCheckout.status === "awaiting_gateway", r.body.cardCheckout);
  r = await req("POST", "/api/subscription/safepay/session", { user: A });
  check("without credentials a checkout session is refused", r.status === 409 && r.body.code === "CHECKOUT_UNAVAILABLE", r);

  Object.assign(process.env, { SAFEPAY_ENV: "sandbox", SAFEPAY_API_KEY: "sec_test_public_key", SAFEPAY_WEBHOOK_SECRET: SECRET, APP_BASE_URL: "https://clouddesk.test",
    SAFEPAY_API_BASE: "http://127.0.0.1:" + MOCK_PORT, SAFEPAY_CHECKOUT_BASE: "https://sandbox.api.getsafepay.com/checkout" });
  r = await req("GET", "/api/subscription/plans");
  check("sandbox credentials but no PKR price: still unavailable (no exchange rate invented)", r.body.cardCheckout.available === false && r.body.cardCheckout.status === "price_not_set", r.body.cardCheckout);
  await sub.saveSettings({ ...(await sub.getSettings()), pkrPrice: 281 }, "test");
  r = await req("GET", "/api/subscription/plans");
  check("plans: Premium $1/month, sandbox checkout ready, PKR 281", r.body.plans[1].usdPrice === 1 && r.body.cardCheckout.available === true && r.body.cardCheckout.env === "sandbox" && r.body.cardCheckout.amountPkr === 281, r.body);
  check("no secret key or webhook secret in the public response", !JSON.stringify(r.body).includes(SECRET) && !JSON.stringify(r.body).includes("sec_test_public_key"));
  check("guests cannot start a checkout", (await req("POST", "/api/subscription/safepay/session")).status === 401);

  // A starts a checkout; the browser tries to set its own price and account -> ignored
  r = await req("POST", "/api/subscription/safepay/session", { user: A, body: { amount: 1, currency: "USD", userId: B } });
  const orderA = r.body.orderId; const url = new URL(r.body.url || "http://x/");
  check("session created -> redirect to Safepay's hosted page", r.status === 201 && url.origin + url.pathname === "https://sandbox.api.getsafepay.com/checkout/pay" && /^track_test_/.test(url.searchParams.get("beacon")) && url.searchParams.get("order_id") === orderA && url.searchParams.get("env") === "sandbox", r.body);
  check("return / cancel pages are CloudDesk's subscription page", url.searchParams.get("redirect_url") === `https://clouddesk.test/subscription.html?checkout=return&order=${orderA}#pay` && /checkout=cancel/.test(url.searchParams.get("cancel_url")));
  check("the session sent to Safepay uses the SERVER price/currency, not the browser's", JSON.stringify(inits[0]) === JSON.stringify({ client: "sec_test_public_key", amount: 281, currency: "PKR", environment: "sandbox" }), inits[0]);
  const trackerA = url.searchParams.get("beacon");
  let p = await Payment.findOne({ orderId: orderA }).lean();
  check("a PENDING payment is stored for A (not B)", p && p.userId === A && p.status === "pending" && p.method === "safepay" && p.transactionId === trackerA && p.expectedPkr === 281);
  check("A is still Basic while the payment is pending", (await plan(A)) === "basic");
  r = await req("GET", "/api/subscription/safepay/orders/" + orderA, { user: A });
  check("returning to the success page does NOT activate Premium", r.status === 200 && r.body.status === "pending" && r.body.plan === "basic", r.body);
  check("another account cannot see A's order", (await req("GET", "/api/subscription/safepay/orders/" + orderA, { user: B })).status === 404);
  r = await req("GET", "/api/subscription/me", { user: A });
  check("/me lists the pending card payment by order id", r.body.plan === "basic" && r.body.payments[0].orderId === orderA && r.body.payments[0].status === "pending", r.body.payments);

  const paid = { tracker: trackerA, state: "PAID", amount: 281, currency: "PKR", order_id: orderA, reference: "ref_1" };
  r = await hook(paid, "0".repeat(128));
  check("invalid webhook signature -> 401, still Basic", r.status === 401 && (await plan(A)) === "basic", r);
  r = await hook(paid, "");
  check("missing webhook signature -> 401", r.status === 401);
  r = await hook({ ...paid, amount: 999 }, sign(paid));
  check("tampered payload with the old signature -> 401", r.status === 401);
  r = await hook({ ...paid, amount: 100 });
  check("incorrect amount (PKR 100) -> acknowledged but NOT activated", r.status === 200 && r.body.code === "AMOUNT_MISMATCH" && (await plan(A)) === "basic", r.body);
  r = await hook({ ...paid, currency: "USD", amount: 281, reference: "x2" });
  check("incorrect currency -> NOT activated", r.body.code === "AMOUNT_MISMATCH" && (await plan(A)) === "basic", r.body);
  r = await hook({ ...paid, order_id: "CD-" + "0".repeat(24), reference: "x3" });
  check("order/account mismatch -> 409, NOT activated", r.status === 409 && r.body.code === "ORDER_MISMATCH" && (await plan(A)) === "basic", r.body);
  r = await hook({ ...paid, tracker: "track_unknown" });
  check("unknown tracker -> 404", r.status === 404);

  r = await hook(paid);
  let ua = await User.findOne({ _id: A }).lean();
  const days = (new Date(ua.premiumUntil) - Date.now()) / 86400000;
  check("verified PAID webhook -> A is Premium for one month", r.status === 200 && r.body.ok && (await plan(A)) === "premium" && days > 27 && days < 32, { body: r.body, days });
  p = await Payment.findOne({ orderId: orderA }).lean();
  check("payment stored as approved with gateway state, reference and dates", p.status === "approved" && p.gatewayState === "PAID" && p.gatewayReference === "ref_1" && p.subscriptionStart && p.subscriptionEnd, p);
  check("B was not affected", (await plan(B)) === "basic");
  const until1 = String(ua.premiumUntil);
  r = await hook(paid);
  check("duplicate webhook -> recognised, no second month", r.status === 200 && r.body.duplicate === true && String((await User.findOne({ _id: A }).lean()).premiumUntil) === until1, r.body);
  r = await hook({ ...paid, reference: "ref_1", note: "redelivery" });
  check("re-delivery with a different body -> still no second month", r.status === 200 && String((await User.findOne({ _id: A }).lean()).premiumUntil) === until1, r.body);
  r = await req("GET", "/api/subscription/safepay/orders/" + orderA, { user: A });
  check("order status for the confirmation message: approved + Premium end date", r.body.status === "approved" && r.body.plan === "premium" && !!r.body.premiumUntil, r.body);

  // failed payment
  r = await req("POST", "/api/subscription/safepay/session", { user: B });
  const orderB1 = r.body.orderId, trackerB1 = new URL(r.body.url).searchParams.get("beacon");
  r = await hook({ tracker: trackerB1, state: "FAILED", amount: 281, currency: "PKR", order_id: orderB1 });
  check("failed payment -> status failed, B stays Basic", r.status === 200 && (await Payment.findOne({ orderId: orderB1 }).lean()).status === "failed" && (await plan(B)) === "basic", r.body);
  // cancelled payment (customer pressed cancel on Safepay's page)
  r = await req("POST", "/api/subscription/safepay/session", { user: B });
  const orderB2 = r.body.orderId;
  check("A cannot cancel B's order", (await req("POST", `/api/subscription/safepay/orders/${orderB2}/cancel`, { user: A })).status === 404);
  r = await req("POST", `/api/subscription/safepay/orders/${orderB2}/cancel`, { user: B });
  check("cancelled payment -> status cancelled, B stays Basic", r.status === 200 && r.body.status === "cancelled" && (await plan(B)) === "basic", r.body);
  // gateway down
  mockFail = true;
  const before = (await Payment.find({ userId: B }).lean()).length;
  r = await req("POST", "/api/subscription/safepay/session", { user: B });
  check("gateway error -> 502, no payment record, no Premium", r.status === 502 && (await Payment.find({ userId: B }).lean()).length === before && (await plan(B)) === "basic", r);
  mockFail = false;
  // abandoned session expires
  r = await req("POST", "/api/subscription/safepay/session", { user: B });
  const orderB3 = r.body.orderId;
  await Payment.updateOne({ orderId: orderB3 }, { $set: { submittedAt: new Date(Date.now() - 3 * 3600000) } });
  r = await req("GET", "/api/subscription/me", { user: B });
  check("an abandoned (unpaid) session becomes expired; B stays Basic", r.body.payments.find(x => x.orderId === orderB3).status === "expired" && r.body.plan === "basic", r.body.payments);
  // subscription expiry
  await User.updateOne({ _id: A }, { $set: { premiumUntil: new Date(Date.now() - 1000) } });
  sub.forget(A); await sub.expireSweep();
  r = await req("GET", "/api/subscription/me", { user: A });
  check("when the paid month ends A is Basic again (status expired)", r.body.plan === "basic" && r.body.status === "expired", r.body);
  // the old manual flow is unaffected and still off by default
  r = await req("POST", "/api/subscription/payments", { user: B, body: { transactionId: "ABC123456", amountPkr: 281 } });
  check("manual Easypaisa submissions stay off by default", r.status === 409 && r.body.code === "PAYMENTS_PAUSED", r.body);

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
