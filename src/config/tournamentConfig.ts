import { FirebaseConfigJson, TournamentFormat, TournamentRuntimeConfig } from '../types/tournament';

const LS_RUNTIME_CFG = 'nyca27_runtime_config_v1';
const LS_FIREBASE_CFG = 'nyca27_firebase_config_v1';
const LS_WS_URL = 'nyca27_ws_url_v1';
const LS_MODE_PREF = 'nyca27_mode_pref_v1';

const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};

/**
 * Normalize any email address consistently across Auth, Roster, Bans, and Security Rules.
 */
export function normalizeEmail(email: string | null | undefined): string {
  return (email || '').trim().toLowerCase();
}

/**
 * Firestore-safe document key derived from an email address.
 */
export function emailToDocKey(email: string): string {
  return normalizeEmail(email).replace(/[^a-z0-9]/g, '_');
}

function parseEnvHostEmails(): string[] {
  const raw = viteEnv.VITE_HOST_EMAILS || '';
  return raw
    .split(/[,;\s]+/)
    .map((e) => normalizeEmail(e))
    .filter(Boolean);
}

/**
 * ============================================================================
 * CENTRAL TOURNAMENT CONFIGURATION (Single Source of Truth)
 * ----------------------------------------------------------------------------
 * Edit values below OR set GitHub Actions secrets / Vite env vars:
 *   - VITE_FIREBASE_CONFIG   (JSON string of Firebase Web App config)
 *   - VITE_HOST_EMAILS       (comma-separated organizer email addresses)
 *   - VITE_APPS_SCRIPT_URL   (deployed Google Apps Script Web App URL)
 *   - VITE_GOOGLE_FORM_URL   (public Google Form registration link)
 *
 * SECURITY NOTE:
 *   NEVER put a Gemini API key or Google Sheet private secret in this file!
 *   Everything in `src/` is publicly bundled on GitHub Pages.
 * ============================================================================
 */
export const DEFAULT_TOURNAMENT_CONFIG: TournamentRuntimeConfig = {
  code: 'NYCA27',
  name: 'New Year Chess Arena 2027',
  subtitle: '1× Round-Robin (10+3) • Top 4 Playoffs (SF Bo3 10+3 • 3rd Bo1 10+3 • Final Bo5: 2× 15+10 + 3× 10+3)',
  datesLabel: 'Jan 1–5, 2027',
  startIso: '2027-01-01T00:00:00+05:30',
  endIso: '2027-01-05T23:59:59+05:30',
  currencySymbol: '₹',
  entryFeePaid: 0,
  brilliancyUnlockPaidCount: 0,
  brilliancyPrizeAmount: 0,
  isFreeTournament: true,
  registrationOpen: false,
  // Add your Host Email ID(s) here or via VITE_HOST_EMAILS secret
  hostEmails: Array.from(new Set(['nilotpalupadhyay123@gmail.com', ...parseEnvHostEmails()])),
  googleFormUrl: (
    viteEnv.VITE_GOOGLE_FORM_URL ||
    'https://docs.google.com/forms/d/e/1FAIpQLSem-PNDdsp3em-91PTUCuH5aF7I9zScn8H7_w34ajfCam-Z-w/viewform?usp=header'
  ).trim(),
  appsScriptUrl: (
    viteEnv.VITE_APPS_SCRIPT_URL ||
    'https://script.google.com/macros/s/AKfycbzDw0JoSbU94tbP9GJtHnyNl0HfmbafNdxap1UculIcWHx_MEfmp_1HX9QZ2wS1HY7m/exec'
  ).trim(),
  roundRobinLegs: 1,
  format: 'league_playoffs' as TournamentFormat,
  updatedAt: 0,
};

export function getSavedRuntimeConfigOverrides(): Partial<TournamentRuntimeConfig> {
  try {
    const raw = localStorage.getItem(LS_RUNTIME_CFG);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Partial<TournamentRuntimeConfig>;
  } catch {
    return {};
  }
}

export function saveRuntimeConfigOverrides(patch: Partial<TournamentRuntimeConfig> | null) {
  try {
    if (!patch) localStorage.removeItem(LS_RUNTIME_CFG);
    else {
      const merged = { ...getSavedRuntimeConfigOverrides(), ...patch };
      localStorage.setItem(LS_RUNTIME_CFG, JSON.stringify(merged));
    }
  } catch {
    // ignore storage quota
  }
}

export function getEffectiveTournamentConfig(
  remote?: Partial<TournamentRuntimeConfig> | null
): TournamentRuntimeConfig {
  const local = getSavedRuntimeConfigOverrides();
  // SECURITY: Never trust local.hostEmails from localStorage (prevents client-side Host escalation / ban bypass).
  const remoteHostEmails = Array.isArray(remote?.hostEmails) ? remote!.hostEmails : [];
  const hostEmailSet = new Set<string>(
    [
      ...DEFAULT_TOURNAMENT_CONFIG.hostEmails.map(normalizeEmail),
      ...remoteHostEmails.map(normalizeEmail),
    ].filter(Boolean)
  );

  const isFreeTournament =
    remote?.isFreeTournament ??
    local.isFreeTournament ??
    DEFAULT_TOURNAMENT_CONFIG.isFreeTournament ??
    true;
  const registrationOpen =
    remote?.registrationOpen ??
    local.registrationOpen ??
    DEFAULT_TOURNAMENT_CONFIG.registrationOpen ??
    false;

  const rawFee = Number(
    remote?.entryFeePaid ?? local.entryFeePaid ?? DEFAULT_TOURNAMENT_CONFIG.entryFeePaid
  );
  const rawUnlock = Number(
    remote?.brilliancyUnlockPaidCount ??
      local.brilliancyUnlockPaidCount ??
      DEFAULT_TOURNAMENT_CONFIG.brilliancyUnlockPaidCount
  );
  const rawBrilPrize = Number(
    remote?.brilliancyPrizeAmount ??
      local.brilliancyPrizeAmount ??
      DEFAULT_TOURNAMENT_CONFIG.brilliancyPrizeAmount
  );

  const pickStr = (r: string | undefined, l: string | undefined, d: string): string =>
    r !== undefined ? r.trim() : l !== undefined ? l.trim() : d;

  return {
    ...DEFAULT_TOURNAMENT_CONFIG,
    ...local,
    ...(remote || {}),
    code: (remote?.code || local.code || DEFAULT_TOURNAMENT_CONFIG.code).toUpperCase(),
    name: (remote?.name || local.name || DEFAULT_TOURNAMENT_CONFIG.name).trim(),
    subtitle: (remote?.subtitle || local.subtitle || DEFAULT_TOURNAMENT_CONFIG.subtitle).trim(),
    datesLabel: (remote?.datesLabel || local.datesLabel || DEFAULT_TOURNAMENT_CONFIG.datesLabel).trim(),
    startIso: remote?.startIso || local.startIso || DEFAULT_TOURNAMENT_CONFIG.startIso,
    endIso: remote?.endIso || local.endIso || DEFAULT_TOURNAMENT_CONFIG.endIso,
    googleFormUrl: pickStr(
      remote?.googleFormUrl,
      local.googleFormUrl,
      DEFAULT_TOURNAMENT_CONFIG.googleFormUrl
    ),
    appsScriptUrl: pickStr(
      remote?.appsScriptUrl,
      local.appsScriptUrl,
      DEFAULT_TOURNAMENT_CONFIG.appsScriptUrl
    ),
    hostEmails: Array.from(hostEmailSet),
    isFreeTournament: Boolean(isFreeTournament),
    registrationOpen: Boolean(registrationOpen),
    entryFeePaid: isFreeTournament
      ? 0
      : Number.isFinite(rawFee) && rawFee >= 0
      ? rawFee
      : 50,
    brilliancyUnlockPaidCount: isFreeTournament
      ? 0
      : Number.isFinite(rawUnlock) && rawUnlock >= 0
      ? rawUnlock
      : 7,
    brilliancyPrizeAmount: isFreeTournament
      ? 0
      : Number.isFinite(rawBrilPrize) && rawBrilPrize >= 0
      ? rawBrilPrize
      : 25,
    roundRobinLegs: (
      remote?.roundRobinLegs === 1 || remote?.roundRobinLegs === 2 || remote?.roundRobinLegs === 3
        ? remote.roundRobinLegs
        : local.roundRobinLegs === 1 || local.roundRobinLegs === 2 || local.roundRobinLegs === 3
        ? local.roundRobinLegs
        : DEFAULT_TOURNAMENT_CONFIG.roundRobinLegs
    ) as 1 | 2 | 3,
  };
}

export function isHostEmail(email: string | null | undefined, cfg: TournamentRuntimeConfig): boolean {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  return cfg.hostEmails.map(normalizeEmail).includes(norm);
}

export function getSavedFirebaseConfig(): FirebaseConfigJson | null {
  const envCfg = viteEnv.VITE_FIREBASE_CONFIG;
  if (envCfg) {
    try {
      const parsed = JSON.parse(envCfg) as FirebaseConfigJson;
      if (parsed.apiKey && (parsed.databaseURL || parsed.projectId)) return parsed;
    } catch {
      // ignore invalid env json
    }
  }
  try {
    const raw = localStorage.getItem(LS_FIREBASE_CFG);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FirebaseConfigJson;
    if (parsed.apiKey && (parsed.databaseURL || parsed.projectId)) return parsed;
  } catch {
    return null;
  }
  return null;
}

export function saveFirebaseConfig(cfg: FirebaseConfigJson | null) {
  try {
    if (cfg) localStorage.setItem(LS_FIREBASE_CFG, JSON.stringify(cfg));
    else localStorage.removeItem(LS_FIREBASE_CFG);
  } catch {
    // ignore
  }
}

export function getSavedWsUrl(): string {
  const envUrl = viteEnv.VITE_WS_URL;
  if (envUrl) return envUrl;
  try {
    return localStorage.getItem(LS_WS_URL) || '';
  } catch {
    return '';
  }
}

export function saveWsUrl(url: string) {
  try {
    if (url.trim()) localStorage.setItem(LS_WS_URL, url.trim());
    else localStorage.removeItem(LS_WS_URL);
  } catch {
    // ignore
  }
}

export function getModePreference(): 'local' | 'ws' | 'firebase' | 'auto' {
  try {
    const v = localStorage.getItem(LS_MODE_PREF);
    if (v === 'local' || v === 'ws' || v === 'firebase') return v;
  } catch {
    // ignore
  }
  return 'auto';
}

export function saveModePreference(mode: 'local' | 'ws' | 'firebase' | 'auto') {
  try {
    localStorage.setItem(LS_MODE_PREF, mode);
  } catch {
    // ignore
  }
}
