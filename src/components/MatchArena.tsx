import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Camera,
  CheckCircle2,
  Copy,
  Download,
  EyeOff,
  Flag,
  FlipVertical,
  Handshake,
  Laptop,
  Maximize2,
  MessageSquare,
  Monitor,
  MonitorUp,
  Palette,
  Pause,
  PauseCircle,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { TournamentAction } from '../chess/actions';
import {
  START_FEN,
  computePlayoffSeriesSummary,
  formatClock,
  getLiveClocks,
  getMatchClockLabel,
  uid,
} from '../chess/bracket';
import { detectOpening } from '../chess/openings';
import { buildCleanMatchPgn, downloadTextFile, getMatchPgnFilename } from '../chess/pgnExport';
import {
  HOST_IGNORED_INTEGRITY_TYPES,
  computePlayerTrust,
  isHostPlayerEmail,
} from '../chess/scoring';
import {
  isSoundMuted,
  playAlertSound,
  playCaptureSound,
  playCastleSound,
  playCheckSound,
  playGameEndSound,
  playGameStartSound,
  playLowTimeSound,
  playMoveSound,
  playPremoveSound,
  playPromoteSound,
  setSoundMuted,
} from '../chess/sound';
import { StockfishClient } from '../analysis/stockfishReview';
import {
  HostProctorReceiver,
  PlayerProctorBroadcaster,
  RemotePlayerStreams,
  captureCompressedSnapshot,
  isDesktopProctorCapable,
  requestCameraCapture,
  requestScreenCapture,
  stopStream,
} from '../proctor/webrtcProctor';
import {
  BOARD_THEMES,
  BoardThemeId,
  ChatMessage,
  Color,
  MatchGame,
  ProctorSnapshotFrame,
  ProctorStatus,
  ReactionBurst,
  Tournament,
  UserRole,
  WebRTCSignal,
} from '../types/tournament';
import { DisciplineBadge, EntryTierBadge, PlayerAvatar, TrustBadge } from './Badges';
import { ChessBoard, QueuedPremove } from './ChessBoard';
import { CapturedPiecesStrip, getSideMaterial, useCaptureSummary } from './CapturedPieces';
import { EvalBar } from './EvalBar';
import { MoveHistoryControls, useMoveHistoryNavigation } from './MoveHistoryControls';

interface MatchArenaProps {
  tournament: Tournament;
  match: MatchGame;
  role: UserRole;
  currentPlayerId?: string;
  engineLocked?: boolean;
  isFreeTournament?: boolean;
  hostId: string;
  themeId: BoardThemeId;
  onThemeChange: (id: BoardThemeId) => void;
  getServerNow: () => number;
  dispatch: (action: TournamentAction) => Promise<{ ok: boolean; error?: string }>;
  chatMessages: ChatMessage[];
  reactions: ReactionBurst[];
  onSendChat: (matchId: string, text: string) => void;
  onSendReaction: (matchId: string, emoji: string) => void;
  onSendSignal: (sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => void;
  incomingSignals: WebRTCSignal[];
  snapshots: Record<string, ProctorSnapshotFrame>;
  onPublishSnapshot: (frame: Omit<ProctorSnapshotFrame, 'updatedAt'>) => void;
  onSelectMatch?: (matchId: string) => void;
  onBack: () => void;
  onReviewGame: (matchId: string) => void;
}

const QUICK_CHEERS = ['GG', 'Nice!', 'Blunder!', 'Tactic!', 'Time!', 'OMG'];

function VideoPreview({
  stream,
  muted = true,
  className = '',
}: {
  stream: MediaStream | null;
  muted?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream || null;
  }, [stream]);
  if (!stream) return null;
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />;
}

export const MatchArena: React.FC<MatchArenaProps> = ({
  tournament,
  match,
  role,
  currentPlayerId,
  engineLocked = false,
  isFreeTournament = false,
  hostId,
  themeId,
  onThemeChange,
  getServerNow,
  dispatch,
  chatMessages,
  reactions,
  onSendChat,
  onSendReaction,
  onSendSignal,
  incomingSignals,
  snapshots,
  onPublishSnapshot,
  onSelectMatch,
  onBack,
  onReviewGame,
}) => {
  // Host can also be a registered player in their own match — do NOT gate on role === 'player'!
  const isWhitePlayer = Boolean(currentPlayerId && match.whiteId === currentPlayerId);
  const isBlackPlayer = Boolean(currentPlayerId && match.blackId === currentPlayerId);
  const isActiveParticipant = isWhitePlayer || isBlackPlayer;
  const evalLocked = isActiveParticipant || engineLocked;
  const isHost = role === 'host';
  const playerColor: Color | null = isWhitePlayer ? 'w' : isBlackPlayer ? 'b' : null;
  const myId = isActiveParticipant ? currentPlayerId! : null;

  const whitePlayer = tournament.players.find((p) => p.id === match.whiteId);
  const blackPlayer = tournament.players.find((p) => p.id === match.blackId);

  const [orientation, setOrientation] = useState<Color>(playerColor || 'w');
  const [premoves, setPremoves] = useState<QueuedPremove[]>([]);
  const [muted, setMuted] = useState(isSoundMuted());
  const [sidebarTab, setSidebarTab] = useState<'moves' | 'chat' | 'info'>('moves');
  const [chatDraft, setChatDraft] = useState('');
  const [resignConfirm, setResignConfirm] = useState(false);
  const [showThemes, setShowThemes] = useState(false);
  const [copiedPgn, setCopiedPgn] = useState(false);
  const [finishedOverlayDismissed, setFinishedOverlayDismissed] = useState(false);
  const [moveError, setMoveError] = useState('');
  const [optimisticMove, setOptimisticMove] = useState<{
    baseFen: string;
    fen: string;
    from: string;
    to: string;
    san: string;
    submittedAt: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState(getServerNow());
  const [feedsPaused, setFeedsPaused] = useState(false);
  const [expandedFeed, setExpandedFeed] = useState<{
    playerId: string;
    playerName: string;
    kind: 'screen' | 'camera';
  } | null>(null);

  // Spectator/Host-only eval toggle — completely hidden & disabled for active players!
  const [spectatorEvalOn, setSpectatorEvalOn] = useState(false);
  const [spectatorEval, setSpectatorEval] = useState<{ cp: number; mate: number | null }>({ cp: 0, mate: null });
  const evalEngineRef = useRef<StockfishClient | null>(null);

  // Host live WebRTC receiver (for direct live video + snapshot relay to all spectators)
  const [hostRemoteStreams, setHostRemoteStreams] = useState<Record<string, RemotePlayerStreams>>({});
  const hostReceiverRef = useRef<HostProctorReceiver | null>(null);
  const hostSeenSigRef = useRef<Set<string>>(new Set());

  // Player proctor capture state
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [displaySurface, setDisplaySurface] = useState<'monitor' | 'window' | 'browser' | 'unknown'>('unknown');
  const [blockedNotMonitor, setBlockedNotMonitor] = useState(false);
  const [proctorError, setProctorError] = useState('');
  const [suspicionLocal, setSuspicionLocal] = useState(0);

  const matchMoves = useMemo(() => match.moves || [], [match.moves]);
  const hostPlayerIds = useMemo(
    () =>
      new Set(
        (tournament.players || [])
          .filter((p) => isHostPlayerEmail(p.email, tournament.hostEmails))
          .map((p) => p.id)
      ),
    [tournament.players, tournament.hostEmails]
  );
  // Hide Host tab-switch / alt-tab / blur / fullscreen-exit / non-monitor events from everyone (including the Host)
  const matchIntegrityEvents = useMemo(
    () =>
      (match.integrityEvents || []).filter(
        (ev) => !(hostPlayerIds.has(ev.playerId) && HOST_IGNORED_INTEGRITY_TYPES.has(ev.type))
      ),
    [match.integrityEvents, hostPlayerIds]
  );
  const proctorStatusesMap = tournament.proctorStatuses || {};

  const premovesRef = useRef<QueuedPremove[]>(premoves);
  premovesRef.current = premoves;

  const history = useMoveHistoryNavigation({
    totalMoves: matchMoves.length,
    enabled: !expandedFeed,
    resetKey: match.id,
    onBeforeArrowLeft: () => {
      if (premovesRef.current.length > 0) {
        setPremoves([]);
        return true;
      }
      return false;
    },
  });
  const { viewPly } = history;

  const broadcasterRef = useRef<PlayerProctorBroadcaster | null>(null);
  const tabSwitchCountRef = useRef(0);
  const blurCountRef = useRef(0);
  const awayStartRef = useRef<number | null>(null);
  const totalAwayMsRef = useRef(0);
  const lastProcessedSignalRef = useRef<Set<string>>(new Set());
  const prevPlyRef = useRef(matchMoves.length);
  const prevStatusRef = useRef(match.status);
  const lowTimeBeepedRef = useRef(false);
  const timeoutClaimedRef = useRef(false);
  const inFlightPremoveFenRef = useRef<string | null>(null);
  const resignTimerRef = useRef<number | null>(null);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  screenStreamRef.current = screenStream;
  cameraStreamRef.current = cameraStream;

  const desktopCapable = isDesktopProctorCapable();
  const needsScreen =
    isActiveParticipant && (match.proctorPolicy === 'strict' || match.proctorPolicy === 'screen-only');
  const needsCamera = isActiveParticipant && match.proctorPolicy === 'strict';
  const hasLiveScreenTrack = Boolean(
    screenStream && screenStream.getVideoTracks().some((t) => t.readyState === 'live')
  );
  const screenOk =
    !needsScreen || (hasLiveScreenTrack && (isHost || displaySurface === 'monitor'));
  const cameraOk =
    !needsCamera ||
    Boolean(cameraStream && cameraStream.getVideoTracks().some((t) => t.readyState === 'live'));
  const proctorReady = screenOk && cameraOk && (isHost || !blockedNotMonitor);

  const myProctorStatus: ProctorStatus | undefined = myId
    ? (tournament.proctorStatuses || {})[`${match.id}:${myId}`]
    : undefined;

  // Refs mirrored on every render so async track.onended / telemetry / interval handlers never read stale state!
  const matchStatusRef = useRef(match.status);
  matchStatusRef.current = match.status;
  const movesLenRef = useRef((match.moves || []).length);
  movesLenRef.current = (match.moves || []).length;
  const suspicionRef = useRef(suspicionLocal);
  suspicionRef.current = suspicionLocal;
  const displaySurfaceRef = useRef(displaySurface);
  displaySurfaceRef.current = displaySurface;
  const blockedNotMonitorRef = useRef(blockedNotMonitor);
  blockedNotMonitorRef.current = blockedNotMonitor;
  const myWarningRef = useRef<string | null>(myProctorStatus?.warningMessage || null);
  myWarningRef.current = myProctorStatus?.warningMessage || null;
  const myReadyRef = useRef(playerColor === 'w' ? match.whiteReady : match.blackReady);
  myReadyRef.current = playerColor === 'w' ? match.whiteReady : match.blackReady;

  const allMatches = useMemo(() => Object.values(tournament.matches || {}), [tournament.matches]);
  const whiteTrust = useMemo(
    () =>
      whitePlayer
        ? computePlayerTrust(whitePlayer, allMatches, tournament.proctorStatuses || {}, tournament.hostEmails)
        : null,
    [whitePlayer, allMatches, tournament.proctorStatuses, tournament.hostEmails]
  );
  const blackTrust = useMemo(
    () =>
      blackPlayer
        ? computePlayerTrust(blackPlayer, allMatches, tournament.proctorStatuses || {}, tournament.hostEmails)
        : null,
    [blackPlayer, allMatches, tournament.proctorStatuses, tournament.hostEmails]
  );

  useEffect(() => {
    if (playerColor) setOrientation(playerColor);
  }, [playerColor]);

  // Adaptive clock ticker: 250ms while both clocks >= 20s, 100ms in scramble (< 20s) to cut re-render load!
  const isLowClockScramble =
    match.status === 'live' && (match.whiteClockMs < 25_000 || match.blackClockMs < 25_000);
  useEffect(() => {
    const tickMs = match.status === 'live' ? (isLowClockScramble ? 100 : 250) : 1000;
    const id = window.setInterval(() => setNowMs(getServerNow()), tickMs);
    return () => clearInterval(id);
  }, [getServerNow, match.status, isLowClockScramble]);

  const rawClocks = getLiveClocks(match, nowMs);
  // While waiting for server echo of an optimistic move, freeze our own clock preview and show opponent's running
  const activeOptimistic = optimisticMove && optimisticMove.baseFen === match.fen ? optimisticMove : null;
  const clocks = activeOptimistic
    ? {
        w:
          match.turn === 'w'
            ? Math.max(0, match.whiteClockMs - Math.max(0, activeOptimistic.submittedAt - (match.lastMoveAt || activeOptimistic.submittedAt)))
            : Math.max(0, match.whiteClockMs - Math.max(0, nowMs - activeOptimistic.submittedAt)),
        b:
          match.turn === 'b'
            ? Math.max(0, match.blackClockMs - Math.max(0, activeOptimistic.submittedAt - (match.lastMoveAt || activeOptimistic.submittedAt)))
            : Math.max(0, match.blackClockMs - Math.max(0, nowMs - activeOptimistic.submittedAt)),
      }
    : rawClocks;

  // Reset timeout-claim & optimistic move guards whenever switching matches or when server confirms move
  useEffect(() => {
    timeoutClaimedRef.current = false;
    inFlightPremoveFenRef.current = null;
    setOptimisticMove(null);
    setResignConfirm(false);
    setFinishedOverlayDismissed(false);
    setMoveError('');
  }, [match.id]);

  useEffect(() => {
    if (optimisticMove && (match.fen !== optimisticMove.baseFen || match.status !== 'live')) {
      setOptimisticMove(null);
    }
  }, [match.fen, match.status, optimisticMove]);

  useEffect(() => {
    if (match.status !== 'finished') setFinishedOverlayDismissed(false);
  }, [match.status]);

  useEffect(() => {
    return () => {
      if (resignTimerRef.current !== null) window.clearTimeout(resignTimerRef.current);
      if (evalEngineRef.current) {
        evalEngineRef.current.destroy();
        evalEngineRef.current = null;
      }
    };
  }, []);

  // Auto-claim timeout when either player's independent clock hits 0 (participants/Host only, with retry on blip)
  useEffect(() => {
    if (match.status !== 'live' || !match.lastMoveAt) {
      timeoutClaimedRef.current = false;
      return;
    }
    if (!isActiveParticipant && !isHost) return;
    if ((clocks.w <= 0 || clocks.b <= 0) && !timeoutClaimedRef.current) {
      timeoutClaimedRef.current = true;
      dispatch({ type: 'CLAIM_TIMEOUT', matchId: match.id }).then((res) => {
        if (!res.ok) {
          window.setTimeout(() => {
            timeoutClaimedRef.current = false;
          }, 2500);
        }
      });
    }
  }, [clocks.w, clocks.b, match.status, match.lastMoveAt, match.id, isActiveParticipant, isHost, dispatch]);

  // Low-time beep
  useEffect(() => {
    if (!playerColor || match.status !== 'live') return;
    const myClock = playerColor === 'w' ? clocks.w : clocks.b;
    if (myClock < 10_000 && myClock > 0 && !lowTimeBeepedRef.current) {
      lowTimeBeepedRef.current = true;
      playLowTimeSound();
    } else if (myClock >= 15_000) {
      lowTimeBeepedRef.current = false;
    }
  }, [clocks.w, clocks.b, playerColor, match.status]);

  // Audio feedback (suppress duplicate sound if optimisticMove already played it!)
  const optimisticSoundedFenRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevStatusRef.current !== 'live' && match.status === 'live') playGameStartSound();
    if (prevStatusRef.current !== 'finished' && match.status === 'finished') {
      playGameEndSound();
      setPremoves([]);
    }
    prevStatusRef.current = match.status;

    if (matchMoves.length < prevPlyRef.current) {
      setPremoves([]);
      inFlightPremoveFenRef.current = null;
      optimisticSoundedFenRef.current = null;
    }
    if (matchMoves.length > prevPlyRef.current) {
      const last = matchMoves[matchMoves.length - 1];
      if (optimisticSoundedFenRef.current === last.fen) {
        optimisticSoundedFenRef.current = null;
      } else {
        if (last.san.includes('#') || last.san.includes('+')) playCheckSound();
        else if (last.san.includes('=')) playPromoteSound();
        else if (last.san === 'O-O' || last.san === 'O-O-O') playCastleSound();
        else if (last.san.includes('x')) playCaptureSound();
        else playMoveSound();
      }
    }
    prevPlyRef.current = matchMoves.length;
  }, [matchMoves.length, match.status, matchMoves]);

  // Host warning alert sound (never triggers for Host account)
  const prevWarningRef = useRef<string | null | undefined>(null);
  useEffect(() => {
    if (!isHost && myProctorStatus?.warningMessage && myProctorStatus.warningMessage !== prevWarningRef.current) {
      playAlertSound();
    }
    prevWarningRef.current = myProctorStatus?.warningMessage;
  }, [isHost, myProctorStatus?.warningMessage]);

  // Execute queued premoves (guarded per FEN so async RTDB writes never race/drop pm2)
  useEffect(() => {
    if (!isActiveParticipant || !playerColor || match.status !== 'live') {
      inFlightPremoveFenRef.current = null;
      return;
    }
    if (match.turn !== playerColor || premoves.length === 0) {
      inFlightPremoveFenRef.current = null;
      return;
    }
    if (inFlightPremoveFenRef.current === match.fen) return;

    const [nextPm, ...rest] = premoves;
    try {
      const chess = new Chess(match.fen);
      const legal = chess.move({
        from: nextPm.from,
        to: nextPm.to,
        promotion: (nextPm.promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
      });
      if (!legal) {
        inFlightPremoveFenRef.current = null;
        setPremoves([]);
        return;
      }
      const submittedFen = match.fen;
      inFlightPremoveFenRef.current = submittedFen;
      setPremoves(rest);
      dispatch({
        type: 'MAKE_MOVE',
        matchId: match.id,
        playerId: currentPlayerId!,
        from: nextPm.from,
        to: nextPm.to,
        promotion: legal.promotion || nextPm.promotion,
      }).then((res) => {
        if (!res.ok && inFlightPremoveFenRef.current === submittedFen) {
          inFlightPremoveFenRef.current = null;
          setPremoves([]);
          if (res.error) setMoveError(res.error);
        }
      }).catch(() => {
        if (inFlightPremoveFenRef.current === submittedFen) {
          inFlightPremoveFenRef.current = null;
          setPremoves([]);
          setMoveError('Premove could not be saved — please make your move again.');
        }
      });
    } catch {
      inFlightPremoveFenRef.current = null;
      setPremoves([]);
    }
  }, [match.fen, match.turn, match.status, premoves, isActiveParticipant, playerColor, match.id, currentPlayerId, dispatch]);

  // Player WebRTC broadcaster (1 capped upload to Host)
  useEffect(() => {
    if (!isActiveParticipant || !myId) return;
    const b = new PlayerProctorBroadcaster(match.id, myId, onSendSignal);
    broadcasterRef.current = b;
    return () => {
      b.destroy();
      broadcasterRef.current = null;
    };
  }, [isActiveParticipant, myId, match.id, onSendSignal]);

  useEffect(() => {
    broadcasterRef.current?.setStreams(screenStream, cameraStream);
  }, [screenStream, cameraStream]);

  useEffect(() => {
    if (!broadcasterRef.current) return;
    for (const sig of incomingSignals) {
      if (sig.matchId !== match.id) continue;
      if (lastProcessedSignalRef.current.has(sig.id)) continue;
      lastProcessedSignalRef.current.add(sig.id);
      broadcasterRef.current.handleSignal(sig).catch(() => {});
    }
  }, [incomingSignals, match.id]);

  // Host WebRTC receiver + relay snapshots to ALL spectators
  useEffect(() => {
    if (!isHost) return;
    const rec = new HostProctorReceiver(hostId, onSendSignal, (mId, pId, data) => {
      if (mId !== match.id) return;
      setHostRemoteStreams((prev) => ({ ...prev, [pId]: data }));
    });
    hostReceiverRef.current = rec;
    return () => {
      rec.destroy();
      hostReceiverRef.current = null;
    };
  }, [isHost, hostId, match.id, onSendSignal]);

  useEffect(() => {
    if (!isHost || !hostReceiverRef.current) return;
    for (const sig of incomingSignals) {
      if (sig.matchId !== match.id) continue;
      if (hostSeenSigRef.current.has(sig.id)) continue;
      hostSeenSigRef.current.add(sig.id);
      hostReceiverRef.current.handleSignal(sig).catch(() => {});
    }
  }, [isHost, incomingSignals, match.id]);

  useEffect(() => {
    if (!isHost || !hostReceiverRef.current || match.status === 'finished') return;
    for (const pid of [match.whiteId, match.blackId]) {
      if (!pid || (myId && pid === myId)) continue; // Don't WebRTC-loop back to self when Host is playing!
      const st = tournament.proctorStatuses[`${match.id}:${pid}`];
      const existing = hostRemoteStreams[pid];
      if ((st?.screenActive || st?.cameraActive) && (!existing || existing.connectionState === 'failed')) {
        hostReceiverRef.current.requestPlayerStream(match.id, pid);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, match.id, match.status, myId, tournament.proctorStatuses]);

  // Host Relay snapshot broadcast (every 5s) -> saves player laptops from N-spectator fanout
  useEffect(() => {
    if (!isHost || match.status === 'finished') return;
    const timer = window.setInterval(async () => {
      for (const pid of [match.whiteId, match.blackId]) {
        if (!pid || (myId && pid === myId)) continue;
        const remote = hostRemoteStreams[pid];
        if (!remote?.screen && !remote?.camera) continue;
        const [scr, cam] = await Promise.all([
          captureCompressedSnapshot(remote.screen, 560, 315, 0.46),
          captureCompressedSnapshot(remote.camera, 192, 144, 0.46),
        ]);
        if (scr || cam) {
          onPublishSnapshot({
            matchId: match.id,
            playerId: pid,
            screenDataUrl: scr,
            cameraDataUrl: cam,
            source: 'host_relay',
          });
        }
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [isHost, myId, match.id, match.status, match.whiteId, match.blackId, hostRemoteStreams, onPublishSnapshot]);

  // Player Fallback snapshot broadcast (every 6s ONLY if Host Relay isn't fresh)
  const snapshotsRef = useRef(snapshots);
  snapshotsRef.current = snapshots;
  useEffect(() => {
    if (
      !isActiveParticipant ||
      !myId ||
      (match.status !== 'waiting' && match.status !== 'live' && match.status !== 'paused')
    ) {
      return;
    }
    const emit = async () => {
      const existing = snapshotsRef.current[myId];
      if (
        existing &&
        existing.source === 'host_relay' &&
        getServerNow() - existing.updatedAt < 10_000
      ) {
        return; // Host relay is active — skip extra upload!
      }
      const scrTrackLive = Boolean(
        screenStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')
      );
      const camTrackLive = Boolean(
        cameraStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')
      );
      if (!scrTrackLive && !camTrackLive) return;
      const [scr, cam] = await Promise.all([
        scrTrackLive ? captureCompressedSnapshot(screenStreamRef.current, 560, 315, 0.42) : Promise.resolve(null),
        camTrackLive ? captureCompressedSnapshot(cameraStreamRef.current, 192, 144, 0.42) : Promise.resolve(null),
      ]);
      const nextScreen = scrTrackLive ? (scr ?? existing?.screenDataUrl ?? null) : null;
      const nextCam = camTrackLive ? (cam ?? existing?.cameraDataUrl ?? null) : null;
      if (nextScreen || nextCam) {
        onPublishSnapshot({
          matchId: match.id,
          playerId: myId,
          screenDataUrl: nextScreen,
          cameraDataUrl: nextCam,
          source: 'player_fallback',
        });
      }
    };
    emit();
    const timer = window.setInterval(emit, 6000);
    return () => clearInterval(timer);
  }, [isActiveParticipant, myId, match.id, match.status, screenStream, cameraStream, getServerNow, onPublishSnapshot]);

  // Cleanup local streams when unmounting
  useEffect(() => {
    return () => {
      stopStream(screenStreamRef.current);
      stopStream(cameraStreamRef.current);
    };
  }, []);

  const pushProctorStatus = (overrides?: Partial<ProctorStatus>) => {
    if (!isActiveParticipant || !myId) return;
    const status: ProctorStatus = isHost
      ? {
          playerId: myId,
          matchId: match.id,
          screenActive: Boolean(screenStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')),
          displaySurface: displaySurfaceRef.current,
          cameraActive: Boolean(cameraStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')),
          tabVisible: true,
          fullscreen: Boolean(document.fullscreenElement),
          tabSwitchCount: 0,
          blurCount: 0,
          totalAwayMs: 0,
          suspicionPoints: 0,
          ready: myReadyRef.current,
          updatedAt: Date.now(),
          online: true,
          blockedReason: null,
          warningMessage: null,
          ...overrides,
        }
      : {
          playerId: myId,
          matchId: match.id,
          screenActive: Boolean(screenStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')),
          displaySurface: displaySurfaceRef.current,
          cameraActive: Boolean(cameraStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')),
          tabVisible: !document.hidden,
          fullscreen: Boolean(document.fullscreenElement),
          tabSwitchCount: tabSwitchCountRef.current,
          blurCount: blurCountRef.current,
          totalAwayMs: totalAwayMsRef.current,
          suspicionPoints: suspicionRef.current,
          ready: myReadyRef.current,
          updatedAt: Date.now(),
          online: true,
          blockedReason: blockedNotMonitorRef.current ? 'Entire screen required — single tab/window blocked.' : null,
          ...overrides,
        };
    dispatch({ type: 'UPDATE_PROCTOR_STATUS', status });
  };

  useEffect(() => {
    if (!isActiveParticipant || !myId || match.status === 'finished') return;
    pushProctorStatus();
    const timer = window.setInterval(() => pushProctorStatus(), 12_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveParticipant, myId, match.id, match.status, screenStream, cameraStream, displaySurface, blockedNotMonitor]);

  // Browser telemetry (tab switches, blur, fullscreen exit) — completely disabled for the Host!
  useEffect(() => {
    if (!isActiveParticipant || !myId || match.status !== 'live' || isHost) return;

    const logEv = (
      type: 'tab_hidden' | 'tab_visible' | 'window_blur' | 'fullscreen_exit',
      severity: 'info' | 'warn' | 'critical',
      message: string,
      suspicionDelta: number
    ) => {
      if (suspicionDelta > 0) setSuspicionLocal((s) => s + suspicionDelta);
      dispatch({
        type: 'ADD_INTEGRITY_EVENT',
        event: {
          id: uid('ev'),
          matchId: match.id,
          playerId: myId,
          type,
          severity,
          message,
          suspicionDelta,
          timestamp: Date.now(),
          ply: movesLenRef.current,
        },
      });
    };

    const onVis = () => {
      if (document.hidden) {
        tabSwitchCountRef.current += 1;
        awayStartRef.current = Date.now();
        // Playing Host coordinates matches/players across tabs — log neutrally with 0 suspicion points
        if (isHost) {
          logEv('tab_hidden', 'info', `Host switched tab to coordinate (#${tabSwitchCountRef.current})`, 0);
        } else {
          logEv('tab_hidden', 'warn', `Switched away from tab (#${tabSwitchCountRef.current})`, 10);
        }
        pushProctorStatus({ tabVisible: false });
      } else {
        let awaySec = 0;
        if (awayStartRef.current) {
          const delta = Date.now() - awayStartRef.current;
          totalAwayMsRef.current += delta;
          awaySec = Math.round(delta / 1000);
          awayStartRef.current = null;
        }
        logEv('tab_visible', 'info', `Returned to tab after ${awaySec}s`, 0);
        pushProctorStatus({ tabVisible: true });
      }
    };

    const onBlur = () => {
      blurCountRef.current += 1;
      if (!document.hidden && blurCountRef.current <= 12) {
        if (isHost) {
          logEv('window_blur', 'info', `Host window blurred while coordinating (#${blurCountRef.current})`, 0);
        } else {
          logEv('window_blur', 'warn', `Window lost focus / Alt-Tab (#${blurCountRef.current})`, 5);
        }
      }
      pushProctorStatus();
    };

    const onFs = () => {
      if (!document.fullscreenElement) {
        logEv('fullscreen_exit', 'info', 'Exited fullscreen mode', 5);
      }
      pushProctorStatus({ fullscreen: Boolean(document.fullscreenElement) });
    };

    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onFs);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveParticipant, myId, match.id, match.status, isHost]);

  // Spectator/Host-only Stockfish Eval (NEVER runs for active participants or players with another live match!)
  useEffect(() => {
    if (evalLocked || !spectatorEvalOn) {
      if (evalEngineRef.current) {
        evalEngineRef.current.destroy();
        evalEngineRef.current = null;
      }
      return;
    }
    let cancelled = false;
    if (!evalEngineRef.current) evalEngineRef.current = new StockfishClient();
    const targetFen =
      viewPly === null ? match.fen : viewPly === -1 ? START_FEN : match.moves[viewPly]?.fen || match.fen;
    evalEngineRef.current
      .evaluate(targetFen, 9, 650)
      .then((res) => {
        if (!cancelled) setSpectatorEval({ cp: res.cp, mate: res.mate });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [evalLocked, spectatorEvalOn, match.fen, viewPly, match.moves]);

  // Screen Share handler (Strict Entire-Screen for regular players; Window / Tab / Screen allowed ONLY for Host)
  const handleEnableScreen = async () => {
    setProctorError('');
    setBlockedNotMonitor(false);
    const res = await requestScreenCapture({ allowWindowOrTab: isHost });

    if (!isHost && res.blockedNotMonitor) {
      // Stream already stopped inside requestScreenCapture!
      stopStream(screenStream);
      setScreenStream(null);
      setDisplaySurface(res.displaySurface);
      setBlockedNotMonitor(true);
      setProctorError(
        res.error || 'ENTIRE SCREEN REQUIRED — Single tab/window sharing is blocked.'
      );
      setSuspicionLocal((s) => s + 25);
      playAlertSound();

      if (myId) {
        await dispatch({
          type: 'ADD_INTEGRITY_EVENT',
          event: {
            id: uid('ev'),
            matchId: match.id,
            playerId: myId,
            type: 'screen_not_monitor',
            severity: 'critical',
            message: `Blocked single-${res.displaySurface} share attempt (+25 suspicion pts)`,
            suspicionDelta: 25,
            timestamp: Date.now(),
            ply: movesLenRef.current,
          },
        });
        if (matchStatusRef.current === 'live') {
          await dispatch({
            type: 'PAUSE_MATCH',
            matchId: match.id,
            reason: `Auto-paused: attempted ${res.displaySurface} share instead of Entire Screen`,
          });
        } else {
          await dispatch({ type: 'PLAYER_READY', matchId: match.id, playerId: myId, ready: false });
        }
        pushProctorStatus({
          screenActive: false,
          displaySurface: res.displaySurface,
          ready: false,
          blockedReason: 'Single tab/window share blocked',
        });
      }
      return;
    }

    if (!res.stream) {
      setProctorError(
        res.error || (isHost ? 'Could not start screen share.' : 'Could not start Entire Screen share.')
      );
      return;
    }

    const activeSurface = isHost ? res.displaySurface : 'monitor';
    stopStream(screenStream);
    setScreenStream(res.stream);
    setDisplaySurface(activeSurface);
    setBlockedNotMonitor(false);

    const track = res.stream.getVideoTracks()[0];
    if (track) {
      track.onended = () => {
        setScreenStream(null);
        setDisplaySurface('unknown');
        if (isHost) {
          // Host can switch shared windows/tabs freely without alerts, suspicion points, or logs
          if (myId) {
            if (needsScreen && matchStatusRef.current !== 'live') {
              dispatch({ type: 'PLAYER_READY', matchId: match.id, playerId: myId, ready: false });
            }
            pushProctorStatus({
              screenActive: false,
              displaySurface: 'unknown',
              ...(needsScreen && matchStatusRef.current !== 'live' ? { ready: false } : {}),
            });
          }
          return;
        }
        playAlertSound();
        if (myId) {
          setSuspicionLocal((s) => s + 30);
          dispatch({
            type: 'ADD_INTEGRITY_EVENT',
            event: {
              id: uid('ev'),
              matchId: match.id,
              playerId: myId,
              type: 'screen_stopped',
              severity: 'critical',
              message: 'Stopped sharing Entire Screen mid-match (+30 suspicion pts)',
              suspicionDelta: 30,
              timestamp: Date.now(),
              ply: movesLenRef.current,
            },
          });
          if (matchStatusRef.current === 'live') {
            dispatch({
              type: 'PAUSE_MATCH',
              matchId: match.id,
              reason: 'Auto-paused: Entire Screen share stopped',
            });
            pushProctorStatus({ screenActive: false, displaySurface: 'unknown' });
          } else {
            if (needsScreen) {
              dispatch({ type: 'PLAYER_READY', matchId: match.id, playerId: myId, ready: false });
            }
            pushProctorStatus({
              screenActive: false,
              displaySurface: 'unknown',
              ...(needsScreen ? { ready: false } : {}),
            });
          }
        }
      };
    }

    pushProctorStatus({ screenActive: true, displaySurface: activeSurface, blockedReason: null });
  };

  const handleEnableCamera = async () => {
    setProctorError('');
    const res = await requestCameraCapture();
    if (!res.stream) {
      setProctorError(res.error || 'Could not access webcam.');
      return;
    }
    stopStream(cameraStream);
    setCameraStream(res.stream);
    const track = res.stream.getVideoTracks()[0];
    if (track) {
      track.onended = () => {
        setCameraStream(null);
        if (isHost) {
          if (myId) {
            if (needsCamera && matchStatusRef.current !== 'live') {
              dispatch({ type: 'PLAYER_READY', matchId: match.id, playerId: myId, ready: false });
            }
            pushProctorStatus({
              cameraActive: false,
              ...(needsCamera && matchStatusRef.current !== 'live' ? { ready: false } : {}),
            });
          }
          return;
        }
        if (myId) {
          setSuspicionLocal((s) => s + 20);
          dispatch({
            type: 'ADD_INTEGRITY_EVENT',
            event: {
              id: uid('ev'),
              matchId: match.id,
              playerId: myId,
              type: 'camera_stopped',
              severity: 'critical',
              message: 'Webcam disconnected mid-match (+20 suspicion pts)',
              suspicionDelta: 20,
              timestamp: Date.now(),
              ply: movesLenRef.current,
            },
          });
          if (matchStatusRef.current === 'live' && needsCamera) {
            dispatch({
              type: 'PAUSE_MATCH',
              matchId: match.id,
              reason: 'Auto-paused: Webcam disconnected',
            });
            pushProctorStatus({ cameraActive: false });
          } else {
            if (needsCamera && matchStatusRef.current !== 'live') {
              dispatch({ type: 'PLAYER_READY', matchId: match.id, playerId: myId, ready: false });
            }
            pushProctorStatus({
              cameraActive: false,
              ...(needsCamera && matchStatusRef.current !== 'live' ? { ready: false } : {}),
            });
          }
        }
      };
    }
    pushProctorStatus({ cameraActive: true });
  };

  const matchRef = useRef(match);
  matchRef.current = match;

  const handlePlayerMove = React.useCallback(
    async (from: string, to: string, promotion?: string) => {
      const m = matchRef.current;
      if (!isActiveParticipant || !currentPlayerId || m.status !== 'live') return false;
      setMoveError('');

      // Apply move optimistically (0ms visual response!) while scoped RTDB transaction confirms
      let optimisticNext: { baseFen: string; fen: string; from: string; to: string; san: string; submittedAt: number } | null = null;
      try {
        const preview = new Chess(m.fen);
        const mv = preview.move({
          from,
          to,
          promotion: (promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
        });
        if (mv) {
          const nextFen = preview.fen();
          optimisticNext = {
            baseFen: m.fen,
            fen: nextFen,
            from: mv.from,
            to: mv.to,
            san: mv.san,
            submittedAt: getServerNow(),
          };
          optimisticSoundedFenRef.current = nextFen;
          if (mv.san.includes('#') || mv.san.includes('+')) playCheckSound();
          else if (mv.san.includes('=')) playPromoteSound();
          else if (mv.san === 'O-O' || mv.san === 'O-O-O') playCastleSound();
          else if (mv.san.includes('x')) playCaptureSound();
          else playMoveSound();
          setOptimisticMove(optimisticNext);
        }
      } catch {
        // Let authoritative action validate cleanly
      }

      const res = await dispatch({
        type: 'MAKE_MOVE',
        matchId: m.id,
        playerId: currentPlayerId,
        from,
        to,
        promotion,
      });
      if (!res.ok) {
        if (optimisticNext) {
          optimisticSoundedFenRef.current = null;
          setOptimisticMove((prev) => (prev?.fen === optimisticNext!.fen ? null : prev));
        }
        setMoveError(res.error || 'Move could not be saved — please try again.');
      }
      return res.ok;
    },
    [isActiveParticipant, currentPlayerId, dispatch, getServerNow]
  );

  const handlePremovesChange = React.useCallback(
    (next: QueuedPremove[]) => {
      if (next.length > premovesRef.current.length) playPremoveSound();
      setPremoves(next);
    },
    []
  );

  const handleReadyClick = async () => {
    if (!myId || !proctorReady) return;
    await dispatch({ type: 'PLAYER_READY', matchId: match.id, playerId: myId, ready: true });
    pushProctorStatus({ ready: true });
  };

  // Board display (instant optimistic preview while awaiting scoped RTDB confirmation!)
  const shownFen =
    viewPly === null
      ? activeOptimistic?.fen || match.fen
      : viewPly === -1
      ? START_FEN
      : matchMoves[viewPly]?.fen || match.fen;
  const lastMoveFrom =
    viewPly === null && activeOptimistic
      ? activeOptimistic.from
      : history.effectivePly >= 0 && matchMoves[history.effectivePly]
      ? matchMoves[history.effectivePly].from
      : null;
  const lastMoveTo =
    viewPly === null && activeOptimistic
      ? activeOptimistic.to
      : history.effectivePly >= 0 && matchMoves[history.effectivePly]
      ? matchMoves[history.effectivePly].to
      : null;
  const lastMoveObj = useMemo(
    () => (lastMoveFrom && lastMoveTo ? { from: lastMoveFrom, to: lastMoveTo } : null),
    [lastMoveFrom, lastMoveTo]
  );

  const captureMovesSlice = useMemo(
    () => (history.effectivePly >= 0 ? matchMoves.slice(0, history.effectivePly + 1) : []),
    [matchMoves, history.effectivePly]
  );
  const captureSummary = useCaptureSummary(shownFen, captureMovesSlice);
  const opening = useMemo(() => detectOpening(matchMoves.map((m) => m.san)), [matchMoves]);

  const topColor: Color = orientation === 'w' ? 'b' : 'w';
  const bottomColor: Color = orientation;
  const topPlayer = topColor === 'w' ? whitePlayer : blackPlayer;
  const bottomPlayer = bottomColor === 'w' ? whitePlayer : blackPlayer;
  const topTrust = topColor === 'w' ? whiteTrust : blackTrust;
  const bottomTrust = bottomColor === 'w' ? whiteTrust : blackTrust;
  const topClock = topColor === 'w' ? clocks.w : clocks.b;
  const bottomClock = bottomColor === 'w' ? clocks.w : clocks.b;
  const EMPTY_PREMOVES = useMemo<QueuedPremove[]>(() => [], []);
  const boardPremoves = history.isViewingHistory ? EMPTY_PREMOVES : premoves;

  const topTurn = match.status === 'live' && (activeOptimistic ? topColor !== playerColor : match.turn === topColor);
  const bottomTurn = match.status === 'live' && (activeOptimistic ? bottomColor !== playerColor : match.turn === bottomColor);
  const topMat = getSideMaterial(captureSummary, topColor);
  const bottomMat = getSideMaterial(captureSummary, bottomColor);
  const topCaptured = topMat.captured;
  const bottomCaptured = bottomMat.captured;
  const topAdv = topMat.advantage;
  const bottomAdv = bottomMat.advantage;

  const rawMatchChat = chatMessages.filter((c) => c.matchId === match.id);
  const hideSpectatorComms =
    (isActiveParticipant && match.status !== 'finished') || (!isActiveParticipant && engineLocked);
  // Fair Play Isolation: active players ONLY see Host + the two match participants (NEVER third-party roster spectators!)
  const participantEmails = new Set(
    [whitePlayer?.email, blackPlayer?.email].map((e) => (e || '').trim().toLowerCase()).filter(Boolean)
  );
  const matchChat = hideSpectatorComms
    ? rawMatchChat.filter((c) => {
        if (c.senderRole === 'host') return true;
        if (c.senderRole !== 'player') return false;
        const em = (c.senderEmail || '').trim().toLowerCase();
        return Boolean(em && participantEmails.has(em));
      })
    : rawMatchChat;
  const matchReactions = hideSpectatorComms
    ? []
    : reactions.filter((r) => r.matchId === match.id && getServerNow() - r.timestamp < 2800);

  const renderPlayerBar = (
    player: typeof whitePlayer,
    trust: typeof whiteTrust,
    color: Color,
    clockMs: number,
    isTurn: boolean,
    captured: string[],
    adv: number
  ) => {
    const lowTime = clockMs < 20_000;
    const pStatus = player ? (tournament.proctorStatuses || {})[`${match.id}:${player.id}`] : undefined;
    const baseMin = Math.round(
      ((color === 'w' ? match.whiteBaseMs : match.blackBaseMs) || 600_000) / 60_000
    );
    const incSec = Math.round(
      ((color === 'w' ? match.whiteIncrementMs : match.blackIncrementMs) ?? 3000) / 1000
    );

    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#181d27] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <PlayerAvatar player={player} size="md" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-extrabold text-white">
                {player?.name || (color === 'w' ? 'White TBD' : 'Black TBD')}
              </span>
              {player && (
                <>
                  <span className="font-mono-tabular text-[11px] font-semibold text-slate-400">
                    ({player.elo})
                  </span>
                  {!isFreeTournament && !tournament.isFreeTournament && (
                    <EntryTierBadge tier={player.entryTier} compact />
                  )}
                  <DisciplineBadge status={player.disciplineStatus} />
                  {trust && <TrustBadge trust={trust} />}
                </>
              )}
              {pStatus?.screenActive && player && (hostPlayerIds.has(player.id) || pStatus.displaySurface === 'monitor') && (
                <MonitorUp className="h-3.5 w-3.5 text-emerald-400" />
              )}
              {pStatus?.cameraActive && <Camera className="h-3.5 w-3.5 text-emerald-400" />}
            </div>
            <div className="mt-0.5">
              <CapturedPiecesStrip
                captured={captured}
                advantage={adv}
                hasAnyCaptures={topMat.hasAnyCaptures}
                labelPrefix={`${baseMin}+${incSec}`}
                compact
              />
            </div>
          </div>
        </div>

        <div
          className={`font-mono-tabular flex min-w-[88px] items-center justify-center rounded-xl px-3 py-1.5 text-lg font-black tracking-tight transition sm:min-w-[106px] sm:text-xl ${
            isTurn
              ? lowTime
                ? 'animate-low-time bg-red-600 text-white'
                : color === 'w'
                ? 'bg-slate-100 text-slate-950 shadow'
                : 'bg-[#0b0e14] text-white ring-2 ring-emerald-400'
              : 'bg-[#131720] text-slate-500'
          }`}
        >
          {formatClock(clockMs)}
        </div>
      </div>
    );
  };

  // Proctor Feed tile renderer for Spectators & Host
  const renderFeedCard = (player: typeof whitePlayer, label: string) => {
    if (!player) return null;
    const remote = isHost ? hostRemoteStreams[player.id] : null;
    const snap = snapshots[player.id];
    const st = proctorStatusesMap[`${match.id}:${player.id}`];
    const frameAgeSec = snap ? Math.max(0, Math.round((getServerNow() - snap.updatedAt) / 1000)) : null;
    const hasP2P = Boolean(remote?.screen || remote?.camera);
    const hasFreshSnap = Boolean(snap && frameAgeSec !== null && frameAgeSec < 15);
    const hasScreenFeed = Boolean(remote?.screen || snap?.screenDataUrl);
    const hasCamFeed = Boolean(remote?.camera || snap?.cameraDataUrl);

    let statusLabel = 'Waiting for player feed';
    let statusTone: 'live' | 'sync' | 'off' = 'off';
    if (hasP2P) {
      statusLabel = 'LIVE P2P';
      statusTone = 'live';
    } else if (hasFreshSnap && hasScreenFeed) {
      statusLabel = snap?.source === 'host_relay' ? 'LIVE RELAY' : 'LIVE CAM';
      statusTone = 'live';
    } else if (hasFreshSnap && hasCamFeed) {
      statusLabel = 'LIVE CAM';
      statusTone = 'live';
    } else if (st?.screenActive || st?.cameraActive) {
      statusLabel = 'Connecting...';
      statusTone = 'sync';
    } else if (hasScreenFeed || hasCamFeed) {
      statusLabel = snap?.source === 'host_relay' ? 'LIVE RELAY' : 'LIVE CAM';
      statusTone = 'sync';
    }

    return (
      <div key={player.id} className="overflow-hidden rounded-xl border border-white/10 bg-[#131720]">
        <div className="flex items-center justify-between gap-2 border-b border-white/8 px-3 py-2 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5 font-bold text-white">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                statusTone === 'live'
                  ? 'animate-pulse-soft bg-emerald-400'
                  : statusTone === 'sync'
                  ? 'bg-amber-400'
                  : 'bg-slate-500'
              }`}
            />
            <span className="truncate">{player.name}</span>
            <span className="text-[10px] font-normal text-slate-400">({label})</span>
          </div>
          <span
            className={`font-mono-tabular shrink-0 rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider ${
              statusTone === 'live'
                ? 'bg-emerald-500/20 text-emerald-300'
                : statusTone === 'sync'
                ? 'bg-amber-500/20 text-amber-200'
                : 'bg-white/5 text-slate-400'
            }`}
          >
            {statusLabel}
            {!hasP2P && frameAgeSec !== null && (hasScreenFeed || hasCamFeed) ? ` ${frameAgeSec}s` : ''}
          </span>
        </div>

        <div className="relative aspect-video w-full bg-black">
          {feedsPaused ? (
            <div className="flex h-full items-center justify-center text-[11px] text-slate-500">
              Feed paused (low bandwidth)
            </div>
          ) : remote?.screen ? (
            <button
              type="button"
              onClick={() => setExpandedFeed({ playerId: player.id, playerName: player.name, kind: 'screen' })}
              className="group relative block h-full w-full cursor-pointer"
              title="Click to expand Entire Screen"
            >
              <VideoPreview stream={remote.screen} className="h-full w-full object-contain" />
              <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-200 backdrop-blur-sm">
                <MonitorUp className="h-2.5 w-2.5 text-emerald-400" /> Screen
              </span>
            </button>
          ) : snap?.screenDataUrl ? (
            <button
              type="button"
              onClick={() => setExpandedFeed({ playerId: player.id, playerName: player.name, kind: 'screen' })}
              className="group relative block h-full w-full cursor-pointer"
              title="Click to expand Entire Screen"
            >
              <img src={snap.screenDataUrl} alt={`${player.name} screen`} className="h-full w-full object-contain" />
              <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-200 backdrop-blur-sm">
                <MonitorUp className="h-2.5 w-2.5 text-emerald-400" /> Screen
              </span>
            </button>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-1 px-3 text-center text-[11px] text-slate-500">
              <Monitor className="h-5 w-5 opacity-50" />
              <span>
                {match.proctorPolicy === 'honor'
                  ? 'Honor Mode'
                  : st?.screenActive
                  ? 'Connecting...'
                  : 'Waiting for player feed'}
              </span>
            </div>
          )}

          {!feedsPaused && hasCamFeed && (
            <button
              type="button"
              onClick={() => setExpandedFeed({ playerId: player.id, playerName: player.name, kind: 'camera' })}
              className="group absolute bottom-2 right-2 w-24 cursor-pointer overflow-hidden rounded-lg border-2 border-emerald-400/85 bg-black shadow-xl transition hover:scale-[1.03] sm:w-28"
              title="Click to expand webcam"
            >
              {remote?.camera ? (
                <VideoPreview stream={remote.camera} className="aspect-video w-full object-cover" />
              ) : (
                <img src={snap!.cameraDataUrl!} alt={`${player.name} webcam`} className="aspect-video w-full object-cover" />
              )}
              <span className="absolute bottom-0.5 left-0.5 inline-flex items-center gap-0.5 rounded bg-black/80 px-1 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-emerald-300">
                <Camera className="h-2 w-2" /> Cam
              </span>
            </button>
          )}
        </div>
      </div>
    );
  };

  // Desktop-required guard ONLY for active players entering a proctored match on mobile/narrow devices
  if (isActiveParticipant && match.proctorPolicy !== 'honor' && !desktopCapable && match.status !== 'finished') {
    return (
      <div className="surface-card mx-auto max-w-lg p-8 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300">
          <Laptop className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-black text-white">Desktop Browser Required for Proctored Match</h2>
        <p className="mt-2 text-xs leading-relaxed text-slate-300">
          This match is currently set to <strong>{match.proctorPolicy === 'screen-only' ? 'Entire Screen Only' : 'Strict (Entire Screen + Webcam)'}</strong>,
          which mobile browsers do not support. Use a laptop/PC (Chrome, Edge, or Brave) — <strong>or ask the Host to switch this match to Honor Mode (Mobile OK)</strong> in{' '}
          <strong>Host Panel → Matches &amp; Clocks</strong>.
        </p>
        <p className="mt-2 text-[11px] text-slate-400">
          Hub, Standings, Playoffs, Play Friend, and Spectator Mode are always mobile-friendly!
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {isHost && (
            <button
              type="button"
              onClick={() =>
                dispatch({ type: 'CONFIGURE_MATCH', matchId: match.id, proctorPolicy: 'honor' })
              }
              className="btn-chess-primary px-5 py-2.5 text-sm"
            >
              Switch This Match to Honor Mode (Mobile OK)
            </button>
          )}
          <button type="button" onClick={onBack} className="btn-chess-secondary px-6 py-2.5 text-sm">
            Return to Standings
          </button>
        </div>
      </div>
    );
  }

  const moveRows: Array<{ num: number; w?: MatchGame['moves'][0]; b?: MatchGame['moves'][0] }> = [];
  for (let i = 0; i < matchMoves.length; i += 2) {
    moveRows.push({ num: Math.floor(i / 2) + 1, w: matchMoves[i], b: matchMoves[i + 1] });
  }

  const showProctorGate =
    isActiveParticipant &&
    (match.status === 'waiting' || match.status === 'pending') &&
    match.whiteId &&
    match.blackId;

  const isOpponentDrawOffer =
    isActiveParticipant &&
    match.status === 'live' &&
    match.drawOfferFrom &&
    match.drawOfferFrom !== playerColor;

  const isOpponentTakebackOffer =
    isActiveParticipant &&
    match.status === 'live' &&
    match.takebackOfferFrom &&
    match.takebackOfferFrom !== playerColor;

  const canRequestTakeback =
    isActiveParticipant &&
    match.status === 'live' &&
    tournament.allowTakebacks &&
    matchMoves.some((mv) => mv.color === playerColor);

  return (
    <div className="space-y-3">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/8 bg-[#181d27] px-3.5 py-2.5">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onBack} className="btn-chess-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs">
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold text-white sm:text-sm">
              <span>{match.roundName}</span>
              {match.status === 'live' && (
                <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase">
                  <span className="animate-pulse-soft h-1.5 w-1.5 rounded-full bg-white" /> Live
                </span>
              )}
              {match.status === 'paused' && (
                <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950">
                  PAUSED
                </span>
              )}
              {match.isArmageddon && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                  ARMAGEDDON
                </span>
              )}
            </div>
            <div className="font-mono-tabular text-[11px] text-slate-400">
              {getMatchClockLabel(match)} • Game #{match.gameNumber}
              {match.scheduledLabel ? ` • ${match.scheduledLabel}` : ''}
              {opening ? ` • ${opening.name}` : ''}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isHost &&
            (match.status === 'live' ||
              match.status === 'paused' ||
              match.status === 'waiting' ||
              match.status === 'pending') && (
            <>
              {(match.status === 'waiting' || match.status === 'pending') &&
                match.whiteId &&
                match.blackId && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'START_MATCH', matchId: match.id })}
                  className={`btn-chess-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs ${
                    match.whiteReady && match.blackReady
                      ? 'ring-2 ring-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.65)]'
                      : ''
                  }`}
                >
                  <Play className="h-3.5 w-3.5" /> Start Game (Start Clocks)
                </button>
              )}
              {match.status === 'live' && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'PAUSE_MATCH', matchId: match.id })}
                  className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs"
                >
                  <Pause className="h-3.5 w-3.5" /> Pause
                </button>
              )}
              {match.status === 'paused' && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'RESUME_MATCH', matchId: match.id })}
                  className="btn-chess-primary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs"
                >
                  <Play className="h-3.5 w-3.5" /> Resume
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'UPDATE_META', allowTakebacks: !tournament.allowTakebacks })
                }
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                  tournament.allowTakebacks
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/45'
                    : 'bg-[#202634] text-amber-200 ring-1 ring-amber-400/35 hover:bg-[#2a3347]'
                }`}
                title="Toggle opponent-approved Takebacks for tournament matches"
              >
                Takebacks {tournament.allowTakebacks ? 'ON' : 'OFF'}
              </button>
            </>
          )}

          {/* Eval Toggle STRICTLY Hidden from active participants and players in another live match */}
          {!evalLocked && (
            <button
              type="button"
              onClick={() => setSpectatorEvalOn((v) => !v)}
              className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                spectatorEvalOn
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50'
                  : 'bg-[#202634] text-slate-300 hover:bg-[#2a3347]'
              }`}
              title="Spectator/Host evaluation bar"
            >
              Eval {spectatorEvalOn ? 'ON' : 'OFF'}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              setSoundMuted(next);
            }}
            className="btn-chess-secondary p-2"
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <div className="relative">
            <button type="button" onClick={() => setShowThemes((s) => !s)} className="btn-chess-secondary p-2" title="Board theme">
              <Palette className="h-4 w-4" />
            </button>
            {showThemes && (
              <div className="absolute right-0 top-10 z-30 w-44 rounded-xl border border-white/10 bg-[#181d27] p-1.5 shadow-2xl">
                {(Object.keys(BOARD_THEMES) as BoardThemeId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      onThemeChange(id);
                      setShowThemes(false);
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold ${
                      themeId === id ? 'bg-emerald-500/20 text-white' : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <span className="flex h-4 w-4 overflow-hidden rounded-sm">
                      <span className="h-full w-1/2" style={{ background: BOARD_THEMES[id].light }} />
                      <span className="h-full w-1/2" style={{ background: BOARD_THEMES[id].dark }} />
                    </span>
                    {BOARD_THEMES[id].name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
              else document.documentElement.requestFullscreen?.().catch(() => {});
            }}
            className="btn-chess-secondary hidden p-2 sm:inline-flex"
            title="Fullscreen"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Parallel Live Boards Switcher */}
      {(() => {
        if (!onSelectMatch || (isActiveParticipant && match.status !== 'finished')) return null;
        const parallelBoards = allMatches
          .filter((m) => m.status === 'live' || m.status === 'waiting' || m.status === 'paused')
          .sort((a, b) => {
            const rank = (s: MatchGame['status']) => (s === 'live' ? 0 : s === 'waiting' ? 1 : 2);
            return rank(a.status) - rank(b.status) || a.round - b.round || a.position - b.position;
          });
        if (parallelBoards.length <= 1) return null;
        return (
          <div className="flex items-center gap-2 overflow-x-auto rounded-2xl border border-white/8 bg-[#131720] px-3 py-2">
            <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Parallel Boards ({parallelBoards.length})
            </span>
            <div className="flex items-center gap-1.5">
              {parallelBoards.map((bm) => {
                const wp = tournament.players.find((p) => p.id === bm.whiteId);
                const bp = tournament.players.find((p) => p.id === bm.blackId);
                const active = bm.id === match.id;
                const bothReady = bm.status === 'waiting' && bm.whiteReady && bm.blackReady;
                return (
                  <button
                    key={bm.id}
                    type="button"
                    onClick={() => onSelectMatch(bm.id)}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/20 text-white shadow'
                        : bm.status === 'live'
                        ? 'border-red-500/35 bg-[#181d27] text-slate-200 hover:border-emerald-400/50'
                        : 'border-white/10 bg-[#181d27] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        bm.status === 'live'
                          ? 'animate-pulse-soft bg-red-500'
                          : bothReady
                          ? 'bg-emerald-400'
                          : bm.status === 'waiting'
                          ? 'bg-sky-400'
                          : 'bg-amber-400'
                      }`}
                    />
                    <span className="text-[10px] uppercase text-slate-400">{bm.roundName}</span>
                    <span className="text-slate-600">•</span>
                    <span className="max-w-[160px] truncate text-white">
                      {wp?.name || 'TBD'} vs {bp?.name || 'TBD'}
                    </span>
                    <span className="text-slate-600">•</span>
                    <span
                      className={`text-[10px] uppercase ${
                        bm.status === 'live'
                          ? 'text-red-300'
                          : bothReady
                          ? 'text-emerald-300'
                          : bm.status === 'waiting'
                          ? 'text-sky-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {bm.status === 'live'
                        ? 'Live'
                        : bothReady
                        ? 'Both Ready'
                        : bm.status === 'waiting'
                        ? 'Check-In'
                        : 'Paused'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Equal Chess Scoring Strip (league matches) */}
      {whitePlayer && blackPlayer && match.stage === 'league' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#131720] px-4 py-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-200">
            <Sparkles className="h-3.5 w-3.5 text-[#fcd34d]" />
            <span>Equal Chess Scoring</span>
          </div>
          <div className="font-mono-tabular text-[11px] text-slate-300">
            Win: <span className="font-bold text-emerald-300">1.0</span>
            {' • '}
            Draw: <span className="font-bold text-amber-300">0.5</span>
            {' • '}
            Loss: <span className="font-bold text-slate-400">0.0</span>{' '}
            <span className="font-sans text-slate-400">(same for every player regardless of Elo)</span>
          </div>
        </div>
      )}

      {/* Playoff Series Score Strip (Bo3 Semifinals / Bo5 Grand Final) */}
      {match.stage === 'playoffs' && match.seriesId && ((match.seriesBestOf || 1) > 1 || Boolean(match.isTiebreak)) && (() => {
        const s = computePlayoffSeriesSummary(tournament.matches || {}, match.seriesId);
        if (!s) return null;
        const pA = s.playerAId ? tournament.players.find((p) => p.id === s.playerAId) : undefined;
        const pB = s.playerBId ? tournament.players.find((p) => p.id === s.playerBId) : undefined;
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f5b82e]/30 bg-[#261f10]/60 px-4 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-bold text-[#fcd34d]">
              <Trophy className="h-3.5 w-3.5" />
              {s.hasTiebreak ? (
                <>
                  <span>
                    {(s.regulationBestOf || s.bestOf) > 1
                      ? `Best of ${s.regulationBestOf || s.bestOf}`
                      : 'Single Match'}{' '}
                    + Tiebreak{match.isTiebreak ? ' • Tiebreak' : ` • Game ${match.seriesGame ?? 1}`}
                  </span>
                  <span className="text-[11px] font-semibold text-amber-200">(Sudden Death)</span>
                </>
              ) : (
                <>
                  <span>Best of {s.bestOf} Series • Game {match.seriesGame ?? 1}/{s.bestOf}</span>
                  <span className="text-[11px] font-semibold text-slate-300">(First to {s.targetPoints}.0)</span>
                </>
              )}
            </div>
            <div className="font-mono-tabular flex items-center gap-2 font-bold">
              <span className="text-white">{pA?.name || 'TBD'}</span>
              <span className="rounded bg-black/40 px-2 py-0.5 text-emerald-300">
                {s.scoreA.toFixed(1)} – {s.scoreB.toFixed(1)}
              </span>
              <span className="text-white">{pB?.name || 'TBD'}</span>
            </div>
          </div>
        );
      })()}

      {/* Bold Red Entire-Screen Blocked Alert (non-host players only) */}
      {isActiveParticipant && !isHost && blockedNotMonitor && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-red-500 bg-red-950/70 px-4 py-3 text-xs font-extrabold text-red-100 shadow-lg">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 shrink-0 text-red-400" />
            <span>
              ENTIRE SCREEN REQUIRED — Single tab/window sharing is blocked. Attempt logged (+25 Fair Play suspicion points).
            </span>
          </div>
          <button type="button" onClick={handleEnableScreen} className="btn-chess-danger px-3.5 py-1.5 text-xs">
            Share Entire Screen Now
          </button>
        </div>
      )}

      {/* Host Warning Banner (never shown for Host account) */}
      {isActiveParticipant && !isHost && myProctorStatus?.warningMessage && (
        <div className="flex items-center gap-2.5 rounded-xl border border-red-500/60 bg-red-500/15 px-4 py-2.5 text-xs font-bold text-red-200">
          <ShieldAlert className="h-4 w-4 shrink-0 text-red-400" />
          <span>HOST WARNING: {myProctorStatus.warningMessage}</span>
        </div>
      )}

      {/* Mid-Match Proctor Dropped Banner */}
      {isActiveParticipant && match.status !== 'finished' && match.status !== 'pending' && (!screenOk || !cameraOk) && (isHost || !blockedNotMonitor) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/60 bg-amber-500/15 px-4 py-2.5 text-xs font-bold text-amber-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              {!screenOk ? (isHost ? 'Screen share inactive. ' : 'Entire Screen share inactive. ') : ''}
              {!cameraOk ? 'Webcam inactive. ' : ''}
              {isHost
                ? 'Re-share a window, tab, or screen and webcam whenever ready.'
                : 'Enable both to maintain Fair Play compliance.'}
            </span>
          </div>
          <div className="flex gap-2">
            {!screenOk && (
              <button type="button" onClick={handleEnableScreen} className="btn-chess-primary px-3 py-1 text-xs">
                {isHost ? 'Share Window / Tab' : 'Share Entire Screen'}
              </button>
            )}
            {!cameraOk && (
              <button type="button" onClick={handleEnableCamera} className="btn-chess-secondary px-3 py-1 text-xs">
                Enable Webcam
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Layout */}
      <div className={`grid gap-4 ${!isActiveParticipant ? 'xl:grid-cols-[260px_minmax(0,1fr)_360px] lg:grid-cols-[minmax(0,1fr)_360px]' : 'lg:grid-cols-[minmax(0,1fr)_380px]'}`}>
        {/* Spectator & Host Proctor Video Wall (Left Rail on Desktop, Stacked on Mobile) */}
        {!isActiveParticipant && (
          <div className="order-2 space-y-3 xl:order-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-300">
                <MonitorUp className="h-4 w-4 text-emerald-400" />
                Live Proctor Feeds
              </div>
              <button
                type="button"
                onClick={() => setFeedsPaused((p) => !p)}
                className="cursor-pointer rounded-md bg-white/8 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:bg-white/15"
              >
                {feedsPaused ? 'Resume' : <span className="inline-flex items-center gap-1"><EyeOff className="h-3 w-3" /> Pause</span>}
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
              {renderFeedCard(whitePlayer, 'White')}
              {renderFeedCard(blackPlayer, 'Black')}
            </div>

            {isHost && (
              <div className="space-y-1.5 rounded-xl border border-white/8 bg-[#181d27] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#fcd34d]">
                  Quick Host Discipline
                </div>
                {[whitePlayer, blackPlayer].filter(Boolean).map((p) => (
                  <div key={p!.id} className="flex items-center justify-between gap-1 text-[11px]">
                    <span className="truncate font-semibold text-white">{p!.name}</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'CLEAR_PLAYER_FLAGS', playerId: p!.id })
                        }
                        className="cursor-pointer rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/35"
                        title="Clear coordination/disconnect flags & reset Trust to Verified"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const msg = window.prompt(`Issue warning to ${p!.name}:`, 'Keep Entire Screen shared and stay focused on the board.');
                          if (msg) dispatch({ type: 'ISSUE_WARNING', matchId: match.id, playerId: p!.id, message: msg });
                        }}
                        className="cursor-pointer rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/35"
                        title="Issue Warning"
                      >
                        Warn
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const reason = window.prompt(`Suspend ${p!.name} (reason):`, 'Pending proctor review');
                          if (reason) dispatch({ type: 'SUSPEND_PLAYER', playerId: p!.id, reason });
                        }}
                        className="cursor-pointer rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-bold text-orange-300 hover:bg-orange-500/35"
                        title="Suspend"
                      >
                        <PauseCircle className="inline h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const reason = window.prompt(`PERMANENTLY BAN ${p!.name} for cheating (reason):`, 'Fair Play Violation — Engine / Tab Switching');
                          if (reason) dispatch({ type: 'BAN_PLAYER', playerId: p!.id, reason });
                        }}
                        className="cursor-pointer rounded bg-red-600/25 px-1.5 py-0.5 text-[10px] font-bold text-red-300 hover:bg-red-600/45"
                        title="Permanently Ban (Cheating)"
                      >
                        <Ban className="inline h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Board Column */}
        <div className={`relative mx-auto flex w-full max-w-[650px] flex-col gap-2 ${!isActiveParticipant ? 'order-1 xl:order-2' : ''}`}>
          {renderPlayerBar(topPlayer, topTrust, topColor, topClock, topTurn, topCaptured, topAdv)}

          <div className="relative flex items-stretch gap-2">
            {!evalLocked && spectatorEvalOn && (
              <EvalBar cp={spectatorEval.cp} mate={spectatorEval.mate} orientation={orientation} />
            )}

            <div className="relative flex-1">
              <ChessBoard
                fen={shownFen}
                orientation={orientation}
                themeId={themeId}
                interactive={isActiveParticipant && match.status === 'live' && !history.isViewingHistory}
                playerColor={playerColor}
                allowPremoves={true}
                lastMove={lastMoveObj}
                premoves={boardPremoves}
                onPremovesChange={history.isViewingHistory ? undefined : handlePremovesChange}
                onMove={handlePlayerMove}
              />

              {/* Floating Spectator Cheer Bursts */}
              <div className="pointer-events-none absolute bottom-4 right-4 z-20 flex flex-col items-end">
                {matchReactions.map((r) => (
                  <div
                    key={r.id}
                    className="animate-float-up flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-3 py-1 text-xs font-extrabold text-[#fcd34d] shadow-lg backdrop-blur-sm"
                  >
                    <span>{r.emoji}</span>
                    <span className="text-[10px] font-semibold text-white">{r.senderName}</span>
                  </div>
                ))}
              </div>

              {/* Pre-Match Strict Proctor Check-In Gate */}
              {showProctorGate && (
                <div className="absolute inset-0 z-30 flex items-center justify-center rounded-md bg-[#0e1117]/92 p-4 backdrop-blur-sm">
                  <div className="surface-card w-full max-w-md p-5">
                    <div className="mb-3 flex items-center gap-2.5">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                        <ShieldCheck className="h-6 w-6" />
                      </div>
                      <div>
                        <h3 className="text-base font-extrabold text-white">Pre-Match Fair Play Gate</h3>
                        <p className="text-[11px] text-slate-400">
                          Mode: <span className="font-bold capitalize text-emerald-300">{(match.proctorPolicy || 'strict').replace('-', ' ')}</span>
                        </p>
                      </div>
                    </div>

                    <p className="mb-3 text-xs leading-relaxed text-slate-300">
                      {needsScreen
                        ? isHost
                          ? 'Host Mode: You can share a single Window or Browser Tab (or Entire Screen) plus your Webcam. Tab-switching, Alt-Tab, and fullscreen warnings are completely disabled and never recorded for the Host.'
                          : 'You must share your ENTIRE SCREEN (not a tab or window) and keep your Webcam active. Bandwidth is capped (480p@6fps screen, 240p@10fps cam) so your laptop stays fast.'
                        : 'Honor System enabled for this match.'}
                    </p>

                    <div className="space-y-2">
                      {needsScreen && (
                        <div className={`flex items-center justify-between gap-2 rounded-xl border p-3 ${!isHost && blockedNotMonitor ? 'border-red-500 bg-red-950/50' : 'border-white/10 bg-[#131720]'}`}>
                          <div className="flex items-center gap-2.5">
                            <MonitorUp className={`h-5 w-5 ${screenOk ? 'text-emerald-400' : !isHost && blockedNotMonitor ? 'text-red-400' : 'text-slate-400'}`} />
                            <div>
                              <div className="text-xs font-bold text-white">
                                {isHost ? 'Window / Tab / Screen (Host)' : 'Entire Screen Only'}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {screenOk
                                  ? isHost
                                    ? `Sharing ${displaySurface === 'browser' ? 'tab' : displaySurface === 'window' ? 'single window' : 'screen'} (Host)`
                                    : 'Full monitor verified'
                                  : !isHost && blockedNotMonitor
                                  ? 'BLOCKED — pick "Entire Screen" tab'
                                  : isHost
                                  ? 'Select a single Window, Tab, or Screen'
                                  : 'Select "Entire Screen" when prompted'}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleEnableScreen}
                            className={screenOk ? 'btn-chess-secondary px-3 py-1.5 text-xs' : 'btn-chess-primary px-3 py-1.5 text-xs'}
                          >
                            {screenOk ? 'Re-share' : isHost ? 'Share Window / Tab' : 'Share Screen'}
                          </button>
                        </div>
                      )}

                      {needsCamera && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#131720] p-3">
                          <div className="flex items-center gap-2.5">
                            <Camera className={`h-5 w-5 ${cameraOk ? 'text-emerald-400' : 'text-slate-400'}`} />
                            <div>
                              <div className="text-xs font-bold text-white">Webcam Feed</div>
                              <div className="text-[10px] text-slate-400">
                                {cameraOk ? 'Camera active (320×240)' : 'Broadcast to spectators & host'}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleEnableCamera}
                            className={cameraOk ? 'btn-chess-secondary px-3 py-1.5 text-xs' : 'btn-chess-primary px-3 py-1.5 text-xs'}
                          >
                            {cameraOk ? 'Reset' : 'Enable Cam'}
                          </button>
                        </div>
                      )}
                    </div>

                    {(screenStream || cameraStream) && (
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        {screenStream && (
                          <div className="overflow-hidden rounded-lg border border-white/10 bg-black">
                            <VideoPreview stream={screenStream} className="aspect-video w-full object-cover" />
                          </div>
                        )}
                        {cameraStream && (
                          <div className="overflow-hidden rounded-lg border border-white/10 bg-black">
                            <VideoPreview stream={cameraStream} className="aspect-video w-full object-cover" />
                          </div>
                        )}
                      </div>
                    )}

                    {proctorError && (
                      <div className="mt-3 rounded-xl border border-red-500/45 bg-red-500/15 px-3 py-2 text-[11px] font-bold text-red-200">
                        {proctorError}
                      </div>
                    )}

                    {match.whiteReady && match.blackReady && (
                      <div className="mt-3 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3 py-2 text-center text-xs font-extrabold text-emerald-200">
                        Both Players Ready — Waiting for Host to Start Game
                      </div>
                    )}

                    <div className="mt-3 text-[11px] text-slate-400">
                      White: <strong className={match.whiteReady ? 'text-emerald-400' : ''}>{match.whiteReady ? 'Ready' : 'Waiting'}</strong> • Black:{' '}
                      <strong className={match.blackReady ? 'text-emerald-400' : ''}>{match.blackReady ? 'Ready' : 'Waiting'}</strong>
                    </div>

                    <button
                      type="button"
                      disabled={!proctorReady || (playerColor === 'w' ? match.whiteReady : match.blackReady)}
                      onClick={handleReadyClick}
                      className="btn-chess-primary mt-3 flex w-full items-center justify-center gap-2 py-2.5 text-sm"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {match.whiteReady && match.blackReady
                        ? 'Both Players Ready — Waiting for Host to Start Game'
                        : (playerColor === 'w' ? match.whiteReady : match.blackReady)
                        ? 'Ready — Waiting for Opponent'
                        : 'Check In & Ready Up'}
                    </button>
                  </div>
                </div>
              )}

              {/* Finished Overlay */}
              {match.status === 'finished' && !finishedOverlayDismissed && (
                <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center rounded-md bg-black/65 p-4 backdrop-blur-[2px]">
                  <div className="animate-pop-in surface-card w-full max-w-sm p-5 text-center">
                    <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f5b82e]/15 text-[#fcd34d]">
                      {match.winnerId ? <Sparkles className="h-6 w-6" /> : <Handshake className="h-6 w-6" />}
                    </div>
                    <h3 className="text-xl font-black text-white">
                      {match.winnerId
                        ? `${tournament.players.find((p) => p.id === match.winnerId)?.name || 'Winner'} Won`
                        : 'Game Drawn'}
                    </h3>
                    <div className="mt-1 font-mono-tabular text-xs font-bold text-emerald-300">
                      {match.resultText} • {(match.endReason || '').replace(/_/g, ' ')}
                    </div>

                    <div className="mt-4 flex flex-col gap-2">
                      {matchMoves.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onReviewGame(match.id)}
                          className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm"
                        >
                          <Sparkles className="h-4 w-4" /> Open Game Review
                        </button>
                      )}
                      {isHost && match.stage === 'playoffs' && (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'REMATCH_MATCH', matchId: match.id, armageddon: false })}
                            className="btn-chess-secondary py-2 text-xs"
                          >
                            Rematch (Swap)
                          </button>
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'REMATCH_MATCH', matchId: match.id, armageddon: true })}
                            className="btn-chess-secondary py-2 text-xs text-[#fcd34d]"
                          >
                            Armageddon 5+0 vs 4+0
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setFinishedOverlayDismissed(true)}
                        className="btn-chess-secondary w-full py-2 text-xs"
                      >
                        Inspect Board &amp; Moves
                      </button>
                      <button type="button" onClick={onBack} className="cursor-pointer py-1.5 text-xs font-semibold text-slate-400 hover:text-white">
                        Back to Standings
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {renderPlayerBar(bottomPlayer, bottomTrust, bottomColor, bottomClock, bottomTurn, bottomCaptured, bottomAdv)}

          {isActiveParticipant && match.status === 'live' && history.isViewingHistory && (
            <button
              type="button"
              onClick={history.goLive}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/20 px-4 py-2 text-xs font-extrabold text-amber-100 transition hover:bg-amber-500/30"
            >
              <span>Viewing an earlier move — Board locked.</span>
              <span className="underline">Click here to return to Live (↓)</span>
            </button>
          )}

          {moveError && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-1.5 text-center text-xs text-red-200">
              <span className="flex-1">{moveError}</span>
              <button
                type="button"
                onClick={() => setMoveError('')}
                className="cursor-pointer font-bold text-red-300 hover:text-white"
              >
                ×
              </button>
            </div>
          )}

          {isOpponentDrawOffer && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-sky-500/50 bg-sky-500/15 px-4 py-2.5 text-xs font-bold text-white">
              <span>Opponent offered a draw.</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'RESPOND_DRAW', matchId: match.id, playerId: myId!, accept: true }).then((r) => {
                      if (!r.ok && r.error) setMoveError(r.error);
                    });
                  }}
                  className="btn-chess-primary px-3 py-1 text-xs"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'RESPOND_DRAW', matchId: match.id, playerId: myId!, accept: false }).then((r) => {
                      if (!r.ok && r.error) setMoveError(r.error);
                    });
                  }}
                  className="btn-chess-secondary px-3 py-1 text-xs"
                >
                  Decline
                </button>
              </div>
            </div>
          )}

          {isOpponentTakebackOffer && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-purple-500/50 bg-purple-500/15 px-4 py-2.5 text-xs font-bold text-white">
              <span>Opponent requested a takeback.</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'RESPOND_TAKEBACK', matchId: match.id, playerId: myId!, accept: true }).then((r) => {
                      if (!r.ok && r.error) setMoveError(r.error);
                    });
                  }}
                  className="btn-chess-primary px-3 py-1 text-xs"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'RESPOND_TAKEBACK', matchId: match.id, playerId: myId!, accept: false }).then((r) => {
                      if (!r.ok && r.error) setMoveError(r.error);
                    });
                  }}
                  className="btn-chess-secondary px-3 py-1 text-xs"
                >
                  Decline
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Sidebar: Moves / Chat / Fair Play Log */}
        <div className={`surface-card flex h-full min-h-[460px] flex-col overflow-hidden ${!isActiveParticipant ? 'order-3' : ''}`}>
          <div className="grid grid-cols-3 border-b border-white/8 bg-[#131720] text-xs font-bold">
            {[
              { id: 'moves' as const, label: 'Moves' },
              { id: 'chat' as const, label: `Chat (${matchChat.length})` },
              { id: 'info' as const, label: `Fair Play (${matchIntegrityEvents.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSidebarTab(t.id)}
                className={`cursor-pointer py-3 transition ${
                  sidebarTab === t.id
                    ? 'border-b-2 border-emerald-400 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {sidebarTab === 'moves' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div ref={history.listContainerRef} className="flex-1 overflow-y-auto p-3">
                {matchMoves.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center py-10 text-center text-xs text-slate-500">
                    {match.status === 'live'
                      ? "Game live — White's clock is running! White to make move 1."
                      : match.status === 'waiting' && match.whiteReady && match.blackReady
                      ? 'Both players ready — waiting for Host to start game.'
                      : 'Waiting for match start.'}
                  </div>
                ) : (
                  <div className="font-mono-tabular space-y-0.5 text-xs">
                    {moveRows.map((row) => (
                      <div
                        key={row.num}
                        className={`grid grid-cols-[34px_1fr_1fr] items-center rounded px-1.5 py-1 ${
                          row.num % 2 === 0 ? 'bg-white/[0.03]' : ''
                        }`}
                      >
                        <span className="text-slate-500">{row.num}.</span>
                        {row.w ? (
                          <button
                            type="button"
                            ref={(el) => history.registerMoveEl(row.w!.ply - 1, el)}
                            onClick={() => history.jumpToPly(row.w!.ply - 1)}
                            className={`cursor-pointer rounded px-2 py-0.5 text-left font-bold ${
                              history.effectivePly === row.w.ply - 1
                                ? 'bg-emerald-500/25 text-white ring-1 ring-emerald-500/40'
                                : 'text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            {row.w.san}
                          </button>
                        ) : (
                          <span />
                        )}
                        {row.b ? (
                          <button
                            type="button"
                            ref={(el) => history.registerMoveEl(row.b!.ply - 1, el)}
                            onClick={() => history.jumpToPly(row.b!.ply - 1)}
                            className={`cursor-pointer rounded px-2 py-0.5 text-left font-bold ${
                              history.effectivePly === row.b.ply - 1
                                ? 'bg-emerald-500/25 text-white ring-1 ring-emerald-500/40'
                                : 'text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            {row.b.san}
                          </button>
                        ) : (
                          <span />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <MoveHistoryControls
                history={history}
                totalMoves={matchMoves.length}
                className="border-t border-white/8 bg-[#131720] p-2.5"
              />
            </div>
          )}

          {sidebarTab === 'chat' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                <div className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-semibold ${
                  hideSpectatorComms
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                    : 'border-sky-500/25 bg-sky-500/10 text-sky-300'
                }`}>
                  {hideSpectatorComms
                    ? 'Fair Play Mode: Spectator messages & reactions are completely hidden from players during this match.'
                    : 'Spectator Chat is isolated — active players cannot see spectator messages or cheer bursts while playing.'}
                </div>
                {matchChat.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    <MessageSquare className="mx-auto mb-1.5 h-6 w-6 opacity-50" />
                    No messages yet.
                  </div>
                ) : (
                  matchChat.map((m) => (
                    <div key={m.id} className="rounded-lg bg-[#131720] px-2.5 py-2 text-xs">
                      <span
                        className={`mr-1.5 font-extrabold ${
                          m.senderRole === 'host'
                            ? 'text-[#fcd34d]'
                            : m.senderRole === 'player'
                            ? 'text-emerald-400'
                            : 'text-sky-400'
                        }`}
                      >
                        {m.senderName}
                      </span>
                      <span className="text-slate-200">{m.text}</span>
                    </div>
                  ))
                )}
              </div>

              {!hideSpectatorComms && (
                <div className="flex flex-wrap items-center justify-center gap-1 border-t border-white/8 bg-[#131720] px-2 py-2">
                  {QUICK_CHEERS.map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => onSendReaction(match.id, lbl)}
                      className="cursor-pointer rounded-md border border-white/10 bg-[#181d27] px-2 py-1 text-[10px] font-bold text-[#fcd34d] transition hover:bg-white/10"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}

              {(tournament.allowSpectatorChat || role !== 'spectator') ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatDraft.trim()) return;
                    onSendChat(match.id, chatDraft.trim());
                    setChatDraft('');
                  }}
                  className="flex gap-2 border-t border-white/8 p-2.5"
                >
                  <input
                    type="text"
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder={
                      hideSpectatorComms
                        ? 'Message opponent / Host...'
                        : role === 'spectator'
                        ? 'Chat with spectators (hidden from players)...'
                        : 'Send announcement / spectator chat...'
                    }
                    className="flex-1 rounded-xl border border-white/10 bg-[#0e1117] px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <button type="submit" className="btn-chess-primary px-3 py-1.5">
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              ) : (
                <div className="border-t border-white/8 p-2.5 text-center text-[11px] font-semibold text-slate-500">
                  Spectator chat is disabled by the Host.
                </div>
              )}
            </div>
          )}

          {sidebarTab === 'info' && (
            <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
              <div className="rounded-xl bg-[#131720] p-3">
                <div className="mb-2 font-extrabold text-white">Proctor Status</div>
                {[
                  { p: whitePlayer, trust: whiteTrust },
                  { p: blackPlayer, trust: blackTrust },
                ]
                  .filter((x) => x.p)
                  .map(({ p, trust }) => {
                    const st = proctorStatusesMap[`${match.id}:${p!.id}`];
                    const pIsHost = hostPlayerIds.has(p!.id);
                    return (
                      <div key={p!.id} className="mb-2 space-y-1 border-b border-white/5 pb-2 last:mb-0 last:border-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white">{p!.name}</span>
                          {trust && <TrustBadge trust={trust} showScore />}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 font-mono-tabular text-[10px] text-slate-400">
                          <span className={st?.screenActive && (pIsHost || st.displaySurface === 'monitor') ? 'text-emerald-400' : 'text-red-400'}>
                            Screen: {st?.screenActive ? st.displaySurface : 'OFF'}
                          </span>
                          <span className={st?.cameraActive ? 'text-emerald-400' : 'text-slate-500'}>
                            Cam: {st?.cameraActive ? 'ON' : 'OFF'}
                          </span>
                          {pIsHost ? (
                            <span className="text-emerald-300/90">Host (tab tracking off)</span>
                          ) : (
                            <span>Tabs: {st?.tabSwitchCount || 0}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>

              <div className="rounded-xl bg-[#131720] p-3">
                <div className="mb-2 font-extrabold text-white">
                  Integrity Log ({matchIntegrityEvents.length})
                </div>
                {matchIntegrityEvents.length === 0 ? (
                  <div className="text-emerald-400">Clean match — zero violations logged.</div>
                ) : (
                  <div className="space-y-1.5">
                    {[...matchIntegrityEvents].reverse().slice(0, 25).map((ev) => (
                      <div
                        key={ev.id}
                        className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                          ev.severity === 'critical'
                            ? 'bg-red-500/15 text-red-200'
                            : ev.severity === 'warn'
                            ? 'bg-amber-500/15 text-amber-200'
                            : 'bg-white/5 text-slate-300'
                        }`}
                      >
                        <span className="font-bold">
                          {tournament.players.find((p) => p.id === ev.playerId)?.name || 'Player'}:
                        </span>{' '}
                        {ev.message}
                        <span className="ml-1 font-mono-tabular opacity-60">
                          ({new Date(ev.timestamp).toLocaleTimeString()} • ply {ev.ply})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Footer Controls */}
          <div className="border-t border-white/8 bg-[#131720] p-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                className="btn-chess-secondary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs"
              >
                <FlipVertical className="h-3.5 w-3.5" /> Flip
              </button>

              {isActiveParticipant && match.status === 'live' && (
                <>
                  <button
                    type="button"
                    disabled={!canRequestTakeback || match.takebackOfferFrom === playerColor}
                    onClick={() => {
                      dispatch({ type: 'REQUEST_TAKEBACK', matchId: match.id, playerId: myId! }).then((r) => {
                        if (!r.ok && r.error) setMoveError(r.error);
                      });
                    }}
                    title={
                      !tournament.allowTakebacks
                        ? 'Takebacks are currently OFF — Host can enable them in the match header or Host Panel → Matches & Clocks'
                        : !matchMoves.some((mv) => mv.color === playerColor)
                        ? 'Make at least one move before requesting a takeback'
                        : match.takebackOfferFrom === playerColor
                        ? 'Takeback request sent to opponent'
                        : 'Request an opponent-approved takeback'
                    }
                    className="btn-chess-secondary flex flex-1 items-center justify-center gap-1 py-2 text-xs disabled:opacity-45"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    {!tournament.allowTakebacks
                      ? 'Takeback (Off)'
                      : match.takebackOfferFrom === playerColor
                      ? 'Sent'
                      : 'Takeback'}
                  </button>
                  <button
                    type="button"
                    disabled={match.drawOfferFrom === playerColor}
                    onClick={() => {
                      dispatch({ type: 'OFFER_DRAW', matchId: match.id, playerId: myId! }).then((r) => {
                        if (!r.ok && r.error) setMoveError(r.error);
                      });
                    }}
                    className="btn-chess-secondary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs disabled:opacity-50"
                  >
                    <Handshake className="h-3.5 w-3.5" />
                    {match.drawOfferFrom === playerColor ? 'Offered' : 'Draw'}
                  </button>
                  {resignConfirm ? (
                    <button
                      type="button"
                      onClick={() => {
                        setResignConfirm(false);
                        dispatch({ type: 'RESIGN', matchId: match.id, playerId: myId! });
                      }}
                      className="btn-chess-danger flex flex-1 items-center justify-center gap-1 py-2 text-xs"
                    >
                      Confirm
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setResignConfirm(true);
                        if (resignTimerRef.current !== null) window.clearTimeout(resignTimerRef.current);
                        resignTimerRef.current = window.setTimeout(() => {
                          resignTimerRef.current = null;
                          setResignConfirm(false);
                        }, 3500);
                      }}
                      className="btn-chess-secondary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs hover:text-red-400"
                    >
                      <Flag className="h-3.5 w-3.5" /> Resign
                    </button>
                  )}
                </>
              )}

              {matchMoves.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const cleanPgn = buildCleanMatchPgn(match, tournament);
                      navigator.clipboard?.writeText(cleanPgn).catch(() => {});
                      setCopiedPgn(true);
                      setTimeout(() => setCopiedPgn(false), 1600);
                    }}
                    className="btn-chess-secondary flex items-center justify-center gap-1 px-2.5 py-2 text-xs"
                    title="Copy En Croissant / Stockfish-ready PGN"
                  >
                    {copiedPgn ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const cleanPgn = buildCleanMatchPgn(match, tournament);
                      downloadTextFile(getMatchPgnFilename(match, tournament), cleanPgn);
                    }}
                    className="btn-chess-secondary flex items-center justify-center gap-1 px-2.5 py-2 text-xs"
                    title="Download .pgn file (import into En Croissant / Stockfish)"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  {match.status === 'finished' && (
                    <button
                      type="button"
                      onClick={() => onReviewGame(match.id)}
                      className="btn-chess-primary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs"
                    >
                      <Sparkles className="h-3.5 w-3.5" /> Review
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Expanded Click-to-Zoom Proctor Feed Modal */}
      {expandedFeed && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/95 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-base font-extrabold text-white">
              {expandedFeed.kind === 'screen' ? (
                <MonitorUp className="h-5 w-5 text-emerald-400" />
              ) : (
                <Camera className="h-5 w-5 text-emerald-400" />
              )}
              {expandedFeed.playerName} — {expandedFeed.kind === 'screen' ? 'Entire Screen Feed' : 'Webcam Feed'}
            </div>
            <button
              type="button"
              onClick={() => setExpandedFeed(null)}
              className="btn-chess-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <X className="h-4 w-4" /> Close
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-black">
            {expandedFeed.kind === 'screen' ? (
              isHost && hostRemoteStreams[expandedFeed.playerId]?.screen ? (
                <VideoPreview stream={hostRemoteStreams[expandedFeed.playerId].screen} className="max-h-full max-w-full object-contain" />
              ) : snapshots[expandedFeed.playerId]?.screenDataUrl ? (
                <img src={snapshots[expandedFeed.playerId].screenDataUrl!} alt="Expanded screen" className="max-h-full max-w-full object-contain" />
              ) : (
                <span className="text-sm text-slate-500">Feed unavailable</span>
              )
            ) : isHost && hostRemoteStreams[expandedFeed.playerId]?.camera ? (
              <VideoPreview stream={hostRemoteStreams[expandedFeed.playerId].camera} className="max-h-full max-w-full object-contain" />
            ) : snapshots[expandedFeed.playerId]?.cameraDataUrl ? (
              <img src={snapshots[expandedFeed.playerId].cameraDataUrl!} alt="Expanded camera" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-sm text-slate-500">Webcam unavailable</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
