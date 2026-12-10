// 2.3.1 test helper: a visitor who already pressed "Accept All" in the cookie banner (so functional storage - the
// remembered email list, theme, Desktop Access pointer setting - may be remembered, as before the cookie consent).
// Use: await context.addInitScript(require("./consent-accepted"));
module.exports = () => {
  try {
    if (!/^localhost$|^127\.0\.0\.1$/.test(location.hostname)) return;
    if (!localStorage.getItem("cloudx-consent")) localStorage.setItem("cloudx-consent", JSON.stringify({ version: "2026-12-03", necessary: true, functional: true, analytics: true, marketing: true, at: new Date().toISOString(), source: "web" }));
  } catch (e) {}
};
