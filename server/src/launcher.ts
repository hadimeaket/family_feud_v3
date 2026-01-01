import type { Request } from "express";
import QRCode from "qrcode";

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export async function renderQrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, { margin: 1, width: 260 });
}

export async function renderLauncherHtml(req: Request): Promise<string> {
  // For USB-tethering + WSL2/Docker setups, host resolution must be strict.
  // Links/QRs are derived from FF_PUBLIC_HOST (if set and valid), otherwise from
  // window.location.hostname (only if not blocked).
  void req;

  const ffPublicHost = (process.env.FF_PUBLIC_HOST ?? "").trim();
  const ffPublicHostJson = JSON.stringify(ffPublicHost).replaceAll(
    "<",
    "\\u003c"
  );

  const ffAppsPathMode = (process.env.FF_APPS_PATH_MODE ?? "").trim();
  const ffAppsPathModeJson = JSON.stringify(ffAppsPathMode).replaceAll(
    "<",
    "\\u003c"
  );

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Family Feud Launcher</title>
    <style>
      :root { color-scheme: light; }
      body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; }
      .wrap { max-width: 900px; margin: 0 auto; padding: 16px; }
      .header { display: flex; gap: 12px; flex-wrap: wrap; align-items: baseline; justify-content: space-between; }
      h1 { margin: 0; font-size: 22px; }
      .sub { opacity: 0.75; font-size: 14px; }
      .grid { display: grid; grid-template-columns: 1fr; gap: 12px; margin-top: 12px; }
      @media (min-width: 820px) { .grid { grid-template-columns: 1fr 1fr; } }
      .card { border: 1px solid #e5e5e5; border-radius: 16px; padding: 14px; }
      .btn { display: block; width: 100%; box-sizing: border-box; text-align: center; text-decoration: none; padding: 16px 14px; border-radius: 14px; border: 1px solid #d0d0d0; font-size: 18px; font-weight: 800; color: #111; background: #fafafa; }
      .btn:active { transform: translateY(1px); }
      .qr { margin-top: 12px; display: grid; gap: 8px; justify-items: center; }
      .qr img { width: 260px; height: 260px; image-rendering: pixelated; border-radius: 10px; border: 1px solid #eee; }
      .warn { margin-top: 12px; border-radius: 14px; border: 1px solid #f3c2c2; background: #fff7f7; padding: 12px 14px; display: none; }
      code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="header">
        <h1>Family Feud Launcher</h1>
        <div class="sub">Host: <code id="host"></code></div>
      </div>

      <div class="warn" id="warn"></div>

      <div class="grid">
        <div class="card">
          <a class="btn" id="btn-mod" href="#">Open Moderator</a>
          <div class="qr">
            <div class="sub">Scan QR (Mod UI)</div>
            <img alt="QR: Moderator" id="qr-mod" />
            <div class="sub"><code id="url-mod"></code></div>
          </div>
        </div>

        <div class="card">
          <a class="btn" id="btn-public" href="#">Open Public Board</a>
          <div class="qr">
            <div class="sub">Scan QR (Public Board)</div>
            <img alt="QR: Public Board" id="qr-public" />
            <div class="sub"><code id="url-public"></code></div>
          </div>
        </div>
      </div>

      <div class="card" style="margin-top: 12px;">
        <div class="sub">Health check</div>
        <a id="link-health" href="#" style="font-size: 16px;"></a>
      </div>

      <script>
        (function () {
          var FF_PUBLIC_HOST = ${ffPublicHostJson};
          var FF_APPS_PATH_MODE = ${ffAppsPathModeJson};

          function setWarn(html) {
            var el = document.getElementById("warn");
            el.innerHTML = html;
            el.style.display = "block";
          }

          function isBlockedHostname(host) {
            if (!host) return true;
            if (host === "localhost" || host === "127.0.0.1") return true;
            if (host.indexOf("172.") === 0) return true;
            return false;
          }

          function normalizePublicBaseUrlFromEnv() {
            if (!FF_PUBLIC_HOST) return null;
            try {
              var u = new URL(FF_PUBLIC_HOST);
              if (u.protocol !== "http:" && u.protocol !== "https:") return null;
              if (isBlockedHostname(u.hostname)) return null;
              return u.protocol + "//" + u.hostname;
            } catch {
              return null;
            }
          }

          function resolvePublicBaseUrl() {
            // Priority: ENV override
            var fromEnv = normalizePublicBaseUrlFromEnv();
            // If the launcher itself is loaded via HTTPS (e.g. Cloudflare Tunnel),
            // we must not force a non-HTTPS FF_PUBLIC_HOST (often a LAN-only IP),
            // otherwise remote users will get unreachable QR codes.
            if (fromEnv) {
              var pageIsHttps = window.location.protocol === "https:";
              var envIsHttps = String(fromEnv).indexOf("https://") === 0;
              if (!pageIsHttps || envIsHttps) {
                return { baseUrl: fromEnv, source: "env" };
              }
            }

            // Fallback: hostname used to open the launcher (only if not blocked)
            var host = window.location.hostname || "";
            if (!host || isBlockedHostname(host)) {
              return { baseUrl: null, source: "invalid" };
            }
            var proto = window.location.protocol === "https:" ? "https:" : "http:";
            return { baseUrl: proto + "//" + host, source: "window" };
          }

          function setLinks(baseUrl) {
            document.getElementById("host").textContent = baseUrl;

            var isHttps = String(baseUrl).indexOf("https://") === 0;

            var usePathApps = isHttps || String(FF_APPS_PATH_MODE) === "1";

            var modUrl = usePathApps ? baseUrl + "/mod/" : baseUrl + ":5174";
            var publicUrl = usePathApps ? baseUrl + "/public/" : baseUrl + ":5173";
            var healthUrl = usePathApps ? baseUrl + "/health" : baseUrl + ":3000/health";

            document.getElementById("btn-mod").setAttribute("href", modUrl);
            document.getElementById("btn-public").setAttribute("href", publicUrl);
            document.getElementById("url-mod").textContent = modUrl;
            document.getElementById("url-public").textContent = publicUrl;

            var linkHealth = document.getElementById("link-health");
            linkHealth.setAttribute("href", healthUrl);
            linkHealth.textContent = healthUrl;

            return { modUrl: modUrl, publicUrl: publicUrl };
          }

          function fetchQr(url) {
            return fetch("/qr?url=" + encodeURIComponent(url))
              .then(function (r) {
                if (!r.ok) throw new Error("HTTP " + r.status);
                return r.json();
              })
              .then(function (data) {
                return data && typeof data.dataUrl === "string" ? data.dataUrl : null;
              });
          }

          var resolved = resolvePublicBaseUrl();

          if (!resolved.baseUrl) {
            var currentHost = window.location.hostname || "(unknown)";
            document.getElementById("host").textContent = currentHost;
            document.getElementById("url-mod").textContent = "—";
            document.getElementById("url-public").textContent = "—";
            document.getElementById("link-health").textContent = "—";

            if (FF_PUBLIC_HOST) {
              setWarn(
                "<strong>⚠️ Invalid FF_PUBLIC_HOST:</strong> <code>" +
                  FF_PUBLIC_HOST +
                  "</code>. Please set e.g. <code>FF_PUBLIC_HOST=http://192.168.178.23</code>." 
              );
            } else if (currentHost === "localhost" || currentHost === "127.0.0.1") {
              setWarn(
                "<strong>⚠️ QR code may not work on a mobile device.</strong> " +
                  "The launcher is running on <code>" +
                  currentHost +
                  "</code>. Please set <strong>FF_PUBLIC_HOST</strong>, e.g. <code>FF_PUBLIC_HOST=http://192.168.178.23</code>."
              );
            } else if (currentHost.indexOf("172.") === 0) {
              setWarn(
                "<strong>⚠️ This address is typically unreachable from a mobile device:</strong> <code>" +
                  currentHost +
                  "</code> (WSL/Docker IP). Please set <strong>FF_PUBLIC_HOST</strong> to a reachable host/LAN IP."
              );
            } else {
              setWarn(
                "<strong>⚠️ No reachable host detected.</strong> Please set <strong>FF_PUBLIC_HOST</strong>, e.g. <code>FF_PUBLIC_HOST=http://192.168.178.23</code>."
              );
            }
            return;
          }

          var urls = setLinks(resolved.baseUrl);

          Promise.all([fetchQr(urls.modUrl), fetchQr(urls.publicUrl)])
            .then(function (results) {
              var mod = results[0];
              var pub = results[1];
              if (mod) document.getElementById("qr-mod").setAttribute("src", mod);
              if (pub) document.getElementById("qr-public").setAttribute("src", pub);
            })
            .catch(function (e) {
              setWarn(
                "<strong>QR error:</strong> Could not load QR codes (" +
                  String(e && e.message ? e.message : e) +
                  ")."
              );
            });
        })();
      </script>
    </div>
  </body>
</html>`;
}
