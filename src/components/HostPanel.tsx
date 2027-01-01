import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Camera,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  FileSpreadsheet,
  Gift,
  Maximize2,
  MonitorUp,
  Pause,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Shield,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { TournamentAction } from '../chess/actions';
import { computeFormatSummary, computePlayoffSeriesSummary, getMatchClockLabel } from '../chess/bracket';
import {
  buildAllTournamentPgns,
  buildCleanMatchPgn,
  downloadTextFile,
  getMatchPgnFilename,
} from '../chess/pgnExport';
import {
  computePlayerTrust,
  computeStandingsAndPrizePool,
  isHostPlayerEmail,
  suggestTimeOdds,
} from '../chess/scoring';
import { normalizeEmail } from '../config/tournamentConfig';
import {
  HostProctorReceiver,
  RemotePlayerStreams,
  captureCompressedSnapshot,
} from '../proctor/webrtcProctor';
import {
  fetchPlayersFromAppsScript,
  parsePlayersCsv,
} from '../services/sheetSyncService';
import {
  DEFAULT_TOURNAMENT_TIME_CONTROL,
  EntryTier,
  MatchGame,
  ProctorPolicy,
  ProctorSnapshotFrame,
  Tournament,
  WebRTCSignal,
} from '../types/tournament';
import { DisciplineBadge, EntryTierBadge, PlayerAvatar, TrustBadge } from './Badges';

interface HostPanelProps {
  tournament: Tournament;
  defaultAppsScriptUrl?: string;
  isFreeTournament?: boolean;
  registrationOpen?: boolean;
  sheetSyncing?: boolean;
  sheetLastSyncedAt?: number | null;
  hostId: string;
  hostEmail?: string;
  dispatch: (action: TournamentAction) => Promise<{ ok: boolean; error?: string; warning?: string }>;
  onSaveGlobalConfig: (patch: {
    name?: string;
    datesLabel?: string;
    startIso?: string;
    endIso?: string;
    googleFormUrl?: string;
    appsScriptUrl?: string;
    hostEmails?: string[];
    entryFeePaid?: number;
    brilliancyPrizeAmount?: number;
    brilliancyUnlockPaidCount?: number;
    isFreeTournament?: boolean;
    registrationOpen?: boolean;
    roundRobinLegs?: 1 | 2 | 3;
  }) => Promise<void>;
  onSendSignal: (sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => void;
  incomingSignals: WebRTCSignal[];
  onPublishSnapshot: (frame: Omit<ProctorSnapshotFrame, 'updatedAt'>) => void;
  onOpenMatch: (matchId: string) => void;
  onReviewMatch: (matchId: string) => void;
}

function StreamVideo({ stream, className = '' }: { stream: MediaStream | null; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream || null;
  }, [stream]);
  if (!stream) return null;
  return <video ref={ref} autoPlay playsInline muted className={className} />;
}

export const HostPanel: React.FC<HostPanelProps> = ({
  tournament,
  defaultAppsScriptUrl = '',
  isFreeTournament,
  registrationOpen,
  sheetSyncing = false,
  sheetLastSyncedAt = null,
  hostId,
  hostEmail = '',
  dispatch,
  onSaveGlobalConfig,
  onSendSignal,
  incomingSignals,
  onPublishSnapshot,
  onOpenMatch,
  onReviewMatch,
}) => {
  const isFree = Boolean(
    isFreeTournament ??
      (tournament.isFreeTournament ||
        (typeof tournament.entryFeePaid === 'number' && tournament.entryFeePaid <= 0))
  );
  const regOpen =
    registrationOpen !== undefined
      ? registrationOpen
      : tournament.registrationOpen !== false;
  const [subTab, setSubTab] = useState<'proctor' | 'roster' | 'matches' | 'prizes'>('roster');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Add player form
  const [pName, setPName] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pClass, setPClass] = useState('');
  const [pElo, setPElo] = useState('1000');
  const [pTier, setPTier] = useState<EntryTier>('FREE');
  const [pRef, setPRef] = useState('');

  // Sheet sync
  const [appsScriptDraft, setAppsScriptDraft] = useState(
    () => (tournament.appsScriptUrl || defaultAppsScriptUrl || '').trim()
  );
  const appsScriptDirtyRef = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const [showCsv, setShowCsv] = useState(false);
  const [csvText, setCsvText] = useState('');

  useEffect(() => {
    if (appsScriptDirtyRef.current) return;
    const fallback = (tournament.appsScriptUrl || defaultAppsScriptUrl || '').trim();
    if (fallback) {
      setAppsScriptDraft((prev) => (prev.trim() ? prev : fallback));
    }
  }, [tournament.appsScriptUrl, defaultAppsScriptUrl]);

  // Global config form
  const [cfgName, setCfgName] = useState(tournament.name);
  const [cfgDates, setCfgDates] = useState(tournament.datesLabel);
  const [cfgStart, setCfgStart] = useState(tournament.startIso);
  const [cfgEnd, setCfgEnd] = useState(tournament.endIso);
  const [cfgFormUrl, setCfgFormUrl] = useState(tournament.googleFormUrl || '');
  const [cfgHostEmails, setCfgHostEmails] = useState((tournament.hostEmails || []).join(', '));
  const [cfgFee, setCfgFee] = useState(String(isFree ? 0 : tournament.entryFeePaid ?? 0));
  const [cfgIsFree, setCfgIsFree] = useState(isFree);
  const [cfgRegOpen, setCfgRegOpen] = useState(regOpen);
  const [cfgLegs, setCfgLegs] = useState<1 | 2 | 3>((tournament.roundRobinLegs || 1) as 1 | 2 | 3);
  const cfgDirtyRef = useRef(false);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (cfgDirtyRef.current) return;
    setCfgName(tournament.name);
    setCfgDates(tournament.datesLabel);
    setCfgStart(tournament.startIso);
    setCfgEnd(tournament.endIso);
    setCfgFormUrl(tournament.googleFormUrl || '');
    setCfgHostEmails((tournament.hostEmails || []).join(', '));
    setCfgFee(String(isFree ? 0 : tournament.entryFeePaid ?? 0));
    setCfgIsFree(isFree);
    setCfgRegOpen(regOpen);
    setCfgLegs((tournament.roundRobinLegs || 1) as 1 | 2 | 3);
  }, [
    tournament.name,
    tournament.datesLabel,
    tournament.startIso,
    tournament.endIso,
    tournament.googleFormUrl,
    tournament.hostEmails,
    tournament.entryFeePaid,
    tournament.roundRobinLegs,
    isFree,
    regOpen,
  ]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Proctor wall WebRTC
  const [remoteStreams, setRemoteStreams] = useState<Record<string, RemotePlayerStreams>>({});
  const receiverRef = useRef<HostProctorReceiver | null>(null);
  const seenSignalsRef = useRef<Set<string>>(new Set());
  const [warningDraft, setWarningDraft] = useState<Record<string, string>>({});
  const [expandedFeed, setExpandedFeed] = useState<{
    matchId: string;
    playerId: string;
    playerName: string;
  } | null>(null);

  // Per-match player-agreed / custom clock draft, schedule slot draft & match list filter
  const [clockDrafts, setClockDrafts] = useState<
    Record<string, { wMin: string; wInc: string; bMin: string; bInc: string }>
  >({});
  const [scheduleDrafts, setScheduleDrafts] = useState<Record<string, string>>({});
  const [matchFilter, setMatchFilter] = useState<
    'all' | 'active' | 'finished' | 'playoffs' | 'leg1' | 'leg2' | 'leg3'
  >('all');

  // Friendly Withdrawal / Forfeit-All Modal state (separate from cheating Ban!)
  const [withdrawModal, setWithdrawModal] = useState<{
    playerId: string;
    playerName: string;
    reason: string;
    forfeitFinished: boolean;
  } | null>(null);
  const [reinstateModal, setReinstateModal] = useState<{
    playerId: string;
    playerName: string;
    wasWithdrawn: boolean;
    forfeitedUnplayedCount: number;
    revertForfeits: boolean;
  } | null>(null);

  // En Croissant PGN export & manual Brilliant Move award form
  const [copiedPgnKey, setCopiedPgnKey] = useState<string | null>(null);
  const [showPgnExportModal, setShowPgnExportModal] = useState(false);
  const [brilMatchId, setBrilMatchId] = useState('');
  const [brilPlayerId, setBrilPlayerId] = useState('');
  const [brilPly, setBrilPly] = useState('');
  const [brilNote, setBrilNote] = useState('');
  const [brilNominate, setBrilNominate] = useState(true);
  const [editingEmailPlayerId, setEditingEmailPlayerId] = useState<string | null>(null);
  const [editingEmailDraft, setEditingEmailDraft] = useState('');
  const normalizedHostEmail = normalizeEmail(hostEmail);

  const copyPgnText = (key: string, text: string, label?: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedPgnKey(key);
    if (label) flash(label, 'ok');
    window.setTimeout(() => setCopiedPgnKey((prev) => (prev === key ? null : prev)), 1800);
  };

  useEffect(() => {
    const rec = new HostProctorReceiver(hostId, onSendSignal, (matchId, playerId, data) => {
      setRemoteStreams((prev) => ({ ...prev, [`${matchId}:${playerId}`]: data }));
    });
    receiverRef.current = rec;
    return () => {
      rec.destroy();
      receiverRef.current = null;
    };
  }, [hostId, onSendSignal]);

  useEffect(() => {
    if (!receiverRef.current) return;
    for (const sig of incomingSignals) {
      if (seenSignalsRef.current.has(sig.id)) continue;
      seenSignalsRef.current.add(sig.id);
      receiverRef.current.handleSignal(sig).catch(() => {});
    }
  }, [incomingSignals]);

  const flash = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setNotice({ kind, text });
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setNotice(null), 4000);
  };

  const runAction = async (action: TournamentAction, okMsg?: string): Promise<boolean> => {
    const res = await dispatch(action);
    if (!res.ok) {
      flash(res.error || 'Action failed', 'err');
      return false;
    }
    if (res.warning) flash(res.warning, 'err');
    else if (okMsg) flash(okMsg, 'ok');
    return true;
  };

  const effectiveForPool = useMemo(
    () =>
      isFree
        ? {
            ...tournament,
            isFreeTournament: true,
            entryFeePaid: 0,
            brilliancyPrizeAmount: 0,
            brilliancyUnlockPaidCount: 0,
          }
        : tournament,
    [tournament, isFree]
  );

  const { standings, prizePool } = useMemo(
    () => computeStandingsAndPrizePool(effectiveForPool),
    [effectiveForPool]
  );

  const playersList = tournament.players || [];
  const rrLegs = (tournament.roundRobinLegs || 1) as 1 | 2 | 3;
  const schedulerSummary = useMemo(
    () =>
      computeFormatSummary({
        playerCount: playersList.length || 7,
        legs: rrLegs,
        includeThirdPlace: tournament.includeThirdPlace ?? true,
        semiBestOf: 3,
        finalBestOf: 5,
        thirdBestOf: 1,
      }),
    [playersList.length, rrLegs, tournament.includeThirdPlace]
  );

  const rawPaidCount = useMemo(
    () => playersList.filter((p) => p.entryTier === 'PAID').length,
    [playersList]
  );
  const needsDbFreeCleanup =
    isFree && (rawPaidCount > 0 || (tournament.entryFeePaid ?? 0) > 0 || !tournament.isFreeTournament);

  const playerMap = useMemo(
    () => new Map(playersList.map((p) => [p.id, p])),
    [playersList]
  );

  const allMatches = useMemo(
    () =>
      Object.values(tournament.matches || {}).sort(
        (a, b) => (a.stage === b.stage ? a.round - b.round || a.position - b.position : a.stage === 'league' ? -1 : 1)
      ),
    [tournament.matches]
  );

  const pgnExport = useMemo(() => buildAllTournamentPgns(tournament), [tournament]);
  const playedMatchesForBril = useMemo(
    () => allMatches.filter((m) => (m.moves || []).length > 0),
    [allMatches]
  );
  const flaggedClearableCount = useMemo(
    () =>
      standings.filter(
        (row) =>
          (row.trust.score > 0 || row.player.disciplineStatus === 'warned') &&
          row.player.disciplineStatus !== 'banned' &&
          row.player.disciplineStatus !== 'suspended'
      ).length,
    [standings]
  );

  const activeMatches = useMemo(
    () =>
      allMatches.filter(
        (m) => m.status === 'live' || m.status === 'waiting' || m.status === 'paused'
      ),
    [allMatches]
  );
  const hasActiveMatches = activeMatches.length > 0;
  const activeMatchesRef = useRef(activeMatches);
  activeMatchesRef.current = activeMatches;
  const remoteStreamsRef = useRef(remoteStreams);
  remoteStreamsRef.current = remoteStreams;

  // Auto-request player WebRTC feeds & relay snapshots to all spectators while Proctor Console is open!
  useEffect(() => {
    if (subTab !== 'proctor' || !receiverRef.current) return;
    const statuses = tournament.proctorStatuses || {};
    for (const m of activeMatches) {
      for (const pid of [m.whiteId, m.blackId]) {
        if (!pid) continue;
        const key = `${m.id}:${pid}`;
        const existing = remoteStreamsRef.current[key];
        const status = statuses[key];
        if (
          (status?.screenActive || status?.cameraActive) &&
          (!existing || existing.connectionState === 'failed' || existing.connectionState === 'closed')
        ) {
          receiverRef.current.requestPlayerStream(m.id, pid);
        }
      }
    }
  }, [subTab, tournament.proctorStatuses, activeMatches]);

  useEffect(() => {
    if (!hasActiveMatches) return;
    const timer = window.setInterval(async () => {
      for (const m of activeMatchesRef.current) {
        for (const pid of [m.whiteId, m.blackId]) {
          if (!pid) continue;
          const remote = remoteStreamsRef.current[`${m.id}:${pid}`];
          if (!remote?.screen && !remote?.camera) continue;
          const [scr, cam] = await Promise.all([
            captureCompressedSnapshot(remote.screen, 560, 315, 0.48),
            captureCompressedSnapshot(remote.camera, 192, 144, 0.48),
          ]);
          if (scr || cam) {
            onPublishSnapshot({
              matchId: m.id,
              playerId: pid,
              screenDataUrl: scr,
              cameraDataUrl: cam,
              source: 'host_relay',
            });
          }
        }
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [hasActiveMatches, onPublishSnapshot]);

  const totalAlerts = allMatches.reduce(
    (sum, m) => sum + (m.integrityEvents || []).filter((e) => e.severity !== 'info').length,
    0
  );

  const nominatedAwards = allMatches
    .map((m) => m.brilliantAward)
    .filter((a): a is NonNullable<MatchGame['brilliantAward']> => Boolean(a));

  const sym = tournament.currencySymbol || '₹';

  const handleSyncSheet = async () => {
    setSyncing(true);
    const urlToUse = (appsScriptDraft.trim() || tournament.appsScriptUrl || defaultAppsScriptUrl).trim();
    const res = await fetchPlayersFromAppsScript(urlToUse);
    setSyncing(false);
    if (!res.ok) {
      flash(res.error || 'Sheet sync failed.', 'err');
      return;
    }
    if (urlToUse && urlToUse !== tournament.appsScriptUrl) {
      await onSaveGlobalConfig({ appsScriptUrl: urlToUse });
    }
    if (res.rows.length === 0) {
      flash('Connected to Sheet, but 0 valid player rows found (check Email & Name columns).', 'err');
      return;
    }
    const removedCount = Object.keys(tournament.removedEmails || {}).length;
    await runAction(
      { type: 'SYNC_SHEET_PLAYERS', rows: res.rows, overwriteExistingTier: false },
      removedCount > 0
        ? `Synced Sheet (${res.rows.length} rows; ${removedCount} previously removed skipped)`
        : `Synced ${res.rows.length} players from Google Sheet!`
    );
  };

  const removedEmailsCount = Object.keys(tournament.removedEmails || {}).length;

  const handleDiscipline = (playerId: string, action: 'warn' | 'suspend' | 'withdraw' | 'ban' | 'reinstate', matchId?: string) => {
    const p = playerMap.get(playerId);
    if (!p) return;
    if (action === 'warn') {
      const msg = window.prompt(`Issue Fair Play Warning to ${p.name}:`, 'Keep Entire Screen shared and stay focused on the board.');
      if (!msg) return;
      runAction({ type: 'ISSUE_WARNING', matchId, playerId, message: msg }, `Warning issued to ${p.name}`);
    } else if (action === 'suspend') {
      const reason = window.prompt(`Suspend ${p.name} — reason:`, 'Suspicious activity — pending Host review');
      if (!reason) return;
      runAction({ type: 'SUSPEND_PLAYER', playerId, reason }, `${p.name} suspended`);
    } else if (action === 'withdraw') {
      setWithdrawModal({
        playerId,
        playerName: p.name,
        reason: 'Withdrew from tournament (personal reason)',
        forfeitFinished: false,
      });
    } else if (action === 'ban') {
      const reason = window.prompt(
        isFree
          ? `PERMANENTLY BAN & DISQUALIFY ${p.name} for cheating.\nThis forfeits their active match, all remaining games, and strips all points & Brilliant Move awards.\n\nEnter reason:`
          : `PERMANENTLY BAN & DISQUALIFY ${p.name} for cheating.\nThis forfeits their active match, all remaining games, and strips ALL payouts/refunds.\n\nEnter reason:`,
        'Fair Play Violation — Confirmed cheating'
      );
      if (!reason) return;
      runAction({ type: 'BAN_PLAYER', playerId, reason }, `${p.name} permanently banned & disqualified`);
    } else {
      const forfeitedUnplayedCount = allMatches.filter(
        (m) =>
          (m.whiteId === p.id || m.blackId === p.id) &&
          m.status === 'finished' &&
          m.endReason === 'forfeit' &&
          (m.moves || []).length === 0
      ).length;
      setReinstateModal({
        playerId,
        playerName: p.name,
        wasWithdrawn: p.disciplineStatus === 'withdrawn',
        forfeitedUnplayedCount,
        revertForfeits: p.disciplineStatus === 'withdrawn' && forfeitedUnplayedCount > 0,
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/8 bg-[#181d27] p-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'roster' as const, icon: Users, label: `Roster & Sync (${playersList.length})` },
            { id: 'proctor' as const, icon: Video, label: `Live Proctor${totalAlerts ? ` (${totalAlerts})` : ''}` },
            { id: 'matches' as const, icon: Shield, label: `Matches & Clocks (${allMatches.length})` },
            { id: 'prizes' as const, icon: Gift, label: isFree ? 'Awards & Config' : 'Prizes & Config' },
          ].map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-emerald-500 text-white shadow'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {notice && (
          <div
            className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
              notice.kind === 'err'
                ? 'border border-red-500/40 bg-red-500/15 text-red-200'
                : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      {/* 1. ROSTER, HYBRID PAID/FREE & GOOGLE SHEET SYNC */}
      {subTab === 'roster' && (
        <div className="grid gap-4 lg:grid-cols-[370px_1fr]">
          <div className="space-y-4">
            {/* Google Sheet Sync Card */}
            <div className="surface-card space-y-3 p-4">
              <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
                Google Sheet Live Sync
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                {regOpen
                  ? 'New Google Form registrations auto-sync live for everyone and persist automatically when you are signed in. Click below anytime to force-refresh metadata from the Sheet.'
                  : 'Registration is closed (Google Form locked). Existing Sheet responses still auto-sync live; click below anytime to force-refresh from the Sheet.'}
                {sheetLastSyncedAt && (
                  <span className="ml-1 font-mono-tabular text-emerald-400">
                    (Last auto-check: {new Date(sheetLastSyncedAt).toLocaleTimeString()})
                  </span>
                )}
              </p>
              <input
                type="url"
                value={appsScriptDraft}
                onChange={(e) => {
                  appsScriptDirtyRef.current = true;
                  setAppsScriptDraft(e.target.value);
                }}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={syncing || sheetSyncing}
                onClick={handleSyncSheet}
                className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing || sheetSyncing ? 'animate-spin' : ''}`} />
                {syncing || sheetSyncing ? 'Syncing Sheet...' : 'Sync from Google Sheet'}
              </button>
              {removedEmailsCount > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  <span>{removedEmailsCount} removed email(s) hidden from auto-sync</span>
                  <button
                    type="button"
                    onClick={() => runAction({ type: 'CLEAR_REMOVED_EMAILS' }, 'Removed emails restored — next sync will include them!')}
                    className="cursor-pointer font-bold underline hover:text-white"
                  >
                    Restore
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowCsv((v) => !v)}
                className="cursor-pointer text-[11px] font-semibold text-emerald-400 hover:underline"
              >
                {showCsv ? 'Hide CSV fallback' : '+ Import CSV directly (fallback)'}
              </button>
              {showCsv && (
                <div className="space-y-2">
                  <textarea
                    rows={4}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    placeholder="Email,Name,Class,Elo,EntryTier,PaymentRef"
                    className="w-full rounded-xl border border-white/12 bg-[#0e1117] p-2.5 font-mono text-[11px] text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const rows = parsePlayersCsv(csvText);
                      if (!rows.length) {
                        flash('No valid CSV rows found. Include header row with Email and Name.', 'err');
                        return;
                      }
                      const ok = await runAction(
                        { type: 'SYNC_SHEET_PLAYERS', rows, overwriteExistingTier: false },
                        `Imported ${rows.length} players from CSV`
                      );
                      if (ok) {
                        setCsvText('');
                        setShowCsv(false);
                      }
                    }}
                    className="btn-chess-secondary w-full py-1.5 text-xs"
                  >
                    Import CSV Rows
                  </button>
                </div>
              )}
            </div>

            {/* Manual Add Player */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAction(
                  {
                    type: 'ADD_PLAYER',
                    name: pName,
                    email: pEmail,
                    className: pClass || 'Open',
                    elo: Number(pElo) || 1000,
                    entryTier: isFree ? 'FREE' : pTier,
                    paymentRef: isFree ? '' : pRef,
                  },
                  `Added ${pName}`
                );
                if (ok) {
                  setPName('');
                  setPEmail('');
                  setPClass('');
                  setPRef('');
                }
              }}
              className="surface-card space-y-2.5 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                  <Plus className="h-4 w-4 text-emerald-400" />
                  Add Player Manually
                </div>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-emerald-300">
                  {playersList.length} total
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                You can add an 8th player anytime — before games start the schedule auto-rebuilds to include everyone; mid-league their 10+3 matches are appended without affecting finished games.
              </p>
              <input
                required
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="Full Name"
                className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-xs text-white"
              />
              <input
                required
                type="email"
                value={pEmail}
                onChange={(e) => setPEmail(e.target.value)}
                placeholder="Registered Email ID"
                className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-xs text-white"
              />
              <div className={`grid gap-2 ${isFree ? 'grid-cols-2' : 'grid-cols-3'}`}>
                <input
                  value={pClass}
                  onChange={(e) => setPClass(e.target.value)}
                  placeholder="Class"
                  className="rounded-xl border border-white/12 bg-[#0e1117] px-2.5 py-2 text-xs text-white"
                />
                <input
                  type="number"
                  value={pElo}
                  onChange={(e) => setPElo(e.target.value)}
                  placeholder="Elo"
                  className="font-mono-tabular rounded-xl border border-white/12 bg-[#0e1117] px-2.5 py-2 text-xs text-white"
                />
                {!isFree && (
                  <select
                    value={pTier}
                    onChange={(e) => setPTier(e.target.value as EntryTier)}
                    className="rounded-xl border border-white/12 bg-[#0e1117] px-2 py-2 text-xs text-white"
                  >
                    <option value="FREE">FREE</option>
                    <option value="PAID">PAID ({sym}{tournament.entryFeePaid})</option>
                  </select>
                )}
              </div>
              {!isFree && (
                <input
                  value={pRef}
                  onChange={(e) => setPRef(e.target.value)}
                  placeholder="UPI / Payment Ref (optional)"
                  className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-xs text-white"
                />
              )}
              <button type="submit" className="btn-chess-secondary w-full py-2 text-xs">
                Add to Roster
              </button>
            </form>

            {/* Stage 1 & Stage 2 Scheduler */}
            <div className="surface-card space-y-2.5 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-extrabold text-white">Tournament Scheduler</div>
                <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  Official: 1× League (10+3)
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Active format: <strong>{rrLegs}× Round-Robin</strong> ({rrLegs} {rrLegs === 1 ? 'game' : 'games'}/pair • Rapid <strong>10+3</strong>). Official format is <strong>1× League (10+3)</strong> (Single Round-Robin • 1 game/pair). You can still rebuild as 2×/3× if desired.
              </p>
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 font-mono-tabular text-[11px] text-emerald-200">
                {playersList.length === 0 ? 'Example (7p): ' : ''}
                {schedulerSummary.totalLeagueGames} league games • {schedulerSummary.leagueGamesPerPlayer}/player ({schedulerSummary.gamesPerPair} {schedulerSummary.gamesPerPair === 1 ? 'game' : 'games'} vs each of {schedulerSummary.opponentsPerPlayer} opponents) • Rapid 10+3
                {playersList.length === 0 && (
                  <div className="mt-0.5 text-[10px] text-emerald-300/80">
                    With 8 players (1× RR): 28 league games • 7/player
                  </div>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {([1, 2, 3] as const).map((legs) => (
                  <button
                    key={legs}
                    type="button"
                    onClick={async () => {
                      if (
                        allMatches.length > 0 &&
                        !window.confirm(
                          `Rebuild schedule as ${legs}× Round-Robin (10+3)? This will replace all ${allMatches.length} existing matches (including completed games).`
                        )
                      ) {
                        return;
                      }
                      const ok = await runAction(
                        {
                          type: 'BUILD_LEAGUE_SCHEDULE',
                          legs,
                          autoOdds: false,
                          timeControl: DEFAULT_TOURNAMENT_TIME_CONTROL,
                        },
                        `Generated ${legs === 3 ? 'Triple' : legs === 2 ? 'Double' : 'Single'} Round-Robin (${legs}×, Rapid 10+3)!`
                      );
                      if (ok) {
                        setCfgLegs(legs);
                        await onSaveGlobalConfig({ roundRobinLegs: legs });
                      }
                    }}
                    className={`cursor-pointer rounded-xl border px-2 py-2 text-[11px] font-bold transition ${
                      rrLegs === legs
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/50'
                        : legs === 1
                        ? 'border-emerald-500/40 bg-[#131f1b] text-emerald-200 hover:border-emerald-400'
                        : 'border-white/10 bg-[#131720] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {legs === 1 ? '1× League (10+3)' : `${legs}× League`}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={async () => {
                  if (
                    allMatches.length > 0 &&
                    !window.confirm(
                      `Shuffle & rebuild ${rrLegs}× Round-Robin (10+3)? This will replace all ${allMatches.length} existing matches (including completed games).`
                    )
                  ) {
                    return;
                  }
                  const ok = await runAction(
                    {
                      type: 'BUILD_LEAGUE_SCHEDULE',
                      legs: rrLegs,
                      shuffle: true,
                      autoOdds: false,
                      timeControl: DEFAULT_TOURNAMENT_TIME_CONTROL,
                    },
                    `League (${rrLegs}×, Rapid 10+3) reshuffled with balanced colors!`
                  );
                  if (ok) {
                    await onSaveGlobalConfig({ roundRobinLegs: rrLegs });
                  }
                }}
                className="btn-chess-secondary flex w-full items-center justify-center gap-1.5 py-2 text-xs"
              >
                <Shuffle className="h-3.5 w-3.5 text-[#fcd34d]" />
                Shuffle &amp; Rebuild ({rrLegs}× RR • 10+3)
              </button>
              <div className="rounded-xl border border-[#f5b82e]/25 bg-[#f5b82e]/5 px-3 py-2 text-[10px] leading-relaxed text-amber-100/90">
                Playoffs: <strong>SF Bo3 (10+3)</strong> • <strong>3rd Place Bo1 (10+3)</strong> •{' '}
                <strong>Grand Final Bo5 (G1–2: 15+10, G3–5: 10+3)</strong>
              </div>
              <button
                type="button"
                onClick={() =>
                  runAction(
                    { type: 'SEED_PLAYOFFS', semiBestOf: 3, finalBestOf: 5, thirdBestOf: 1, autoOdds: false },
                    'Top 4 Playoffs seeded (SF Bo3 10+3 • 3rd 10+3 • Final Bo5 G1–2: 15+10, G3–5: 10+3)!'
                  )
                }
                className="btn-chess-gold flex w-full items-center justify-center gap-1.5 py-2.5 text-xs"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Seed Playoffs (SF Bo3 • 3rd • Final Bo5)
              </button>
              {allMatches.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Clear all scheduled and completed matches? Roster stays intact.')) {
                      runAction({ type: 'RESET_ALL_MATCHES' }, 'All matches cleared');
                    }
                  }}
                  className="btn-chess-danger flex w-full items-center justify-center gap-1.5 py-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear All Matches
                </button>
              )}
            </div>
          </div>

          {/* Roster Table with 1-Click PAID/FREE Toggle & Discipline Controls */}
          <div className="surface-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-4 py-3">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  Registered Roster ({playersList.length})
                </h3>
                <div className="font-mono-tabular text-[11px] text-slate-400">
                  {isFree ? (
                    <>
                      Mode: <strong className="text-emerald-300">100% FREE ({sym}0)</strong> • Registration:{' '}
                      <strong className={regOpen ? 'text-emerald-300' : 'text-amber-200'}>
                        {regOpen ? 'OPEN' : 'CLOSED'}
                      </strong>
                    </>
                  ) : (
                    <>
                      Paid: <strong className="text-[#fcd34d]">{prizePool.totalPaidCount}</strong> • Free:{' '}
                      <strong>{prizePool.freeCount}</strong> • Cash Pool:{' '}
                      <strong className="text-emerald-400">{sym}{prizePool.totalPool}</strong>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {flaggedClearableCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      runAction(
                        { type: 'CLEAR_ALL_FLAGS' },
                        `Cleared flags for ${flaggedClearableCount} player${flaggedClearableCount === 1 ? '' : 's'} — reset to Verified!`
                      )
                    }
                    className="cursor-pointer rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-200 transition hover:bg-emerald-500/30"
                    title="Reset High Risk / Flagged / Warned badges to Verified for all non-banned, non-suspended players"
                  >
                    Clear All Flags ({flaggedClearableCount})
                  </button>
                )}
                {needsDbFreeCleanup && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onSaveGlobalConfig({
                        isFreeTournament: true,
                        registrationOpen: regOpen,
                        entryFeePaid: 0,
                        brilliancyPrizeAmount: 0,
                        brilliancyUnlockPaidCount: 0,
                      });
                      await runAction(
                        { type: 'CONVERT_ALL_TO_FREE' },
                        'All players & database config updated to 100% Free Mode!'
                      );
                    }}
                    className="btn-chess-primary px-3 py-1.5 text-[11px]"
                  >
                    Sync DB to Free ({rawPaidCount > 0 ? `${rawPaidCount} old Paid → Free` : 'Save Flags'})
                  </button>
                )}
              </div>
            </div>

            {playersList.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-400">
                No players yet. Use <strong>Sync from Google Sheet</strong> or add players manually on the left.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-xs">
                  <thead className="border-b border-white/8 bg-[#131720] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5">Player / Email</th>
                      <th className="px-3 py-2.5">Class</th>
                      <th className="px-3 py-2.5">Elo</th>
                      <th className="px-3 py-2.5">{isFree ? 'Entry' : 'Entry Tier (1-Click)'}</th>
                      <th className="px-3 py-2.5">Trust</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {standings.map((row) => {
                      const p = row.player;
                      const isBanned = p.disciplineStatus === 'banned';
                      const isWithdrawn = p.disciplineStatus === 'withdrawn';
                      const isSusp = p.disciplineStatus === 'suspended';
                      return (
                        <tr key={p.id} className="hover:bg-white/[0.02]">
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <PlayerAvatar player={p} size="sm" />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-white">{p.name}</span>
                                  <DisciplineBadge status={p.disciplineStatus} />
                                </div>
                                <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                                  {editingEmailPlayerId === p.id ? (
                                    <div className="flex flex-wrap items-center gap-1">
                                      <input
                                        type="email"
                                        value={editingEmailDraft}
                                        onChange={(e) => setEditingEmailDraft(e.target.value)}
                                        placeholder="player@gmail.com"
                                        className="w-48 rounded border border-emerald-500/50 bg-[#0e1117] px-2 py-0.5 text-[10px] text-white focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const next = normalizeEmail(editingEmailDraft);
                                          if (!next) return;
                                          const ok = await runAction(
                                            { type: 'UPDATE_PLAYER', playerId: p.id, email: next },
                                            `Updated ${p.name}'s email to ${next} (all matches & score kept!)`
                                          );
                                          if (ok) {
                                            setEditingEmailPlayerId(null);
                                            setEditingEmailDraft('');
                                          }
                                        }}
                                        className="cursor-pointer rounded bg-emerald-500/25 px-1.5 py-0.5 font-sans text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/40"
                                      >
                                        Save
                                      </button>
                                      {normalizedHostEmail && normalizedHostEmail !== normalizeEmail(p.email) && (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            const ok = await runAction(
                                              { type: 'UPDATE_PLAYER', playerId: p.id, email: normalizedHostEmail },
                                              `Linked ${p.name} to Host email ${normalizedHostEmail} — you can now play as Host!`
                                            );
                                            if (ok) {
                                              setEditingEmailPlayerId(null);
                                              setEditingEmailDraft('');
                                            }
                                          }}
                                          className="cursor-pointer rounded border border-[#f5b82e]/40 bg-[#f5b82e]/15 px-1.5 py-0.5 font-sans text-[10px] font-bold text-[#fcd34d] hover:bg-[#f5b82e]/30"
                                          title={`Move ${p.name}'s slot to ${normalizedHostEmail} without losing any matches`}
                                        >
                                          Use Host Email
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingEmailPlayerId(null);
                                          setEditingEmailDraft('');
                                        }}
                                        className="cursor-pointer rounded bg-white/10 px-1.5 py-0.5 font-sans text-[10px] text-slate-300 hover:bg-white/20"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <>
                                      <span>{normalizeEmail(p.email)}</span>
                                      {!isFree && p.paymentRef ? <span>• Ref: {p.paymentRef}</span> : null}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingEmailPlayerId(p.id);
                                          setEditingEmailDraft(normalizeEmail(p.email));
                                        }}
                                        className="cursor-pointer font-sans text-[10px] font-semibold text-sky-300 underline hover:text-sky-200"
                                        title="Change linked login email (keeps all matches, scores, and Elo intact)"
                                      >
                                        Edit email
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-300">{p.className}</td>
                          <td className="px-3 py-2.5">
                            <input
                              key={p.elo}
                              type="number"
                              defaultValue={p.elo}
                              onBlur={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val) && val !== p.elo) {
                                  runAction({ type: 'UPDATE_PLAYER', playerId: p.id, elo: val }, `Updated ${p.name} Elo to ${val}`);
                                }
                              }}
                              className="font-mono-tabular w-18 rounded-lg border border-white/10 bg-[#0e1117] px-2 py-1 text-xs text-emerald-300"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            {isFree ? (
                              <EntryTierBadge tier="FREE" />
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  runAction(
                                    {
                                      type: 'TOGGLE_PLAYER_PAID',
                                      playerId: p.id,
                                      entryTier: p.entryTier === 'PAID' ? 'FREE' : 'PAID',
                                    },
                                    `${p.name} switched to ${p.entryTier === 'PAID' ? 'FREE' : 'PAID'}!`
                                  )
                                }
                                className="inline-flex cursor-pointer items-center gap-1.5 transition hover:scale-105"
                                title="Click to toggle FREE / PAID after verifying UPI payment"
                              >
                                <EntryTierBadge tier={p.entryTier} />
                                <span className="text-[10px] text-slate-500 underline">toggle</span>
                              </button>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <TrustBadge trust={row.trust} showScore />
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              {(row.trust.score > 0 || p.disciplineStatus === 'warned') && !isBanned && !isSusp && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    runAction(
                                      { type: 'CLEAR_PLAYER_FLAGS', playerId: p.id },
                                      `Cleared Fair Play flags for ${p.name} — reset to Verified!`
                                    )
                                  }
                                  className="cursor-pointer rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/30"
                                  title="Clear false-positive / coordination flags and reset Trust badge to Verified"
                                >
                                  Clear Flags
                                </button>
                              )}
                              {!isWithdrawn && !isBanned && (
                                <button
                                  type="button"
                                  onClick={() => handleDiscipline(p.id, 'warn')}
                                  className="cursor-pointer rounded-md bg-amber-500/15 px-2 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-500/30"
                                  title="Issue Warning"
                                >
                                  Warn
                                </button>
                              )}
                              {!isWithdrawn && !isBanned && (
                                <button
                                  type="button"
                                  onClick={() => handleDiscipline(p.id, 'withdraw')}
                                  className="cursor-pointer rounded-md border border-slate-400/30 bg-slate-500/20 px-2 py-1 text-[10px] font-bold text-slate-200 hover:bg-slate-500/35"
                                  title="Withdraw & forfeit all remaining games (non-punitive — does NOT ban)"
                                >
                                  Withdraw
                                </button>
                              )}
                              {isSusp || isBanned || isWithdrawn ? (
                                <button
                                  type="button"
                                  onClick={() => handleDiscipline(p.id, 'reinstate')}
                                  className="cursor-pointer rounded-md bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/30"
                                  title="Reinstate player back into tournament"
                                >
                                  Reinstate
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleDiscipline(p.id, 'suspend')}
                                  className="cursor-pointer rounded-md bg-orange-500/15 px-2 py-1 text-[10px] font-bold text-orange-300 hover:bg-orange-500/30"
                                  title="Suspend"
                                >
                                  Suspend
                                </button>
                              )}
                              {!isBanned && (
                                <button
                                  type="button"
                                  onClick={() => handleDiscipline(p.id, 'ban')}
                                  className="cursor-pointer rounded-md bg-red-600/20 px-2 py-1 text-[10px] font-bold text-red-300 hover:bg-red-600/40"
                                  title="Permanently Ban (Cheating)"
                                >
                                  Ban
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(`Remove ${p.name} (${normalizeEmail(p.email)}) from the roster?`)) {
                                    runAction({ type: 'REMOVE_PLAYER', playerId: p.id }, `Removed ${p.name}`);
                                  }
                                }}
                                className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-red-600/20 hover:text-red-300"
                                title="Remove player"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. LIVE PROCTOR CONSOLE */}
      {subTab === 'proctor' && (
        <div className="space-y-4">
          {activeMatches.length === 0 ? (
            <div className="surface-card p-10 text-center">
              <Video className="mx-auto mb-2 h-8 w-8 text-slate-500" />
              <div className="text-sm font-bold text-white">No active matches to proctor</div>
              <p className="mt-1 text-xs text-slate-400">
                Open Check-In on any match inside <strong>Matches &amp; Clocks</strong> to monitor live Entire Screen + Webcam feeds.
              </p>
            </div>
          ) : (
            activeMatches.map((m) => (
              <div key={m.id} className="surface-card p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                        m.status === 'live'
                          ? 'bg-red-600 text-white'
                          : m.status === 'paused'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-sky-600 text-white'
                      }`}
                    >
                      {m.status}
                    </span>
                    {(m.status === 'waiting' || m.status === 'pending') && m.whiteReady && m.blackReady && (
                      <span className="rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-extrabold uppercase text-slate-950 shadow-[0_0_10px_rgba(16,185,129,0.55)]">
                        Both Ready
                      </span>
                    )}
                    <span className="text-sm font-extrabold text-white">{m.roundName}</span>
                    <span className="font-mono-tabular text-xs text-slate-400">{getMatchClockLabel(m)}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(m.status === 'waiting' || m.status === 'pending') && m.whiteId && m.blackId && (
                      <button
                        type="button"
                        onClick={() => runAction({ type: 'START_MATCH', matchId: m.id }, 'Game live — clocks started!')}
                        className={`btn-chess-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs ${
                          m.whiteReady && m.blackReady
                            ? 'ring-2 ring-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.6)]'
                            : ''
                        }`}
                      >
                        <Play className="h-3 w-3" /> Start Game (Start Clocks)
                      </button>
                    )}
                    {m.status === 'live' && (
                      <button type="button" onClick={() => runAction({ type: 'PAUSE_MATCH', matchId: m.id })} className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs">
                        <Pause className="h-3 w-3" /> Pause
                      </button>
                    )}
                    {m.status === 'paused' && (
                      <button type="button" onClick={() => runAction({ type: 'RESUME_MATCH', matchId: m.id })} className="btn-chess-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs">
                        <Play className="h-3 w-3" /> Resume
                      </button>
                    )}
                    <button type="button" onClick={() => onOpenMatch(m.id)} className="btn-chess-secondary px-2.5 py-1 text-xs">
                      Open Arena
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {[
                    { id: m.whiteId, side: 'White' },
                    { id: m.blackId, side: 'Black' },
                  ].map(({ id: pid, side }) => {
                    if (!pid) return null;
                    const p = playerMap.get(pid);
                    if (!p) return null;
                    const key = `${m.id}:${pid}`;
                    const st = (tournament.proctorStatuses || {})[key];
                    const remote = remoteStreams[key];
                    const trust = computePlayerTrust(
                      p,
                      allMatches,
                      tournament.proctorStatuses || {},
                      tournament.hostEmails
                    );
                    const pIsHost = isHostPlayerEmail(p.email, tournament.hostEmails);
                    return (
                      <div
                        key={pid}
                        className={`overflow-hidden rounded-xl border bg-[#0e1117] ${
                          trust.level === 'red'
                            ? 'border-red-500/70'
                            : trust.level === 'yellow'
                            ? 'border-amber-500/70'
                            : 'border-emerald-500/35'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-3 py-2">
                          <div className="flex items-center gap-2">
                            <PlayerAvatar player={p} size="sm" />
                            <div>
                              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                                {p.name} <span className="text-[10px] font-normal text-slate-400">({side})</span>
                                {!isFree && <EntryTierBadge tier={p.entryTier} compact />}
                              </div>
                              <div className="font-mono-tabular text-[10px] text-slate-400">
                                {pIsHost
                                  ? `Host • Screen: ${st?.screenActive ? st.displaySurface : 'OFF'} • Cam: ${st?.cameraActive ? 'ON' : 'OFF'}`
                                  : `Screen: ${st?.screenActive ? st.displaySurface : 'OFF'} • Cam: ${st?.cameraActive ? 'ON' : 'OFF'} • Tabs: ${st?.tabSwitchCount || 0}`}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <TrustBadge trust={trust} showScore />
                            <button
                              type="button"
                              onClick={() => receiverRef.current?.requestPlayerStream(m.id, pid)}
                              className="cursor-pointer rounded bg-white/10 p-1 text-slate-300 hover:bg-white/20"
                              title="Refresh WebRTC stream"
                            >
                              <RefreshCw className="h-3 w-3" />
                            </button>
                            {remote?.screen && (
                              <button
                                type="button"
                                onClick={() => setExpandedFeed({ matchId: m.id, playerId: pid, playerName: p.name })}
                                className="cursor-pointer rounded bg-white/10 p-1 text-slate-300 hover:bg-white/20"
                              >
                                <Maximize2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="relative aspect-video bg-black">
                          {remote?.screen ? (
                            <StreamVideo stream={remote.screen} className="h-full w-full object-contain" />
                          ) : (
                            <div className="flex h-full flex-col items-center justify-center gap-1 text-[11px] text-slate-500">
                              <MonitorUp className="h-5 w-5 opacity-50" />
                              <span>
                                {st?.screenActive
                                  ? 'Connecting WebRTC...'
                                  : pIsHost
                                  ? 'Awaiting Window / Tab / Screen share (Host)'
                                  : 'Awaiting Entire Screen share'}
                              </span>
                            </div>
                          )}
                          {remote?.camera && (
                            <div className="absolute bottom-2 right-2 w-24 overflow-hidden rounded-lg border-2 border-emerald-400/80 bg-black shadow-xl">
                              <StreamVideo stream={remote.camera} className="aspect-video w-full object-cover" />
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-1.5 p-2">
                          <input
                            type="text"
                            value={warningDraft[key] || ''}
                            onChange={(e) => setWarningDraft((d) => ({ ...d, [key]: e.target.value }))}
                            placeholder="Warning message..."
                            className="min-w-[120px] flex-1 rounded-lg bg-[#181d27] px-2.5 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const msg = (warningDraft[key] || 'Keep Entire Screen shared and stay focused.').trim();
                              runAction({ type: 'ISSUE_WARNING', matchId: m.id, playerId: pid, message: msg }, `Warned ${p.name}`);
                              setWarningDraft((d) => ({ ...d, [key]: '' }));
                            }}
                            className="cursor-pointer rounded-lg bg-amber-500/20 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/35"
                          >
                            Warn
                          </button>
                          {trust.score > 0 && p.disciplineStatus !== 'banned' && p.disciplineStatus !== 'suspended' && (
                            <button
                              type="button"
                              onClick={() =>
                                runAction(
                                  { type: 'CLEAR_PLAYER_FLAGS', playerId: pid },
                                  `Cleared flags for ${p.name} — reset to Verified!`
                                )
                              }
                              className="cursor-pointer rounded-lg bg-emerald-500/20 px-2 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/35"
                              title="Reset Trust badge to Verified"
                            >
                              Clear Flags
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDiscipline(pid, 'suspend', m.id)}
                            className="cursor-pointer rounded-lg bg-orange-500/20 px-2 py-1 text-[10px] font-bold text-orange-200 hover:bg-orange-500/35"
                          >
                            <PauseCircle className="inline h-3 w-3" /> Suspend
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDiscipline(pid, 'ban', m.id)}
                            className="cursor-pointer rounded-lg bg-red-600/25 px-2 py-1 text-[10px] font-bold text-red-200 hover:bg-red-600/45"
                          >
                            <Ban className="inline h-3 w-3" /> Ban
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}

          {/* Global Integrity Feed */}
          <div className="surface-card p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-white">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              Tournament Integrity Feed
            </div>
            {(() => {
              const allEvents = allMatches
                .flatMap((m) => (m.integrityEvents || []).map((ev) => ({ ...ev, roundName: m.roundName })))
                .sort((a, b) => b.timestamp - a.timestamp)
                .slice(0, 30);
              if (!allEvents.length) {
                return (
                  <div className="flex items-center gap-2 text-xs text-emerald-400">
                    <ShieldCheck className="h-4 w-4" />
                    Clean tournament — zero Fair Play violations logged.
                  </div>
                );
              }
              return (
                <div className="space-y-1.5">
                  {allEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs ${
                        ev.severity === 'critical'
                          ? 'bg-red-500/15 text-red-200'
                          : ev.severity === 'warn'
                          ? 'bg-amber-500/15 text-amber-200'
                          : 'bg-white/5 text-slate-300'
                      }`}
                    >
                      <span>
                        <strong>{playerMap.get(ev.playerId)?.name || 'Player'}</strong> ({ev.roundName}): {ev.message}
                      </span>
                      <span className="font-mono-tabular text-[10px] opacity-75">
                        {new Date(ev.timestamp).toLocaleTimeString()} • ply {ev.ply}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* 3. MATCHES & TIME CONTROLS */}
      {subTab === 'matches' && (() => {
        const existingLegs = Array.from(
          new Set(
            allMatches
              .filter((m) => m.stage === 'league' || !m.stage)
              .map((m) => m.leg || 1)
          )
        ).sort((a, b) => a - b);

        const effectiveMatchFilter =
          (matchFilter === 'leg1' && !existingLegs.includes(1)) ||
          (matchFilter === 'leg2' && !existingLegs.includes(2)) ||
          (matchFilter === 'leg3' && !existingLegs.includes(3))
            ? 'all'
            : matchFilter;

        const filteredMatches = allMatches.filter((m) => {
          if (effectiveMatchFilter === 'active') return m.status !== 'finished';
          if (effectiveMatchFilter === 'finished') return m.status === 'finished';
          if (effectiveMatchFilter === 'playoffs') return m.stage === 'playoffs';
          if (effectiveMatchFilter === 'leg1') return (m.stage === 'league' || !m.stage) && (m.leg === 1 || !m.leg);
          if (effectiveMatchFilter === 'leg2') return (m.stage === 'league' || !m.stage) && m.leg === 2;
          if (effectiveMatchFilter === 'leg3') return (m.stage === 'league' || !m.stage) && m.leg === 3;
          return true;
        });

        const PRESETS: Array<{
          label: string;
          min: number;
          inc: number;
          isDefault?: boolean;
          displayLabel?: string;
        }> = [
          { label: '1+0', min: 1, inc: 0 },
          { label: '2+1', min: 2, inc: 1 },
          { label: '3+0', min: 3, inc: 0 },
          { label: '3+2', min: 3, inc: 2 },
          { label: '5+0', min: 5, inc: 0 },
          { label: '5+3', min: 5, inc: 3 },
          { label: '8+0', min: 8, inc: 0 },
          { label: '10+0', min: 10, inc: 0 },
          { label: '10+2', min: 10, inc: 2 },
          { label: '10+3', min: 10, inc: 3, isDefault: true },
          { label: '10+5', min: 10, inc: 5 },
          { label: '15+10', min: 15, inc: 10, displayLabel: '15+10 Final' },
        ];

        const parallelRoundGroups = Array.from(
          allMatches
            .filter((m) => (m.status === 'pending' || m.status === 'waiting') && m.whiteId && m.blackId)
            .reduce((map, m) => {
              const entry = map.get(m.round) || {
                round: m.round,
                leg: m.stage === 'playoffs' ? undefined : m.leg || 1,
                total: 0,
                ready: 0,
              };
              entry.total += 1;
              if (m.whiteReady && m.blackReady) entry.ready += 1;
              map.set(m.round, entry);
              return map;
            }, new Map<number, { round: number; leg?: number; total: number; ready: number }>())
            .values()
        ).sort((a, b) => a.round - b.round);

        const filterButtons: Array<{ id: typeof matchFilter; label: string }> = [
          { id: 'all', label: `All (${allMatches.length})` },
          { id: 'active', label: `Pending / Live (${allMatches.filter((m) => m.status !== 'finished').length})` },
          { id: 'finished', label: `Finished (${allMatches.filter((m) => m.status === 'finished').length})` },
          ...existingLegs
            .filter((l): l is 1 | 2 | 3 => l === 1 || l === 2 || l === 3)
            .map((l) => ({
              id: (`leg${l}` as 'leg1' | 'leg2' | 'leg3'),
              label: `Leg ${l} (${allMatches.filter((m) => (m.stage === 'league' || !m.stage) && (m.leg || 1) === l).length})`,
            })),
          { id: 'playoffs', label: `Playoffs (${allMatches.filter((m) => m.stage === 'playoffs').length})` },
        ];

        return (
        <div className="space-y-3">
          <div className="space-y-2.5 rounded-2xl border border-white/8 bg-[#181d27] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-300">
                <strong className="text-white">Official Clocks:</strong>{' '}
                <strong className="text-emerald-300">Rapid 10+3</strong> (League / SF / 3rd / Final G3–5) •{' '}
                <strong className="text-[#fcd34d]">Rapid 15+10</strong> (Final G1–2).
              </div>
              <div className="flex flex-wrap gap-1.5">
                {allMatches.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await runAction(
                        { type: 'APPLY_OFFICIAL_FORMAT_CLOCKS' },
                        'Applied official clocks (10+3 • Final G1–2: 15+10)!'
                      );
                      if (ok) setClockDrafts({});
                    }}
                    className="btn-chess-primary px-3 py-1.5 text-[11px]"
                    title="Set League/SF/3rd/Final G3–5 to Rapid 10+3 and Final G1–2 to Rapid 15+10"
                  >
                    Apply Official Clocks (10+3 • Final G1–2: 15+10)
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await runAction(
                      { type: 'AUTO_APPLY_TIME_ODDS' },
                      'Applied optional Elo-based Time Odds to pending matches!'
                    );
                    if (ok) setClockDrafts({});
                  }}
                  className="btn-chess-secondary px-3 py-1.5 text-[11px]"
                  title="Optional: auto-assign asymmetric Elo time odds"
                >
                  Auto-Apply Elo Odds (Optional)
                </button>
              </div>
            </div>

            {/* Global Mobile / Proctor Policy & Takebacks Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#131720] px-3 py-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  All Matches Mode:
                </span>
                {([
                  { id: 'strict' as const, label: 'Strict (PC: Screen + Cam)' },
                  { id: 'screen-only' as const, label: 'Screen Only (PC)' },
                  { id: 'honor' as const, label: 'Honor Mode (Mobile OK)' },
                ]).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      runAction(
                        { type: 'SET_ALL_PROCTOR_POLICY', policy: opt.id, includeLive: true },
                        opt.id === 'honor'
                          ? 'All non-finished matches switched to Honor Mode — mobile phones can check in & play!'
                          : `All non-finished matches set to ${opt.label}`
                      )
                    }
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                      tournament.proctorPolicy === opt.id
                        ? opt.id === 'honor'
                          ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                          : 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : 'border-white/10 bg-[#181d27] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  runAction(
                    { type: 'UPDATE_META', allowTakebacks: !tournament.allowTakebacks },
                    !tournament.allowTakebacks
                      ? 'Opponent-approved Takebacks ENABLED for all live matches!'
                      : 'Takebacks disabled.'
                  )
                }
                className={`cursor-pointer rounded-lg border px-3 py-1 text-[11px] font-bold transition ${
                  tournament.allowTakebacks
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                    : 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                }`}
                title="Allow players to request opponent-approved takebacks during live matches"
              >
                Takebacks: {tournament.allowTakebacks ? 'ON' : 'OFF (Click to Enable)'}
              </button>
            </div>

            {/* En Croissant / Stockfish PGN Export Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-500/25 bg-teal-500/5 px-3 py-2 text-[11px]">
              <div className="text-slate-300">
                <strong className="text-teal-300">Export PGNs (En Croissant / Stockfish):</strong>{' '}
                {pgnExport.gameCount > 0
                  ? `${pgnExport.gameCount} played game${pgnExport.gameCount === 1 ? '' : 's'} ready for local Stockfish analysis.`
                  : 'No games with moves yet.'}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={pgnExport.gameCount === 0}
                  onClick={() =>
                    copyPgnText(
                      '__all__',
                      pgnExport.text,
                      `Copied all ${pgnExport.gameCount} PGN${pgnExport.gameCount === 1 ? '' : 's'} to clipboard — paste into En Croissant!`
                    )
                  }
                  className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] disabled:opacity-45"
                >
                  {copiedPgnKey === '__all__' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedPgnKey === '__all__' ? 'Copied!' : `Copy All PGNs (${pgnExport.gameCount})`}
                </button>
                <button
                  type="button"
                  disabled={pgnExport.gameCount === 0}
                  onClick={() => {
                    downloadTextFile(
                      `${(tournament.code || 'NYCA27').replace(/[^a-zA-Z0-9_-]/g, '_')}_All_Games.pgn`,
                      pgnExport.text
                    );
                    flash(`Downloaded ${pgnExport.gameCount} game(s) as .pgn — open it in En Croissant!`, 'ok');
                  }}
                  className="btn-chess-primary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .pgn (All)
                </button>
                <button
                  type="button"
                  disabled={pgnExport.gameCount === 0}
                  onClick={() => setShowPgnExportModal(true)}
                  className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] disabled:opacity-45"
                >
                  View / Copy PGNs
                </button>
              </div>
            </div>
            {parallelRoundGroups.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2">
                <span className="mr-1 inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                  <Play className="h-3 w-3" /> Start Parallel Round:
                </span>
                {parallelRoundGroups.map((grp) => (
                  <button
                    key={grp.round}
                    type="button"
                    onClick={() =>
                      runAction(
                        {
                          type: 'START_ROUND_PARALLEL',
                          round: grp.round,
                          ...(grp.leg ? { leg: grp.leg } : {}),
                        },
                        `Started Round ${grp.round} (${grp.total} board${grp.total === 1 ? '' : 's'})!`
                      )
                    }
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                      grp.ready > 0
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.45)] hover:bg-emerald-500/30'
                        : 'border-white/15 bg-[#131720] text-slate-200 hover:border-emerald-400/50 hover:text-white'
                    }`}
                  >
                    Start Round {grp.round} ({grp.total} {grp.total === 1 ? 'board' : 'boards'})
                    {grp.ready > 0 && (
                      <span className="ml-1 font-mono-tabular text-[10px] text-emerald-300">
                        • {grp.ready} ready
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {allMatches.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {filterButtons.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMatchFilter(f.id)}
                    className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                      effectiveMatchFilter === f.id
                        ? 'bg-emerald-500 text-white'
                        : 'bg-[#131720] text-slate-400 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {allMatches.length === 0 ? (
            <div className="surface-card p-10 text-center text-xs text-slate-400">
              No matches scheduled yet. Build the {rrLegs}× Round-Robin League inside <strong>Roster &amp; Sync</strong>.
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="surface-card p-8 text-center text-xs text-slate-400">
              No matches in this filter yet.
            </div>
          ) : (
            filteredMatches.map((m) => {
              const w = m.whiteId ? playerMap.get(m.whiteId) : null;
              const b = m.blackId ? playerMap.get(m.blackId) : null;
              const series = m.stage === 'playoffs' && m.seriesId && (m.seriesBestOf || 1) > 1
                ? computePlayoffSeriesSummary(tournament.matches, m.seriesId)
                : null;
              const isClinchedUnused = Boolean(series?.clinched && m.status === 'pending' && (m.moves || []).length === 0);
              const draft = clockDrafts[m.id] || {
                wMin: String(Number(((m.whiteBaseMs || 600_000) / 60_000).toFixed(2))),
                wInc: String(Math.round((m.whiteIncrementMs ?? 3000) / 1000)),
                bMin: String(Number(((m.blackBaseMs || 600_000) / 60_000).toFixed(2))),
                bInc: String(Math.round((m.blackIncrementMs ?? 3000) / 1000)),
              };

              return (
                <div key={m.id} className={`surface-card p-4 ${isClinchedUnused ? 'opacity-70' : ''}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-white">
                        <span>{m.roundName}</span>
                        <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] uppercase text-emerald-300">
                          {m.status}
                        </span>
                        {(m.status === 'waiting' || m.status === 'pending') && m.whiteReady && m.blackReady && (
                          <span className="rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-extrabold uppercase text-slate-950 shadow-[0_0_10px_rgba(16,185,129,0.55)]">
                            Both Ready
                          </span>
                        )}
                        {isClinchedUnused && (
                          <span className="rounded border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                            Series Clinched
                          </span>
                        )}
                        <span className="font-mono-tabular text-xs text-[#fcd34d]">
                          {getMatchClockLabel(m)}
                        </span>
                        {m.resultText && <span className="font-mono-tabular text-xs text-emerald-300">• {m.resultText}</span>}
                      </div>
                      <div className="mt-1 text-xs text-slate-300">
                        White: <strong className="text-white">{w?.name || 'TBD'}</strong> ({w?.elo ?? '-'}) vs Black:{' '}
                        <strong className="text-white">{b?.name || 'TBD'}</strong> ({b?.elo ?? '-'})
                      </div>
                    </div>

                    <select
                      value={m.proctorPolicy}
                      onChange={(e) =>
                        runAction(
                          { type: 'CONFIGURE_MATCH', matchId: m.id, proctorPolicy: e.target.value as ProctorPolicy },
                          'Proctor policy updated'
                        )
                      }
                      className="rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="strict">Strict (Entire Screen + Cam)</option>
                      <option value="screen-only">Entire Screen Only</option>
                      <option value="honor">Honor System</option>
                    </select>
                  </div>

                  {/* Player-Agreed Time Control Presets + Custom W/B Clock Editor */}
                  {m.status !== 'live' && m.status !== 'finished' && w && b && (
                    <div className="mt-3 space-y-2 rounded-xl bg-[#131720] p-2.5 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-[10px] font-bold uppercase text-slate-400">Quick Preset:</span>
                        {PRESETS.map((pr) => (
                          <button
                            key={pr.label}
                            type="button"
                            onClick={() => {
                              setClockDrafts((d) => ({
                                ...d,
                                [m.id]: {
                                  wMin: String(pr.min),
                                  wInc: String(pr.inc),
                                  bMin: String(pr.min),
                                  bInc: String(pr.inc),
                                },
                              }));
                              runAction(
                                {
                                  type: 'CONFIGURE_MATCH',
                                  matchId: m.id,
                                  whiteBaseMs: pr.min * 60_000,
                                  whiteIncrementMs: pr.inc * 1000,
                                  blackBaseMs: pr.min * 60_000,
                                  blackIncrementMs: pr.inc * 1000,
                                  isArmageddon: false,
                                },
                                `Set time control to ${pr.label}`
                              );
                            }}
                            title={pr.isDefault ? 'Official default time control: Rapid 10+3' : pr.displayLabel ? `${pr.displayLabel} (Grand Final Games 1–2)` : `Set clock to ${pr.label}`}
                            className={`cursor-pointer rounded-md border px-2 py-0.5 font-mono-tabular text-[10px] font-bold transition ${
                              getMatchClockLabel(m) === pr.label
                                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                                : pr.isDefault
                                ? 'border-[#f5b82e]/50 bg-[#f5b82e]/10 text-[#fcd34d] hover:border-[#f5b82e]'
                                : 'border-white/10 bg-[#0e1117] text-slate-300 hover:border-white/25 hover:text-white'
                            }`}
                          >
                            {pr.isDefault ? `${pr.label} ★` : pr.displayLabel || pr.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-400">W:</span>
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          max={120}
                          value={draft.wMin}
                          onChange={(e) => setClockDrafts((d) => ({ ...d, [m.id]: { ...draft, wMin: e.target.value } }))}
                          className="font-mono-tabular w-14 rounded bg-[#0e1117] px-1.5 py-1 text-white"
                        />
                        <span className="text-slate-500">+</span>
                        <input
                          type="number"
                          min={0}
                          max={120}
                          value={draft.wInc}
                          onChange={(e) => setClockDrafts((d) => ({ ...d, [m.id]: { ...draft, wInc: e.target.value } }))}
                          className="font-mono-tabular w-12 rounded bg-[#0e1117] px-1.5 py-1 text-white"
                        />
                        <span className="mx-1 text-slate-600">|</span>
                        <span className="font-bold text-slate-400">B:</span>
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          max={120}
                          value={draft.bMin}
                          onChange={(e) => setClockDrafts((d) => ({ ...d, [m.id]: { ...draft, bMin: e.target.value } }))}
                          className="font-mono-tabular w-14 rounded bg-[#0e1117] px-1.5 py-1 text-white"
                        />
                        <span className="text-slate-500">+</span>
                        <input
                          type="number"
                          min={0}
                          max={120}
                          value={draft.bInc}
                          onChange={(e) => setClockDrafts((d) => ({ ...d, [m.id]: { ...draft, bInc: e.target.value } }))}
                          className="font-mono-tabular w-12 rounded bg-[#0e1117] px-1.5 py-1 text-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const wMin = Math.min(120, Math.max(0.5, Math.round((Number(draft.wMin) || 10) * 2) / 2));
                            const wInc = Math.min(120, Math.max(0, Math.round(Number(draft.wInc) || 0)));
                            const bMin = Math.min(120, Math.max(0.5, Math.round((Number(draft.bMin) || 10) * 2) / 2));
                            const bInc = Math.min(120, Math.max(0, Math.round(Number(draft.bInc) || 0)));
                            setClockDrafts((d) => ({
                              ...d,
                              [m.id]: {
                                wMin: String(wMin),
                                wInc: String(wInc),
                                bMin: String(bMin),
                                bInc: String(bInc),
                              },
                            }));
                            runAction(
                              {
                                type: 'CONFIGURE_MATCH',
                                matchId: m.id,
                                whiteBaseMs: Math.round(wMin * 60_000),
                                whiteIncrementMs: wInc * 1000,
                                blackBaseMs: Math.round(bMin * 60_000),
                                blackIncrementMs: bInc * 1000,
                                isArmageddon: false,
                              },
                              'Custom time control saved!'
                            );
                          }}
                          className="cursor-pointer rounded bg-emerald-500/20 px-2.5 py-1 font-bold text-emerald-300 hover:bg-emerald-500/35"
                        >
                          Apply Custom
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const sug = suggestTimeOdds(w.elo, b.elo);
                            setClockDrafts((d) => ({
                              ...d,
                              [m.id]: {
                                wMin: String(Number((sug.whiteBaseMs / 60_000).toFixed(2))),
                                wInc: String(Math.round(sug.whiteIncrementMs / 1000)),
                                bMin: String(Number((sug.blackBaseMs / 60_000).toFixed(2))),
                                bInc: String(Math.round(sug.blackIncrementMs / 1000)),
                              },
                            }));
                            runAction(
                              {
                                type: 'CONFIGURE_MATCH',
                                matchId: m.id,
                                whiteBaseMs: sug.whiteBaseMs,
                                whiteIncrementMs: sug.whiteIncrementMs,
                                blackBaseMs: sug.blackBaseMs,
                                blackIncrementMs: sug.blackIncrementMs,
                                isArmageddon: false,
                              },
                              `Elo Odds applied: ${sug.label}`
                            );
                          }}
                          className="cursor-pointer rounded bg-white/10 px-2.5 py-1 font-semibold text-slate-300 hover:bg-white/20"
                          title="Optional: apply Elo-based time odds instead"
                        >
                          Elo Odds
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
                        <span className="text-[10px] font-bold uppercase text-slate-400">Schedule Slot:</span>
                        <input
                          type="text"
                          value={scheduleDrafts[m.id] ?? m.scheduledLabel ?? ''}
                          onChange={(e) => setScheduleDrafts((d) => ({ ...d, [m.id]: e.target.value }))}
                          placeholder="e.g. Jan 1 • 7:00 PM IST"
                          maxLength={80}
                          className="min-w-[180px] flex-1 rounded bg-[#0e1117] px-2.5 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              {
                                type: 'CONFIGURE_MATCH',
                                matchId: m.id,
                                scheduledLabel: (scheduleDrafts[m.id] ?? m.scheduledLabel ?? '').trim(),
                              },
                              'Match schedule time saved & visible to all players!'
                            )
                          }
                          className="cursor-pointer rounded bg-sky-500/20 px-2.5 py-1 font-bold text-sky-200 hover:bg-sky-500/35"
                        >
                          Save Time
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {w && b && m.status === 'pending' && (
                      <button type="button" onClick={() => runAction({ type: 'OPEN_MATCH', matchId: m.id }, 'Check-in opened!')} className="btn-chess-primary px-3 py-1.5 text-xs">
                        Open Check-In
                      </button>
                    )}
                    {w && b && (m.status === 'pending' || m.status === 'waiting') && (
                      <button
                        type="button"
                        onClick={() => runAction({ type: 'START_MATCH', matchId: m.id }, 'Game live — clocks started!')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs ${
                          m.whiteReady && m.blackReady
                            ? 'btn-chess-primary ring-2 ring-emerald-300 shadow-[0_0_18px_rgba(16,185,129,0.65)]'
                            : 'btn-chess-secondary'
                        }`}
                      >
                        <Play className="h-3.5 w-3.5" /> Start Game (Start Clocks)
                      </button>
                    )}
                    {m.status === 'live' && (
                      <button type="button" onClick={() => runAction({ type: 'PAUSE_MATCH', matchId: m.id })} className="btn-chess-secondary px-3 py-1.5 text-xs">
                        Pause
                      </button>
                    )}
                    {m.status === 'paused' && (
                      <button type="button" onClick={() => runAction({ type: 'RESUME_MATCH', matchId: m.id })} className="btn-chess-primary px-3 py-1.5 text-xs">
                        Resume
                      </button>
                    )}
                    {w && b && m.status !== 'live' && m.status !== 'finished' && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await runAction({ type: 'SWAP_MATCH_COLORS', matchId: m.id });
                            if (ok) {
                              setClockDrafts((d) => {
                                const next = { ...d };
                                delete next[m.id];
                                return next;
                              });
                            }
                          }}
                          className="btn-chess-secondary px-3 py-1.5 text-xs"
                        >
                          Swap Colors
                        </button>
                        <button
                          type="button"
                          onClick={() => runAction({ type: 'HOST_OVERRIDE_RESULT', matchId: m.id, winnerId: m.whiteId, resultText: '1-0 (Host)' })}
                          className="cursor-pointer rounded-lg bg-white/8 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/15"
                        >
                          Award {w.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => runAction({ type: 'HOST_OVERRIDE_RESULT', matchId: m.id, winnerId: m.blackId, resultText: '0-1 (Host)' })}
                          className="cursor-pointer rounded-lg bg-white/8 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/15"
                        >
                          Award {b.name}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              { type: 'HOST_OVERRIDE_RESULT', matchId: m.id, winnerId: m.blackId, reason: 'forfeit', resultText: '0-1 (Forfeit)' },
                              `${w.name} forfeited — win awarded to ${b.name}`
                            )
                          }
                          className="cursor-pointer rounded-lg bg-slate-600/25 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-600/45"
                          title={`Forfeit this match for ${w.name}`}
                        >
                          {w.name} Forfeit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              { type: 'HOST_OVERRIDE_RESULT', matchId: m.id, winnerId: m.whiteId, reason: 'forfeit', resultText: '1-0 (Forfeit)' },
                              `${b.name} forfeited — win awarded to ${w.name}`
                            )
                          }
                          className="cursor-pointer rounded-lg bg-slate-600/25 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-600/45"
                          title={`Forfeit this match for ${b.name}`}
                        >
                          {b.name} Forfeit
                        </button>
                        <button
                          type="button"
                          onClick={() => runAction({ type: 'HOST_OVERRIDE_RESULT', matchId: m.id, winnerId: null, resultText: '½-½ (Host)' })}
                          className="cursor-pointer rounded-lg bg-white/8 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/15"
                        >
                          Draw
                        </button>
                      </>
                    )}
                    {(m.moves || []).length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            copyPgnText(
                              m.id,
                              buildCleanMatchPgn(m, tournament),
                              `Copied PGN for ${w?.name || 'White'} vs ${b?.name || 'Black'}!`
                            )
                          }
                          className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs"
                          title="Copy En Croissant / Stockfish-ready PGN"
                        >
                          {copiedPgnKey === m.id ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedPgnKey === m.id ? 'Copied' : 'Copy PGN'}
                        </button>
                        <button type="button" onClick={() => onReviewMatch(m.id)} className="btn-chess-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs text-teal-300">
                          <Sparkles className="h-3.5 w-3.5" /> Review
                        </button>
                      </>
                    )}
                    <button type="button" onClick={() => onOpenMatch(m.id)} className="btn-chess-secondary ml-auto px-3 py-1.5 text-xs">
                      Open Arena
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
        );
      })()}

      {/* 4. PRIZES, BRILLIANT MOVE & GLOBAL TOURNAMENT CONFIG */}
      {subTab === 'prizes' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            {/* Brilliant Move Nominations */}
            <div className="surface-card space-y-3 p-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-extrabold text-white">
                  <Sparkles className="h-4 w-4 text-teal-400" />
                  {isFree
                    ? 'Best Brilliant Move Award (Separate Honor)'
                    : `${sym}${tournament.brilliancyPrizeAmount} Best Brilliant Move Award`}
                </h3>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                    prizePool.brilliancyUnlocked
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {isFree
                    ? 'Unlocked (Free Title)'
                    : prizePool.brilliancyUnlocked
                    ? 'Unlocked'
                    : `Needs ${prizePool.brilliancyPaidNeeded} more Paid`}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {isFree
                  ? 'Open to all players. Analyze PGNs in En Croissant (local Stockfish) and mark brilliancies below, or award inside Game Review.'
                  : 'Open to BOTH Free & Paid players. Analyze PGNs in En Croissant (local Stockfish) and mark brilliancies below, or award inside Game Review.'}
              </p>

              {/* Manual Brilliant Move Awarder (for En Croissant / local Stockfish analysis) */}
              {(() => {
                const selectedMatch =
                  playedMatchesForBril.find((m) => m.id === brilMatchId) || playedMatchesForBril[0] || null;
                const wPlayer = selectedMatch?.whiteId ? playerMap.get(selectedMatch.whiteId) : undefined;
                const bPlayer = selectedMatch?.blackId ? playerMap.get(selectedMatch.blackId) : undefined;
                const effectivePlayerId =
                  selectedMatch && (brilPlayerId === selectedMatch.whiteId || brilPlayerId === selectedMatch.blackId)
                    ? brilPlayerId
                    : selectedMatch?.whiteId || selectedMatch?.blackId || '';
                const selectedColor =
                  selectedMatch && effectivePlayerId === selectedMatch.blackId ? 'b' : 'w';
                const candidateMoves = (selectedMatch?.moves || []).filter((mv) => mv.color === selectedColor);
                const selectedMove =
                  candidateMoves.find((mv) => String(mv.ply) === brilPly) || candidateMoves[0] || null;

                return (
                  <div className="space-y-2.5 rounded-xl border border-teal-500/25 bg-[#131720] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-teal-300">
                        Mark Brilliant Move (from En Croissant)
                      </span>
                      {pgnExport.gameCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowPgnExportModal(true)}
                          className="cursor-pointer text-[10px] font-bold text-slate-300 underline hover:text-white"
                        >
                          Export All PGNs ({pgnExport.gameCount})
                        </button>
                      )}
                    </div>
                    {playedMatchesForBril.length === 0 ? (
                      <div className="text-[11px] text-slate-500">
                        No played games with moves yet.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <label className="block">
                          <span className="mb-1 block text-[10px] font-bold uppercase text-slate-400">
                            Played Game
                          </span>
                          <select
                            value={selectedMatch?.id || ''}
                            onChange={(e) => {
                              const nextM = playedMatchesForBril.find((m) => m.id === e.target.value);
                              setBrilMatchId(e.target.value);
                              setBrilPlayerId(nextM?.whiteId || '');
                              setBrilPly('');
                            }}
                            className="w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-xs text-white focus:border-teal-400 focus:outline-none"
                          >
                            {playedMatchesForBril.map((m) => {
                              const wn = playerMap.get(m.whiteId || '')?.name || 'White';
                              const bn = playerMap.get(m.blackId || '')?.name || 'Black';
                              return (
                                <option key={m.id} value={m.id}>
                                  {m.roundName}: {wn} vs {bn} ({m.resultText || m.status}) — {(m.moves || []).length} ply
                                </option>
                              );
                            })}
                          </select>
                        </label>

                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="block">
                            <span className="mb-1 block text-[10px] font-bold uppercase text-slate-400">
                              Player
                            </span>
                            <select
                              value={effectivePlayerId}
                              onChange={(e) => {
                                setBrilPlayerId(e.target.value);
                                setBrilPly('');
                              }}
                              className="w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-xs text-white focus:border-teal-400 focus:outline-none"
                            >
                              {wPlayer && (
                                <option value={wPlayer.id}>White: {wPlayer.name}</option>
                              )}
                              {bPlayer && (
                                <option value={bPlayer.id}>Black: {bPlayer.name}</option>
                              )}
                            </select>
                          </label>

                          <label className="block">
                            <span className="mb-1 block text-[10px] font-bold uppercase text-slate-400">
                              Brilliant Move
                            </span>
                            <select
                              value={selectedMove ? String(selectedMove.ply) : ''}
                              onChange={(e) => setBrilPly(e.target.value)}
                              className="font-mono-tabular w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-xs text-teal-200 focus:border-teal-400 focus:outline-none"
                            >
                              {candidateMoves.map((mv) => {
                                const moveNum = Math.ceil(mv.ply / 2);
                                const label = mv.color === 'w' ? `${moveNum}. ${mv.san}` : `${moveNum}... ${mv.san}`;
                                return (
                                  <option key={mv.ply} value={String(mv.ply)}>
                                    {label} (ply {mv.ply})
                                  </option>
                                );
                              })}
                            </select>
                          </label>
                        </div>

                        <label className="block">
                          <span className="mb-1 block text-[10px] font-bold uppercase text-slate-400">
                            Note (Optional)
                          </span>
                          <input
                            type="text"
                            value={brilNote}
                            onChange={(e) => setBrilNote(e.target.value)}
                            placeholder="e.g. Stockfish (En Croissant): !! decisive sacrifice"
                            className="w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-teal-400 focus:outline-none"
                          />
                        </label>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                            <input
                              type="checkbox"
                              checked={brilNominate}
                              onChange={(e) => setBrilNominate(e.target.checked)}
                              className="h-3.5 w-3.5 accent-teal-400"
                            />
                            Nominate for Best Brilliant Move
                          </label>
                          <button
                            type="button"
                            disabled={!selectedMatch || !effectivePlayerId || !selectedMove}
                            onClick={async () => {
                              if (!selectedMatch || !effectivePlayerId || !selectedMove) return;
                              const moveNum = Math.ceil(selectedMove.ply / 2);
                              const moveLabel =
                                selectedMove.color === 'w'
                                  ? `${moveNum}. ${selectedMove.san}`
                                  : `${moveNum}... ${selectedMove.san}`;
                              const ok = await runAction(
                                {
                                  type: 'AWARD_BRILLIANT_MOVE',
                                  matchId: selectedMatch.id,
                                  playerId: effectivePlayerId,
                                  ply: selectedMove.ply,
                                  san: selectedMove.san,
                                  note: brilNote.trim() || 'En Croissant / Stockfish Verified Brilliant Move',
                                  nominateForCash: brilNominate,
                                },
                                `Awarded Brilliant Move (${moveLabel}) to ${playerMap.get(effectivePlayerId)?.name || 'player'}!`
                              );
                              if (ok) setBrilNote('');
                            }}
                            className="btn-chess-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] disabled:opacity-45"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            Award Brilliant Move
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {nominatedAwards.length === 0 ? (
                <div className="rounded-xl bg-[#131720] p-4 text-center text-xs text-slate-500">
                  No Brilliant Moves nominated yet. Open a finished game in Game Review!
                </div>
              ) : (
                <div className="space-y-2">
                  {nominatedAwards.map((aw) => {
                    const isWinner = tournament.brilliancyWinnerAwardId === aw.id;
                    return (
                      <div
                        key={aw.id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs ${
                          isWinner ? 'border-teal-400 bg-teal-500/15' : 'border-white/8 bg-[#131720]'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-white">
                            {aw.playerName} — <span className="font-mono-tabular text-teal-300">{aw.san}</span>
                          </div>
                          <div className="text-[10px] text-slate-400">{aw.note}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              {
                                type: 'SET_BRILLIANCY_WINNER',
                                awardId: isWinner ? null : aw.id,
                                playerId: isWinner ? null : aw.playerId,
                                paid: false,
                              },
                              isWinner ? 'Cleared Best Move winner' : `${aw.playerName} crowned Best Brilliant Move!`
                            )
                          }
                          className={isWinner ? 'btn-chess-primary px-3 py-1 text-[11px]' : 'btn-chess-secondary px-3 py-1 text-[11px]'}
                        >
                          {isWinner
                            ? 'Winner ✓'
                            : isFree
                            ? 'Crown Best Move Winner'
                            : `Crown ${sym}${tournament.brilliancyPrizeAmount} Winner`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Free Tournament Mode OR Live Cash Pool Summary */}
            {isFree ? (
              <div className="surface-card space-y-2.5 p-4 text-xs">
                <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  Free Tournament Status
                </div>
                <div className="font-mono-tabular space-y-1.5 rounded-xl bg-[#131720] p-3">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Entry Fee</span>
                    <span className="font-bold text-emerald-300">FREE ({sym}0)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Registration</span>
                    <span className={`font-bold ${regOpen ? 'text-emerald-300' : 'text-amber-200'}`}>
                      {regOpen ? 'OPEN' : 'CLOSED (Form Locked)'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Cash Pool</span>
                    <span>None (Title Event)</span>
                  </div>
                  <div className="flex justify-between border-t border-white/10 pt-1.5 font-bold text-white">
                    <span>Total Players</span>
                    <span>{playersList.length}</span>
                  </div>
                </div>
                {needsDbFreeCleanup && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onSaveGlobalConfig({
                        isFreeTournament: true,
                        registrationOpen: regOpen,
                        entryFeePaid: 0,
                        brilliancyPrizeAmount: 0,
                        brilliancyUnlockPaidCount: 0,
                      });
                      await runAction(
                        { type: 'CONVERT_ALL_TO_FREE' },
                        'Database roster converted to 100% Free Mode!'
                      );
                    }}
                    className="btn-chess-primary w-full py-2 text-xs"
                  >
                    Convert DB Roster to Free ({rawPaidCount} old Paid)
                  </button>
                )}
              </div>
            ) : (
              <div className="surface-card space-y-2.5 p-4 text-xs">
                <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                  <Coins className="h-4 w-4 text-[#f5b82e]" />
                  Cash Roll-Down Summary
                </div>
                <div className="font-mono-tabular space-y-1.5 rounded-xl bg-[#131720] p-3">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Total Cash Pool ({prizePool.totalPaidCount} × {sym}{prizePool.entryFee})</span>
                    <span className="font-bold text-[#fcd34d]">{sym}{prizePool.totalPool}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Best Brilliant Move Reserve</span>
                    <span>{sym}{prizePool.brilliancyPrize}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Guaranteed Top 5 Paid Base</span>
                    <span>{sym}{prizePool.guaranteedTop5Total}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">6th+ Paid 50% Refunds</span>
                    <span>{sym}{prizePool.refund6PlusTotal}</span>
                  </div>
                  <div className="flex justify-between border-t border-white/10 pt-1.5 font-bold text-emerald-300">
                    <span>Surplus Split (1st 50% / 2nd 30% / 3rd 20%)</span>
                    <span>{sym}{prizePool.profitSurplus}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Central Config Editor */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const hostEmails = cfgHostEmails
                .split(/[,;\s]+/)
                .map(normalizeEmail)
                .filter(Boolean);
              const parsedFee = cfgIsFree ? 0 : Math.max(0, Number(cfgFee) || 0);
              const patch = {
                name: cfgName.trim(),
                datesLabel: cfgDates.trim(),
                startIso: cfgStart.trim(),
                endIso: cfgEnd.trim(),
                googleFormUrl: cfgFormUrl.trim(),
                appsScriptUrl: (appsScriptDraft.trim() || tournament.appsScriptUrl || defaultAppsScriptUrl).trim(),
                hostEmails,
                isFreeTournament: cfgIsFree,
                registrationOpen: cfgRegOpen,
                entryFeePaid: parsedFee,
                roundRobinLegs: cfgLegs,
                ...(cfgIsFree ? { brilliancyPrizeAmount: 0, brilliancyUnlockPaidCount: 0 } : {}),
              };
              await onSaveGlobalConfig(patch);
              const ok = await runAction({ type: 'UPDATE_META', ...patch }, 'Tournament config saved & synced!');
              const needsFreeConversion =
                cfgIsFree &&
                (!tournament.isFreeTournament ||
                  tournament.players.some((p) => p.entryTier !== 'FREE' || Boolean(p.paymentRef)));
              if (ok && needsFreeConversion) {
                await runAction(
                  { type: 'CONVERT_ALL_TO_FREE' },
                  'Tournament config saved & roster converted to Free!'
                );
              }
              if (ok) cfgDirtyRef.current = false;
            }}
            className="surface-card space-y-3 p-4"
          >
            <div className="flex items-center gap-2 text-sm font-extrabold text-white">
              <Settings className="h-4 w-4 text-emerald-400" />
              Tournament Config (Firestore + RTDB)
            </div>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">Tournament Name</label>
                <input value={cfgName} onChange={(e) => { cfgDirtyRef.current = true; setCfgName(e.target.value); }} className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-white" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">Dates Label</label>
                  <input value={cfgDates} onChange={(e) => { cfgDirtyRef.current = true; setCfgDates(e.target.value); }} className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-white" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">
                    {cfgIsFree ? `Entry Fee (Free Mode = ${sym}0)` : `Paid Entry Fee (${sym})`}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={cfgIsFree}
                    value={cfgIsFree ? '0' : cfgFee}
                    onChange={(e) => { cfgDirtyRef.current = true; setCfgFee(e.target.value); }}
                    className="font-mono-tabular w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-white disabled:opacity-50"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">Start ISO</label>
                  <input value={cfgStart} onChange={(e) => { cfgDirtyRef.current = true; setCfgStart(e.target.value); }} className="font-mono-tabular w-full rounded-xl border border-white/12 bg-[#0e1117] px-2.5 py-2 text-[11px] text-white" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">End ISO</label>
                  <input value={cfgEnd} onChange={(e) => { cfgDirtyRef.current = true; setCfgEnd(e.target.value); }} className="font-mono-tabular w-full rounded-xl border border-white/12 bg-[#0e1117] px-2.5 py-2 text-[11px] text-white" />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">Google Form Registration URL</label>
                <input type="url" value={cfgFormUrl} onChange={(e) => { cfgDirtyRef.current = true; setCfgFormUrl(e.target.value); }} placeholder="https://forms.gle/..." className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-white" />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">Host Email Allowlist (comma-separated)</label>
                <input value={cfgHostEmails} onChange={(e) => { cfgDirtyRef.current = true; setCfgHostEmails(e.target.value); }} placeholder="organizer@gmail.com" className="font-mono-tabular w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-white" />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-400">Default League Legs</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([1, 2, 3] as const).map((legs) => (
                    <button
                      key={legs}
                      type="button"
                      onClick={() => {
                        cfgDirtyRef.current = true;
                        setCfgLegs(legs);
                      }}
                      className={`cursor-pointer rounded-xl border px-2 py-2 text-xs font-bold ${
                        cfgLegs === legs
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#0e1117] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {legs}× ({legs === 1 ? 'Single • Official' : legs === 2 ? 'Double' : 'Triple'})
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 border-t border-white/8 pt-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  cfgDirtyRef.current = true;
                  const next = !cfgIsFree;
                  setCfgIsFree(next);
                  if (next) setCfgFee('0');
                }}
                className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-bold ${
                  cfgIsFree
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                Mode: {cfgIsFree ? '100% FREE' : 'Hybrid Paid'}
              </button>
              <button
                type="button"
                onClick={() => {
                  cfgDirtyRef.current = true;
                  setCfgRegOpen((v) => !v);
                }}
                className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-bold ${
                  cfgRegOpen
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                }`}
              >
                Registration: {cfgRegOpen ? 'OPEN' : 'CLOSED'}
              </button>
              <button
                type="button"
                onClick={() => runAction({ type: 'UPDATE_META', allowTakebacks: !tournament.allowTakebacks })}
                className="btn-chess-secondary px-3 py-1.5 text-xs"
              >
                Takebacks: {tournament.allowTakebacks ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => runAction({ type: 'UPDATE_META', allowSpectatorChat: !tournament.allowSpectatorChat })}
                className="btn-chess-secondary px-3 py-1.5 text-xs"
              >
                Spectator Chat: {tournament.allowSpectatorChat ? 'ON' : 'OFF'}
              </button>
            </div>

            <button type="submit" className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm">
              <Save className="h-4 w-4" />
              Save Tournament Config
            </button>
          </form>
        </div>
      )}

      {/* Friendly Withdraw / Forfeit All Games Modal */}
      {withdrawModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="surface-card w-full max-w-md space-y-4 p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-white">
                  Withdraw {withdrawModal.playerName} (Forfeit Remaining Games)
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Use this for personal withdrawals (e.g. unable to play more games). Unlike <strong>Ban</strong>,
                  this does <strong>NOT</strong> lock their account, does <strong>NOT</strong> mark them as a cheater,
                  and keeps all other pairings &amp; completed games intact.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWithdrawModal(null)}
                className="cursor-pointer rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-[11px] leading-relaxed text-emerald-100">
              • All <strong>pending / waiting / paused / live</strong> games of{' '}
              <strong>{withdrawModal.playerName}</strong> become forfeits (opponents receive <strong>1.0 pt</strong>).
              <br />• They keep any Brilliant Move honors and can still sign in to watch games, play bots &amp; play friends.
              <br />• You can click <strong>Reinstate</strong> later to reopen unplayed forfeited games if they return!
            </div>

            <div className="space-y-2 text-xs">
              <label className="block text-[10px] font-bold uppercase text-slate-400">
                Withdrawal Reason (shown as neutral note)
              </label>
              <input
                type="text"
                value={withdrawModal.reason}
                onChange={(e) =>
                  setWithdrawModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                }
                placeholder="Withdrew from tournament (personal reason)"
                className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-white"
              />
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={withdrawModal.forfeitFinished}
                  onChange={(e) =>
                    setWithdrawModal((prev) =>
                      prev ? { ...prev, forfeitFinished: e.target.checked } : null
                    )
                  }
                  className="rounded border-white/20"
                />
                <span>Also forfeit already-completed games (leave unchecked to preserve played results)</span>
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWithdrawModal(null)}
                className="btn-chess-secondary px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = withdrawModal;
                  setWithdrawModal(null);
                  await runAction(
                    {
                      type: 'WITHDRAW_PLAYER',
                      playerId: target.playerId,
                      reason: target.reason,
                      forfeitFinished: target.forfeitFinished,
                    },
                    `${target.playerName} withdrawn — remaining games forfeited without affecting other pairings.`
                  );
                }}
                className="btn-chess-primary px-4 py-2 text-xs"
              >
                Withdraw &amp; Forfeit Games
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reinstate Player Modal (with optional reopen of unplayed forfeits!) */}
      {reinstateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="surface-card w-full max-w-md space-y-4 p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-white">
                  Reinstate {reinstateModal.playerName}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Restores <strong>{reinstateModal.playerName}</strong> to active status and makes them eligible for standings &amp; matches again.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReinstateModal(null)}
                className="cursor-pointer rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {reinstateModal.forfeitedUnplayedCount > 0 && (
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-white/10 bg-[#131720] p-3 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={reinstateModal.revertForfeits}
                  onChange={(e) =>
                    setReinstateModal((prev) =>
                      prev ? { ...prev, revertForfeits: e.target.checked } : null
                    )
                  }
                  className="mt-0.5 rounded border-white/20"
                />
                <span>
                  Also reopen <strong>{reinstateModal.forfeitedUnplayedCount}</strong> unplayed forfeited{' '}
                  {reinstateModal.forfeitedUnplayedCount === 1 ? 'match' : 'matches'} back to Pending so they can be played.
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReinstateModal(null)}
                className="btn-chess-secondary px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = reinstateModal;
                  setReinstateModal(null);
                  await runAction(
                    {
                      type: 'REINSTATE_PLAYER',
                      playerId: target.playerId,
                      reason: target.wasWithdrawn
                        ? 'Rejoined tournament (reinstated by Host)'
                        : 'Reinstated by Host',
                      revertForfeits: target.revertForfeits,
                    },
                    target.revertForfeits && target.forfeitedUnplayedCount > 0
                      ? `${target.playerName} reinstated & ${target.forfeitedUnplayedCount} forfeited match(es) reopened!`
                      : `${target.playerName} reinstated!`
                  );
                }}
                className="btn-chess-primary px-4 py-2 text-xs"
              >
                Confirm Reinstate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* En Croissant / Stockfish PGN Export Modal */}
      {showPgnExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-teal-500/35 bg-[#181d27] shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  Export All Game PGNs ({pgnExport.gameCount}) — En Croissant / Stockfish
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  In En Croissant: download the <strong className="text-teal-300">.pgn</strong> file and import it as a database/file, or copy &amp; paste any game straight into an analysis board.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPgnExportModal(false)}
                className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs"
              >
                <X className="h-4 w-4" /> Close
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#131720] px-5 py-2.5">
              <span className="text-[11px] text-slate-400">
                Standard PGN headers included: Event, Site, Date, Round, White, Black, Elo, TimeControl, ECO, Opening, Termination, Result.
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={pgnExport.gameCount === 0}
                  onClick={() =>
                    copyPgnText(
                      '__modal_all__',
                      pgnExport.text,
                      `Copied all ${pgnExport.gameCount} games to clipboard!`
                    )
                  }
                  className="btn-chess-secondary inline-flex items-center gap-1 px-3 py-1.5 text-[11px]"
                >
                  {copiedPgnKey === '__modal_all__' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedPgnKey === '__modal_all__' ? 'Copied All!' : 'Copy All'}
                </button>
                <button
                  type="button"
                  disabled={pgnExport.gameCount === 0}
                  onClick={() =>
                    downloadTextFile(
                      `${(tournament.code || 'NYCA27').replace(/[^a-zA-Z0-9_-]/g, '_')}_All_Games.pgn`,
                      pgnExport.text
                    )
                  }
                  className="btn-chess-primary inline-flex items-center gap-1 px-3 py-1.5 text-[11px]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download All .pgn
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div>
                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  All Games Combined (Click inside to select all)
                </div>
                <textarea
                  readOnly
                  value={pgnExport.text}
                  onFocus={(e) => e.currentTarget.select()}
                  rows={8}
                  className="font-mono-tabular w-full rounded-xl border border-white/10 bg-[#0e1117] p-3 text-[11px] leading-relaxed text-slate-200 focus:border-teal-400 focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Individual Games ({pgnExport.gameCount})
                </div>
                {pgnExport.games.map((g) => (
                  <div
                    key={g.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#131720] px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white">
                        {g.label}
                        {g.isArchived && (
                          <span className="ml-1.5 rounded bg-slate-600/35 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-300">
                            Prev Game
                          </span>
                        )}
                      </div>
                      <div className="font-mono-tabular text-[11px] text-slate-400">
                        Result: <strong className="text-emerald-300">{g.resultText}</strong> • {g.moveCount} ply ({Math.ceil(g.moveCount / 2)} moves)
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyPgnText(g.id, g.pgn, `Copied PGN: ${g.whiteName} vs ${g.blackName}`)}
                        className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                      >
                        {copiedPgnKey === g.id ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedPgnKey === g.id ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadTextFile(g.filename, g.pgn)}
                        className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                      >
                        <Download className="h-3 w-3" /> .pgn
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Host Video Modal */}
      {expandedFeed && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/95 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-base font-extrabold text-white">
              <Camera className="h-5 w-5 text-emerald-400" />
              {expandedFeed.playerName} — Live Screen &amp; Webcam
            </div>
            <button type="button" onClick={() => setExpandedFeed(null)} className="btn-chess-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs">
              <X className="h-4 w-4" /> Close
            </button>
          </div>
          <div className="relative flex-1 overflow-hidden rounded-xl border border-white/15 bg-black">
            <StreamVideo
              stream={remoteStreams[`${expandedFeed.matchId}:${expandedFeed.playerId}`]?.screen || null}
              className="h-full w-full object-contain"
            />
            {remoteStreams[`${expandedFeed.matchId}:${expandedFeed.playerId}`]?.camera && (
              <div className="absolute bottom-4 right-4 w-56 overflow-hidden rounded-xl border-2 border-emerald-400 shadow-2xl">
                <StreamVideo
                  stream={remoteStreams[`${expandedFeed.matchId}:${expandedFeed.playerId}`]?.camera || null}
                  className="aspect-video w-full object-cover"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
