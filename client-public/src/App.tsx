import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type {
  LobbyClientToServerEvents,
  LobbyId,
  LobbyServerToClientEvents,
  LobbyState,
} from "@family-feud/shared";

import sfxWrongUrl from "./assets/family-feud-false-answer.mp3";
import sfxGoodUrl from "./assets/family-feud-good-answer.mp3";
import sfxWinUrl from "./assets/family-feud-win-sound-effect.mp3";

import { getServerUrl } from "./getServerUrl";

function formatLobbyId(input: string): string {
  // Lobby IDs are 6 digits; be tolerant of pasted values like "#123456".
  return input.replace(/[^0-9]/g, "").trim();
}

export default function App() {
  const serverUrl = getServerUrl();

  const REVEAL_ANIM_MS = 450;

  const sfx = useMemo(() => {
    const wrong = new Audio(sfxWrongUrl);
    const good = new Audio(sfxGoodUrl);
    const win = new Audio(sfxWinUrl);

    for (const a of [wrong, good, win]) {
      a.preload = "auto";
      // Attempt to fetch early so playback doesn't lag behind animations.
      try {
        a.load();
      } catch {
        // ignore
      }
    }

    return { wrong, good, win };
  }, []);

  const sfxPrimedRef = useRef(false);

  const primeSfx = useCallback(async () => {
    if (sfxPrimedRef.current) return;
    sfxPrimedRef.current = true;
    try {
      // iOS/Safari often requires a user gesture to allow audio. We prime once
      // so later event-driven playback aligns with animations.
      const a = sfx.good;
      const prevVol = a.volume;
      a.volume = 0;
      a.currentTime = 0;
      await a.play();
      a.pause();
      a.currentTime = 0;
      a.volume = prevVol;
    } catch {
      // If priming fails, we'll still try normal playback later.
    }
  }, [sfx]);

  const playSfx = useCallback(
    (which: keyof typeof sfx) => {
      try {
        const a = sfx[which];
        a.pause();
        a.currentTime = 0;
        void a.play();
      } catch {
        // ignore
      }
    },
    [sfx]
  );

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
  const [lobbyIdInput, setLobbyIdInput] = useState("");
  const [joinedLobbyId, setJoinedLobbyId] = useState<LobbyId | null>(null);
  const [state, setState] = useState<LobbyState | null>(null);

  const prevStateRef = useRef<LobbyState | null>(null);
  const [strikeFxKey, setStrikeFxKey] = useState(0);
  const [strikeFxVisible, setStrikeFxVisible] = useState(false);
  const [justRevealed, setJustRevealed] = useState<Record<number, number>>({});

  useEffect(() => {
    const onFirstGesture = () => {
      void primeSfx();
    };
    window.addEventListener("pointerdown", onFirstGesture, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onFirstGesture);
    };
  }, [primeSfx]);

  useEffect(() => {
    function onConnect() {
      setConnected(true);
      setError(null);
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
    socket.on("lobby:error", (payload) => setError(payload.message));
    socket.on("lobby:state", ({ state: s }) => {
      const prev = prevStateRef.current;

      // Detect newly revealed answers -> play good sound + smooth animation.
      const prevAnswers = prev?.currentQuestion?.answers ?? [];
      const nextAnswers = s.currentQuestion?.answers ?? [];
      if (nextAnswers.length > 0) {
        const newly: number[] = [];
        for (let i = 0; i < nextAnswers.length; i++) {
          const before = prevAnswers[i]?.revealed ?? false;
          const after = nextAnswers[i]?.revealed ?? false;
          if (!before && after) newly.push(i);
        }
        if (newly.length > 0) {
          playSfx("good");
          setJustRevealed((curr) => {
            const next = { ...curr };
            const now = Date.now();
            for (const idx of newly) next[idx] = now;
            return next;
          });
          window.setTimeout(() => {
            setJustRevealed((curr) => {
              const next = { ...curr };
              for (const idx of newly) delete next[idx];
              return next;
            });
          }, REVEAL_ANIM_MS);
        }
      }

      // Detect strike increase -> play wrong sound + show big X (also delayed).
      const prevStrikes = prev?.strikes ?? 0;
      const nextStrikes = s.strikes ?? 0;
      if (nextStrikes > prevStrikes) {
        playSfx("wrong");
        setStrikeFxKey((k) => k + 1);
        setStrikeFxVisible(true);
        window.setTimeout(() => setStrikeFxVisible(false), 900);
      }

      // Detect team score increase -> win sound.
      const prevA = prev?.teams.A.score ?? 0;
      const prevB = prev?.teams.B.score ?? 0;
      const nextA = s.teams.A.score ?? 0;
      const nextB = s.teams.B.score ?? 0;
      if (nextA > prevA || nextB > prevB) {
        playSfx("win");
      }

      setState(s);
      setJoinedLobbyId(s.lobbyId);
      setError(null);
      prevStateRef.current = s;
    });

    socket.connect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.disconnect();
    };
  }, [socket]);

  function joinLobby() {
    const lobbyId = formatLobbyId(lobbyIdInput);
    if (!lobbyId) {
      setError("Please enter a lobby ID.");
      return;
    }
    setError(null);
    // User gesture: prime audio so later playback is synced.
    void primeSfx();
    socket.emit("lobby:join", { lobbyId });
  }

  const rootStyle: React.CSSProperties = {
    fontFamily: "system-ui",
    padding: 16,
    maxWidth: 1100,
    margin: "0 auto",
  };

  const cardStyle: React.CSSProperties = {
    border: "1px solid #ddd",
    borderRadius: 12,
    padding: 16,
  };

  const bigStyle: React.CSSProperties = {
    fontSize: 24,
    lineHeight: 1.2,
  };

  return (
    <div style={rootStyle}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <h1 style={{ margin: 0 }}>Family Feud – Public Board</h1>
        <div style={{ opacity: 0.8, alignSelf: "center" }}>
          <span>
            Server: <code>{serverUrl}</code> –{" "}
            {connected ? "online" : "offline"}
          </span>
        </div>
      </header>

      {error && (
        <div
          style={{
            marginTop: 12,
            ...cardStyle,
            borderColor: "#f3c2c2",
            background: "#fff7f7",
          }}
        >
          <strong>Error:</strong> {error}
        </div>
      )}

      {!joinedLobbyId && (
        <main style={{ marginTop: 16, ...cardStyle }}>
          <h2 style={{ marginTop: 0 }}>Join lobby</h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              value={lobbyIdInput}
              onChange={(e) => setLobbyIdInput(e.target.value)}
              inputMode="numeric"
              placeholder="Lobby ID (e.g. 123456)"
              style={{
                flex: "1 1 240px",
                fontSize: 20,
                padding: 12,
                borderRadius: 10,
                border: "1px solid #ccc",
              }}
            />
            <button
              onClick={joinLobby}
              disabled={!connected}
              style={{ fontSize: 20, padding: "12px 18px", borderRadius: 10 }}
            >
              Join
            </button>
          </div>
          <p style={{ marginTop: 12, opacity: 0.8 }}>
            After joining, the board updates live automatically.
          </p>
        </main>
      )}

      {joinedLobbyId && (
        <main
          style={{
            marginTop: 16,
            display: "grid",
            gridTemplateColumns: "1fr",
            gap: 12,
          }}
        >
          <section style={cardStyle}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div style={{ ...bigStyle, fontWeight: 700 }}>
                Lobby {joinedLobbyId}
              </div>
              {state && (
                <div style={{ ...bigStyle, opacity: 0.85 }}>
                  Strikes:{" "}
                  <strong style={{ color: "#b00020" }}>
                    {Math.max(0, Math.min(4, state.strikes ?? 0))}
                  </strong>
                  · Round Points:{" "}
                  <strong>{state.currentQuestion?.roundPoints ?? 0}</strong>
                </div>
              )}
            </div>
          </section>

          <section
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
          >
            <div style={cardStyle}>
              <div style={{ ...bigStyle, fontWeight: 700 }}>
                {state?.teams.A.name ?? "Team A"}
              </div>
              <div style={{ fontSize: 48, fontWeight: 800, marginTop: 8 }}>
                {state?.teams.A.score ?? 0}
              </div>
            </div>

            <div style={cardStyle}>
              <div style={{ ...bigStyle, fontWeight: 700 }}>
                {state?.teams.B.name ?? "Team B"}
              </div>
              <div style={{ fontSize: 48, fontWeight: 800, marginTop: 8 }}>
                {state?.teams.B.score ?? 0}
              </div>
            </div>
          </section>

          <section style={cardStyle}>
            <div style={{ ...bigStyle, fontWeight: 700, marginBottom: 10 }}>
              {state?.currentQuestion
                ? state.currentQuestion.text
                : "Warten auf Moderator"}
            </div>

            <div
              style={{ display: "grid", gridTemplateColumns: "1fr", gap: 10 }}
            >
              {(state?.currentQuestion?.answers ?? []).map((a, idx) => {
                const slot = idx + 1;
                const revealed = a.revealed;
                const isJustRevealed = Boolean(justRevealed[idx]);
                return (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "12px 14px",
                      borderRadius: 12,
                      border: "1px solid #e5e5e5",
                      background: revealed ? "#f7fff7" : "#fafafa",
                      transition:
                        "transform 450ms ease, background-color 450ms ease, opacity 450ms ease",
                      transform:
                        revealed && isJustRevealed ? "scale(1.02)" : "scale(1)",
                      opacity: revealed ? 1 : 0.92,
                    }}
                  >
                    <div style={{ ...bigStyle, fontWeight: 700 }}>
                      {revealed ? a.text : `#${slot}`}
                    </div>
                    <div
                      style={{
                        ...bigStyle,
                        opacity: revealed ? 1 : 0.0,
                        fontWeight: 800,
                      }}
                    >
                      {revealed ? a.points : 0}
                    </div>
                  </div>
                );
              })}

              {!state?.currentQuestion && (
                <div style={{ ...bigStyle, opacity: 0.75 }}>
                  Noch keine aktive Runde.
                </div>
              )}
            </div>
          </section>

          {/* Strike FX overlay (Public board only) */}
          {strikeFxVisible && strikeFxKey > 0 && (
            <div
              key={strikeFxKey}
              aria-hidden="true"
              style={{
                position: "fixed",
                inset: 0,
                display: "grid",
                placeItems: "center",
                pointerEvents: "none",
                zIndex: 9999,
              }}
            >
              <style>
                {`@keyframes ffStrikeX { 0% { transform: scale(0.2) rotate(-10deg); opacity: 0; } 15% { opacity: 1; } 55% { transform: scale(1.05) rotate(0deg); opacity: 1; } 100% { transform: scale(1.2) rotate(2deg); opacity: 0; } }`}
              </style>
              <div
                style={{
                  fontSize: 320,
                  fontWeight: 1000,
                  color: "#b00020",
                  lineHeight: 1,
                  animation: "ffStrikeX 900ms ease-out forwards",
                }}
              >
                X
              </div>
            </div>
          )}
        </main>
      )}
    </div>
  );
}
