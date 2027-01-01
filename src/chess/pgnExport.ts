import { Chess } from 'chess.js';
import { detectOpening } from './openings';
import { Color, EndReason, MatchGame, MoveRecord, Player, Tournament } from '../types/tournament';

export interface ExportedPgnGame {
  id: string;
  matchId: string;
  label: string;
  whiteName: string;
  blackName: string;
  resultText: string;
  moveCount: number;
  filename: string;
  pgn: string;
  isArchived: boolean;
}

export interface TournamentPgnExport {
  text: string;
  gameCount: number;
  games: ExportedPgnGame[];
}

function escapeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\\/g, '').replace(/"/g, "'").trim();
}

function formatPgnDate(timestamp?: number | null): string {
  const d = new Date(timestamp || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}.${m}.${day}`;
}

function derivePgnResult(
  status: MatchGame['status'],
  winnerColor: Color | null,
  endReason: EndReason | null
): '1-0' | '0-1' | '1/2-1/2' | '*' {
  if (status !== 'finished') return '*';
  if (winnerColor === 'w') return '1-0';
  if (winnerColor === 'b') return '0-1';
  if (endReason === 'forfeit' || endReason === 'disqualification') return '*';
  return '1/2-1/2';
}

function deriveTermination(status: MatchGame['status'], endReason: EndReason | null): string {
  if (status !== 'finished') return 'Unterminated';
  switch (endReason) {
    case 'timeout':
      return 'Time forfeit';
    case 'forfeit':
      return 'Abandoned';
    case 'disqualification':
      return 'Rules infraction';
    case 'checkmate':
    case 'resignation':
    case 'draw_agreement':
    case 'stalemate':
    case 'insufficient_material':
    case 'threefold_repetition':
    case 'fifty_move':
    case 'armageddon_draw':
    case 'host_decision':
    default:
      return 'Normal';
  }
}

function formatPgnTimeControl(
  whiteBaseMs: number,
  whiteIncrementMs: number,
  blackBaseMs: number,
  blackIncrementMs: number
): { timeControl: string; oddsNote?: string } {
  const wb = Math.max(0, Math.round((whiteBaseMs || 0) / 1000));
  const wi = Math.max(0, Math.round((whiteIncrementMs || 0) / 1000));
  const bb = Math.max(0, Math.round((blackBaseMs || 0) / 1000));
  const bi = Math.max(0, Math.round((blackIncrementMs || 0) / 1000));
  if (wb === bb && wi === bi) {
    return { timeControl: `${wb}+${wi}` };
  }
  return {
    timeControl: `${wb}+${wi}`,
    oddsNote: `White ${wb}+${wi} vs Black ${bb}+${bi}`,
  };
}

function sanitizeFileSegment(text: string): string {
  return text
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
}

function buildPgnFromParts(params: {
  event: string;
  site: string;
  dateTs: number | null;
  round: string;
  white: Player | undefined;
  black: Player | undefined;
  whiteFallbackName?: string;
  blackFallbackName?: string;
  timeControlLabel: string;
  whiteBaseMs: number;
  whiteIncrementMs: number;
  blackBaseMs: number;
  blackIncrementMs: number;
  status: MatchGame['status'];
  winnerColor: Color | null;
  endReason: EndReason | null;
  moves: MoveRecord[];
}): string {
  const chess = new Chess();
  const sanHistory: string[] = [];
  for (const mv of params.moves || []) {
    try {
      const applied = chess.move({
        from: mv.from,
        to: mv.to,
        promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (applied) sanHistory.push(applied.san);
    } catch {
      try {
        const applied = chess.move(mv.san);
        if (applied) sanHistory.push(applied.san);
      } catch {
        break;
      }
    }
  }

  const opening = sanHistory.length > 0 ? detectOpening(sanHistory) : null;
  const result = derivePgnResult(params.status, params.winnerColor, params.endReason);
  const termination = deriveTermination(params.status, params.endReason);
  const { timeControl, oddsNote } = formatPgnTimeControl(
    params.whiteBaseMs,
    params.whiteIncrementMs,
    params.blackBaseMs,
    params.blackIncrementMs
  );

  const wName = params.white?.name || params.whiteFallbackName || 'White';
  const bName = params.black?.name || params.blackFallbackName || 'Black';

  const headers: Array<[string, string]> = [
    ['Event', params.event],
    ['Site', params.site],
    ['Date', formatPgnDate(params.dateTs)],
    ['Round', params.round],
    ['White', wName],
    ['Black', bName],
    ['Result', result],
  ];

  if (params.white?.elo && Number.isFinite(params.white.elo)) {
    headers.push(['WhiteElo', String(Math.round(params.white.elo))]);
  }
  if (params.black?.elo && Number.isFinite(params.black.elo)) {
    headers.push(['BlackElo', String(Math.round(params.black.elo))]);
  }

  headers.push(['TimeControl', params.whiteBaseMs > 0 || params.blackBaseMs > 0 ? timeControl : params.timeControlLabel || '600+3']);
  if (oddsNote) {
    headers.push(['Odds', oddsNote]);
  }
  if (opening) {
    headers.push(['ECO', opening.eco]);
    headers.push(['Opening', opening.name]);
  }
  headers.push(['Termination', termination]);

  const headerBlock = headers
    .map(([key, value]) => `[${key} "${escapeHeader(value)}"]`)
    .join('\n');

  const rawFullPgn = sanHistory.length > 0 ? chess.pgn({ maxWidth: 80 }) : '';
  const body = rawFullPgn
    ? rawFullPgn
        .replace(/^(?:\[[^\]]*\]\s*)+/, '')
        .replace(/(?:1-0|0-1|1\/2-1\/2|\*)\s*$/, '')
        .trim()
    : '';

  const movetext = body ? `${body} ${result}` : result;
  return `${headerBlock}\n\n${movetext}`;
}

export function getMatchPgnFilename(match: MatchGame, tournament: Tournament, gameNumOverride?: number): string {
  const players = new Map((tournament.players || []).map((p) => [p.id, p]));
  const wName = players.get(match.whiteId || '')?.name || 'White';
  const bName = players.get(match.blackId || '')?.name || 'Black';
  const code = sanitizeFileSegment(tournament.code || 'NYCA27') || 'NYCA27';
  const round = sanitizeFileSegment(match.roundName || `Rd${match.round}`) || 'Match';
  const gTag = gameNumOverride ? `_G${gameNumOverride}` : '';
  return `${code}_${round}${gTag}_${sanitizeFileSegment(wName)}_vs_${sanitizeFileSegment(bName)}.pgn`;
}

export function buildCleanMatchPgn(match: MatchGame, tournament: Tournament): string {
  const players = new Map((tournament.players || []).map((p) => [p.id, p]));
  return buildPgnFromParts({
    event: tournament.name || 'New Year Chess Arena 2027',
    site: 'New Year Chess Arena 2027 (nilotpalupadhyay123.github.io/chess)',
    dateTs: match.startedAt || match.endedAt || tournament.createdAt,
    round: match.roundName || `Round ${match.round}`,
    white: match.whiteId ? players.get(match.whiteId) : undefined,
    black: match.blackId ? players.get(match.blackId) : undefined,
    timeControlLabel: match.oddsLabel || match.timeControl?.label || '10+3',
    whiteBaseMs: match.whiteBaseMs ?? match.timeControl?.baseMs ?? 600_000,
    whiteIncrementMs: match.whiteIncrementMs ?? match.timeControl?.incrementMs ?? 3_000,
    blackBaseMs: match.blackBaseMs ?? match.timeControl?.baseMs ?? 600_000,
    blackIncrementMs: match.blackIncrementMs ?? match.timeControl?.incrementMs ?? 3_000,
    status: match.status,
    winnerColor: match.winnerColor,
    endReason: match.endReason,
    moves: match.moves || [],
  });
}

export function buildAllTournamentPgns(tournament: Tournament): TournamentPgnExport {
  const players = new Map((tournament.players || []).map((p) => [p.id, p]));
  const sortedMatches = Object.values(tournament.matches || {}).sort((a, b) => {
    const sa = a.stage === 'playoffs' ? 1 : 0;
    const sb = b.stage === 'playoffs' ? 1 : 0;
    if (sa !== sb) return sa - sb;
    const la = a.leg || 1;
    const lb = b.leg || 1;
    if (la !== lb) return la - lb;
    if (a.round !== b.round) return a.round - b.round;
    if (a.position !== b.position) return a.position - b.position;
    return (a.seriesGame || 0) - (b.seriesGame || 0);
  });

  const games: ExportedPgnGame[] = [];

  for (const m of sortedMatches) {
    // Include archived previousGames (rematches) first so no played game is lost
    for (const prev of m.previousGames || []) {
      if (!prev?.moves || prev.moves.length === 0) continue;
      const wp = prev.whiteId ? players.get(prev.whiteId) : undefined;
      const bp = prev.blackId ? players.get(prev.blackId) : undefined;
      const wColor: Color | null =
        prev.winnerId && prev.winnerId === prev.whiteId
          ? 'w'
          : prev.winnerId && prev.winnerId === prev.blackId
          ? 'b'
          : null;
      const pgn = buildPgnFromParts({
        event: tournament.name || 'New Year Chess Arena 2027',
        site: 'New Year Chess Arena 2027 (nilotpalupadhyay123.github.io/chess)',
        dateTs: m.startedAt || m.endedAt || tournament.createdAt,
        round: `${m.roundName} (Game ${prev.gameNumber})`,
        white: wp,
        black: bp,
        timeControlLabel: prev.timeControlLabel || m.timeControl?.label || '10+3',
        whiteBaseMs: m.whiteBaseMs ?? m.timeControl?.baseMs ?? 600_000,
        whiteIncrementMs: m.whiteIncrementMs ?? m.timeControl?.incrementMs ?? 3_000,
        blackBaseMs: m.blackBaseMs ?? m.timeControl?.baseMs ?? 600_000,
        blackIncrementMs: m.blackIncrementMs ?? m.timeControl?.incrementMs ?? 3_000,
        status: 'finished',
        winnerColor: wColor,
        endReason: prev.endReason,
        moves: prev.moves,
      });
      const whiteName = wp?.name || 'White';
      const blackName = bp?.name || 'Black';
      games.push({
        id: `${m.id}_prev_${prev.gameNumber}`,
        matchId: m.id,
        label: `${m.roundName} (Game ${prev.gameNumber}): ${whiteName} vs ${blackName}`,
        whiteName,
        blackName,
        resultText: prev.resultText || derivePgnResult('finished', wColor, prev.endReason),
        moveCount: prev.moves.length,
        filename: getMatchPgnFilename(m, tournament, prev.gameNumber),
        pgn,
        isArchived: true,
      });
    }

    if ((m.moves || []).length === 0) continue;
    const wp = m.whiteId ? players.get(m.whiteId) : undefined;
    const bp = m.blackId ? players.get(m.blackId) : undefined;
    const whiteName = wp?.name || 'White';
    const blackName = bp?.name || 'Black';
    const pgn = buildCleanMatchPgn(m, tournament);
    games.push({
      id: m.id,
      matchId: m.id,
      label: `${m.roundName}: ${whiteName} vs ${blackName}`,
      whiteName,
      blackName,
      resultText: m.resultText || (m.status === 'live' ? 'Live (*)' : derivePgnResult(m.status, m.winnerColor, m.endReason)),
      moveCount: m.moves.length,
      filename: getMatchPgnFilename(m, tournament),
      pgn,
      isArchived: false,
    });
  }

  return {
    text: games.map((g) => g.pgn).join('\n\n'),
    gameCount: games.length,
    games,
  };
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/x-chess-pgn;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
