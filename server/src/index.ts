import express from "express";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import cors, { type CorsOptions } from "cors";
import { Server } from "socket.io";
import type { Socket } from "socket.io";
import { createProxyMiddleware } from "http-proxy-middleware";

import type {
  LobbyClientToServerEvents,
  LobbyServerToClientEvents,
  LobbyId,
  LobbyState,
  ModeratorToken,
  ModSetTeamNamesPayload,
} from "@family-feud/shared";

import { renderLauncherHtml, renderQrDataUrl } from "./launcher.js";
import { loadQuestions } from "./questions.js";
import {
  broadcastState,
  createLobby,
  getLobby,
  assignRoundPointsToTeam,
  adjustRoundPoints,
  adjustRoundBank,
  loadQuestionIntoState,
  resetRound,
  revealAnswerInState,
  markStrike,
  setTeamNames,
  type LobbyRecord,
  type LobbyStore,
} from "./lobby.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");

const PORT = Number(process.env.PORT ?? 3000);
const DEV = process.env.NODE_ENV !== "production";

const SOCKET_IO_PATH = "/ff-socket";

const ffPublicHostOrigin = (() => {
  const raw = (process.env.FF_PUBLIC_HOST ?? "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return `${u.protocol}//${u.hostname}`;
  } catch {
    return null;
  }
})();

const allowedDevPorts = new Set(["5173", "5174"]);
const allowedDevTunnelHostSuffix = ".trycloudflare.com";

function isAllowedDevOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (ffPublicHostOrigin && origin === ffPublicHostOrigin) return true;
    if (
      url.protocol === "https:" &&
      url.hostname.toLowerCase().endsWith(allowedDevTunnelHostSuffix)
    ) {
      return true;
    }
    return url.protocol === "http:" && allowedDevPorts.has(url.port);
  } catch {
    return false;
  }
}

const corsOptions: CorsOptions = {
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (DEV && isAllowedDevOrigin(origin)) return callback(null, true);
    if (!DEV) return callback(null, true);
    return callback(new Error("CORS not allowed"));
  },
  credentials: true,
};

const app = express();
app.use(cors(corsOptions));

if (DEV) {
  app.get("/debug/lobbies", (_req, res) => {
    const ids = Array.from(store.keys());
    res.json({
      ok: true,
      lobbiesFile: LOBBIES_FILE,
      lobbiesFileExists: fs.existsSync(LOBBIES_FILE),
      storeSize: store.size,
      lobbyIdsPreview: ids.slice(0, 50),
    });
  });
}

let devPublicProxy: ReturnType<typeof createProxyMiddleware> | null = null;
let devModProxy: ReturnType<typeof createProxyMiddleware> | null = null;

if (DEV) {
  const publicTarget = (process.env.FF_PUBLIC_PROXY_TARGET ?? "").trim();
  const modTarget = (process.env.FF_MOD_PROXY_TARGET ?? "").trim();

  const publicProxyTarget = publicTarget || "http://localhost:5173";
  const modProxyTarget = modTarget || "http://localhost:5174";

  // Dev-only reverse proxy so /public and /mod can be served behind a single origin.
  // This is required for Cloudflare Tunnel / https mode.
  devPublicProxy = createProxyMiddleware({
    target: publicProxyTarget,
    changeOrigin: true,
    ws: true,
    pathFilter: "/public",
  });
  devModProxy = createProxyMiddleware({
    target: modProxyTarget,
    changeOrigin: true,
    ws: true,
    pathFilter: "/mod",
  });

  app.use(devPublicProxy);
  app.use(devModProxy);
}

app.get("/", async (req, res) => {
  try {
    const html = await renderLauncherHtml(req);
    res.type("text/html").send(html);
  } catch (e) {
    res
      .status(500)
      .type("text/plain")
      .send(`launcher_error: ${e instanceof Error ? e.message : String(e)}`);
  }
});

app.get("/qr", async (req, res) => {
  try {
    const url = typeof req.query.url === "string" ? req.query.url : "";
    if (!url) return res.status(400).json({ error: "missing_url" });
    if (url.length > 2048)
      return res.status(400).json({ error: "url_too_long" });

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return res.status(400).json({ error: "invalid_url" });
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return res.status(400).json({ error: "invalid_protocol" });
    }

    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return res.status(400).json({ error: "forbidden_host" });
    }
    if (hostname.startsWith("172.")) {
      return res.status(400).json({ error: "forbidden_host" });
    }

    const dataUrl = await renderQrDataUrl(url);
    return res.json({ dataUrl });
  } catch (e) {
    return res
      .status(500)
      .json({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.get("/health", (_req, res) => res.type("text/plain").send("ok"));

const questionsApi = loadQuestions();

app.get("/questions", (_req, res) => {
  const list = questionsApi.getAllQuestions().map((q) => ({
    id: q.id,
    category: q.category,
    text: q.text,
  }));
  res.json({ questions: list, categories: questionsApi.getCategories() });
});

app.get("/questions/:id", (req, res) => {
  const q = questionsApi.getQuestionById(req.params.id);
  if (!q) return res.status(404).json({ error: "not_found" });
  return res.json(q);
});

const server = http.createServer(app);

if (DEV && (devPublicProxy || devModProxy)) {
  // Needed for WS upgrades (e.g. Vite HMR). Express middlewares don't see the
  // HTTP upgrade event, so we route upgrades explicitly.
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = req.url || "";
      if (devPublicProxy && url.startsWith("/public")) {
        // @ts-expect-error - upgrade exists at runtime on the proxy middleware
        devPublicProxy.upgrade(req, socket, head);
        return;
      }
      if (devModProxy && url.startsWith("/mod")) {
        // @ts-expect-error - upgrade exists at runtime on the proxy middleware
        devModProxy.upgrade(req, socket, head);
        return;
      }
    } catch {
      // ignore
    }
  });
}
const io = new Server<LobbyClientToServerEvents, LobbyServerToClientEvents>(
  server,
  {
    path: SOCKET_IO_PATH,
    cors: {
      origin(origin, callback) {
        // socket.io origin uses same semantics
        if (!origin) return callback(null, true);
        if (DEV && isAllowedDevOrigin(origin)) return callback(null, true);
        if (!DEV) return callback(null, true);
        return callback(new Error("CORS not allowed"), false);
      },
      credentials: true,
    },
  }
);

// Persist lobbies to disk to survive dev restarts (tsx watch hot-reloads).
// This avoids the common "Lobby not found" after a code reload.
const LOBBIES_FILE = path.resolve(rootDir, "server", "data", "lobbies.json");

function loadLobbyStoreFromDisk(): LobbyStore {
  try {
    if (!fs.existsSync(LOBBIES_FILE)) return new Map();
    const raw = fs.readFileSync(LOBBIES_FILE, "utf8");
    if (!raw.trim()) return new Map();
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return new Map();

    const map: LobbyStore = new Map<LobbyId, LobbyRecord>();
    for (const [id, rec] of Object.entries(parsed as Record<string, unknown>)) {
      if (!id) continue;
      if (!rec || typeof rec !== "object") continue;
      const token = (rec as { token?: unknown }).token;
      const state = (rec as { state?: unknown }).state;
      if (typeof token !== "string") continue;
      if (!state || typeof state !== "object") continue;
      // Store as-is; state shape is validated by TS at usage sites.
      map.set(id as LobbyId, {
        token: token as ModeratorToken,
        state: state as LobbyState,
      });
    }

    // eslint-disable-next-line no-console
    console.log(`Loaded ${map.size} lobbies from ${LOBBIES_FILE}`);
    return map;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(`Failed to load lobbies from ${LOBBIES_FILE}: ${String(e)}`);
    return new Map();
  }
}

function persistLobbyStoreToDisk(nextStore: LobbyStore) {
  try {
    const obj: Record<string, LobbyRecord> = {};
    for (const [id, rec] of nextStore.entries()) {
      obj[id] = rec;
    }

    fs.mkdirSync(path.dirname(LOBBIES_FILE), { recursive: true });
    fs.writeFileSync(LOBBIES_FILE, JSON.stringify(obj, null, 2), "utf8");

    if (DEV) {
      // eslint-disable-next-line no-console
      console.log(`Persisted ${nextStore.size} lobbies to ${LOBBIES_FILE}`);
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(`Failed to persist lobbies to ${LOBBIES_FILE}: ${String(e)}`);
  }
}

const store: LobbyStore = loadLobbyStoreFromDisk();

function normalizeLobbyId(input: string): LobbyId {
  // Lobby IDs are generated as 6-digit strings; be tolerant of user input
  // like "#123456" or accidental whitespace.
  const normalized = String(input ?? "")
    .trim()
    .replace(/[^0-9]/g, "");
  return normalized as LobbyId;
}

type LobbySocket = Socket<LobbyClientToServerEvents, LobbyServerToClientEvents>;

function emitError(socket: LobbySocket, message: string) {
  socket.emit("lobby:error", { message });
}

function requireModerator(
  record: { token: ModeratorToken },
  token: ModeratorToken
): boolean {
  return record.token === token;
}

io.on("connection", (socket: LobbySocket) => {
  socket.on("lobby:create", (payload) => {
    const created = createLobby(store, payload);
    persistLobbyStoreToDisk(store);
    if (DEV) {
      // eslint-disable-next-line no-console
      console.log(`Lobby created: ${created.lobbyId}`);
    }
    socket.emit("lobby:created", created);
  });

  socket.on("lobby:join", ({ lobbyId }) => {
    const id = normalizeLobbyId(lobbyId);
    if (!id) {
      emitError(socket, "Invalid lobby ID");
      return;
    }

    const rec = getLobby(store, id);
    if (!rec) {
      if (DEV) {
        // eslint-disable-next-line no-console
        console.log(`Lobby not found: raw='${lobbyId}' normalized='${id}'`);
      }
      emitError(socket, "Lobby not found");
      return;
    }
    socket.join(id);
    socket.emit("lobby:state", { state: rec.state });
  });

  socket.on("mod:loadQuestion", ({ lobbyId, token, questionId }) => {
    const id = normalizeLobbyId(lobbyId);
    const rec = getLobby(store, id);
    if (!rec) return emitError(socket, "Lobby not found");
    if (!requireModerator(rec, token))
      return emitError(socket, "Invalid moderator token");

    const q = questionsApi.getQuestionById(questionId);
    if (!q) return emitError(socket, "Question not found");

    rec.state = loadQuestionIntoState(rec.state, q);
    persistLobbyStoreToDisk(store);
    broadcastState(io, id, rec.state);
  });

  socket.on("mod:revealAnswer", ({ lobbyId, token, answerIndex }) => {
    const id = normalizeLobbyId(lobbyId);
    const rec = getLobby(store, id);
    if (!rec) return emitError(socket, "Lobby not found");
    if (!requireModerator(rec, token))
      return emitError(socket, "Invalid moderator token");

    rec.state = revealAnswerInState(rec.state, answerIndex);
    persistLobbyStoreToDisk(store);
    broadcastState(io, id, rec.state);
  });

  socket.on("mod:markStrike", ({ lobbyId, token, delta }) => {
    const id = normalizeLobbyId(lobbyId);
    const rec = getLobby(store, id);
    if (!rec) return emitError(socket, "Lobby not found");
    if (!requireModerator(rec, token))
      return emitError(socket, "Invalid moderator token");

    rec.state = markStrike(rec.state, delta);
    persistLobbyStoreToDisk(store);
    broadcastState(io, id, rec.state);
  });

  socket.on(
    "mod:adjustRoundPoints",
    ({ lobbyId, token, answerIndex, delta }) => {
      const id = normalizeLobbyId(lobbyId);
      const rec = getLobby(store, id);
      if (!rec) return emitError(socket, "Lobby not found");
      if (!requireModerator(rec, token))
        return emitError(socket, "Invalid moderator token");

      rec.state = adjustRoundPoints(rec.state, answerIndex, delta);
      persistLobbyStoreToDisk(store);
      broadcastState(io, id, rec.state);
    }
  );

  socket.on("mod:adjustBank", ({ lobbyId, token, delta }) => {
    const id = normalizeLobbyId(lobbyId);
    const rec = getLobby(store, id);
    if (!rec) return emitError(socket, "Lobby not found");
    if (!requireModerator(rec, token))
      return emitError(socket, "Invalid moderator token");

    rec.state = adjustRoundBank(rec.state, delta);
    persistLobbyStoreToDisk(store);
    broadcastState(io, id, rec.state);
  });

  socket.on(
    "mod:setTeamNames",
    ({ lobbyId, token, teamAName, teamBName }: ModSetTeamNamesPayload) => {
      const id = normalizeLobbyId(lobbyId);
      const rec = getLobby(store, id);
      if (!rec) return emitError(socket, "Lobby not found");
      if (!requireModerator(rec, token))
        return emitError(socket, "Invalid moderator token");

      rec.state = setTeamNames(rec.state, teamAName, teamBName);
      persistLobbyStoreToDisk(store);
      broadcastState(io, id, rec.state);
    }
  );

  socket.on("mod:assignRoundPoints", ({ lobbyId, token, team }) => {
    const id = normalizeLobbyId(lobbyId);
    const rec = getLobby(store, id);
    if (!rec) return emitError(socket, "Lobby not found");
    if (!requireModerator(rec, token))
      return emitError(socket, "Invalid moderator token");

    rec.state = assignRoundPointsToTeam(rec.state, team);
    persistLobbyStoreToDisk(store);
    broadcastState(io, id, rec.state);
  });

  socket.on("mod:resetRound", ({ lobbyId, token }) => {
    const id = normalizeLobbyId(lobbyId);
    const rec = getLobby(store, id);
    if (!rec) return emitError(socket, "Lobby not found");
    if (!requireModerator(rec, token))
      return emitError(socket, "Invalid moderator token");

    rec.state = resetRound(rec.state);
    persistLobbyStoreToDisk(store);
    broadcastState(io, id, rec.state);
  });
});

// Optional static serving for built frontends
const publicDist = path.join(rootDir, "client-public", "dist");
const modDist = path.join(rootDir, "client-mod", "dist");

app.use("/public", express.static(publicDist, { fallthrough: true }));
app.use("/mod", express.static(modDist, { fallthrough: true }));

server.listen(PORT, "0.0.0.0", () => {
  // eslint-disable-next-line no-console
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
});
