
/*
 * Websites allowed to use CloudDesk Browser Control.
 * Keep these rules identical to "content_scripts[0].matches", "externally_connectable.matches" and "host_permissions"
 * in manifest.json.
 *
 *  - http://localhost and http://127.0.0.1 on ANY port (so a different local port still works)
 *  - https://*.devtunnels.ms  (Visual Studio / VS Code Dev Tunnels: the tunnel address changes when it is re-created)
 *
 * For another hosted domain (for example https://clouddesk.example.com) add a rule here AND the matching pattern
 * (https://clouddesk.example.com/*) to the three lists in manifest.json. The server builds the download ZIP from this folder.
 * To be stricter, replace the devtunnels rule with your exact tunnel host.
 */
self.CLOUDDESK_SITE_RULES = [
  { protocol: "http:",  host: "localhost" },
  { protocol: "http:",  host: "127.0.0.1" },
  { protocol: "https:", hostSuffix: ".devtunnels.ms" },
  { protocol: "https:", host: "clouddesksite.com" },
  { protocol: "https:", host: "www.clouddesksite.com" }
];

self.isCloudDeskUrl = function (url) {
  try {
    const u = new URL(url);
    return self.CLOUDDESK_SITE_RULES.some(r =>
      u.protocol === r.protocol && (r.host ? u.hostname === r.host : u.hostname.endsWith(r.hostSuffix))
    );
  } catch {
    return false;
  }
};
