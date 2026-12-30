import { EntryTier, SheetPlayerRow } from '../types/tournament';
import { normalizeEmail } from '../config/tournamentConfig';

function parseEntryTier(raw: unknown): EntryTier {
  const s = String(raw || '').trim().toLowerCase();
  if (
    s === 'paid' ||
    s === 'yes' ||
    s === 'true' ||
    s === '1' ||
    s.includes('paid') ||
    s.includes('50') ||
    s.includes('₹50') ||
    s.includes('rs 50') ||
    s.includes('verified')
  ) {
    return 'PAID';
  }
  return 'FREE';
}

function parseElo(raw: unknown): number {
  const num = parseInt(String(raw || '').replace(/[^\d]/g, ''), 10);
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
    pickField(raw, ['class', 'class / grade', 'grade', 'section', 'division', 'dept']) || 'Open'
  ).trim();

  const elo = parseElo(
    pickField(raw, ['elo', 'rating', 'chess rating', 'chess.com rating', 'lichess rating'])
  );

  const entryRaw = pickField(raw, ['entryTier', 'entry tier', 'entry', 'tier', 'paid', 'payment status', 'fee']);
  const paymentRef = String(
    pickField(raw, ['paymentRef', 'upi', 'utr', 'transaction', 'ref', 'receipt'])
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

  try {
    const url = new URL(clean);
    url.searchParams.set('t', String(Date.now())); // bust CDN cache
    const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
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
    return {
      ok: false,
      rows: [],
      error:
        err instanceof Error
          ? `Sync failed: ${err.message}. Check CORS / deployment ("Execute as: Me", "Who has access: Anyone").`
          : 'Failed to reach Google Apps Script Web App.',
    };
  }
}

/**
 * Fallback CSV parser (supports direct paste from Google Sheets export).
 */
export function parsePlayersCsv(csvText: string): SheetPlayerRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitCsvLine(lines[0]);
  const rows: SheetPlayerRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = splitCsvLine(lines[i]);
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? '';
    });
    const parsed = normalizeRow(obj);
    if (parsed) rows.push(parsed);
  }
  return rows;
}
