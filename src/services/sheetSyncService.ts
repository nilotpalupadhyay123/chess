import { EntryTier, Player, SheetPlayerRow, Tournament, TournamentRuntimeConfig } from '../types/tournament';
import { createEmptyTournament, createPlayer } from '../chess/bracket';
import { emailToDocKey, normalizeEmail } from '../config/tournamentConfig';

function parseEntryTier(raw: unknown): EntryTier {
  const s = String(raw || '').trim().toLowerCase();
  if (
    !s ||
    s === 'no' ||
    s === 'false' ||
    s === '0' ||
    s.includes('unpaid') ||
    s.includes('not paid') ||
    s.includes('non-paid') ||
    s.includes('unverified') ||
    s.includes('not verified') ||
    s.includes('free')
  ) {
    return 'FREE';
  }
  if (
    s === 'paid' ||
    s === 'yes' ||
    s === 'true' ||
    s === '1' ||
    s.startsWith('yes,') ||
    s.includes('paid') ||
    s.includes('₹50') ||
    s.includes('rs 50') ||
    s.includes('rs. 50') ||
    s.includes('50 inr') ||
    s.includes('verified')
  ) {
    return 'PAID';
  }
  return 'FREE';
}

function parseElo(raw: unknown): number {
  const m = String(raw || '').match(/\d+(?:\.\d+)?/);
  const num = m ? Math.round(parseFloat(m[0])) : NaN;
  if (!Number.isFinite(num) || num < 100) return 1000;
  return Math.min(3500, num);
}

function pickField(obj: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(obj);
  for (const c of candidates) {
    const exact = keys.find((k) => k.trim().toLowerCase() === c.toLowerCase());
    if (exact !== undefined && String(obj[exact] ?? '').trim() !== '') return obj[exact];
  }
  for (const c of candidates) {
    const fuzzy = keys.find((k) => k.toLowerCase().includes(c.toLowerCase()));
    if (fuzzy !== undefined && String(obj[fuzzy] ?? '').trim() !== '') return obj[fuzzy];
  }
  return '';
}

function normalizeRow(raw: Record<string, unknown>): SheetPlayerRow | null {
  const email = normalizeEmail(
    String(pickField(raw, ['email', 'email address', 'email id', 'mail']))
  );
  const name = String(
    pickField(raw, ['name', 'full name', 'player name', 'student name'])
  ).trim();

  if (!email || !email.includes('@') || !name) return null;

  const className = String(
    pickField(raw, ['className', 'class', 'class / grade', 'grade', 'section', 'division', 'dept']) || 'Open'
  ).trim();

  const elo = parseElo(
    pickField(raw, ['elo', 'rating', 'chess rating', 'chess.com rating', 'lichess rating'])
  );

  const entryRaw = pickField(raw, ['entryTier', 'entry tier', 'entry', 'tier', 'paid', 'payment status', 'fee']);
  const paymentRef = String(
    pickField(raw, ['paymentRef', 'payment ref', 'upi', 'utr', 'transaction', 'reference', 'receipt'])
  ).trim();

  const timestamp = String(pickField(raw, ['timestamp', 'submitted']) || '').trim();

  return {
    email,
    name,
    className,
    elo,
    entryTier: parseEntryTier(entryRaw),
    paymentRef,
    timestamp,
  };
}

/**
 * Fetches live registered tournament players from a deployed Google Apps Script Web App JSON endpoint.
 * Zero API keys required on the frontend — safe for GitHub Pages!
 */
export async function fetchPlayersFromAppsScript(appsScriptUrl: string): Promise<{
  ok: boolean;
  rows: SheetPlayerRow[];
  error?: string;
}> {
  const clean = appsScriptUrl.trim();
  if (!clean) {
    return {
      ok: false,
      rows: [],
      error: 'Google Apps Script Web App URL is not configured yet. Set it in Host Panel → Google Sheet Sync.',
    };
  }
  if (!/^https:\/\/script\.google\.com\//i.test(clean)) {
    return {
      ok: false,
      rows: [],
      error: 'Please enter a valid Google Apps Script Web App URL starting with https://script.google.com/.',
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const url = new URL(clean);
    url.searchParams.set('t', String(Date.now())); // bust CDN cache
    const res = await fetch(url.toString(), {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        rows: [],
        error: `Apps Script returned HTTP ${res.status}. Verify deployment access is set to "Anyone".`,
      };
    }
    const json = await res.json();
    const list: unknown[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.players)
      ? json.players
      : Array.isArray(json?.rows)
      ? json.rows
      : [];

    const rows: SheetPlayerRow[] = [];
    for (const item of list) {
      if (item && typeof item === 'object') {
        const parsed = normalizeRow(item as Record<string, unknown>);
        if (parsed) rows.push(parsed);
      }
    }

    return { ok: true, rows };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      rows: [],
      error: isAbort
        ? 'Google Sheet sync timed out after 12s. Try refreshing again.'
        : err instanceof Error
        ? `Sync failed: ${err.message}. Check CORS / deployment ("Execute as: Me", "Who has access: Anyone").`
        : 'Failed to reach Google Apps Script Web App.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/**
 * Fallback CSV parser (supports direct paste from Google Sheets export).
 */
export function parsePlayersCsv(csvText: string): SheetPlayerRow[] {
  const records: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (ch === '"') {
      if (inQuotes && csvText[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      row.push(cur.trim());
      cur = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && csvText[i + 1] === '\n') i += 1;
      row.push(cur.trim());
      cur = '';
      if (row.some((c) => c.length > 0)) records.push(row);
      row = [];
    } else {
      cur += ch;
    }
  }
  row.push(cur.trim());
  if (row.some((c) => c.length > 0)) records.push(row);
  if (records.length < 2) return [];

  const headers = records[0];
  const rows: SheetPlayerRow[] = [];
  for (let i = 1; i < records.length; i++) {
    const vals = records[i];
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? '';
    });
    const parsed = normalizeRow(obj);
    if (parsed) rows.push(parsed);
  }
  return rows;
}

/**
 * Merges persisted tournament players with backup Firestore `roster` docs and live Google Sheet rows
 * so ALL visitors (even unauthenticated guests) immediately see live registrations without ever
 * overwriting Host overrides (PAID/FREE toggle, Elo edits, UID links, bans, or removed emails).
 */
export function mergeTournamentWithExternalPlayers(opts: {
  tournament: Tournament | null;
  config: TournamentRuntimeConfig;
  firestoreRoster: Player[];
  sheetRows: SheetPlayerRow[];
}): Tournament | null {
  const { tournament, config, firestoreRoster, sheetRows } = opts;
  const removed = tournament?.removedEmails || {};
  const bans = tournament?.bans || {};

  const basePlayers = tournament?.players || [];
  const seenEmails = new Set<string>(basePlayers.map((p) => normalizeEmail(p.email)).filter(Boolean));
  const seenIds = new Set<string>(basePlayers.map((p) => p.id).filter(Boolean));
  const extraPlayers: Player[] = [];
  let maxSeed = basePlayers.reduce((m, p) => Math.max(m, Number(p.seed) || 0), 0);

  // Use Firestore `roster` only as a backup mirror when RTDB is unavailable/empty so stale
  // Firestore docs removed from RTDB and Google Sheets cannot linger as ghost players.
  const useFirestoreBackup = !tournament || basePlayers.length === 0;
  if (useFirestoreBackup) {
    for (const fp of firestoreRoster) {
      const email = normalizeEmail(fp.email);
      if (!email || seenEmails.has(email) || (fp.id && seenIds.has(fp.id))) continue;
      const key = emailToDocKey(email);
      if (removed[key]) continue;
      seenEmails.add(email);
      if (fp.id) seenIds.add(fp.id);
      maxSeed += 1;
      const merged: Player = {
        ...fp,
        email,
        seed: fp.seed > 0 ? fp.seed : maxSeed,
      };
      if (bans[key]) {
        merged.disciplineStatus = bans[key].status;
        merged.disciplineReason = bans[key].reason;
        merged.disciplineAt = bans[key].issuedAt;
      }
      extraPlayers.push(merged);
    }
  }

  const isFree = Boolean(config.isFreeTournament);
  const registrationOpen = Boolean(config.registrationOpen);

  // Only auto-append brand-new Google Sheet rows while registration is open (or on initial empty view before DB/roster hydrates)
  if (registrationOpen || !tournament || basePlayers.length === 0) {
    for (const row of sheetRows) {
      const email = normalizeEmail(row.email);
      if (!email || !row.name?.trim() || seenEmails.has(email)) continue;
      const key = emailToDocKey(email);
      if (removed[key]) continue;
      maxSeed += 1;
      const created = createPlayer({
        name: row.name.trim(),
        email,
        className: row.className,
        elo: row.elo,
        entryTier: isFree ? 'FREE' : row.entryTier,
        paymentRef: isFree ? '' : row.paymentRef,
        seed: maxSeed,
        syncedFromSheet: true,
      });
      if (seenIds.has(created.id)) {
        maxSeed -= 1;
        continue;
      }
      seenEmails.add(email);
      seenIds.add(created.id);
      if (bans[key]) {
        created.disciplineStatus = bans[key].status;
        created.disciplineReason = bans[key].reason;
        created.disciplineAt = bans[key].issuedAt;
      }
      extraPlayers.push(created);
    }
  }

  if (extraPlayers.length === 0 && !tournament) {
    return null;
  }

  const baseTournament = tournament || createEmptyTournament(config);
  const combined = [...basePlayers, ...extraPlayers];
  const hasMatches = Object.keys(baseTournament.matches || {}).length > 0;

  let finalPlayers: Player[];
  if (extraPlayers.length === 0) {
    finalPlayers = basePlayers;
  } else if (!hasMatches) {
    finalPlayers = [...combined]
      .sort((a, b) => b.elo - a.elo || a.name.localeCompare(b.name))
      .map((p, idx) => ({ ...p, seed: idx + 1 }));
  } else {
    let nextSeed = basePlayers.reduce((m, p) => Math.max(m, Number(p.seed) || 0), 0);
    const fixedExtra = extraPlayers.map((p) => {
      nextSeed += 1;
      return { ...p, seed: nextSeed };
    });
    finalPlayers = [...basePlayers, ...fixedExtra];
  }

  if (isFree) {
    finalPlayers = finalPlayers.map((p) =>
      p.entryTier === 'FREE' && !p.paymentRef ? p : { ...p, entryTier: 'FREE', paymentRef: '' }
    );
  }

  return {
    ...baseTournament,
    roundRobinLegs: tournament ? baseTournament.roundRobinLegs : config.roundRobinLegs,
    isFreeTournament: isFree,
    registrationOpen,
    entryFeePaid: isFree ? 0 : config.entryFeePaid,
    brilliancyPrizeAmount: isFree ? 0 : config.brilliancyPrizeAmount,
    brilliancyUnlockPaidCount: isFree ? 0 : config.brilliancyUnlockPaidCount,
    players: finalPlayers,
  };
}
