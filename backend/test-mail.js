// Run this from the backend folder:   node test-mail.js you@gmail.com
// Reads backend/.env, logs in to the configured email server (SMTP_* or GMAIL_*) and sends ONE test email to the
// address you give (or to OFFICIAL_EMAIL / the sender). It never prints passwords (only their length).
require("./lib/config");
const mailer = require("./lib/mailer");

(async () => {
    const c = mailer.mailConfig();
    console.log("");
    if (!c) {
        console.log("PROBLEM: no email settings found in backend/.env.");
        console.log("  Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (any provider),");
        console.log("  or GMAIL_USER and GMAIL_APP_PASSWORD (Gmail). See backend/.env.example.");
        process.exit(1);
    }
    console.log("Provider   :", c.provider);
    console.log("Server     :", `${c.host}:${c.port} (${c.secure ? "TLS" : "STARTTLS"})`);
    console.log("Login      :", c.user || "(none)");
    console.log("Password   :", c.pass ? `${c.pass.length} characters` : "(MISSING)");
    console.log("From       :", c.from || "(MISSING)");
    if (c.missing.length) { console.log("\nPROBLEM:", mailer.setupProblem()); process.exit(1); }
    if (c.provider === "gmail" && c.pass.length !== 16) console.log("WARNING: a Google App Password has exactly 16 letters; yours has " + c.pass.length + ".");

    console.log("\n1) Logging in to the email server ...");
    if (!(await mailer.verify())) { console.log("\nFAILED - see the reason above."); process.exit(1); }
    const to = process.argv[2] || process.env.OFFICIAL_EMAIL || c.user;
    console.log("2) Sending a test email to " + to + " ...");
    try {
        await mailer.send({ to, subject: "CloudDesk test email", text: "If you can read this, CloudDesk can send verification emails.", html: "<p>If you can read this, CloudDesk can send verification emails.</p>" });
        console.log("\nOK - check the inbox (and the spam folder) of " + to + ".");
        process.exit(0);
    } catch (err) {
        console.log("\nFAILED:", err.message);
        process.exit(1);
    }
})();
