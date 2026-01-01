export function getServerUrl(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env && env.trim().length > 0) return env;

  // When served via Vite dev server, the app origin is :5173.
  // In that case, default to the server on :3000.
  if (window.location.port === "5173") {
    return `http://${window.location.hostname}:3000`;
  }

  // When served behind the server (e.g. /public via reverse proxy or a tunnel),
  // use same-origin so https://<tunnel-host> works.
  return window.location.origin;
}
