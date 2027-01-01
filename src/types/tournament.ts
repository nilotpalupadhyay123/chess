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
    name: 'Tournament Green',
    light: '#ebecd0',
    dark: '#739552',
    highlightLight: '#f5f682',
    highlightDark: '#baca44',
    premoveLight: '#f4a298',
    premoveDark: '#d66c5f',
  },
  walnut: {
    id: 'walnut',
    name: 'Grandmaster Wood',
    light: '#f0d9b5',
    dark: '#b58863',
    highlightLight: '#f6ea7a',
    highlightDark: '#d5b949',
    premoveLight: '#f2a194',
    premoveDark: '#ce6b5a',
  },
  blue: {
    id: 'blue',
    name: 'Broadcast Blue',
    light: '#dee3e6',
    dark: '#7895a8',
    highlightLight: '#f2f089',
    highlightDark: '#a7c268',
    premoveLight: '#f2a39e',
    premoveDark: '#cb6f6b',
  },
  slate: {
    id: 'slate',
    name: 'Obsidian Slate',
    light: '#d8dde6',
    dark: '#5b6678',
    highlightLight: '#e9e88a',
    highlightDark: '#9fa855',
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
  { id: '1+0', label: '1 | 0', category: 'Bullet', baseMs: 60_000, incrementMs: 0 },
  { id: '2+1', label: '2 | 1', category: 'Bullet', baseMs: 120_000, incrementMs: 1_000 },
  { id: '3+0', label: '3 | 0', category: 'Blitz', baseMs: 180_000, incrementMs: 0 },
  { id: '3+2', label: '3 | 2', category: 'Blitz', baseMs: 180_000, incrementMs: 2_000 },
  { id: '5+0', label: '5 | 0', category: 'Blitz', baseMs: 300_000, incrementMs: 0 },
  { id: '5+3', label: '5 | 3', category: 'Blitz', baseMs: 300_000, incrementMs: 3_000 },
  { id: '8+0', label: '8 | 0', category: 'Rapid', baseMs: 480_000, incrementMs: 0 },
  { id: '10+0', label: '10 | 0', category: 'Rapid', baseMs: 600_000, incrementMs: 0 },
  { id: '10+2', label: '10 | 2', category: 'Rapid', baseMs: 600_000, incrementMs: 2_000 },
  { id: '10+3', label: '10 | 3', category: 'Rapid', baseMs: 600_000, incrementMs: 3_000 },
  { id: '10+5', label: '10 | 5', category: 'Rapid', baseMs: 600_000, incrementMs: 5_000 },
  { id: '15+10', label: '15 | 10', category: 'Rapid', baseMs: 900_000, incrementMs: 10_000 },
];

export const DEFAULT_TOURNAMENT_TIME_CONTROL: TimeControl = {
  id: '10+3',
  label: '10 | 3',
  category: 'Rapid',
  baseMs: 600_000,
  incrementMs: 3_000,
};

export const FINAL_OPENING_TIME_CONTROL: TimeControl = {
  id: '15+10',
  label: '15 | 10',
  category: 'Rapid',
  baseMs: 900_000,
  incrementMs: 10_000,
};

export type EntryTier = 'PAID' | 'FREE';

export type AccountDisciplineStatus = 'active' | 'warned' | 'suspended' | 'withdrawn' | 'banned';

export type TournamentFormat = 'league_playoffs';

export type MatchStage = 'league' | 'playoffs';

export interface TournamentRuntimeConfig {
  code: string;
  name: string;
  subtitle: string;
  datesLabel: string;
  startIso: string;
  endIso: string;
  currencySymbol: string;
  entryFeePaid: number;
  brilliancyUnlockPaidCount: number;
  brilliancyPrizeAmount: number;
  isFreeTournament?: boolean;
  registrationOpen?: boolean;
  hostEmails: string[];
  googleFormUrl: string;
  appsScriptUrl: string;
  roundRobinLegs: 1 | 2 | 3;
  format: TournamentFormat;
  updatedAt: number;
}

export interface BanRecord {
  id: string;
  email: string;
  uid?: string | null;
  playerId?: string | null;
  playerName?: string | null;
  status: AccountDisciplineStatus;
  reason: string;
  warningsCount: number;
  issuedBy: string;
  issuedAt: number;
  updatedAt: number;
}

export interface Player {
  id: string;
  name: string;
  email: string;
  uid?: string | null;
  className: string;
  elo: number;
  entryTier: EntryTier;
  paymentRef?: string;
  seed: number;
  avatarColor: string;
  initials: string;
  warningsCount?: number;
  disciplineStatus?: AccountDisciplineStatus;
  disciplineReason?: string;
  disciplineAt?: number;
  suspicionScore?: number;
  trustClearedAt?: number;
  eliminated?: boolean;
  registeredAt?: number;
  syncedFromSheet?: boolean;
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

export type IntegrityEventType =
  | 'tab_hidden'
  | 'tab_visible'
  | 'window_blur'
  | 'screen_stopped'
  | 'screen_not_monitor'
  | 'camera_stopped'
  | 'fullscreen_exit'
  | 'suspicious_timing'
  | 'host_warning'
  | 'player_suspended'
  | 'player_withdrawn'
  | 'player_banned'
  | 'player_reinstated';

export interface IntegrityEvent {
  id: string;
  matchId: string;
  playerId: string;
  type: IntegrityEventType;
  severity: 'info' | 'warn' | 'critical';
  message: string;
  suspicionDelta?: number;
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
  suspicionPoints: number;
  ready: boolean;
  updatedAt: number;
  online: boolean;
  warningMessage?: string | null;
  blockedReason?: string | null;
}

export interface ProctorSnapshotFrame {
  matchId: string;
  playerId: string;
  screenDataUrl?: string | null;
  cameraDataUrl?: string | null;
  source: 'host_relay' | 'player_fallback';
  updatedAt: number;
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
  | 'disqualification'
  | 'bye'
  | 'armageddon_draw';

export interface BrilliantMoveAward {
  id: string;
  matchId: string;
  playerId: string;
  playerName: string;
  color: Color;
  ply: number;
  san: string;
  note: string;
  nominatedForCash: boolean;
  awardedBy: string;
  awardedAt: number;
}

export interface MatchGame {
  id: string;
  tournamentId: string;
  stage: MatchStage; // 'league' | 'playoffs'
  leg?: 1 | 2 | 3;
  legRound?: number;
  round: number;
  roundName: string;
  position: number;
  isThirdPlace?: boolean;
  isFinal?: boolean;
  isSemifinal?: boolean;
  seriesId?: string | null;
  seriesGame?: number;
  seriesBestOf?: number;
  isTiebreak?: boolean;
  nextMatchId?: string | null;
  nextSlot?: 'white' | 'black' | null;
  loserNextMatchId?: string | null;
  loserNextSlot?: 'white' | 'black' | null;

  whiteId: string | null;
  blackId: string | null;
  status: MatchStatus;

  // Legacy/display symmetric fallback + independent asymmetric per-player clocks
  timeControl: TimeControl;
  whiteBaseMs: number;
  whiteIncrementMs: number;
  blackBaseMs: number;
  blackIncrementMs: number;
  oddsLabel?: string;
  isArmageddon?: boolean;
  scheduledLabel?: string;
  proctorPolicy: ProctorPolicy;

  fen: string;
  moves: MoveRecord[];
  pgn: string;
  whiteClockMs: number;
  blackClockMs: number;
  turn: Color;
  lastMoveAt: number | null;
  pausedRemainingMs?: { w: number; b: number } | null;

  whiteReady: boolean;
  blackReady: boolean;
  drawOfferFrom: Color | null;
  takebackOfferFrom?: Color | null;

  winnerId: string | null;
  winnerColor: Color | null;
  endReason: EndReason | null;
  resultText: string | null;

  brilliantAward?: BrilliantMoveAward | null;

  startedAt: number | null;
  endedAt: number | null;
  gameNumber: number;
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
  senderEmail?: string;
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
  datesLabel: string;
  startIso: string;
  endIso: string;
  currencySymbol: string;
  entryFeePaid: number;
  brilliancyUnlockPaidCount: number;
  brilliancyPrizeAmount: number;
  isFreeTournament?: boolean;
  registrationOpen?: boolean;
  hostEmails: string[];
  googleFormUrl: string;
  appsScriptUrl: string;
  roundRobinLegs: 1 | 2 | 3;
  format: TournamentFormat;
  stage: 'registration' | 'league' | 'playoffs' | 'completed';

  createdAt: number;
  updatedAt: number;
  started: boolean;
  playoffsSeeded: boolean;
  completed: boolean;
  championId: string | null;
  runnerUpId: string | null;
  thirdPlaceId: string | null;
  brilliancyWinnerId: string | null;
  brilliancyWinnerAwardId: string | null;
  brilliancyPaid: boolean;

  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  includeThirdPlace: boolean;
  allowSpectatorChat: boolean;
  allowTakebacks: boolean;

  players: Player[];
  matches: Record<string, MatchGame>;
  totalRounds: number;
  proctorStatuses: Record<string, ProctorStatus>;
  bans: Record<string, BanRecord>; // keyed by normalized email doc key
  removedEmails?: Record<string, number>; // emails explicitly removed by Host (skipped on auto-sync)
}

export interface WebRTCSignal {
  id: string;
  matchId: string;
  fromPeerId: string; // `player:${playerId}` or `host:${hostId}`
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
  evalBeforeCp: number;
  evalAfterCp: number;
  mateBefore: number | null;
  mateAfter: number | null;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  bestLineSan: string[];
  oppBestMoveSan?: string | null;
  oppGapToSecondWinPct?: number;
  winPctBefore: number;
  winPctAfter: number;
  winPctLoss: number;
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
  databaseURL?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

export type UserRole = 'host' | 'player' | 'spectator';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  provider: 'password' | 'google' | 'local';
}

export interface ResolvedIdentity {
  user: AuthenticatedUser | null;
  role: UserRole;
  player: Player | null;
  banRecord: BanRecord | null;
  isBanned: boolean;
  isSuspended: boolean;
}

export interface SheetPlayerRow {
  email: string;
  name: string;
  className: string;
  elo: number;
  entryTier: EntryTier;
  paymentRef?: string;
  timestamp?: string;
}

export const AVATAR_COLORS = [
  '#2563eb',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#dc2626',
  '#4f46e5',
  '#0d9488',
  '#c026d3',
  '#65a30d',
  '#ea580c',
  '#0284c7',
];

export type FriendlyGameStatus = 'pending' | 'active' | 'finished' | 'declined' | 'cancelled';

export interface FriendlyGame {
  id: string;
  tournamentCode: string;
  challengerEmail: string;
  challengerName: string;
  challengerColorPref: 'random' | 'w' | 'b';
  opponentEmail: string;
  opponentName: string;
  whiteEmail: string | null;
  whiteName: string | null;
  blackEmail: string | null;
  blackName: string | null;
  status: FriendlyGameStatus;
  timeControlLabel: string;
  baseMs: number;
  incrementMs: number;
  fen: string;
  moves: MoveRecord[];
  pgn: string;
  whiteClockMs: number;
  blackClockMs: number;
  turn: Color;
  lastMoveAt: number | null;
  drawOfferFrom: Color | null;
  takebackOfferFrom?: Color | null;
  winnerEmail: string | null;
  winnerColor: Color | null;
  resultText: string | null;
  endReason: string | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  updatedAt: number;
}

export type FriendlyRoomStatus = 'waiting' | 'active' | 'finished';

export interface FriendlyRoom {
  roomCode: string;
  status: FriendlyRoomStatus;
  hostId: string;
  hostName: string;
  hostColorPref: 'random' | 'w' | 'b';
  whiteId: string | null;
  whiteName: string | null;
  blackId: string | null;
  blackName: string | null;
  timeControlLabel: string;
  baseMs: number;
  incrementMs: number;
  fen: string;
  moves: MoveRecord[];
  pgn: string;
  whiteClockMs: number;
  blackClockMs: number;
  turn: Color;
  lastMoveAt: number | null;
  drawOfferFrom: Color | null;
  takebackOfferFrom?: Color | null;
  winnerId: string | null;
  winnerColor: Color | null;
  resultText: string | null;
  endReason: string | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  updatedAt: number;
}

export interface BotProfile {
  id: string;
  name: string;
  rating: number;
  tagline: string;
  avatarBg: string;
  accent: string;
  shortCode: string;
  skillLevel: number;
  depth: number;
  moveTimeMs: number;
  blunderRate: number;
  badge: string;
}

export const BOT_PROFILES: BotProfile[] = [
  {
    id: 'bot_pip',
    name: 'Novice Pip',
    rating: 550,
    tagline: 'Learning piece development & basic forks',
    avatarBg: '#3b4f6b',
    accent: '#93c5fd',
    shortCode: 'NP',
    skillLevel: 0,
    depth: 1,
    moveTimeMs: 120,
    blunderRate: 0.42,
    badge: 'Beginner',
  },
  {
    id: 'bot_pawn',
    name: 'Club Pawn',
    rating: 900,
    tagline: 'Solid openings with occasional tactical slips',
    avatarBg: '#2e5945',
    accent: '#6ee7b7',
    shortCode: 'CP',
    skillLevel: 3,
    depth: 2,
    moveTimeMs: 180,
    blunderRate: 0.24,
    badge: 'Club',
  },
  {
    id: 'bot_nova',
    name: 'Tactics Nova',
    rating: 1250,
    tagline: 'Punishes loose pieces and back-rank weaknesses',
    avatarBg: '#5b3a8a',
    accent: '#c4b5fd',
    shortCode: 'TN',
    skillLevel: 7,
    depth: 4,
    moveTimeMs: 260,
    blunderRate: 0.12,
    badge: 'Intermediate',
  },
  {
    id: 'bot_rook',
    name: 'Blitz Rook',
    rating: 1650,
    tagline: 'Fast practical attacks and sharp complications',
    avatarBg: '#8c4f1d',
    accent: '#fcd34d',
    shortCode: 'BR',
    skillLevel: 12,
    depth: 7,
    moveTimeMs: 420,
    blunderRate: 0.05,
    badge: 'Advanced',
  },
  {
    id: 'bot_master',
    name: 'Endgame Atlas',
    rating: 2150,
    tagline: 'Methodical positional squeeze and clean conversions',
    avatarBg: '#115e59',
    accent: '#5eead4',
    shortCode: 'EA',
    skillLevel: 16,
    depth: 11,
    moveTimeMs: 700,
    blunderRate: 0.01,
    badge: 'Master',
  },
  {
    id: 'bot_sf_max',
    name: 'Stockfish Max',
    rating: 3200,
    tagline: 'Full local WASM engine strength — zero compromises',
    avatarBg: '#365314',
    accent: '#a3e635',
    shortCode: 'SF',
    skillLevel: 20,
    depth: 14,
    moveTimeMs: 1000,
    blunderRate: 0,
    badge: 'MAX ENGINE',
  },
];
