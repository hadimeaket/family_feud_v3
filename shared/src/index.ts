export type PlayerId = string;

export type ClientRole = "public" | "mod";

export type LobbyId = string;
export type ModeratorToken = string;

export type TeamId = "A" | "B";

export type LobbyStatus = "waiting" | "in_round" | "steal" | "round_over";

export type TeamState = {
  name: string;
  score: number;
};

export type LobbyTeams = {
  A: TeamState;
  B: TeamState;
};

export type LobbyAnswer = {
  text: string;
  points: number;
  revealed: boolean;
};

export type LobbyQuestion = {
  id: string;
  text: string;
  category: string;
  answers: LobbyAnswer[];
  roundPoints: number;
};

export type LobbyState = {
  lobbyId: LobbyId;
  status: LobbyStatus;
  teams: LobbyTeams;
  strikes: number;
  currentQuestion?: LobbyQuestion;
};

export type Answer = {
  text: string;
  points: number;
};

export type Question = {
  id: string;
  prompt: string;
  answers: Answer[];
};

export type GameState = {
  phase: "lobby" | "question" | "reveal";
  question?: Question;
  revealed: number[];
};

export type ServerToClientEvents = {
  "game:state": (state: GameState) => void;
  "game:question": (question: Question) => void;
  "game:reveal": (answerIndex: number) => void;
  "game:reset": () => void;
};

export type ClientToServerEvents = {
  "client:hello": (payload: { role: ClientRole; name?: string }) => void;
  "mod:setQuestion": (question: Question) => void;
  "mod:reveal": (payload: { answerIndex: number }) => void;
  "mod:reset": () => void;
};

export type LobbyCreatePayload = {
  moderatorName?: string;
  teamAName?: string;
  teamBName?: string;
};

export type LobbyJoinPayload = {
  lobbyId: LobbyId;
};

export type ModLoadQuestionPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
  questionId: string;
};

export type ModRevealAnswerPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
  answerIndex: number;
};

export type ModMarkStrikePayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
  delta: 1 | -1;
};

export type ModAdjustRoundPointsPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
  answerIndex: number;
  delta: 1 | -1;
};

export type ModAdjustBankPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
  delta: number;
};

export type ModSetTeamNamesPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
  teamAName: string;
  teamBName: string;
};

export type ModAssignRoundPointsPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
  team: TeamId;
};

export type ModResetRoundPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
};

export type LobbyClientToServerEvents = {
  "lobby:create": (payload: LobbyCreatePayload) => void;
  "lobby:join": (payload: LobbyJoinPayload) => void;
  "mod:loadQuestion": (payload: ModLoadQuestionPayload) => void;
  "mod:revealAnswer": (payload: ModRevealAnswerPayload) => void;
  "mod:markStrike": (payload: ModMarkStrikePayload) => void;
  "mod:adjustRoundPoints": (payload: ModAdjustRoundPointsPayload) => void;
  "mod:adjustBank": (payload: ModAdjustBankPayload) => void;
  "mod:setTeamNames": (payload: ModSetTeamNamesPayload) => void;
  "mod:assignRoundPoints": (payload: ModAssignRoundPointsPayload) => void;
  "mod:resetRound": (payload: ModResetRoundPayload) => void;
};

export type LobbyCreatedPayload = {
  lobbyId: LobbyId;
  token: ModeratorToken;
};

export type LobbyStatePayload = {
  state: LobbyState;
};

export type LobbyErrorPayload = {
  message: string;
};

export type LobbyServerToClientEvents = {
  "lobby:created": (payload: LobbyCreatedPayload) => void;
  "lobby:state": (payload: LobbyStatePayload) => void;
  "lobby:error": (payload: LobbyErrorPayload) => void;
};
