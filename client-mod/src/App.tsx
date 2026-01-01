import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { io, type Socket } from "socket.io-client";
import type {
  LobbyClientToServerEvents,
  LobbyCreatedPayload,
  LobbyId,
  LobbyServerToClientEvents,
  LobbyState,
  ModeratorToken,
  TeamId,
} from "@family-feud/shared";

import { getServerUrl } from "./getServerUrl";

type QuestionsListItem = { id: string; category: string; text: string };
type QuestionsListResponse = {
  questions: QuestionsListItem[];
  categories: string[];
};

const STORAGE_KEY = "familyFeud.modSession.v1";

function safeJsonParse<T>(value: string): T | undefined {
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

function loadSession(): { lobbyId: LobbyId; token: ModeratorToken } | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  const parsed = safeJsonParse<{ lobbyId: string; token: string }>(raw);
  if (!parsed?.lobbyId || !parsed?.token) return null;
  return { lobbyId: parsed.lobbyId, token: parsed.token };
}

function saveSession(session: { lobbyId: LobbyId; token: ModeratorToken }) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

function clearSession() {
  localStorage.removeItem(STORAGE_KEY);
}

async function copyToClipboard(text: string) {
  await navigator.clipboard.writeText(text);
}

export default function App() {
  const serverUrl = getServerUrl();

  const socket: Socket<LobbyServerToClientEvents, LobbyClientToServerEvents> =
    useMemo(() => {
      const pollingOnly = window.location.protocol === "https:";
      return io(
        serverUrl,
        pollingOnly
          ? {
              path: "/ff-socket",
              autoConnect: false,
              transports: ["polling"],
              upgrade: false,
            }
          : {
              path: "/ff-socket",
              autoConnect: false,
              transports: ["polling", "websocket"],
            }
      );
    }, [serverUrl]);

  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    lobbyId: LobbyId;
    token: ModeratorToken;
  } | null>(() => loadSession());
  const [state, setState] = useState<LobbyState | null>(null);

  const [teamANameInput, setTeamANameInput] = useState<string>("");
  const [teamBNameInput, setTeamBNameInput] = useState<string>("");

  const [questions, setQuestions] = useState<QuestionsListItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>("");

  useEffect(() => {
    function onConnect() {
      setConnected(true);
      setError(null);
      if (session?.lobbyId) {
        socket.emit("lobby:join", { lobbyId: session.lobbyId });
      }
    }

    function onDisconnect() {
      setConnected(false);
    }

    function onConnectError(e: unknown) {
      setConnected(false);
      if (e && typeof e === "object" && "message" in e) {
        setError(String((e as { message: unknown }).message));
      } else {
        setError("Failed to connect to server.");
      }
    }

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("lobby:error", (payload) => {
      const msg = payload.message;
      setError(msg);

      // Self-heal: in dev the server can restart (tsx watch) which used to wipe lobbies.
      // If we have a stored session but the lobby is gone, immediately create a new one.
      if (msg === "Lobby not found" && session) {
        resetSessionAndCreateLobby();
      }
    });
    socket.on("lobby:created", (payload: LobbyCreatedPayload) => {
      const next = { lobbyId: payload.lobbyId, token: payload.token };
      saveSession(next);
      setSession(next);
      setError(null);
      socket.emit("lobby:join", { lobbyId: payload.lobbyId });
    });
    socket.on("lobby:state", ({ state: s }) => {
      setState(s);
      setError(null);
    });

    socket.connect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.disconnect();
    };
  }, [socket, session?.lobbyId]);

  useEffect(() => {
    const a = state?.teams.A.name;
    const b = state?.teams.B.name;
    if (a) setTeamANameInput((curr) => curr || a);
    if (b) setTeamBNameInput((curr) => curr || b);
  }, [state?.teams.A.name, state?.teams.B.name]);

  async function loadQuestionsList() {
    try {
      const res = await fetch(`${serverUrl}/questions`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as QuestionsListResponse;
      if (!Array.isArray(data.questions) || !Array.isArray(data.categories)) {
        throw new Error("Invalid response");
      }
      setQuestions(data.questions);
      setCategories(data.categories);
      if (!categoryFilter && data.categories.length > 0)
        setCategoryFilter(data.categories[0]);
    } catch (e) {
      setError(`Could not load question list (${String(e)})`);
    }
  }

  useEffect(() => {
    void loadQuestionsList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUrl]);

  function requireSession(): { lobbyId: LobbyId; token: ModeratorToken } {
    if (!session) throw new Error("No session");
    return session;
  }

  function createLobby() {
    setError(null);
    socket.emit("lobby:create", {});
  }

  function resetSessionAndCreateLobby() {
    clearSession();
    setSession(null);
    setState(null);
    setError(null);
    socket.emit("lobby:create", {});
  }

  function resetSessionOnly() {
    clearSession();
    setSession(null);
    setState(null);
    setError(null);
  }

  function sendLoadQuestion() {
    const { lobbyId, token } = requireSession();
    if (!selectedQuestionId) {
      setError("Please select a question.");
      return;
    }
    setError(null);
    socket.emit("mod:loadQuestion", {
      lobbyId,
      token,
      questionId: selectedQuestionId,
    });
  }

  function sendStrike(delta: 1 | -1) {
    const { lobbyId, token } = requireSession();
    socket.emit("mod:markStrike", { lobbyId, token, delta });
  }

  function sendResetRound() {
    const { lobbyId, token } = requireSession();
    socket.emit("mod:resetRound", { lobbyId, token });
  }

  function sendRevealAnswer(answerIndex: number) {
    const { lobbyId, token } = requireSession();
    socket.emit("mod:revealAnswer", { lobbyId, token, answerIndex });
  }

  function sendAdjustRoundPoints(answerIndex: number, delta: 1 | -1) {
    const { lobbyId, token } = requireSession();
    socket.emit("mod:adjustRoundPoints", {
      lobbyId,
      token,
      answerIndex,
      delta,
    });
  }

  function sendAdjustBank(delta: number) {
    const { lobbyId, token } = requireSession();
    socket.emit("mod:adjustBank", {
      lobbyId,
      token,
      delta,
    });
  }

  function sendAssignRoundPoints(team: TeamId) {
    const { lobbyId, token } = requireSession();
    socket.emit("mod:assignRoundPoints", { lobbyId, token, team });
  }

  function sendSetTeamNames() {
    const { lobbyId, token } = requireSession();
    setError(null);
    socket.emit("mod:setTeamNames", {
      lobbyId,
      token,
      teamAName: teamANameInput,
      teamBName: teamBNameInput,
    });
  }

  const rootStyle: CSSProperties = {
    fontFamily: "system-ui",
    padding: 14,
    maxWidth: 820,
    margin: "0 auto",
  };

  const card: CSSProperties = {
    border: "1px solid #ddd",
    borderRadius: 14,
    padding: 14,
  };

  const h1Style: CSSProperties = { margin: 0, fontSize: 22 };
  const h2Style: CSSProperties = { margin: "0 0 10px 0", fontSize: 18 };
  const bigButton: CSSProperties = {
    fontSize: 18,
    padding: "12px 14px",
    borderRadius: 12,
  };

  const showControls = Boolean(session);
  const q = state?.currentQuestion;
  const strikes = state?.strikes ?? 0;

  const filteredQuestions = categoryFilter
    ? questions.filter((x) => x.category === categoryFilter)
    : questions;

  return (
    <div style={rootStyle}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <h1 style={h1Style}>Family Feud Mod</h1>
        <div style={{ opacity: 0.8, alignSelf: "center" }}>
          Server: <code>{serverUrl}</code> · {connected ? "online" : "offline"}
        </div>
      </header>

      {error && (
        <div
          style={{
            marginTop: 10,
            ...card,
            borderColor: "#f3c2c2",
            background: "#fff7f7",
          }}
        >
          <strong>Error:</strong> {error}
        </div>
      )}

      {!showControls && (
        <main style={{ marginTop: 12, ...card }}>
          <h2 style={h2Style}>Create lobby</h2>
          <button
            onClick={createLobby}
            disabled={!connected}
            style={{ ...bigButton, width: "100%" }}
          >
            Create lobby
          </button>
          <p style={{ marginTop: 10, opacity: 0.8 }}>
            After creation, the token is stored locally.
          </p>
        </main>
      )}

      {showControls && session && (
        <main
          style={{
            marginTop: 12,
            display: "grid",
            gridTemplateColumns: "1fr",
            gap: 12,
          }}
        >
          <section style={card}>
            <h2 style={h2Style}>Lobby</h2>
            <div
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <div style={{ fontSize: 24, fontWeight: 800 }}>
                #{session.lobbyId}
              </div>
              <button
                style={bigButton}
                onClick={() => {
                  void copyToClipboard(session.lobbyId).catch(() =>
                    setError("Copy failed")
                  );
                }}
              >
                Copy
              </button>
              <button
                style={bigButton}
                onClick={resetSessionAndCreateLobby}
                title="Creates a fresh lobby (useful after server restarts)"
              >
                New lobby
              </button>
              <button style={bigButton} onClick={resetSessionOnly}>
                Clear session
              </button>
            </div>
            <div style={{ marginTop: 10, opacity: 0.85 }}>
              Status: <strong>{state?.status ?? "—"}</strong> · Strikes:{" "}
              <strong style={{ color: "#b00020" }}>
                {Math.max(0, Math.min(4, strikes))}
              </strong>
              · Round Points: <strong>{q?.roundPoints ?? 0}</strong>
            </div>
          </section>

          <section style={card}>
            <h2 style={h2Style}>Question Picker</h2>
            <div
              style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8 }}
            >
              <label style={{ display: "grid", gap: 6 }}>
                <span style={{ opacity: 0.8 }}>Category</span>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  style={{ fontSize: 16, padding: 10, borderRadius: 12 }}
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ display: "grid", gap: 6 }}>
                <span style={{ opacity: 0.8 }}>Question</span>
                <select
                  value={selectedQuestionId}
                  onChange={(e) => setSelectedQuestionId(e.target.value)}
                  style={{ fontSize: 16, padding: 10, borderRadius: 12 }}
                >
                  <option value="">— select —</option>
                  {filteredQuestions.map((qq) => (
                    <option key={qq.id} value={qq.id}>
                      {qq.id} · {qq.text}
                    </option>
                  ))}
                </select>
              </label>

              <button
                onClick={sendLoadQuestion}
                style={{ ...bigButton, width: "100%" }}
              >
                Load question
              </button>
            </div>
          </section>

          <section style={card}>
            <h2 style={h2Style}>Round</h2>
            <div
              style={{ display: "grid", gridTemplateColumns: "1fr", gap: 10 }}
            >
              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ opacity: 0.8 }}>Strikes</div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div
                    style={{
                      fontSize: 64,
                      fontWeight: 900,
                      color: "#b00020",
                      lineHeight: 1,
                      minWidth: 70,
                      textAlign: "center",
                    }}
                    aria-label="Strikes"
                  >
                    {Math.max(0, Math.min(4, strikes))}
                  </div>
                  <div style={{ display: "flex", gap: 8, flex: "1 1 auto" }}>
                    <button
                      style={{ ...bigButton, flex: 1 }}
                      onClick={() => sendStrike(+1)}
                      disabled={!state || (state.strikes ?? 0) >= 4}
                    >
                      +
                    </button>
                    <button
                      style={{ ...bigButton, flex: 1 }}
                      onClick={() => sendStrike(-1)}
                      disabled={!state || (state.strikes ?? 0) <= 0}
                    >
                      -
                    </button>
                  </div>
                </div>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ opacity: 0.8 }}>Manual Round Points</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {[+1, +5, +10, -1, -5, -10].map((delta) => (
                    <button
                      key={delta}
                      style={{ ...bigButton, flex: "1 1 120px" }}
                      onClick={() => sendAdjustBank(delta)}
                      disabled={!q || (state?.strikes ?? 0) >= 4}
                    >
                      {delta > 0 ? `+${delta}` : String(delta)}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ opacity: 0.8 }}>Assign Round Points</div>
                <div style={{ display: "flex", gap: 8 }}>
                  {(["A", "B"] as TeamId[]).map((team) => (
                    <button
                      key={team}
                      style={{ ...bigButton, flex: 1 }}
                      onClick={() => sendAssignRoundPoints(team)}
                      disabled={
                        !q ||
                        (q.roundPoints ?? 0) === 0 ||
                        (state?.strikes ?? 0) >= 4
                      }
                    >
                      Team {team}
                    </button>
                  ))}
                </div>
              </div>

              <button
                onClick={sendResetRound}
                style={{ ...bigButton, width: "100%" }}
              >
                Reset Round
              </button>
            </div>
          </section>

          <section style={card}>
            <h2 style={h2Style}>Answer Controls</h2>
            {!q && (
              <div style={{ opacity: 0.8 }}>No active question loaded.</div>
            )}
            {q && (
              <div
                style={{ display: "grid", gridTemplateColumns: "1fr", gap: 10 }}
              >
                {q.answers.map((a, idx) => (
                  <div
                    key={idx}
                    style={{
                      border: "1px solid #e5e5e5",
                      borderRadius: 12,
                      padding: 12,
                      opacity: a.revealed ? 0.7 : 1,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <div style={{ fontWeight: 800 }}>
                        #{idx + 1} · {a.text}
                      </div>
                      <div style={{ fontWeight: 900 }}>{a.points}</div>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        marginTop: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        onClick={() => sendRevealAnswer(idx)}
                        disabled={a.revealed}
                        style={{ ...bigButton, flex: "1 1 160px" }}
                      >
                        Reveal
                      </button>
                      <button
                        onClick={() => sendAdjustRoundPoints(idx, +1)}
                        style={{ ...bigButton, flex: "1 1 120px" }}
                      >
                        +
                      </button>
                      <button
                        onClick={() => sendAdjustRoundPoints(idx, -1)}
                        style={{ ...bigButton, flex: "1 1 120px" }}
                      >
                        -
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section style={card}>
            <h2 style={h2Style}>Scores</h2>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 12,
                marginBottom: 12,
              }}
            >
              <label style={{ display: "grid", gap: 6 }}>
                <div style={{ opacity: 0.8 }}>Team A Name</div>
                <input
                  value={teamANameInput}
                  onChange={(e) => setTeamANameInput(e.target.value)}
                  placeholder={state?.teams.A.name ?? "Team A"}
                  style={{
                    fontSize: 18,
                    padding: 10,
                    borderRadius: 10,
                    border: "1px solid #ccc",
                  }}
                />
              </label>

              <label style={{ display: "grid", gap: 6 }}>
                <div style={{ opacity: 0.8 }}>Team B Name</div>
                <input
                  value={teamBNameInput}
                  onChange={(e) => setTeamBNameInput(e.target.value)}
                  placeholder={state?.teams.B.name ?? "Team B"}
                  style={{
                    fontSize: 18,
                    padding: 10,
                    borderRadius: 10,
                    border: "1px solid #ccc",
                  }}
                />
              </label>
            </div>

            <button
              onClick={sendSetTeamNames}
              style={{ ...bigButton, width: "100%", marginBottom: 12 }}
              disabled={!session}
              title="Overrides the team names (visible on the public board)"
            >
              Set team names
            </button>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 12,
              }}
            >
              {(["A", "B"] as TeamId[]).map((team) => (
                <div
                  key={team}
                  style={{
                    border: "1px solid #eee",
                    borderRadius: 12,
                    padding: 12,
                  }}
                >
                  <div style={{ fontWeight: 800, marginBottom: 8 }}>
                    Team {team}: {state?.teams[team].name ?? team}
                  </div>
                  <div style={{ fontSize: 28, fontWeight: 900 }}>
                    {state?.teams[team].score ?? 0}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
