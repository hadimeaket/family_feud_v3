import { io } from "socket.io-client";

const SERVER_URL = process.env.SERVER_URL ?? "http://localhost:3000";
const SOCKET_PATH = "/ff-socket";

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

async function createLobbyAndPersistHint() {
  const socket = io(SERVER_URL, {
    path: SOCKET_PATH,
    transports: ["polling"],
    upgrade: false,
  });

  try {
    await once(socket, "connect");
    socket.emit("lobby:create", {});
    const created = await once(socket, "lobby:created");
    const lobbyId = created.lobbyId;

    // Trigger at least one state write (join)
    const joinP = once(socket, "lobby:state");
    socket.emit("lobby:join", { lobbyId });
    await joinP;

    console.log(
      JSON.stringify(
        {
          ok: true,
          lobbyId,
          note: "Now restart the server and then run join script.",
        },
        null,
        2
      )
    );
  } finally {
    socket.disconnect();
  }
}

createLobbyAndPersistHint().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
