import {
  AVATAR_COLORS,
  EndReason,
  MatchGame,
  PLAYER_EMOJIS,
  Player,
  ProctorPolicy,
  TimeControl,
  Tournament,
} from '../types/tournament';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function uid(prefix = ''): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  return prefix ? `${prefix}_${ts}${rand}` : `${ts}${rand}`;
}

export function generateTournamentCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const enc = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback non-crypto hash for insecure origins (e.g., plain HTTP LAN testing)
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function createPlayer(name: string, seed: number): Player {
  const idx = (seed - 1) % AVATAR_COLORS.length;
  return {
    id: uid('p'),
    name: name.trim(),
    seed,
    avatarColor: AVATAR_COLORS[idx],
    emoji: PLAYER_EMOJIS[(seed - 1) % PLAYER_EMOJIS.length],
  };
}

/**
 * Standard tournament seed order for a power-of-2 bracket.
 * e.g. size=4 -> [1, 4, 2, 3]
 *      size=8 -> [1, 8, 4, 5, 2, 7, 3, 6]
 */
function seededOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const next: number[] = [];
    const sum = order.length * 2 + 1;
    for (const s of order) {
      next.push(s);
      next.push(sum - s);
    }
    order = next;
  }
  return order;
}

export function roundLabel(round: number, totalRounds: number, isThirdPlace = false): string {
  if (isThirdPlace) return '3rd Place Match';
  const fromFinal = totalRounds - round;
  if (fromFinal === 0) return 'Grand Final';
  if (fromFinal === 1) return 'Semifinals';
  if (fromFinal === 2) return 'Quarterfinals';
  return `Round ${round}`;
}

export function generateKnockoutBracket(opts: {
  tournamentId: string;
  players: Player[];
  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  includeThirdPlace: boolean;
  shuffle?: boolean;
}): { matches: Record<string, MatchGame>; totalRounds: number; players: Player[] } {
  const ordered = opts.shuffle
    ? [...opts.players]
        .sort(() => Math.random() - 0.5)
        .map((p, i) => ({ ...p, seed: i + 1, eliminated: false }))
    : [...opts.players]
        .sort((a, b) => a.seed - b.seed)
        .map((p, i) => ({ ...p, seed: i + 1, eliminated: false }));

  const n = Math.max(2, ordered.length);
  let bracketSize = 2;
  while (bracketSize < n) bracketSize *= 2;
  const totalRounds = Math.log2(bracketSize);

  const matches: Record<string, MatchGame> = {};
  const roundIds: string[][] = [];

  for (let r = 1; r <= totalRounds; r++) {
    const count = bracketSize / Math.pow(2, r);
    const ids: string[] = [];
    for (let pos = 0; pos < count; pos++) {
      const id = `m_r${r}_${pos}`;
      ids.push(id);
      matches[id] = {
        id,
        tournamentId: opts.tournamentId,
        round: r,
        roundName: roundLabel(r, totalRounds),
        position: pos,
        nextMatchId: null,
        nextSlot: null,
        whiteId: null,
        blackId: null,
        status: 'pending',
        timeControl: { ...opts.defaultTimeControl },
        proctorPolicy: opts.proctorPolicy,
        fen: START_FEN,
        moves: [],
        pgn: '',
        whiteClockMs: opts.defaultTimeControl.baseMs,
        blackClockMs: opts.defaultTimeControl.baseMs,
        turn: 'w',
        lastMoveAt: null,
        pausedRemainingMs: null,
        whiteReady: false,
        blackReady: false,
        drawOfferFrom: null,
        winnerId: null,
        winnerColor: null,
        endReason: null,
        resultText: null,
        startedAt: null,
        endedAt: null,
        gameNumber: 1,
        previousGames: [],
        integrityEvents: [],
      };
    }
    roundIds.push(ids);
  }

  // Link next match pointers
  for (let r = 0; r < totalRounds - 1; r++) {
    const curr = roundIds[r];
    const next = roundIds[r + 1];
    curr.forEach((mId, i) => {
      matches[mId].nextMatchId = next[Math.floor(i / 2)];
      matches[mId].nextSlot = i % 2 === 0 ? 'white' : 'black';
    });
  }

  // Optional 3rd place match (for >= 4 players)
  if (opts.includeThirdPlace && totalRounds >= 2) {
    const tpId = 'm_third_place';
    matches[tpId] = {
      id: tpId,
      tournamentId: opts.tournamentId,
      round: totalRounds,
      roundName: '3rd Place Match',
      position: 1,
      isThirdPlace: true,
      nextMatchId: null,
      nextSlot: null,
      whiteId: null,
      blackId: null,
      status: 'pending',
      timeControl: { ...opts.defaultTimeControl },
      proctorPolicy: opts.proctorPolicy,
      fen: START_FEN,
      moves: [],
      pgn: '',
      whiteClockMs: opts.defaultTimeControl.baseMs,
      blackClockMs: opts.defaultTimeControl.baseMs,
      turn: 'w',
      lastMoveAt: null,
      pausedRemainingMs: null,
      whiteReady: false,
      blackReady: false,
      drawOfferFrom: null,
      winnerId: null,
      winnerColor: null,
      endReason: null,
      resultText: null,
      startedAt: null,
      endedAt: null,
      gameNumber: 1,
      previousGames: [],
      integrityEvents: [],
    };
    const semis = roundIds[totalRounds - 2];
    if (semis[0]) {
      matches[semis[0]].loserNextMatchId = tpId;
      matches[semis[0]].loserNextSlot = 'white';
    }
    if (semis[1]) {
      matches[semis[1]].loserNextMatchId = tpId;
      matches[semis[1]].loserNextSlot = 'black';
    }
  }

  // Populate Round 1 with standard seeded slots
  const seedSlots = seededOrder(bracketSize);
  const bySeed = new Map<number, Player>();
  ordered.forEach((p) => bySeed.set(p.seed, p));

  const r1 = roundIds[0];
  for (let i = 0; i < r1.length; i++) {
    const p1 = bySeed.get(seedSlots[i * 2]) || null;
    const p2 = bySeed.get(seedSlots[i * 2 + 1]) || null;
    const m = matches[r1[i]];
    m.whiteId = p1?.id || null;
    m.blackId = p2?.id || null;
  }

  // Auto-advance BYEs in Round 1
  for (const mId of r1) {
    const m = matches[mId];
    if (m.whiteId && !m.blackId) {
      advanceMatchWinner(matches, mId, m.whiteId, 'w', 'bye', 'BYE');
    } else if (!m.whiteId && m.blackId) {
      advanceMatchWinner(matches, mId, m.blackId, 'b', 'bye', 'BYE');
    }
  }

  return { matches, totalRounds, players: ordered };
}

export function advanceMatchWinner(
  matches: Record<string, MatchGame>,
  matchId: string,
  winnerId: string | null,
  winnerColor: 'w' | 'b' | null,
  endReason: EndReason,
  resultText: string
) {
  const m = matches[matchId];
  if (!m) return;
  m.status = 'finished';
  m.winnerId = winnerId;
  m.winnerColor = winnerColor;
  m.endReason = endReason;
  m.resultText = resultText;
  m.endedAt = Date.now();
  m.lastMoveAt = null;
  m.drawOfferFrom = null;

  if (winnerId && m.nextMatchId && matches[m.nextMatchId] && m.nextSlot) {
    const next = matches[m.nextMatchId];
    if (m.nextSlot === 'white') next.whiteId = winnerId;
    else next.blackId = winnerId;
  }

  if (winnerId && m.loserNextMatchId && matches[m.loserNextMatchId] && m.loserNextSlot) {
    const loserId = m.whiteId === winnerId ? m.blackId : m.whiteId;
    if (loserId) {
      const tp = matches[m.loserNextMatchId];
      if (m.loserNextSlot === 'white') tp.whiteId = loserId;
      else tp.blackId = loserId;
    }
  }
}

export function recomputeTournamentStandings(t: Tournament): Tournament {
  const matches = Object.values(t.matches);
  const finalMatch = matches.find((m) => m.round === t.totalRounds && !m.isThirdPlace);
  const thirdMatch = matches.find((m) => m.isThirdPlace);

  const eliminatedSet = new Set<string>();
  for (const m of matches) {
    if (m.status === 'finished' && m.winnerId && !m.isThirdPlace) {
      const loser = m.whiteId === m.winnerId ? m.blackId : m.whiteId;
      if (loser) eliminatedSet.add(loser);
    }
  }

  const players = t.players.map((p) => ({ ...p, eliminated: eliminatedSet.has(p.id) }));
  let championId: string | null = null;
  let runnerUpId: string | null = null;
  let thirdPlaceId: string | null = null;

  if (finalMatch?.status === 'finished' && finalMatch.winnerId) {
    championId = finalMatch.winnerId;
    runnerUpId = finalMatch.whiteId === finalMatch.winnerId ? finalMatch.blackId : finalMatch.whiteId;
  }
  if (thirdMatch?.status === 'finished' && thirdMatch.winnerId) {
    thirdPlaceId = thirdMatch.winnerId;
  }

  const prizes = t.prizes.map((pr, idx) => {
    const next = { ...pr };
    if (idx === 0 && championId) next.winnerId = championId;
    else if (idx === 1 && runnerUpId) next.winnerId = runnerUpId;
    else if (idx === 2 && thirdPlaceId) next.winnerId = thirdPlaceId;
    return next;
  });

  const completed = Boolean(championId && (!thirdMatch || thirdMatch.status === 'finished'));

  return {
    ...t,
    players,
    championId,
    runnerUpId,
    thirdPlaceId,
    prizes,
    completed,
    updatedAt: Date.now(),
  };
}

export function formatClock(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safe % 1000) / 100);

  if (safe < 20_000 && hours === 0) {
    return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
  }
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function getLiveClocks(match: MatchGame, nowMs: number): { w: number; b: number } {
  let w = match.whiteClockMs;
  let b = match.blackClockMs;
  if (match.status === 'live' && match.lastMoveAt && match.moves.length > 0) {
    const elapsed = Math.max(0, nowMs - match.lastMoveAt);
    if (match.turn === 'w') w = Math.max(0, w - elapsed);
    else b = Math.max(0, b - elapsed);
  }
  return { w, b };
}

export function createEmptyTournament(opts: {
  name: string;
  hostName: string;
  hostPassHash: string;
  playerNames: string[];
  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  includeThirdPlace: boolean;
  prizes: PrizeItemLike[];
}): Tournament {
  const id = uid('t');
  const code = generateTournamentCode();
  const cleanNames = opts.playerNames.map((n) => n.trim()).filter(Boolean);
  const finalNames =
    cleanNames.length >= 2
      ? cleanNames
      : ['Aarav', 'Rohan', 'Priya', 'Kabir', 'Ananya', 'Dev', 'Sneha', 'Vikram'];

  const players = finalNames.map((name, i) => createPlayer(name, i + 1));
  const bracket = generateKnockoutBracket({
    tournamentId: id,
    players,
    defaultTimeControl: opts.defaultTimeControl,
    proctorPolicy: opts.proctorPolicy,
    includeThirdPlace: opts.includeThirdPlace,
    shuffle: false,
  });

  const tournament: Tournament = {
    id,
    code,
    name: opts.name.trim() || 'Winter Break Chess Championship',
    subtitle: 'Knockout Arena • Live Proctor • Snack Stakes',
    hostName: opts.hostName.trim() || 'Host',
    hostPassHash: opts.hostPassHash,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    started: false,
    completed: false,
    championId: null,
    runnerUpId: null,
    thirdPlaceId: null,
    defaultTimeControl: opts.defaultTimeControl,
    proctorPolicy: opts.proctorPolicy,
    includeThirdPlace: opts.includeThirdPlace,
    allowSpectatorChat: true,
    prizes: opts.prizes.map((p) => ({
      id: uid('pr'),
      place: p.place,
      reward: p.reward,
      emoji: p.emoji,
      winnerId: null,
      paid: false,
    })),
    players: bracket.players,
    matches: bracket.matches,
    totalRounds: bracket.totalRounds,
    proctorStatuses: {},
  };

  return recomputeTournamentStandings(tournament);
}

interface PrizeItemLike {
  place: string;
  reward: string;
  emoji: string;
}

export function getMaterialDiff(fen: string): {
  whiteCaptured: string[];
  blackCaptured: string[];
  whiteAdvantage: number;
} {
  const startCounts: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const values: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const currW: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const currB: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };

  const placement = fen.split(' ')[0] || '';
  for (const ch of placement) {
    const lower = ch.toLowerCase();
    if (!(lower in currW)) continue;
    if (ch === ch.toUpperCase()) currW[lower]++;
    else currB[lower]++;
  }

  const order = ['q', 'r', 'b', 'n', 'p'];
  const whiteCaptured: string[] = [];
  const blackCaptured: string[] = [];
  let wMat = 0;
  let bMat = 0;

  for (const k of order) {
    wMat += currW[k] * values[k];
    bMat += currB[k] * values[k];
    const missingB = Math.max(0, startCounts[k] - currB[k]);
    const missingW = Math.max(0, startCounts[k] - currW[k]);
    for (let i = 0; i < missingB; i++) whiteCaptured.push(`b${k.toUpperCase()}`);
    for (let i = 0; i < missingW; i++) blackCaptured.push(`w${k.toUpperCase()}`);
  }

  return { whiteCaptured, blackCaptured, whiteAdvantage: wMat - bMat };
}
