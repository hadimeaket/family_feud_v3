# Family Feud (Local) – Monorepo

Monorepo using npm workspaces:

- `server` (Node.js + Express + Socket.IO, TypeScript, ESM)
- `client-public` (Vite + React + TypeScript)
- `client-mod` (Vite + React + TypeScript + PWA)
- `shared` (shared TypeScript types)

## Setup

```bash
npm install
npm run dev
```

- Server: http://localhost:3000
- Public Client: http://localhost:5173
- Moderator Client: http://localhost:5174

## Git / local files

Some files/folders are intentionally excluded via `.gitignore` (used locally, not committed), e.g.:

- `node_modules/`
- `.env` / `.env.*`
- `.venv/`
- `.ff-tunnel-url`

## Docker (single command, LAN-friendly)

```bash
docker compose up --build
```

If you change dependencies (`package.json` / `package-lock.json`), run `docker compose up --build` again.

LAN URLs:

- Public Board: http://<host-ip>:3000/public/
- Moderator UI: http://<host-ip>:3000/mod/
- Server Health: http://<host-ip>:3000/health
- Launcher: http://<host-ip>:3000 (scan QR to open mod/public)

### Launcher / QR notes

- The launcher always generates links/QR codes from the hostname/IP you used to open it.
- On a phone/tablet, never use `localhost`.
- In WSL2/Docker, a `172.x` address is often internal-only; use the host IP/hostname that your device can actually reach.

**Important (mobile devices):** always set `FF_PUBLIC_HOST` so launcher QR codes never point to `localhost` or an internal WSL/Docker IP.
Example:

```bash
FF_PUBLIC_HOST=http://192.168.178.23 docker compose up --build
```

Tip: create a local `.env` file in the repo (gitignored) so you don't have to type the IP every time:

```bash
FF_PUBLIC_HOST=http://192.168.178.23
```

Important:

- Your device and host machine must be on the same network.
- For Docker/LAN setups, do **not** hardcode `VITE_SERVER_URL=http://localhost:3000` (on a phone/tablet, `localhost` would point to the device itself). By default the clients use `http://${window.location.hostname}:3000`.

### Find your host IP on LAN

- Linux: `ip a` (look for `inet` on your Wi-Fi/Ethernet interface)
- macOS: `ifconfig` (or System Settings → Network)
- Windows: `ipconfig` (IPv4 address of your Wi-Fi/Ethernet adapter)

### Open from a mobile device

- Moderator: http://<host-ip>:3000/mod/
- Public: http://<host-ip>:3000/public/

## USB tethering (recommended)

Goal: make a phone/tablet reach the services reliably (avoids some LAN/WSL/Docker IP issues).

1. Connect your device via USB to your host machine
2. Enable tethering/hotspot on the device (e.g. Personal Hotspot / USB tethering)
3. Start the stack:
   - local: `FF_PUBLIC_HOST=http://192.168.178.23 npm run dev`
   - Docker: `FF_PUBLIC_HOST=http://192.168.178.23 docker compose up --build`
4. On the device, open: `http://<host>:3000` (Launcher)
5. Scan the QR codes → Moderator UI / Public Board

Important:

- On the device, do not use `http://localhost:...`.

Troubleshooting:

- Health check from the device: `http://<host>:3000/health` (should return `ok`)
- Firewall: allow ports `3000`, `5173`, `5174` on your host machine

## Remote mode (Cloudflare Tunnel, temporary)

If LAN/WSL2/Docker networking is painful, you can expose the server via a Cloudflare Tunnel as a public HTTPS URL.

Prerequisite: `cloudflared` installed.

### Docker tunnel (Compose profile)

Start:

```bash
docker compose --profile tunnel up --build
```

The public HTTPS URL is shown in the tunnel logs:

```bash
docker compose logs -f tunnel
```

Start (single command):

```bash
npm run dev:tunnel
```

The script:

- starts `cloudflared` (trycloudflare)
- starts `server`, `client-public`, `client-mod`
- uses a single-origin URL:
  - Launcher: `https://<id>.trycloudflare.com/`
  - Mod: `https://<id>.trycloudflare.com/mod/`
  - Public: `https://<id>.trycloudflare.com/public/`

Note: the most recently detected tunnel URL is stored locally in `.ff-tunnel-url` (gitignored).

### Firewall notes

- Windows: allow “Node.js” and/or “Docker Desktop” for private networks in Windows Defender Firewall.
- macOS/Linux: check your local firewall if devices cannot connect.

## Build + Start (prod)

```bash
npm run build
npm run start
```

The server can optionally serve built frontends statically:

- `client-public/dist` under `/public`
- `client-mod/dist` under `/mod`

## Notes

For PWA icons (e.g. homescreen icons on mobile), add your own PNG icons (see `client-mod/public`).
