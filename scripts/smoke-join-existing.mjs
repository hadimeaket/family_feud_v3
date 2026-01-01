import { io } from "socket.io-client";

const SERVER_URL = process.env.SERVER_URL ?? "http://localhost:3000";
const SOCKET_PATH = "/ff-socket";

const lobbyId = process.argv[2];
if (!lobbyId) {
  console.error("Usage: node scripts/smoke-join-existing.mjs <lobbyId>");
  process.exit(2);
}

function once(socket, event, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);

    function onEvent(payload) {
      clearTimeout(timer);
      resolve(payload);
    }

    socket.once(event, onEvent);
  });
}

async function main() {
  const socket = io(SERVER_URL, {
    path: SOCKET_PATH,
    transports: ["polling"],
    upgrade: false,
  });

  try {
    await once(socket, "connect");

    const stateP = once(socket, "lobby:state");
    const errorP = once(socket, "lobby:error").catch((e) => ({
      error: String(e),
    }));
    socket.emit("lobby:join", { lobbyId: `#${lobbyId}` });

    const result = await Promise.race([stateP, errorP]);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    socket.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
