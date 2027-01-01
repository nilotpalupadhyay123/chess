import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Calendar,
  Cloud,
  Crown,
  Home,
  Lock,
  LogIn,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  UserCircle,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ActionActor, TournamentAction } from './chess/actions';
import { createEmptyTournament, uid } from './chess/bracket';
import { getPlayerActiveMatch } from './chess/scoring';
import {
  emailToDocKey,
  getEffectiveTournamentConfig,
  isHostEmail,
  normalizeEmail,
  saveRuntimeConfigOverrides,
} from './config/tournamentConfig';
import { initializeTransport, TournamentTransport } from './net/transport';
import { signOutUser, subscribeAuthState } from './services/authService';
import {
  deleteBrilliancyFromFirestore,
  findUserBanRecord,
  persistBanToFirestore,
  persistBrilliancyToFirestore,
  pruneOrphanedFirestoreRoster,
  removeBanFromFirestore,
  removePlayerFromFirestoreRoster,
  saveFirestoreConfig,
  subscribeFirestoreBans,
  subscribeFirestoreConfig,
  subscribeFirestoreRoster,
  syncRosterToFirestore,
} from './services/firestoreService';
import {
  fetchPlayersFromAppsScript,
  mergeTournamentWithExternalPlayers,
} from './services/sheetSyncService';
import {
  buildFriendlyDirectory,
  subscribeFriendlyGames,
} from './services/friendlyService';
import {
  AuthenticatedUser,
  BanRecord,
  BoardThemeId,
  ChatMessage,
  FriendlyGame,
  Player,
  ProctorSnapshotFrame,
  ReactionBurst,
  ResolvedIdentity,
  SheetPlayerRow,
  Tournament,
  TournamentRuntimeConfig,
  WebRTCSignal,
} from './types/tournament';
import { AuthModal } from './components/AuthModal';
import { BannedScreen } from './components/BannedScreen';
import { BotsArena } from './components/BotsArena';
import { CloudSetupModal } from './components/CloudSetupModal';
import { FriendlyArena } from './components/FriendlyArena';
import { GameReviewView } from './components/GameReviewView';
import { HostPanel } from './components/HostPanel';
import { HubView } from './components/HubView';
import { MatchArena } from './components/MatchArena';
import { ProfileView } from './components/ProfileView';
import { StandingsView } from './components/StandingsView';

const LS_THEME = 'nyca27_board_theme_v1';

type AppTab = 'hub' | 'schedule' | 'standings' | 'match' | 'friendly' | 'bots' | 'review' | 'host' | 'profile';

export function App() {
  const [transport, setTransport] = useState<TournamentTransport | null>(null);
  const [connected, setConnected] = useState(true);
  const [authUser, setAuthUser] = useState<AuthenticatedUser | null>(null);
  const [remoteConfig, setRemoteConfig] = useState<Partial<TournamentRuntimeConfig> | null>(null);
  const [firestoreBans, setFirestoreBans] = useState<Record<string, BanRecord>>({});
  const [firestoreRoster, setFirestoreRoster] = useState<Player[]>([]);
  const [liveSheetRows, setLiveSheetRows] = useState<SheetPlayerRow[]>([]);
  const [sheetSyncing, setSheetSyncing] = useState(false);
  const [sheetLastSyncedAt, setSheetLastSyncedAt] = useState<number | null>(null);
  const [sheetSyncError, setSheetSyncError] = useState<string | null>(null);

  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [tournamentLoaded, setTournamentLoaded] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [initialRoomCode] = useState<string | null>(() => {
    try {
      const code = new URLSearchParams(window.location.search).get('room');
      return code ? code.trim().toUpperCase() : null;
    } catch {
      return null;
    }
  });
  const [tab, setTab] = useState<AppTab>(() => (initialRoomCode ? 'friendly' : 'hub'));
  const [standingsSubTab, setStandingsSubTab] = useState<'table' | 'league' | 'playoffs'>('table');
  const [standingsSignal, setStandingsSignal] = useState(0);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [reviewMatchId, setReviewMatchId] = useState<string | null>(null);
  const [reviewPgn, setReviewPgn] = useState<{ pgn: string; white: string; black: string } | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showCloudModal, setShowCloudModal] = useState(false);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const syncWarningTimerRef = useRef<number | null>(null);

  const flashSyncWarning = (msg: string) => {
    setSyncWarning(msg);
    if (syncWarningTimerRef.current !== null) window.clearTimeout(syncWarningTimerRef.current);
    syncWarningTimerRef.current = window.setTimeout(() => {
      syncWarningTimerRef.current = null;
      setSyncWarning(null);
    }, 6000);
  };

  useEffect(() => {
    return () => {
      if (syncWarningTimerRef.current !== null) window.clearTimeout(syncWarningTimerRef.current);
    };
  }, []);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [reactions, setReactions] = useState<ReactionBurst[]>([]);
  const [incomingSignals, setIncomingSignals] = useState<WebRTCSignal[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, ProctorSnapshotFrame>>({});
  const [friendlyGames, setFriendlyGames] = useState<FriendlyGame[]>([]);

  const [themeId, setThemeId] = useState<BoardThemeId>(() => {
    try {
      return (localStorage.getItem(LS_THEME) as BoardThemeId) || 'green';
    } catch {
      return 'green';
    }
  });

  const hostClientIdRef = useRef(uid('h'));
  const initAttemptedRef = useRef(false);
  const sheetFetchInFlightRef = useRef(false);
  const autoSyncAttemptKeyRef = useRef('');
  const rosterPruneAttemptKeyRef = useRef('');
  const tournamentCodeRef = useRef('');
  const effectiveConfigRef = useRef<TournamentRuntimeConfig | null>(null);

  const effectiveConfig = useMemo(
    () => getEffectiveTournamentConfig(remoteConfig),
    [remoteConfig]
  );
  effectiveConfigRef.current = effectiveConfig;

  // Resolve the active Apps Script URL across Firestore config, local overrides, RTDB tournament, and defaults
  const activeAppsScriptUrl = useMemo(
    () => (effectiveConfig.appsScriptUrl || tournament?.appsScriptUrl || '').trim(),
    [effectiveConfig.appsScriptUrl, tournament?.appsScriptUrl]
  );

  // Boot transport, Auth listener, and Firestore config/roster listeners
  useEffect(() => {
    let active = true;
    initializeTransport().then((tr) => {
      if (active) setTransport(tr);
    });
    const unsubAuth = subscribeAuthState((u) => {
      if (active) setAuthUser(u);
    });
    const unsubCfg = subscribeFirestoreConfig((cfg) => {
      if (active) setRemoteConfig(cfg);
    });
    const unsubRoster = subscribeFirestoreRoster((players) => {
      if (active) setFirestoreRoster(players);
    });
    return () => {
      active = false;
      unsubAuth();
      unsubCfg();
      unsubRoster();
    };
  }, []);

  // Role-aware Firestore bans listener: Hosts read collection; non-hosts read only their own doc + UID doc
  const authIsHostForRules = Boolean(authUser && isHostEmail(authUser.email, effectiveConfig));
  useEffect(() => {
    if (!authUser) {
      setFirestoreBans({});
      return;
    }
    return subscribeFirestoreBans(
      (bans) => setFirestoreBans(bans),
      { email: authUser.email, uid: authUser.uid, isHost: authIsHostForRules }
    );
  }, [authUser, authIsHostForRules]);

  // Automatically fetch live Google Sheet registrations for ALL visitors (on load, focus, & every 30s)
  const refreshLiveSheet = useCallback(
    async (opts?: { forceRetryAutoPersist?: boolean }) => {
      if (!activeAppsScriptUrl || sheetFetchInFlightRef.current) return;
      sheetFetchInFlightRef.current = true;
      setSheetSyncing(true);
      if (opts?.forceRetryAutoPersist) {
        autoSyncAttemptKeyRef.current = '';
      }
      try {
        const res = await fetchPlayersFromAppsScript(activeAppsScriptUrl);
        if (res.ok) {
          setLiveSheetRows(res.rows);
          setSheetLastSyncedAt(Date.now());
          setSheetSyncError(null);
        } else {
          setSheetSyncError(res.error || 'Could not reach Google Sheet.');
        }
      } finally {
        sheetFetchInFlightRef.current = false;
        setSheetSyncing(false);
      }
    },
    [activeAppsScriptUrl]
  );

  useEffect(() => {
    if (!activeAppsScriptUrl) return;
    refreshLiveSheet();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshLiveSheet();
      }
    }, 30_000);
    const onFocus = () => {
      refreshLiveSheet();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshLiveSheet();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeAppsScriptUrl, refreshLiveSheet]);

  // Local chat/reaction echoes
  useEffect(() => {
    const onEcho = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (!d || d.code !== effectiveConfig.code) return;
      if (d.kind === 'chat') {
        setChatMessages((prev) => (prev.some((m) => m.id === d.payload.id) ? prev : [...prev.slice(-80), d.payload]));
      } else if (d.kind === 'reaction') {
        setReactions((prev) => [...prev.slice(-20), d.payload]);
      }
    };
    window.addEventListener('nyca-local-echo', onEcho);
    return () => window.removeEventListener('nyca-local-echo', onEcho);
  }, [effectiveConfig.code]);

  // Subscribe to primary tournament document (NYCA27)
  useEffect(() => {
    if (!transport) return;
    const code = effectiveConfig.code;
    initAttemptedRef.current = false;
    setTournamentLoaded(false);
    setDbError(null);
    const unsub = transport.subscribeTournament(code, {
      onTournament: (t) => {
        setTournamentLoaded(true);
        setDbError(null);
        if (!t && !initAttemptedRef.current && transport.mode === 'local') {
          initAttemptedRef.current = true;
          const fresh = createEmptyTournament(effectiveConfigRef.current || effectiveConfig);
          transport.ensureTournamentExists(fresh).catch(() => {});
          setTournament(fresh);
          return;
        }
        setTournament(t);
      },
      onError: (err) => {
        setDbError(err);
      },
      onChat: (msg) => {
        setChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-80), msg]));
      },
      onReaction: (rx) => {
        setReactions((prev) => (prev.some((r) => r.id === rx.id) ? prev : [...prev.slice(-24), rx]));
      },
      onSignal: (sig) => {
        setIncomingSignals((prev) => (prev.some((s) => s.id === sig.id) ? prev : [...prev.slice(-60), sig]));
      },
      onConnectedChange: setConnected,
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport, effectiveConfig.code]);

  // Subscribe to unrated Friendly Matches (strictly separate from tournament state)
  useEffect(() => {
    if (!transport) return;
    return subscribeFriendlyGames(effectiveConfig.code, setFriendlyGames);
  }, [transport, effectiveConfig.code]);

  // Unified public view combining RTDB (authoritative for matches/edits/bans) + Firestore roster + live Google Sheet
  const effectiveTournament = useMemo(
    () =>
      mergeTournamentWithExternalPlayers({
        tournament,
        config: effectiveConfig,
        firestoreRoster,
        sheetRows: liveSheetRows,
      }),
    [tournament, effectiveConfig, firestoreRoster, liveSheetRows]
  );

  const friendlyDirectory = useMemo(
    () => buildFriendlyDirectory(effectiveTournament, effectiveConfig),
    [effectiveTournament, effectiveConfig]
  );

  // Resolve verified Role & Ban status strictly from authenticated email + UID
  // Note: Host retains FULL player capability when their email is also on the tournament roster!
  const identity: ResolvedIdentity = useMemo(() => {
    if (!authUser) {
      return { user: null, role: 'spectator', player: null, banRecord: null, isBanned: false, isSuspended: false };
    }
    const email = normalizeEmail(authUser.email);
    const banRecord = findUserBanRecord(email, authUser.uid, firestoreBans, tournament);
    const isBanned = banRecord?.status === 'banned';
    const isSuspended = !isBanned && banRecord?.status === 'suspended';
    const linkedPlayer =
      effectiveTournament?.players.find((p) => normalizeEmail(p.email) === email) || null;

    if (isHostEmail(email, effectiveConfig)) {
      return {
        user: authUser,
        role: 'host',
        player: linkedPlayer,
        banRecord: null,
        isBanned: false,
        isSuspended: false,
      };
    }

    if (linkedPlayer) {
      return {
        user: authUser,
        role: 'player',
        player: linkedPlayer,
        banRecord,
        isBanned: isBanned || linkedPlayer.disciplineStatus === 'banned',
        isSuspended: isSuspended || linkedPlayer.disciplineStatus === 'suspended',
      };
    }

    return {
      user: authUser,
      role: 'spectator',
      player: null,
      banRecord,
      isBanned,
      isSuspended,
    };
  }, [authUser, firestoreBans, tournament, effectiveTournament, effectiveConfig]);

  // Safely bootstrap tournament document in Firebase ONLY AFTER confirming it truly does not exist on the server
  useEffect(() => {
    if (!transport || transport.mode !== 'firebase' || !tournamentLoaded || tournament || !authUser) return;
    if (identity.role !== 'host') return;
    if (initAttemptedRef.current) return;
    initAttemptedRef.current = true;
    const fresh = createEmptyTournament(effectiveConfig);
    transport.ensureTournamentExists(fresh).catch(() => {
      initAttemptedRef.current = false;
    });
  }, [transport, tournamentLoaded, tournament, authUser, identity.role, effectiveConfig]);

  // Automatically bind player's Firebase UID to their persisted RTDB roster record on login
  const linkedRef = useRef<string>('');
  useEffect(() => {
    if (!transport || !tournament || !authUser || !identity.player) return;
    if (identity.isBanned) return;
    const persistedPlayer = tournament.players.find(
      (p) => normalizeEmail(p.email) === normalizeEmail(authUser.email)
    );
    if (!persistedPlayer) return;
    const linkKey = `${persistedPlayer.id}:${authUser.uid}`;
    if (persistedPlayer.uid === authUser.uid || linkedRef.current === linkKey) return;
    linkedRef.current = linkKey;
    transport.dispatchAction(
      tournament.code,
      { type: 'LINK_PLAYER_UID', playerId: persistedPlayer.id, uid: authUser.uid, email: authUser.email },
      { role: identity.role, email: authUser.email, uid: authUser.uid, playerId: persistedPlayer.id }
    ).catch(() => {});
  }, [transport, tournament, authUser, identity]);

  // Strict Engine Lockdown check: true when any active player (including a playing Host!) has a match in progress!
  const activePlayerMatch = useMemo(
    () => (identity.player ? getPlayerActiveMatch(tournament, identity.player.id) : null),
    [identity.player, tournament]
  );
  const engineLocked = Boolean(activePlayerMatch);

  // Resolve active match displayed inside Live Match tab
  const resolvedMatch = useMemo(() => {
    if (!tournament) return undefined;
    if (activeMatchId && tournament.matches[activeMatchId]) return tournament.matches[activeMatchId];
    if (activePlayerMatch) return activePlayerMatch;
    const all = Object.values(tournament.matches || {});
    return all.find((m) => m.status === 'live') || all.find((m) => m.status === 'waiting') || all[0];
  }, [tournament, activeMatchId, activePlayerMatch]);

  // Subscribe to bandwidth-safe proctor snapshots for the currently viewed match
  const tournamentCode = tournament?.code;
  const resolvedMatchId = resolvedMatch?.id;
  useEffect(() => {
    if (!transport || !tournamentCode || !resolvedMatchId || tab !== 'match') return;
    setSnapshots({});
    const unsub = transport.subscribeProctorSnapshots(tournamentCode, resolvedMatchId, (frames) => {
      setSnapshots(frames);
    });
    return () => unsub();
  }, [transport, tournamentCode, resolvedMatchId, tab]);

  const handleThemeChange = (id: BoardThemeId) => {
    setThemeId(id);
    try {
      localStorage.setItem(LS_THEME, id);
    } catch {
      // ignore
    }
  };

  const tournamentRef = useRef<Tournament | null>(tournament);
  tournamentRef.current = tournament;
  const identityRef = useRef<ResolvedIdentity>(identity);
  identityRef.current = identity;

  const dispatch = useCallback(
    async (action: TournamentAction) => {
      if (!transport) return { ok: false, error: 'Not connected.' };
      const curT = tournamentRef.current;
      const curId = identityRef.current;
      const code = curT?.code || effectiveConfigRef.current?.code || effectiveConfig.code;
      const actor: ActionActor = {
        role: curId.role,
        email: curId.user?.email,
        uid: curId.user?.uid,
        playerId: curId.player?.id,
      };
      const prePlayer =
        action.type === 'REMOVE_PLAYER' ||
        action.type === 'REINSTATE_PLAYER' ||
        action.type === 'UPDATE_PLAYER' ||
        action.type === 'CLEAR_PLAYER_FLAGS'
          ? curT?.players.find((x) => x.id === action.playerId)
          : undefined;
      const preBanStatus =
        prePlayer
          ? curT?.bans?.[emailToDocKey(prePlayer.email || prePlayer.id)]?.status
          : undefined;
      const removedEmail = action.type === 'REMOVE_PLAYER' ? prePlayer?.email : undefined;
      const prevBanUid =
        action.type === 'REINSTATE_PLAYER' && prePlayer
          ? curT?.bans?.[emailToDocKey(prePlayer.email || prePlayer.id)]?.uid
          : undefined;
      const prevAwardId =
        action.type === 'REMOVE_BRILLIANT_AWARD' || action.type === 'AWARD_BRILLIANT_MOVE'
          ? curT?.matches[action.matchId]?.brilliantAward?.id
          : undefined;
      const prevAwardsByMatch: Array<{ matchId: string; id: string; playerId: string }> =
        action.type === 'BAN_PLAYER' ||
        action.type === 'REMATCH_MATCH' ||
        action.type === 'RESET_MATCH' ||
        action.type === 'BUILD_LEAGUE_SCHEDULE' ||
        action.type === 'RESET_ALL_MATCHES'
          ? Object.values(curT?.matches || {})
              .filter((m) => Boolean(m.brilliantAward))
              .map((m) => ({
                matchId: m.id,
                id: m.brilliantAward!.id,
                playerId: m.brilliantAward!.playerId,
              }))
          : [];
      const preWarnedPlayers =
        action.type === 'CLEAR_ALL_FLAGS'
          ? (curT?.players || [])
              .filter((p) => curT?.bans?.[emailToDocKey(p.email || p.id)]?.status === 'warned')
              .map((p) => ({
                email: p.email,
                uid: curT?.bans?.[emailToDocKey(p.email || p.id)]?.uid || p.uid,
              }))
          : [];
      const res = await transport.dispatchAction(code, action, actor);

      // Mirror committed discipline/ban, withdrawal, roster, & brilliancy records to Firestore!
      const committedTournament = res.tournament || curT;
      if (res.ok && committedTournament) {
        if (action.type === 'BAN_PLAYER' || action.type === 'SUSPEND_PLAYER' || action.type === 'ISSUE_WARNING') {
          const p = committedTournament.players.find((x) => x.id === action.playerId);
          if (p) {
            const persistedBan = committedTournament.bans?.[emailToDocKey(p.email || p.id)];
            if (persistedBan) {
              const banRes = await persistBanToFirestore(persistedBan);
              if (!banRes.ok) {
                console.warn('Firestore ban mirror failed:', banRes.error);
              }
            }
          }
          if (action.type === 'BAN_PLAYER') {
            for (const prev of prevAwardsByMatch) {
              const afterAw = committedTournament.matches[prev.matchId]?.brilliantAward;
              if (!afterAw || afterAw.id !== prev.id || prev.playerId === action.playerId) {
                deleteBrilliancyFromFirestore(prev.id).catch(() => {});
                if (prev.id !== `bril_${prev.matchId}`) {
                  deleteBrilliancyFromFirestore(`bril_${prev.matchId}`).catch(() => {});
                }
              }
            }
          }
          syncRosterToFirestore(committedTournament.players).catch(() => {});
        } else if (action.type === 'WITHDRAW_PLAYER') {
          // Withdrawal intentionally does NOT write to Firestore bans/bannedUids!
          syncRosterToFirestore(committedTournament.players).catch(() => {});
        } else if (action.type === 'CLEAR_PLAYER_FLAGS') {
          const p = committedTournament.players.find((x) => x.id === action.playerId) || prePlayer;
          if (p && preBanStatus === 'warned') {
            removeBanFromFirestore(p.email, prevBanUid || p.uid).catch(() => {});
          }
          syncRosterToFirestore(committedTournament.players).catch(() => {});
        } else if (action.type === 'CLEAR_ALL_FLAGS') {
          for (const wp of preWarnedPlayers) {
            removeBanFromFirestore(wp.email, wp.uid).catch(() => {});
          }
          syncRosterToFirestore(committedTournament.players).catch(() => {});
        } else if (action.type === 'REINSTATE_PLAYER') {
          const p = committedTournament.players.find((x) => x.id === action.playerId) || prePlayer;
          if (p && prePlayer?.disciplineStatus !== 'withdrawn') {
            const rmBan = await removeBanFromFirestore(p.email, prevBanUid || p.uid);
            if (!rmBan.ok) {
              console.warn('Firestore ban delete failed:', rmBan.error);
              return {
                ...res,
                warning: `Reinstated in RTDB, but Firestore ban delete failed: ${rmBan.error || 'Permission denied'}`,
              };
            }
          }
          syncRosterToFirestore(committedTournament.players).catch(() => {});
        } else if (
          action.type === 'SYNC_SHEET_PLAYERS' ||
          action.type === 'ADD_PLAYER' ||
          action.type === 'UPDATE_PLAYER' ||
          action.type === 'TOGGLE_PLAYER_PAID' ||
          action.type === 'CONVERT_ALL_TO_FREE'
        ) {
          if (action.type === 'UPDATE_PLAYER' && prePlayer) {
            const updated = committedTournament.players.find((x) => x.id === action.playerId);
            const oldKey = emailToDocKey(prePlayer.email);
            const newKey = updated ? emailToDocKey(updated.email) : oldKey;
            if (updated && oldKey && newKey && oldKey !== newKey) {
              const rmOld = await removePlayerFromFirestoreRoster(prePlayer.email);
              if (!rmOld.ok) console.warn('Old Firestore roster doc delete failed:', rmOld.error);
              const migratedBan = committedTournament.bans?.[newKey];
              if (migratedBan) {
                await persistBanToFirestore(migratedBan).catch(() => {});
                await removeBanFromFirestore(prePlayer.email, null).catch(() => {});
              }
            }
          }
          syncRosterToFirestore(committedTournament.players).catch(() => {});
        } else if (action.type === 'REMOVE_PLAYER') {
          if (removedEmail) {
            const fsRes = await removePlayerFromFirestoreRoster(removedEmail);
            if (!fsRes.ok) {
              console.warn('Firestore roster delete failed:', fsRes.error);
              return {
                ...res,
                warning: `Removed from RTDB, but Firestore roster delete failed: ${fsRes.error || 'Permission denied'}`,
              };
            }
          }
        } else if (action.type === 'AWARD_BRILLIANT_MOVE') {
          const aw = committedTournament.matches[action.matchId]?.brilliantAward;
          if (aw) {
            persistBrilliancyToFirestore(aw).catch(() => {});
          }
          if (prevAwardId && prevAwardId !== aw?.id) {
            deleteBrilliancyFromFirestore(prevAwardId).catch(() => {});
          }
        } else if (action.type === 'REMOVE_BRILLIANT_AWARD') {
          const legacyId = `bril_${action.matchId}`;
          if (prevAwardId) {
            deleteBrilliancyFromFirestore(prevAwardId).catch(() => {});
          }
          if (prevAwardId !== legacyId) {
            deleteBrilliancyFromFirestore(legacyId).catch(() => {});
          }
        } else if (
          action.type === 'REMATCH_MATCH' ||
          action.type === 'RESET_MATCH' ||
          action.type === 'BUILD_LEAGUE_SCHEDULE' ||
          action.type === 'RESET_ALL_MATCHES'
        ) {
          for (const prev of prevAwardsByMatch) {
            const afterAw = committedTournament.matches[prev.matchId]?.brilliantAward;
            if (!afterAw || afterAw.id !== prev.id) {
              deleteBrilliancyFromFirestore(prev.id).catch(() => {});
              if (prev.id !== `bril_${prev.matchId}`) {
                deleteBrilliancyFromFirestore(`bril_${prev.matchId}`).catch(() => {});
              }
            }
          }
        }
      }
      return res;
    },
    [transport, effectiveConfig.code]
  );

  tournamentCodeRef.current = tournament?.code || effectiveConfig.code;

  // When Host is signed in, automatically persist newly registered Google Sheet players ONLY while registration is open (or roster is completely empty)
  useEffect(() => {
    if (!transport || !tournamentLoaded || !tournament || identity.role !== 'host') return;
    if (liveSheetRows.length === 0) return;
    if (!effectiveConfig.registrationOpen && tournament.players.length > 0) return;

    const existingEmails = new Set(tournament.players.map((p) => normalizeEmail(p.email)));
    const removed = tournament.removedEmails || {};
    const newRows = liveSheetRows.filter((r) => {
      const em = normalizeEmail(r.email);
      if (!em || existingEmails.has(em)) return false;
      const key = em.replace(/[^a-z0-9]/g, '_');
      return !removed[key];
    });
    if (newRows.length === 0) {
      autoSyncAttemptKeyRef.current = '';
      return;
    }

    const attemptKey = `${tournament.code}:${newRows.map((r) => normalizeEmail(r.email)).sort().join(',')}`;
    if (autoSyncAttemptKeyRef.current === attemptKey) return;
    autoSyncAttemptKeyRef.current = attemptKey;

    dispatch({
      type: 'SYNC_SHEET_PLAYERS',
      rows: newRows,
      overwriteExistingTier: false,
      onlyAddNew: true,
    }).catch(() => {});
  }, [transport, tournamentLoaded, tournament, identity.role, liveSheetRows, effectiveConfig.registrationOpen, dispatch]);

  // When Host is signed in, automatically prune orphaned Firestore `roster` docs removed from RTDB & Sheets
  // SAFETY: Only run full orphan prune when Sheet fetch succeeded (prevents wiping players during Sheet outage!)
  useEffect(() => {
    if (!transport || !tournamentLoaded || !tournament || identity.role !== 'host') return;
    if (firestoreRoster.length === 0) return;

    const removed = tournament.removedEmails || {};
    const keepKeys = new Set<string>();
    for (const p of tournament.players) {
      const k = emailToDocKey(p.email || '');
      if (k && !removed[k]) keepKeys.add(k);
    }
    if (effectiveConfig.registrationOpen || tournament.players.length === 0) {
      for (const r of liveSheetRows) {
        const k = emailToDocKey(r.email);
        if (k && !removed[k]) keepKeys.add(k);
      }
    }

    const sheetHealthy = sheetLastSyncedAt !== null && !sheetSyncError;
    const orphanKeys = firestoreRoster
      .map((fp) => emailToDocKey(fp.email))
      .filter((k) => !k || Boolean(removed[k]) || (sheetHealthy && tournament.players.length > 0 && !keepKeys.has(k)));
    if (orphanKeys.length === 0) {
      rosterPruneAttemptKeyRef.current = '';
      return;
    }

    const attemptKey = `${tournament.code}:${[...keepKeys].sort().join(',')}->${orphanKeys.sort().join(',')}`;
    if (rosterPruneAttemptKeyRef.current === attemptKey) return;
    rosterPruneAttemptKeyRef.current = attemptKey;

    if (sheetHealthy && tournament.players.length > 0) {
      pruneOrphanedFirestoreRoster(keepKeys).then((res) => {
        if (res.error) console.warn('Firestore roster prune failed:', res.error);
      });
    } else {
      for (const fp of firestoreRoster) {
        const k = emailToDocKey(fp.email);
        if (k && removed[k]) {
          removePlayerFromFirestoreRoster(fp.email).then((res) => {
            if (!res.ok) console.warn('Firestore roster delete failed:', res.error);
          });
        }
      }
    }
  }, [transport, tournamentLoaded, tournament, identity.role, firestoreRoster, liveSheetRows, sheetLastSyncedAt, sheetSyncError, effectiveConfig.registrationOpen]);

  const handleSaveGlobalConfig = async (patch: Partial<TournamentRuntimeConfig>) => {
    const cleanPatch: Partial<TournamentRuntimeConfig> = {
      ...patch,
      ...(Array.isArray(patch.hostEmails)
        ? { hostEmails: Array.from(new Set(patch.hostEmails.map(normalizeEmail).filter(Boolean))) }
        : {}),
    };
    saveRuntimeConfigOverrides(cleanPatch);
    setRemoteConfig((prev) => ({ ...(prev || {}), ...cleanPatch }));
    const res = await saveFirestoreConfig(cleanPatch);
    if (!res.ok) {
      console.warn('Firestore config save failed:', res.error);
      flashSyncWarning(`Saved locally, but Firestore config sync failed: ${res.error || 'Permission denied'}`);
    }
  };

  const handleSendChat = (matchId: string, text: string) => {
    if (!transport || !tournament) return;
    const m = tournament.matches[matchId];
    const isMatchParticipant = Boolean(
      m && identity.player && (m.whiteId === identity.player.id || m.blackId === identity.player.id)
    );
    const effectiveChatRole: 'host' | 'player' | 'spectator' =
      identity.role === 'host' ? 'host' : isMatchParticipant ? 'player' : 'spectator';
    transport.sendChat(tournament.code, {
      matchId,
      senderName: identity.player?.name || identity.user?.displayName || 'Guest',
      senderEmail: identity.user?.email || '',
      senderRole: effectiveChatRole,
      text,
    });
  };

  const handleSendReaction = (matchId: string, emoji: string) => {
    if (!transport || !tournament) return;
    transport.sendReaction(tournament.code, {
      matchId,
      emoji,
      senderName: identity.player?.name || identity.user?.displayName || 'Guest',
    });
  };

  // Stable callbacks so WebRTC connections & 100ms clock timers NEVER tear down on every move/status update!
  const handleSendSignal = useCallback(
    (sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => {
      if (!transport || !tournamentCodeRef.current) return;
      transport.sendSignal(tournamentCodeRef.current, sig);
    },
    [transport]
  );

  const handlePublishSnapshot = useCallback(
    (frame: Omit<ProctorSnapshotFrame, 'updatedAt'>) => {
      if (!transport || !tournamentCodeRef.current) return;
      transport.publishProctorSnapshot(tournamentCodeRef.current, frame);
    },
    [transport]
  );

  const getServerNow = useCallback(
    () => (transport ? transport.getServerNow() : Date.now()),
    [transport]
  );

  // CRITICAL: Keep ALL hooks ABOVE any early return (fixes React Error #310 blank screen!).
  const incomingFriendlyCount = useMemo(() => {
    if (!authUser || engineLocked) return 0;
    const myEmail = normalizeEmail(authUser.email);
    return friendlyGames.filter((g) => g.status === 'pending' && g.opponentEmail === myEmail).length;
  }, [authUser, engineLocked, friendlyGames]);

  const openMatch = (matchId: string) => {
    setActiveMatchId(matchId);
    setTab('match');
  };

  const openReview = (matchId: string) => {
    if (engineLocked) {
      setTab('review');
      return;
    }
    setReviewPgn(null);
    setReviewMatchId(matchId);
    setTab('review');
  };

  const openBotReview = (pgn: string, white: string, black: string) => {
    setReviewPgn({ pgn, white, black });
    setReviewMatchId(null);
    setTab('review');
  };

  if (!transport) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#0e1117] text-slate-300">
        <div className="flex items-center gap-3 text-sm font-semibold">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
          Loading {effectiveConfig.name}...
        </div>
      </div>
    );
  }

  // IMMEDIATE FULL-SCREEN BAN LOCKOUT (blocks login, check-ins, matches, review, bots!)
  if (identity.isBanned && identity.user) {
    const fallbackBan: BanRecord = identity.banRecord || {
      id: identity.user.email,
      email: identity.user.email,
      uid: identity.user.uid,
      status: 'banned',
      reason: identity.player?.disciplineReason || 'Fair Play Violation — Disqualified by Host.',
      warningsCount: identity.player?.warningsCount || 0,
      issuedBy: 'host',
      issuedAt: identity.player?.disciplineAt || Date.now(),
      updatedAt: Date.now(),
    };
    return (
      <BannedScreen
        banRecord={fallbackBan}
        email={identity.user.email}
        tournamentName={effectiveConfig.name}
        isFreeTournament={Boolean(effectiveConfig.isFreeTournament)}
        onSignOut={() => signOutUser()}
      />
    );
  }

  // Build role-gated nav items (Host Panel COMPLETELY hidden from players & spectators!)
  const navItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    locked?: boolean;
    badge?: number;
  }> = [
    { id: 'hub', label: 'Tournament Hub', icon: Home },
    { id: 'schedule', label: 'Schedule', icon: Calendar },
    { id: 'standings', label: 'Standings', icon: Trophy },
    { id: 'match', label: 'Live Match', icon: Swords },
    { id: 'friendly', label: 'Play Friend', icon: Users, locked: engineLocked, badge: incomingFriendlyCount },
    { id: 'bots', label: 'Bots', icon: Bot, locked: engineLocked },
    { id: 'review', label: 'Game Review', icon: Sparkles, locked: engineLocked },
    ...(identity.role === 'host' ? [{ id: 'host' as const, label: 'Host Panel', icon: Shield }] : []),
    { id: 'profile', label: identity.user ? 'Profile' : 'Sign In', icon: identity.user ? UserCircle : LogIn },
  ];

  const renderEngineLocked = (featureName: string) => (
    <div className="surface-card mx-auto max-w-lg p-10 text-center">
      <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-red-500/35 bg-red-500/15 text-red-400">
        <Lock className="h-8 w-8" />
      </div>
      <h2 className="text-xl font-black text-white">{featureName} Locked During Active Match</h2>
      <p className="mt-2 text-xs leading-relaxed text-slate-300">
        To enforce Fair Play rules, all built-in Stockfish engine features (Bots &amp; Game Review) are automatically
        blocked while your tournament match (<strong className="text-white">{activePlayerMatch?.roundName}</strong>) is
        in progress.
      </p>
      <button
        type="button"
        onClick={() => activePlayerMatch && openMatch(activePlayerMatch.id)}
        className="btn-chess-primary mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm"
      >
        <Swords className="h-4 w-4" />
        Return to Live Match
      </button>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#0e1117] text-[#f8fafc] md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-[228px] md:shrink-0 md:flex-col md:border-r md:border-white/8 md:bg-[#131720] md:px-3 md:py-4">
        <button
          type="button"
          onClick={() => setTab('hub')}
          className="mb-6 flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1 text-left transition hover:bg-white/[0.04]"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#f5b82e] to-[#c98b0e] text-[#0e1117] shadow-lg">
            <Crown className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-black tracking-tight text-white">
              NY Chess <span className="text-emerald-400">2027</span>
            </div>
            <div className="font-mono-tabular text-[10px] font-bold text-[#fcd34d]">
              {effectiveConfig.code} • {effectiveConfig.datesLabel}
            </div>
          </div>
        </button>

        <nav className="flex flex-1 flex-col gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'profile' && !identity.user) setShowAuthModal(true);
                  else if (item.id === 'schedule') {
                    setStandingsSubTab('league');
                    setStandingsSignal((s) => s + 1);
                    setTab('schedule');
                  } else if (item.id === 'standings') {
                    setStandingsSubTab('table');
                    setStandingsSignal((s) => s + 1);
                    setTab('standings');
                  } else setTab(item.id);
                }}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                  active
                    ? 'bg-emerald-500/15 text-white ring-1 ring-emerald-500/35'
                    : item.locked
                    ? 'text-slate-500 hover:bg-white/[0.03]'
                    : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${active ? 'text-emerald-400' : item.id === 'host' ? 'text-[#fcd34d]' : ''}`} />
                  {item.label}
                </span>
                {item.locked ? (
                  <Lock className="h-3.5 w-3.5 text-red-400" />
                ) : item.badge && item.badge > 0 ? (
                  <span className="animate-pulse-soft rounded-full bg-emerald-500 px-1.5 py-0.5 font-mono-tabular text-[10px] font-black text-white">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-white/8 pt-3">
          {identity.user ? (
            <button
              type="button"
              onClick={() => setTab('profile')}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl bg-[#181d27] p-2.5 text-left transition hover:bg-[#202634]"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-xs font-extrabold text-emerald-300">
                {(identity.player?.initials || (identity.user.displayName || identity.user.email || 'U').slice(0, 2)).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-white">
                  {identity.player?.name || identity.user.displayName}
                </div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {identity.role}
                  {identity.player
                    ? effectiveConfig.isFreeTournament
                      ? ' • FREE'
                      : ` • ${identity.player.entryTier}`
                    : ''}
                </div>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowAuthModal(true)}
              className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-xs"
            >
              <LogIn className="h-4 w-4" />
              Email / Google Sign In
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowCloudModal(true)}
            className="flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#181d27] px-3 py-2 text-[11px] font-semibold text-slate-400 hover:text-white"
          >
            <span className="flex items-center gap-1.5">
              {connected ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-red-400" />
              )}
              {transport.mode === 'firebase' ? 'Firebase Live' : 'Local Sandbox'}
            </span>
            <Cloud className="h-3.5 w-3.5" />
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/8 bg-[#131720]/95 px-3 py-2.5 backdrop-blur-md md:hidden">
        <button type="button" onClick={() => setTab('hub')} className="flex cursor-pointer items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f5b82e] text-[#0e1117]">
            <Crown className="h-4 w-4" />
          </div>
          <div className="text-left">
            <div className="text-xs font-black leading-tight text-white">NY Chess Arena 2027</div>
            <div className="font-mono-tabular text-[10px] text-[#fcd34d]">{effectiveConfig.datesLabel}</div>
          </div>
        </button>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCloudModal(true)}
            className="cursor-pointer rounded-lg bg-white/8 p-2 text-slate-300"
            title="Cloud Setup"
          >
            <Cloud className="h-4 w-4" />
          </button>
          {identity.user ? (
            <button
              type="button"
              onClick={() => setTab('profile')}
              className="cursor-pointer rounded-lg bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300"
            >
              {identity.role.toUpperCase()}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowAuthModal(true)}
              className="btn-chess-primary px-3 py-1.5 text-[11px]"
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="min-w-0 flex-1 overflow-x-hidden p-3 pb-20 sm:p-5 lg:p-6 md:pb-6">
        <div className="mx-auto max-w-6xl space-y-4">
          {identity.isSuspended && (
            <div className="rounded-xl border border-amber-500/50 bg-amber-500/15 px-4 py-3 text-xs font-bold text-amber-200">
              Your account is currently SUSPENDED by the Host pending Fair Play review. Reason:{' '}
              {identity.banRecord?.reason || identity.player?.disciplineReason || 'Under review'}
            </div>
          )}

          {dbError && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              Live database notice: {dbError} — showing latest Google Sheet registrations automatically.
            </div>
          )}

          {incomingFriendlyCount > 0 && tab !== 'friendly' && (
            <button
              type="button"
              onClick={() => setTab('friendly')}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-4 py-2.5 text-left text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              <span className="flex items-center gap-2">
                <Users className="h-4 w-4 text-emerald-400" />
                You have {incomingFriendlyCount} incoming unrated Friend Challenge{incomingFriendlyCount > 1 ? 's' : ''}!
              </span>
              <span className="underline">Open Play Friend →</span>
            </button>
          )}

          {tab === 'hub' && (
            <HubView
              config={effectiveConfig}
              tournament={effectiveTournament}
              identity={identity}
              sheetSyncing={sheetSyncing}
              sheetLastSyncedAt={sheetLastSyncedAt}
              sheetSyncError={sheetSyncError}
              onRefreshSheet={() => refreshLiveSheet({ forceRetryAutoPersist: true })}
              onOpenAuth={() => setShowAuthModal(true)}
              onOpenStandings={() => {
                setStandingsSubTab('table');
                setStandingsSignal((s) => s + 1);
                setTab('standings');
              }}
              onOpenSchedule={() => {
                setStandingsSubTab('league');
                setStandingsSignal((s) => s + 1);
                setTab('schedule');
              }}
              onOpenMatch={openMatch}
              onOpenBots={() => setTab('bots')}
              onOpenReview={() => setTab('review')}
              onOpenHost={identity.role === 'host' ? () => setTab('host') : undefined}
            />
          )}

          {(tab === 'standings' || tab === 'schedule') && (
            effectiveTournament ? (
              <StandingsView
                tournament={effectiveTournament}
                currentPlayerId={identity.player?.id}
                isHost={identity.role === 'host'}
                initialSubTab={tab === 'schedule' ? 'league' : standingsSubTab}
                subTabSignal={standingsSignal}
                onOpenMatch={openMatch}
                onReviewMatch={openReview}
                onAddTiebreak={
                  identity.role === 'host'
                    ? (seriesId) => {
                        dispatch({ type: 'ADD_SERIES_TIEBREAK', seriesId, armageddon: true }).catch(() => {});
                      }
                    : undefined
                }
              />
            ) : (
              <div className="surface-card p-12 text-center">
                <Trophy className="mx-auto mb-3 h-9 w-9 text-slate-500" />
                <h2 className="text-base font-bold text-white">
                  {sheetSyncing
                    ? 'Loading player registrations...'
                    : effectiveConfig.registrationOpen
                    ? 'Waiting for players to register / sync from Google Sheet'
                    : 'Waiting for roster sync from Google Sheet'}
                </h2>
                <p className="mt-1.5 text-xs text-slate-400">
                  {effectiveConfig.isFreeTournament
                    ? 'Standings, equal chess points (1 / 0.5 / 0), and Top 4 playoff seeds appear automatically for this free tournament.'
                    : 'The live standings table, equal chess points (1 / 0.5 / 0), and roll-down cash payouts appear automatically as soon as players register on the Google Form.'}
                </p>
                <button type="button" onClick={() => setTab('hub')} className="btn-chess-primary mt-4 px-5 py-2 text-xs">
                  Back to Tournament Hub
                </button>
              </div>
            )
          )}

          {tab === 'match' && (
            tournament && resolvedMatch ? (
              <MatchArena
                key={resolvedMatch.id}
                tournament={tournament}
                match={resolvedMatch}
                role={identity.role}
                currentPlayerId={identity.player?.id}
                engineLocked={engineLocked}
                isFreeTournament={Boolean(effectiveConfig.isFreeTournament)}
                hostId={hostClientIdRef.current}
                themeId={themeId}
                onThemeChange={handleThemeChange}
                getServerNow={getServerNow}
                dispatch={dispatch}
                chatMessages={chatMessages}
                reactions={reactions}
                onSendChat={handleSendChat}
                onSendReaction={handleSendReaction}
                onSendSignal={handleSendSignal}
                incomingSignals={incomingSignals}
                snapshots={snapshots}
                onPublishSnapshot={handlePublishSnapshot}
                onSelectMatch={openMatch}
                onBack={() => setTab('standings')}
                onReviewGame={openReview}
              />
            ) : (
              <div className="surface-card p-12 text-center">
                <Swords className="mx-auto mb-3 h-9 w-9 text-slate-500" />
                <h2 className="text-base font-bold text-white">No matches scheduled yet</h2>
                <p className="mt-1 text-xs text-slate-400">
                  {effectiveConfig.registrationOpen
                    ? 'Waiting for players to register / sync from Google Sheet and for the Host to generate the Round-Robin schedule.'
                    : 'Registration is closed. Waiting for the Host to generate the Round-Robin schedule.'}
                </p>
                <button type="button" onClick={() => setTab('hub')} className="btn-chess-primary mt-4 px-5 py-2 text-xs">
                  Back to Hub
                </button>
              </div>
            )
          )}

          {tab === 'friendly' && (
            engineLocked ? (
              renderEngineLocked('Friendly Matches')
            ) : (
              <FriendlyArena
                tournamentCode={effectiveConfig.code}
                identity={identity}
                directory={friendlyDirectory}
                games={friendlyGames}
                initialRoomCode={initialRoomCode}
                themeId={themeId}
                getServerNow={getServerNow}
                onOpenAuth={() => setShowAuthModal(true)}
                onReviewPgn={openBotReview}
              />
            )
          )}

          {tab === 'bots' && (
            engineLocked ? (
              renderEngineLocked('Bots')
            ) : (
              <BotsArena
                themeId={themeId}
                onThemeChange={handleThemeChange}
                onReviewPgn={openBotReview}
              />
            )
          )}

          {tab === 'review' && (
            engineLocked ? (
              renderEngineLocked('Game Review')
            ) : (
              <GameReviewView
                key={
                  reviewPgn
                    ? `bot-${reviewPgn.white}-${reviewPgn.black}-${reviewPgn.pgn.length}-${reviewPgn.pgn.slice(-24)}`
                    : `m-${reviewMatchId || 'auto'}`
                }
                tournament={tournament}
                initialMatchId={reviewMatchId}
                initialPgn={reviewPgn?.pgn}
                initialWhiteName={reviewPgn?.white}
                initialBlackName={reviewPgn?.black}
                themeId={themeId}
                isHost={identity.role === 'host'}
                isFreeTournament={Boolean(effectiveConfig.isFreeTournament)}
                dispatch={dispatch}
              />
            )
          )}

          {tab === 'host' && identity.role === 'host' && (
            tournament ? (
              <HostPanel
                tournament={tournament}
                defaultAppsScriptUrl={activeAppsScriptUrl}
                isFreeTournament={Boolean(effectiveConfig.isFreeTournament)}
                registrationOpen={Boolean(effectiveConfig.registrationOpen)}
                sheetSyncing={sheetSyncing}
                sheetLastSyncedAt={sheetLastSyncedAt}
                hostId={hostClientIdRef.current}
                hostEmail={identity.user?.email}
                dispatch={dispatch}
                onSaveGlobalConfig={handleSaveGlobalConfig}
                onSendSignal={handleSendSignal}
                incomingSignals={incomingSignals}
                onPublishSnapshot={handlePublishSnapshot}
                onOpenMatch={openMatch}
                onReviewMatch={openReview}
              />
            ) : (
              <div className="surface-card p-10 text-center">
                <h2 className="text-base font-bold text-white">Initializing tournament document...</h2>
                <button
                  type="button"
                  onClick={() => {
                    const fresh = createEmptyTournament(effectiveConfig);
                    transport.ensureTournamentExists(fresh).catch(() => {});
                  }}
                  className="btn-chess-primary mt-4 px-5 py-2 text-xs"
                >
                  Initialize {effectiveConfig.name}
                </button>
              </div>
            )
          )}

          {tab === 'profile' && (
            <ProfileView
              identity={identity}
              tournament={effectiveTournament}
              onOpenAuth={() => setShowAuthModal(true)}
              onSignOut={() => signOutUser()}
              onOpenMatch={openMatch}
              onClearMyFlags={
                identity.role === 'host' && identity.player
                  ? () => {
                      dispatch({ type: 'CLEAR_PLAYER_FLAGS', playerId: identity.player!.id }).catch(() => {});
                    }
                  : undefined
              }
            />
          )}
        </div>
      </main>

      {/* Mobile Bottom Nav (Hub, Schedule, Watch, Friend, Host if authorized, Profile) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-white/10 bg-[#131720]/95 px-2 py-2 backdrop-blur-md md:hidden">
        {[
          { id: 'hub' as const, label: 'Hub', icon: Home },
          { id: 'schedule' as const, label: 'Schedule', icon: Calendar },
          { id: 'match' as const, label: 'Watch', icon: Swords },
          { id: 'friendly' as const, label: 'Friend', icon: Users, badge: incomingFriendlyCount },
          ...(identity.role === 'host' ? [{ id: 'host' as const, label: 'Host', icon: Shield }] : []),
          { id: 'profile' as const, label: 'Account', icon: UserCircle },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id || (item.id === 'schedule' && tab === 'standings');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'profile' && !identity.user) setShowAuthModal(true);
                else if (item.id === 'schedule') {
                  setStandingsSubTab('league');
                  setStandingsSignal((s) => s + 1);
                  setTab('schedule');
                } else setTab(item.id);
              }}
              className={`relative flex cursor-pointer flex-col items-center gap-0.5 rounded-lg px-2.5 py-1 text-[10px] font-bold ${
                active ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
              {'badge' in item && item.badge && item.badge > 0 ? (
                <span className="absolute right-1 top-0 h-2 w-2 rounded-full bg-emerald-400" />
              ) : null}
            </button>
          );
        })}
      </nav>

      {showAuthModal && (
        <AuthModal tournamentName={effectiveConfig.name} onClose={() => setShowAuthModal(false)} />
      )}
      {showCloudModal && (
        <CloudSetupModal activeMode={transport.mode} onClose={() => setShowCloudModal(false)} />
      )}
      {syncWarning && (
        <div className="fixed bottom-16 right-4 z-50 max-w-sm rounded-xl border border-amber-400/40 bg-[#1e1a14]/95 px-4 py-2.5 text-xs font-semibold text-amber-200 shadow-2xl backdrop-blur md:bottom-4">
          <div className="flex items-start justify-between gap-2">
            <span>{syncWarning}</span>
            <button
              type="button"
              onClick={() => setSyncWarning(null)}
              className="cursor-pointer text-amber-300/80 hover:text-white"
              aria-label="Dismiss warning"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
