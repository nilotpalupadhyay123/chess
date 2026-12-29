export type Color = 'w' | 'b';

export type ProctorPolicy = 'strict' | 'screen-only' | 'honor';

export type BoardThemeId = 'green' | 'walnut' | 'blue' | 'slate';

export interface BoardTheme {
  id: BoardThemeId;
  name: string;
  light: string;
  dark: string;
  highlightLight: string;
  highlightDark: string;
  premoveLight: string;
  premoveDark: string;
}

export const BOARD_THEMES: Record<BoardThemeId, BoardTheme> = {
  green: {
    id: 'green',
    name: 'Classic Green',
    light: '#ebecd0',
    dark: '#739552',
    highlightLight: '#f5f682',
    highlightDark: '#baca44',
    premoveLight: '#f4a298',
    premoveDark: '#d66c5f',
  },
  walnut: {
    id: 'walnut',
    name: 'Walnut Wood',
    light: '#f0d9b5',
    dark: '#b58863',
    highlightLight: '#f6ea7a',
    highlightDark: '#d5b949',
    premoveLight: '#f2a194',
    premoveDark: '#ce6b5a',
  },
  blue: {
    id: 'blue',
    name: 'Ice Tournament',
    light: '#dee3e6',
    dark: '#8ca2ad',
    highlightLight: '#f2f089',
    highlightDark: '#b9ca5c',
    premoveLight: '#f2a39e',
    premoveDark: '#cb6f6b',
  },
  slate: {
    id: 'slate',
    name: 'Slate Pro',
    light: '#d5d5d5',
    dark: '#6e6e6e',
    highlightLight: '#e9ed7d',
    highlightDark: '#a8ae47',
    premoveLight: '#ef9c94',
    premoveDark: '#c5605a',
  },
};

export interface TimeControl {
  id: string;
  label: string;
  category: 'Bullet' | 'Blitz' | 'Rapid' | 'Custom';
  baseMs: number;
  incrementMs: number;
}

export const TIME_CONTROL_PRESETS: TimeControl[] = [
  { id: '1+0', label: '1 min', category: 'Bullet', baseMs: 60_000, incrementMs: 0 },
  { id: '2+1', label: '2 | 1', category: 'Bullet', baseMs: 120_000, incrementMs: 1_000 },
  { id: '3+0', label: '3 min', category: 'Blitz', baseMs: 180_000, incrementMs: 0 },
  { id: '3+2', label: '3 | 2', category: 'Blitz', baseMs: 180_000, incrementMs: 2_000 },
  { id: '5+0', label: '5 min', category: 'Blitz', baseMs: 300_000, incrementMs: 0 },
  { id: '5+3', label: '5 | 3', category: 'Blitz', baseMs: 300_000, incrementMs: 3_000 },
  { id: '10+0', label: '10 min', category: 'Rapid', baseMs: 600_000, incrementMs: 0 },
  { id: '10+5', label: '10 | 5', category: 'Rapid', baseMs: 600_000, incrementMs: 5_000 },
  { id: '15+10', label: '15 | 10', category: 'Rapid', baseMs: 900_000, incrementMs: 10_000 },
];

export interface PrizeItem {
  id: string;
  place: string;
  reward: string;
  emoji: string;
  winnerId?: string | null;
  paid?: boolean;
}

export interface Player {
  id: string;
  name: string;
  seed: number;
  avatarColor: string;
  emoji: string;
  rating?: number;
  eliminated?: boolean;
}

export interface MoveRecord {
  ply: number;
  san: string;
  uci: string;
  from: string;
  to: string;
  promotion?: string;
  color: Color;
  fen: string;
  timestamp: number;
  thinkMs: number;
  whiteClockMs: number;
  blackClockMs: number;
}

export interface IntegrityEvent {
  id: string;
  matchId: string;
  playerId: string;
  type:
    | 'tab_hidden'
    | 'tab_visible'
    | 'window_blur'
    | 'screen_stopped'
    | 'screen_not_monitor'
    | 'camera_stopped'
    | 'fullscreen_exit'
    | 'suspicious_timing'
    | 'host_warning';
  severity: 'info' | 'warn' | 'critical';
  message: string;
  timestamp: number;
  ply: number;
}

export interface ProctorStatus {
  playerId: string;
  matchId: string;
  screenActive: boolean;
  displaySurface: 'monitor' | 'window' | 'browser' | 'unknown';
  cameraActive: boolean;
  tabVisible: boolean;
  fullscreen: boolean;
  tabSwitchCount: number;
  blurCount: number;
  totalAwayMs: number;
  ready: boolean;
  updatedAt: number;
  online: boolean;
  warningMessage?: string | null;
}

export type MatchStatus = 'pending' | 'waiting' | 'live' | 'paused' | 'finished';

export type EndReason =
  | 'checkmate'
  | 'timeout'
  | 'resignation'
  | 'draw_agreement'
  | 'stalemate'
  | 'insufficient_material'
  | 'threefold_repetition'
  | 'fifty_move'
  | 'host_decision'
  | 'forfeit'
  | 'bye'
  | 'armageddon_draw';

export interface MatchGame {
  id: string;
  tournamentId: string;
  round: number; // 1..totalRounds (99 for 3rd place playoff)
  roundName: string;
  position: number; // 0-indexed within round
  isThirdPlace?: boolean;
  nextMatchId?: string | null;
  nextSlot?: 'white' | 'black' | null;
  loserNextMatchId?: string | null;
  loserNextSlot?: 'white' | 'black' | null;

  whiteId: string | null;
  blackId: string | null;
  status: MatchStatus;
  timeControl: TimeControl;
  isArmageddon?: boolean;
  proctorPolicy: ProctorPolicy;

  fen: string;
  moves: MoveRecord[];
  pgn: string;
  whiteClockMs: number;
  blackClockMs: number;
  turn: Color;
  lastMoveAt: number | null; // epoch ms when active clock started ticking
  pausedRemainingMs?: { w: number; b: number } | null;

  whiteReady: boolean;
  blackReady: boolean;
  drawOfferFrom: Color | null;
  takebackOfferFrom?: Color | null;

  winnerId: string | null;
  winnerColor: Color | null;
  endReason: EndReason | null;
  resultText: string | null; // e.g., "1-0", "0-1", "½-½"

  startedAt: number | null;
  endedAt: number | null;
  gameNumber: number; // increments on rematch/tiebreaker
  previousGames?: Array<{
    gameNumber: number;
    pgn: string;
    moves: MoveRecord[];
    whiteId: string;
    blackId: string;
    winnerId: string | null;
    resultText: string;
    endReason: EndReason | null;
    timeControlLabel: string;
  }>;
  integrityEvents: IntegrityEvent[];
}

export interface ChatMessage {
  id: string;
  matchId: string;
  senderName: string;
  senderRole: 'host' | 'player' | 'spectator';
  text: string;
  timestamp: number;
}

export interface ReactionBurst {
  id: string;
  matchId: string;
  emoji: string;
  senderName: string;
  timestamp: number;
}

export interface Tournament {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  hostName: string;
  hostPassHash: string; // SHA-256 hex
  createdAt: number;
  updatedAt: number;
  started: boolean;
  completed: boolean;
  championId: string | null;
  runnerUpId: string | null;
  thirdPlaceId: string | null;

  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  includeThirdPlace: boolean;
  allowSpectatorChat: boolean;
  allowTakebacks?: boolean;

  prizes: PrizeItem[];
  players: Player[];
  matches: Record<string, MatchGame>;
  totalRounds: number;
  proctorStatuses: Record<string, ProctorStatus>; // keyed by `${matchId}:${playerId}`
}

export interface WebRTCSignal {
  id: string;
  matchId: string;
  fromPeerId: string; // `${role}:${playerId || 'host'}`
  toPeerId: string;
  kind: 'offer' | 'answer' | 'ice' | 'request_stream';
  payload: unknown;
  timestamp: number;
}

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'tricky'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export interface AnalyzedMove {
  ply: number;
  san: string;
  uci: string;
  from: string;
  to: string;
  color: Color;
  fenBefore: string;
  fenAfter: string;
  evalBeforeCp: number; // White POV centipawns (clamped for graph, large for mate)
  evalAfterCp: number;
  mateBefore: number | null; // White POV mate in N (+ white mates, - black mates)
  mateAfter: number | null;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  bestLineSan: string[];
  oppBestMoveSan?: string | null;
  oppGapToSecondWinPct?: number;
  winPctBefore: number; // Mover POV 0..100
  winPctAfter: number; // Mover POV 0..100
  winPctLoss: number; // >= 0
  classification: MoveClassification;
  commentary: string;
  openingName?: string;
}

export interface GameReviewReport {
  moves: AnalyzedMove[];
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteEstimatedElo: number;
  blackEstimatedElo: number;
  counts: {
    w: Record<MoveClassification, number>;
    b: Record<MoveClassification, number>;
  };
  openingName: string;
  depth: number;
  analyzedAt: number;
}

export type TransportMode = 'local' | 'ws' | 'firebase';

export interface FirebaseConfigJson {
  apiKey: string;
  authDomain?: string;
  databaseURL: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

export type UserRole = 'host' | 'player' | 'spectator';

export interface UserSession {
  tournamentCode: string;
  role: UserRole;
  playerId?: string;
  displayName: string;
  hostToken?: string;
}

export const AVATAR_COLORS = [
  '#81b64c',
  '#5c8bb0',
  '#e58f2a',
  '#ca3431',
  '#9c6ade',
  '#1baca6',
  '#d97706',
  '#ec4899',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#6366f1',
];

export const PLAYER_EMOJIS = [
  '🦁', '🐯', '🐺', '🦊', '🐼', '🦅', '🐉', '🦈', '⚡', '🔥', '👑', '🎯', '🚀', '🥶', '🧠', '🍿',
];

export interface BotProfile {
  id: string;
  name: string;
  rating: number;
  tagline: string;
  avatarBg: string;
  accent: string;
  emoji: string;
  skillLevel: number; // Stockfish UCI Skill Level 0..20
  depth: number;
  moveTimeMs: number;
  blunderRate: number; // 0..1 chance to play a suboptimal human-like move
  badge: string;
}

export const BOT_PROFILES: BotProfile[] = [
  {
    id: 'bot_chai',
    name: 'Chai',
    rating: 550,
    tagline: 'Loves samosas & hanging queens',
    avatarBg: '#a87c4f',
    accent: '#f5b82e',
    emoji: '☕',
    skillLevel: 0,
    depth: 1,
    moveTimeMs: 120,
    blunderRate: 0.42,
    badge: 'Beginner',
  },
  {
    id: 'bot_rookie',
    name: 'Rookie Rahul',
    rating: 900,
    tagline: 'Tries Scholar’s Mate every match',
    avatarBg: '#5c8bb0',
    accent: '#7db8e8',
    emoji: '🎒',
    skillLevel: 3,
    depth: 2,
    moveTimeMs: 180,
    blunderRate: 0.24,
    badge: 'Casual',
  },
  {
    id: 'bot_tara',
    name: 'Tactics Tara',
    rating: 1250,
    tagline: 'Spots forks when you rush',
    avatarBg: '#8f5cc9',
    accent: '#c599f5',
    emoji: '⚡',
    skillLevel: 7,
    depth: 4,
    moveTimeMs: 260,
    blunderRate: 0.12,
    badge: 'Intermediate',
  },
  {
    id: 'bot_kabir',
    name: 'Blitz Kabir',
    rating: 1650,
    tagline: 'Fast, sharp, plays tricky traps',
    avatarBg: '#e58f2a',
    accent: '#ffd089',
    emoji: '🔥',
    skillLevel: 12,
    depth: 7,
    moveTimeMs: 420,
    blunderRate: 0.05,
    badge: 'Club Pro',
  },
  {
    id: 'bot_yeti',
    name: 'GM Yeti',
    rating: 2150,
    tagline: 'Cold endgames from the Himalayas',
    avatarBg: '#1baca6',
    accent: '#7ef0ea',
    emoji: '❄️',
    skillLevel: 16,
    depth: 11,
    moveTimeMs: 700,
    blunderRate: 0.01,
    badge: 'Master',
  },
  {
    id: 'bot_sf19',
    name: 'Stockfish 19',
    rating: 3200,
    tagline: 'Full local WASM boss. Good luck!',
    avatarBg: '#2e5921',
    accent: '#9be05a',
    emoji: '🤖',
    skillLevel: 20,
    depth: 14,
    moveTimeMs: 1000,
    blunderRate: 0,
    badge: 'MAX BOSS',
  },
];
