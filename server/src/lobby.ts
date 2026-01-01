import crypto from "node:crypto";

import type { Server } from "socket.io";

import type {
  LobbyClientToServerEvents,
  LobbyCreatedPayload,
  LobbyId,
  LobbyServerToClientEvents,
  LobbyState,
  ModeratorToken,
  TeamId,
} from "@family-feud/shared";

import type { CatalogQuestion } from "./questions.js";

export type LobbyRecord = {
  token: ModeratorToken;
  state: LobbyState;
};

export type LobbyStore = Map<LobbyId, LobbyRecord>;

export function createLobbyId(store: LobbyStore): LobbyId {
  for (let attempt = 0; attempt < 20; attempt++) {
    const id = String(crypto.randomInt(100000, 1000000)); // 6-stellig
    if (!store.has(id)) return id;
  }
  throw new Error("Failed to generate unique lobbyId");
}

export function createModeratorToken(): ModeratorToken {
  return crypto.randomUUID();
}

export function createInitialLobbyState(
  lobbyId: LobbyId,
  teamAName?: string,
  teamBName?: string
): LobbyState {
  return {
    lobbyId,
    status: "waiting",
    teams: {
      A: { name: teamAName?.trim() || "Team A", score: 0 },
      B: { name: teamBName?.trim() || "Team B", score: 0 },
    },
    strikes: 0,
  };
}

export function createLobby(
  store: LobbyStore,
  payload: LobbyClientToServerEvents["lobby:create"] extends (
    p: infer P
  ) => void
    ? P
    : never
): LobbyCreatedPayload {
  const lobbyId = createLobbyId(store);
  const token = createModeratorToken();

  const state = createInitialLobbyState(
    lobbyId,
    payload.teamAName,
    payload.teamBName
  );
  store.set(lobbyId, { token, state });

  return { lobbyId, token };
}

export function getLobby(
  store: LobbyStore,
  lobbyId: LobbyId
): LobbyRecord | undefined {
  return store.get(lobbyId);
}

export function requireLobby(store: LobbyStore, lobbyId: LobbyId): LobbyRecord {
  const rec = store.get(lobbyId);
  if (!rec) throw new Error("Lobby not found");
  return rec;
}

export function isModeratorTokenValid(
  record: LobbyRecord,
  token: ModeratorToken
): boolean {
  return record.token === token;
}

export function broadcastState(
  io: Server<LobbyClientToServerEvents, LobbyServerToClientEvents>,
  lobbyId: LobbyId,
  state: LobbyState
) {
  io.to(lobbyId).emit("lobby:state", { state });
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function addTeamScore(
  state: LobbyState,
  team: TeamId,
  delta: number
): LobbyState {
  return {
    ...state,
    teams: {
      ...state.teams,
      [team]: {
        ...state.teams[team],
        score: state.teams[team].score + delta,
      },
    },
  };
}

export function setTeamNames(
  state: LobbyState,
  teamAName: string,
  teamBName: string
): LobbyState {
  const nextA = String(teamAName ?? "").trim();
  const nextB = String(teamBName ?? "").trim();
  if (!nextA || !nextB) return state;
  if (nextA === state.teams.A.name && nextB === state.teams.B.name)
    return state;
  return {
    ...state,
    teams: {
      A: { ...state.teams.A, name: nextA },
      B: { ...state.teams.B, name: nextB },
    },
  };
}

export function markStrike(state: LobbyState, delta: 1 | -1): LobbyState {
  const nextStrikes = clamp(state.strikes + delta, 0, 4);
  if (nextStrikes === state.strikes) return state;

  // Rule: At the 4th strike, nobody gets the round points anymore.
  // We model this by wiping the current round bank.
  if (nextStrikes >= 4 && state.currentQuestion) {
    return {
      ...state,
      strikes: nextStrikes,
      currentQuestion: {
        ...state.currentQuestion,
        roundPoints: 0,
      },
    };
  }

  return { ...state, strikes: nextStrikes };
}

export function adjustRoundBank(state: LobbyState, delta: number): LobbyState {
  const q = state.currentQuestion;
  if (!q) return state;

  // 4 strikes => no points can be banked/awarded.
  if ((state.strikes ?? 0) >= 4) return state;

  if (!Number.isFinite(delta)) return state;
  const safeDelta = Math.trunc(delta);
  if (safeDelta === 0) return state;

  const next = clamp(q.roundPoints + safeDelta, 0, 1_000_000);
  if (next === q.roundPoints) return state;
  return {
    ...state,
    currentQuestion: {
      ...q,
      roundPoints: next,
    },
  };
}

export function loadQuestionIntoState(
  state: LobbyState,
  question: CatalogQuestion
): LobbyState {
  return {
    ...state,
    status: "in_round",
    strikes: 0,
    currentQuestion: {
      id: question.id,
      text: question.text,
      category: question.category,
      answers: question.answers.map((a) => ({
        text: a.text,
        points: a.points,
        revealed: false,
      })),
      roundPoints: 0,
    },
  };
}

export function revealAnswerInState(
  state: LobbyState,
  answerIndex: number
): LobbyState {
  const q = state.currentQuestion;
  if (!q) return state;
  if (answerIndex < 0 || answerIndex >= q.answers.length) return state;

  const target = q.answers[answerIndex];
  if (target.revealed) return state;

  const updatedAnswers = q.answers.map((a, idx) => {
    if (idx !== answerIndex) return a;
    return { ...a, revealed: true };
  });

  return {
    ...state,
    currentQuestion: {
      ...q,
      answers: updatedAnswers,
    },
  };
}

export function adjustRoundPoints(
  state: LobbyState,
  answerIndex: number,
  delta: 1 | -1
): LobbyState {
  const q = state.currentQuestion;
  if (!q) return state;

  // 4 strikes => no points can be banked/awarded.
  if ((state.strikes ?? 0) >= 4) return state;

  if (answerIndex < 0 || answerIndex >= q.answers.length) return state;
  const points = q.answers[answerIndex]?.points ?? 0;
  const next = clamp(q.roundPoints + points * delta, 0, 1_000_000);
  if (next === q.roundPoints) return state;
  return {
    ...state,
    currentQuestion: {
      ...q,
      roundPoints: next,
    },
  };
}

export function assignRoundPointsToTeam(
  state: LobbyState,
  team: TeamId
): LobbyState {
  const q = state.currentQuestion;
  if (!q) return state;

  // 4 strikes => nobody gets the points; bank is wiped.
  if ((state.strikes ?? 0) >= 4) {
    if (q.roundPoints === 0) return state;
    return {
      ...state,
      currentQuestion: {
        ...q,
        roundPoints: 0,
      },
    };
  }

  if (q.roundPoints === 0) return state;
  const nextState = addTeamScore(state, team, q.roundPoints);
  const nextQuestion = nextState.currentQuestion;
  if (!nextQuestion) return nextState;
  return {
    ...nextState,
    currentQuestion: {
      ...nextQuestion,
      roundPoints: 0,
    },
  };
}

export function resetRound(state: LobbyState): LobbyState {
  return {
    ...state,
    status: "waiting",
    strikes: 0,
    currentQuestion: undefined,
  };
}
