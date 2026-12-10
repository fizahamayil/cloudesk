/*
 * Browser-control gate. A room with options.browserControl = true may only be created, started and used for
 * browser access when the browser reports the CloudDesk Browser Control extension (ID + minimum version).
 *
 * Honest limit: a web page cannot cryptographically prove that an extension is installed. This check stops the
 * normal flows (create, start, approve) when the extension is missing, and the extension itself refuses any
 * command that does not come from an approved CloudDesk page. Set EXTENSION_IDS in .env to the ID of your build.
 */
const DEFAULT_EXTENSION_ID = "omakekhcanddbmndagcibjkgpialjihc";   // derived from the fixed key in extension/manifest.json

function allowedExtensionIds() {
  return (process.env.EXTENSION_IDS || DEFAULT_EXTENSION_ID).split(",").map(s => s.trim()).filter(Boolean);
}

function minimumExtensionVersion() {
  return process.env.EXTENSION_MIN_VERSION || "1.8.0";
}

function compareVersions(a, b) {
  const pa = String(a).split(".").map(n => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function validateExtensionProof(proof) {
  if (!proof || typeof proof !== "object") {
    return { ok: false, message: "Install and turn on the CloudDesk Browser Control extension to use browser control in this meeting." };
  }
  if (!allowedExtensionIds().includes(String(proof.extensionId || ""))) {
    return { ok: false, message: "This browser does not have the CloudDesk Browser Control extension. Install it, then try again." };
  }
  if (compareVersions(String(proof.version || "0"), minimumExtensionVersion()) < 0) {
    return { ok: false, message: "The CloudDesk Browser Control extension is out of date. Update it, then try again." };
  }
  return { ok: true };
}

// Creating or starting a meeting: the CloudDesk desktop app has no Chrome extension, and does not need one to take part.
// This is the same convenience gate as above, not a security check. Accepting Chrome Access still needs the real proof.
function validateMeetingClient(proof) {
  if (proof && typeof proof === "object" && proof.desktopApp === true) return { ok: true };
  return validateExtensionProof(proof);
}

module.exports = { validateExtensionProof, validateMeetingClient, compareVersions, minimumExtensionVersion };
