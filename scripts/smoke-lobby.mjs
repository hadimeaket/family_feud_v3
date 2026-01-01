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

async function main() {
  const socket = io(SERVER_URL, {
    path: SOCKET_PATH,
    transports: ["polling"],
    upgrade: false,
    autoConnect: true,
  });

  try {
    await once(socket, "connect");

    // 1) Create lobby
    socket.emit("lobby:create", {});
    const created = await once(socket, "lobby:created");
    const lobbyId = created.lobbyId;
    const token = created.token;

    // 2) Join lobby
    const joinStateP = once(socket, "lobby:state");
    socket.emit("lobby:join", { lobbyId: `#${lobbyId}` });

    // 3) Load questions list and pick one
    const questionsRes = await fetch(`${SERVER_URL}/questions`);
    if (!questionsRes.ok)
      throw new Error(`GET /questions failed: ${questionsRes.status}`);
    const { questions } = await questionsRes.json();
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error("No questions available");
    }
    const questionId = questions[0].id;

    // Wait for initial state after join
    await joinStateP;

    // 4) Load question
    let nextStateP = once(socket, "lobby:state");
    socket.emit("mod:loadQuestion", { lobbyId, token, questionId });

    // Wait for state with currentQuestion set
    let statePayload = await nextStateP;
    let state = statePayload.state;
    if (!state.currentQuestion) {
      statePayload = await once(socket, "lobby:state");
      state = statePayload.state;
    }
    if (!state.currentQuestion)
      throw new Error("currentQuestion not set after mod:loadQuestion");

    // 5) Reveal answer 0
    nextStateP = once(socket, "lobby:state");
    socket.emit("mod:revealAnswer", { lobbyId, token, answerIndex: 0 });
    statePayload = await nextStateP;
    state = statePayload.state;

    // 6) Adjust round points (+ for answer 0, - for answer 0)
    nextStateP = once(socket, "lobby:state");
    socket.emit("mod:adjustRoundPoints", {
      lobbyId,
      token,
      answerIndex: 0,
      delta: +1,
    });
    statePayload = await nextStateP;
    state = statePayload.state;

    nextStateP = once(socket, "lobby:state");
    socket.emit("mod:adjustRoundPoints", {
      lobbyId,
      token,
      answerIndex: 0,
      delta: -1,
    });
    statePayload = await nextStateP;
    state = statePayload.state;

    // 7) Mark strikes +1 then -1
    nextStateP = once(socket, "lobby:state");
    socket.emit("mod:markStrike", { lobbyId, token, delta: +1 });
    statePayload = await nextStateP;
    state = statePayload.state;

    nextStateP = once(socket, "lobby:state");
    socket.emit("mod:markStrike", { lobbyId, token, delta: -1 });
    statePayload = await nextStateP;
    state = statePayload.state;

    // 8) Bank some points then assign to Team A
    nextStateP = once(socket, "lobby:state");
    socket.emit("mod:adjustRoundPoints", {
      lobbyId,
      token,
      answerIndex: 0,
      delta: +1,
    });
    statePayload = await nextStateP;
    state = statePayload.state;
    const bankBefore = state.currentQuestion?.roundPoints ?? 0;

    nextStateP = once(socket, "lobby:state");
    socket.emit("mod:assignRoundPoints", { lobbyId, token, team: "A" });
    statePayload = await nextStateP;
    state = statePayload.state;

    const bankAfter = state.currentQuestion?.roundPoints ?? 0;
    const scoreA = state.teams.A.score;

    console.log(
      JSON.stringify(
        {
          ok: true,
          lobbyId,
          questionId,
          bankBefore,
          bankAfter,
          scoreA,
          strikes: state.strikes,
          revealed0: state.currentQuestion?.answers?.[0]?.revealed ?? false,
        },
        null,
        2
      )
    );

    if (bankBefore <= 0)
      throw new Error("Expected bankBefore > 0 after +1 adjust");
    if (bankAfter !== 0)
      throw new Error("Expected bankAfter to reset to 0 after assign");
    if (scoreA < bankBefore)
      throw new Error("Expected Team A score to increase by bank");
  } finally {
    socket.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
