import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Copy,
  Flag,
  FlipVertical,
  Handshake,
  Maximize2,
  MessageSquare,
  MonitorUp,
  Palette,
  Pause,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  formatClock,
  getLiveClocks,
  getMaterialDiff,
  uid,
} from '../chess/bracket';
import { detectOpening } from '../chess/openings';
import { ChessPiece } from '../chess/pieces';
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
import { TournamentAction } from '../chess/actions';
import { StockfishClient } from '../analysis/stockfishReview';
import {
  PlayerProctorBroadcaster,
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
  ProctorStatus,
  ReactionBurst,
  Tournament,
  UserRole,
  WebRTCSignal,
} from '../types/tournament';
import { ChessBoard, QueuedPremove } from './ChessBoard';
import { EvalBar } from './EvalBar';

interface MatchArenaProps {
  tournament: Tournament;
  match: MatchGame;
  role: UserRole;
  currentPlayerId?: string;
  displayName: string;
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
  onBackToBracket: () => void;
  onReviewGame: (matchId: string) => void;
}

const REACTION_EMOJIS = ['🔥', '😱', '👏', '🧠', '💀', '🍿'];

function VideoPreview({ stream, muted = true, className = '' }: { stream: MediaStream | null; muted?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream || null;
    }
  }, [stream]);
  if (!stream) return null;
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />;
}

export const MatchArena: React.FC<MatchArenaProps> = ({
  tournament,
  match,
  role,
  currentPlayerId,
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
  onBackToBracket,
  onReviewGame,
}) => {
  const isWhitePlayer = Boolean(currentPlayerId && match.whiteId === currentPlayerId && role === 'player');
  const isBlackPlayer = Boolean(currentPlayerId && match.blackId === currentPlayerId && role === 'player');
  const isActiveParticipant = isWhitePlayer || isBlackPlayer;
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
  const [moveError, setMoveError] = useState('');
  const [nowMs, setNowMs] = useState(getServerNow());
  const [viewPly, setViewPly] = useState<number | null>(null); // null = live

  // Spectator-only client-side Stockfish eval bar
  const [spectatorEvalOn, setSpectatorEvalOn] = useState(false);
  const [spectatorEval, setSpectatorEval] = useState<{ cp: number; mate: number | null }>({ cp: 0, mate: null });
  const evalEngineRef = useRef<StockfishClient | null>(null);

  // Proctor media capture (only active for participants)
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [displaySurface, setDisplaySurface] = useState<'monitor' | 'window' | 'browser' | 'unknown'>('unknown');
  const [proctorError, setProctorError] = useState('');
  const broadcasterRef = useRef<PlayerProctorBroadcaster | null>(null);
  const tabSwitchCountRef = useRef(0);
  const blurCountRef = useRef(0);
  const awayStartRef = useRef<number | null>(null);
  const totalAwayMsRef = useRef(0);
  const lastProcessedSignalRef = useRef<Set<string>>(new Set());
  const prevPlyRef = useRef(match.moves.length);
  const prevStatusRef = useRef(match.status);
  const lowTimeBeepedRef = useRef(false);
  const timeoutClaimedRef = useRef(false);
  const moveListEndRef = useRef<HTMLDivElement>(null);

  const needsScreen = isActiveParticipant && (match.proctorPolicy === 'strict' || match.proctorPolicy === 'screen-only');
  const needsCamera = isActiveParticipant && match.proctorPolicy === 'strict';
  const screenOk = !needsScreen || Boolean(screenStream && screenStream.getVideoTracks().some((t) => t.readyState === 'live'));
  const cameraOk = !needsCamera || Boolean(cameraStream && cameraStream.getVideoTracks().some((t) => t.readyState === 'live'));
  const proctorReady = screenOk && cameraOk;

  const myProctorStatus: ProctorStatus | undefined = myId
    ? tournament.proctorStatuses[`${match.id}:${myId}`]
    : undefined;

  useEffect(() => {
    if (playerColor) setOrientation(playerColor);
  }, [playerColor]);

  // Smooth clock ticker
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(getServerNow()), 100);
    return () => clearInterval(id);
  }, [getServerNow]);

  const clocks = getLiveClocks(match, nowMs);

  // Auto-claim timeout when a player's clock hits 0
  useEffect(() => {
    if (match.status !== 'live' || match.moves.length === 0) {
      timeoutClaimedRef.current = false;
      return;
    }
    if ((clocks.w <= 0 || clocks.b <= 0) && !timeoutClaimedRef.current) {
      timeoutClaimedRef.current = true;
      dispatch({ type: 'CLAIM_TIMEOUT', matchId: match.id });
    }
  }, [clocks.w, clocks.b, match.status, match.moves.length, match.id, dispatch]);

  // Low-time audio warning for current player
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

  // Sound effects on moves & match transitions
  useEffect(() => {
    if (prevStatusRef.current !== 'live' && match.status === 'live') {
      playGameStartSound();
    }
    if (prevStatusRef.current !== 'finished' && match.status === 'finished') {
      playGameEndSound();
      setPremoves([]);
    }
    prevStatusRef.current = match.status;

    if (match.moves.length > prevPlyRef.current) {
      const last = match.moves[match.moves.length - 1];
      if (last.san.includes('#') || last.san.includes('+')) playCheckSound();
      else if (last.san.includes('=')) playPromoteSound();
      else if (last.san === 'O-O' || last.san === 'O-O-O') playCastleSound();
      else if (last.san.includes('x')) playCaptureSound();
      else playMoveSound();
      setViewPly(null);
      moveListEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    prevPlyRef.current = match.moves.length;
  }, [match.moves.length, match.status, match.moves]);

  // Alert sound if host sends warning
  const prevWarningRef = useRef<string | null | undefined>(null);
  useEffect(() => {
    if (myProctorStatus?.warningMessage && myProctorStatus.warningMessage !== prevWarningRef.current) {
      playAlertSound();
    }
    prevWarningRef.current = myProctorStatus?.warningMessage;
  }, [myProctorStatus?.warningMessage]);

  // Auto-execute queued premove when it becomes our turn!
  useEffect(() => {
    if (!isActiveParticipant || !playerColor || match.status !== 'live') return;
    if (match.turn !== playerColor || premoves.length === 0) return;

    const [nextPm, ...rest] = premoves;
    const chess = new Chess(match.fen);
    try {
      const legal = chess.move({
        from: nextPm.from,
        to: nextPm.to,
        promotion: (nextPm.promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
      });
      if (!legal) {
        setPremoves([]);
        return;
      }
      setPremoves(rest);
      dispatch({
        type: 'MAKE_MOVE',
        matchId: match.id,
        playerId: currentPlayerId!,
        from: nextPm.from,
        to: nextPm.to,
        promotion: legal.promotion || nextPm.promotion,
      });
    } catch {
      setPremoves([]);
    }
  }, [match.fen, match.turn, match.status, premoves, isActiveParticipant, playerColor, match.id, currentPlayerId, dispatch]);

  // Initialize WebRTC broadcaster for active players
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

  // Handle incoming WebRTC signals from Host
  useEffect(() => {
    if (!broadcasterRef.current) return;
    for (const sig of incomingSignals) {
      if (lastProcessedSignalRef.current.has(sig.id)) continue;
      lastProcessedSignalRef.current.add(sig.id);
      broadcasterRef.current.handleSignal(sig).catch(() => {});
    }
  }, [incomingSignals]);

  // Cleanup captured streams when leaving arena
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  screenStreamRef.current = screenStream;
  cameraStreamRef.current = cameraStream;

  useEffect(() => {
    return () => {
      stopStream(screenStreamRef.current);
      stopStream(cameraStreamRef.current);
    };
  }, []);

  // Push Proctor Status heartbeat to host
  const pushProctorStatus = (overrides?: Partial<ProctorStatus>) => {
    if (!isActiveParticipant || !myId) return;
    const status: ProctorStatus = {
      playerId: myId,
      matchId: match.id,
      screenActive: Boolean(screenStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')),
      displaySurface,
      cameraActive: Boolean(cameraStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')),
      tabVisible: !document.hidden,
      fullscreen: Boolean(document.fullscreenElement),
      tabSwitchCount: tabSwitchCountRef.current,
      blurCount: blurCountRef.current,
      totalAwayMs: totalAwayMsRef.current,
      ready: playerColor === 'w' ? match.whiteReady : match.blackReady,
      updatedAt: Date.now(),
      online: true,
      warningMessage: myProctorStatus?.warningMessage || null,
      ...overrides,
    };
    dispatch({ type: 'UPDATE_PROCTOR_STATUS', status });
  };

  useEffect(() => {
    if (!isActiveParticipant || !myId || match.status === 'finished') return;
    pushProctorStatus();
    const timer = window.setInterval(() => pushProctorStatus(), 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveParticipant, myId, match.id, match.status, screenStream, cameraStream, displaySurface]);

  // Browser anti-cheat telemetry (tab switch, window blur, fullscreen exit)
  useEffect(() => {
    if (!isActiveParticipant || !myId || match.status !== 'live') return;

    const logEv = (
      type:
        | 'tab_hidden'
        | 'tab_visible'
        | 'window_blur'
        | 'fullscreen_exit',
      severity: 'info' | 'warn' | 'critical',
      message: string
    ) => {
      dispatch({
        type: 'ADD_INTEGRITY_EVENT',
        event: {
          id: uid('ev'),
          matchId: match.id,
          playerId: myId,
          type,
          severity,
          message,
          timestamp: Date.now(),
          ply: match.moves.length,
        },
      });
    };

    const onVis = () => {
      if (document.hidden) {
        tabSwitchCountRef.current += 1;
        awayStartRef.current = Date.now();
        logEv(
          'tab_hidden',
          'warn',
          `Switched away from tab (#${tabSwitchCountRef.current})`
        );
        pushProctorStatus({ tabVisible: false });
      } else {
        let awaySec = 0;
        if (awayStartRef.current) {
          const delta = Date.now() - awayStartRef.current;
          totalAwayMsRef.current += delta;
          awaySec = Math.round(delta / 1000);
          awayStartRef.current = null;
        }
        logEv('tab_visible', 'info', `Returned to tab after ${awaySec}s`);
        pushProctorStatus({ tabVisible: true });
      }
    };

    const onBlur = () => {
      blurCountRef.current += 1;
      if (!document.hidden && blurCountRef.current <= 12) {
        logEv('window_blur', 'warn', `Browser window lost focus (#${blurCountRef.current})`);
      }
      pushProctorStatus();
    };

    const onFs = () => {
      if (!document.fullscreenElement) {
        logEv('fullscreen_exit', 'info', 'Exited fullscreen mode');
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
  }, [isActiveParticipant, myId, match.id, match.status]);

  // Spectator-only live Stockfish evaluation
  useEffect(() => {
    if (isActiveParticipant || !spectatorEvalOn) {
      if (evalEngineRef.current) {
        evalEngineRef.current.destroy();
        evalEngineRef.current = null;
      }
      return;
    }
    let cancelled = false;
    if (!evalEngineRef.current) evalEngineRef.current = new StockfishClient();
    const targetFen = viewPly === null ? match.fen : match.moves[viewPly]?.fen || match.fen;
    evalEngineRef.current
      .evaluate(targetFen, 9, 650)
      .then((res) => {
        if (!cancelled) setSpectatorEval({ cp: res.cp, mate: res.mate });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isActiveParticipant, spectatorEvalOn, match.fen, viewPly, match.moves]);

  // Request screen share helper
  const handleEnableScreen = async () => {
    setProctorError('');
    const res = await requestScreenCapture();
    if (!res.stream) {
      setProctorError(res.error || 'Could not start screen share.');
      return;
    }
    stopStream(screenStream);
    setScreenStream(res.stream);
    setDisplaySurface(res.displaySurface);

    const track = res.stream.getVideoTracks()[0];
    if (track) {
      track.onended = () => {
        setScreenStream(null);
        if (myId) {
          dispatch({
            type: 'ADD_INTEGRITY_EVENT',
            event: {
              id: uid('ev'),
              matchId: match.id,
              playerId: myId,
              type: 'screen_stopped',
              severity: 'critical',
              message: 'Stopped sharing screen during match!',
              timestamp: Date.now(),
              ply: match.moves.length,
            },
          });
          pushProctorStatus({ screenActive: false });
        }
      };
    }

    if (res.displaySurface !== 'monitor' && myId) {
      setProctorError(
        `You shared a "${res.displaySurface}". Please share your ENTIRE SCREEN so the host can verify fair play.`
      );
      dispatch({
        type: 'ADD_INTEGRITY_EVENT',
        event: {
          id: uid('ev'),
          matchId: match.id,
          playerId: myId,
          type: 'screen_not_monitor',
          severity: 'warn',
          message: `Shared a ${res.displaySurface} instead of entire monitor`,
          timestamp: Date.now(),
          ply: match.moves.length,
        },
      });
    }
    pushProctorStatus({ screenActive: true, displaySurface: res.displaySurface });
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
        if (myId) {
          dispatch({
            type: 'ADD_INTEGRITY_EVENT',
            event: {
              id: uid('ev'),
              matchId: match.id,
              playerId: myId,
              type: 'camera_stopped',
              severity: 'critical',
              message: 'Camera turned off or disconnected!',
              timestamp: Date.now(),
              ply: match.moves.length,
            },
          });
          pushProctorStatus({ cameraActive: false });
        }
      };
    }
    pushProctorStatus({ cameraActive: true });
  };

  const handlePlayerMove = async (from: string, to: string, promotion?: string) => {
    if (!isActiveParticipant || !currentPlayerId || match.status !== 'live') return false;
    setMoveError('');
    const res = await dispatch({
      type: 'MAKE_MOVE',
      matchId: match.id,
      playerId: currentPlayerId,
      from,
      to,
      promotion,
    });
    if (!res.ok && res.error) setMoveError(res.error);
    return res.ok;
  };

  const handleReadyClick = async () => {
    if (!myId) return;
    if (!proctorReady) return;
    await dispatch({
      type: 'PLAYER_READY',
      matchId: match.id,
      playerId: myId,
      ready: true,
    });
    pushProctorStatus({ ready: true });
  };

  // Board display state (live or viewing historical ply)
  const shownFen = viewPly === null ? match.fen : match.moves[viewPly]?.fen || match.fen;
  const lastMoveObj =
    viewPly === null
      ? match.moves.length
        ? { from: match.moves[match.moves.length - 1].from, to: match.moves[match.moves.length - 1].to }
        : null
      : viewPly >= 0 && match.moves[viewPly]
      ? { from: match.moves[viewPly].from, to: match.moves[viewPly].to }
      : null;

  const mat = useMemo(() => getMaterialDiff(shownFen), [shownFen]);
  const opening = useMemo(() => detectOpening(match.moves.map((m) => m.san)), [match.moves]);

  const topColor: Color = orientation === 'w' ? 'b' : 'w';
  const bottomColor: Color = orientation;
  const topPlayer = topColor === 'w' ? whitePlayer : blackPlayer;
  const bottomPlayer = bottomColor === 'w' ? whitePlayer : blackPlayer;
  const topClock = topColor === 'w' ? clocks.w : clocks.b;
  const bottomClock = bottomColor === 'w' ? clocks.w : clocks.b;
  const topTurn = match.status === 'live' && match.turn === topColor;
  const bottomTurn = match.status === 'live' && match.turn === bottomColor;
  const topCaptured = topColor === 'w' ? mat.whiteCaptured : mat.blackCaptured;
  const bottomCaptured = bottomColor === 'w' ? mat.whiteCaptured : mat.blackCaptured;
  const topAdv = topColor === 'w' ? mat.whiteAdvantage : -mat.whiteAdvantage;
  const bottomAdv = bottomColor === 'w' ? mat.whiteAdvantage : -mat.whiteAdvantage;

  const matchChat = chatMessages.filter((c) => c.matchId === match.id);
  const matchReactions = reactions.filter((r) => r.matchId === match.id && Date.now() - r.timestamp < 2800);

  const renderPlayerBar = (
    player: typeof whitePlayer,
    color: Color,
    clockMs: number,
    isTurn: boolean,
    captured: string[],
    adv: number
  ) => {
    const lowTime = clockMs < 20_000;
    const isOnline =
      !player ||
      !tournament.proctorStatuses[`${match.id}:${player.id}`] ||
      Date.now() - tournament.proctorStatuses[`${match.id}:${player.id}`].updatedAt < 18_000;
    const pStatus = player ? tournament.proctorStatuses[`${match.id}:${player.id}`] : undefined;

    return (
      <div className="flex items-center justify-between gap-2 rounded-lg bg-[#262421] px-2.5 py-2 sm:px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg shadow-inner sm:h-10 sm:w-10"
            style={{ backgroundColor: player?.avatarColor || '#47443e' }}
          >
            {player?.emoji || '♟️'}
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#262421] ${
                isOnline ? 'bg-[#81b64c]' : 'bg-[#8b877f]'
              }`}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-bold text-white">
                {player?.name || (color === 'w' ? 'White TBD' : 'Black TBD')}
              </span>
              {player && (
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#b9b5ad]">
                  #{player.seed}
                </span>
              )}
              {pStatus?.screenActive && (
                <span title="Screen share live" className="text-[#81b64c]">
                  <MonitorUp className="h-3.5 w-3.5" />
                </span>
              )}
              {pStatus?.cameraActive && (
                <span title="Camera live" className="text-[#81b64c]">
                  <Camera className="h-3.5 w-3.5" />
                </span>
              )}
            </div>
            <div className="flex h-4 items-center gap-0.5 overflow-hidden">
              {captured.slice(0, 12).map((cp, i) => (
                <ChessPiece key={`${cp}-${i}`} piece={cp} className="h-3.5 w-3.5 opacity-90" />
              ))}
              {adv > 0 && (
                <span className="ml-1 text-[11px] font-bold text-[#b9b5ad]">+{adv}</span>
              )}
            </div>
          </div>
        </div>

        <div
          className={`font-mono-tabular flex min-w-[82px] items-center justify-center rounded-md px-3 py-1.5 text-lg font-extrabold tracking-tight transition sm:min-w-[98px] sm:text-xl ${
            isTurn
              ? lowTime
                ? 'bg-[#ca3431] text-white shadow-inner'
                : color === 'w'
                ? 'bg-[#f4f3ef] text-[#1f1e1c]'
                : 'bg-[#1a1917] text-white ring-2 ring-[#81b64c]'
              : 'bg-[#2f2d29] text-[#9b968e]'
          }`}
        >
          {formatClock(clockMs)}
        </div>
      </div>
    );
  };

  // Paired move list rows
  const moveRows: Array<{ num: number; w?: MatchGame['moves'][0]; b?: MatchGame['moves'][0] }> = [];
  for (let i = 0; i < match.moves.length; i += 2) {
    moveRows.push({
      num: Math.floor(i / 2) + 1,
      w: match.moves[i],
      b: match.moves[i + 1],
    });
  }

  // Waiting / Pre-match Proctor Gate Overlay for Participants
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
    tournament.allowTakebacks !== false &&
    match.moves.some((mv) => mv.color === playerColor);

  return (
    <div className="space-y-3">
      {/* Top navigation & match header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#262421] px-3 py-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToBracket}
            className="btn-chess-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Bracket
          </button>
          <div>
            <div className="flex items-center gap-2 text-xs font-extrabold text-white sm:text-sm">
              <span>{match.roundName}</span>
              {match.isArmageddon && (
                <span className="rounded bg-[#e58f2a] px-1.5 py-0.5 text-[10px] font-extrabold text-[#21201d]">
                  ARMAGEDDON (Black Draw Odds)
                </span>
              )}
              {match.status === 'live' && (
                <span className="flex items-center gap-1 rounded bg-[#ca3431] px-1.5 py-0.5 text-[10px] font-bold uppercase">
                  <span className="animate-pulse-soft h-1.5 w-1.5 rounded-full bg-white" /> Live
                </span>
              )}
              {match.status === 'paused' && (
                <span className="rounded bg-[#e58f2a] px-1.5 py-0.5 text-[10px] font-bold text-[#21201d]">
                  PAUSED BY HOST
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#8b877f]">
              {match.timeControl.label} • Game #{match.gameNumber}
              {opening ? ` • ${opening.name}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {role === 'host' && (match.status === 'live' || match.status === 'paused' || match.status === 'waiting') && (
            <>
              {match.status === 'waiting' && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'START_MATCH', matchId: match.id })}
                  className="btn-chess-primary flex items-center gap-1 px-3 py-1.5 text-xs"
                >
                  <Play className="h-3.5 w-3.5" /> Force Start
                </button>
              )}
              {match.status === 'live' && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'PAUSE_MATCH', matchId: match.id })}
                  className="btn-chess-secondary flex items-center gap-1 px-3 py-1.5 text-xs"
                >
                  <Pause className="h-3.5 w-3.5" /> Pause
                </button>
              )}
              {match.status === 'paused' && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'RESUME_MATCH', matchId: match.id })}
                  className="btn-chess-primary flex items-center gap-1 px-3 py-1.5 text-xs"
                >
                  <Play className="h-3.5 w-3.5" /> Resume
                </button>
              )}
            </>
          )}
          {!isActiveParticipant && (
            <button
              type="button"
              onClick={() => setSpectatorEvalOn((v) => !v)}
              className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                spectatorEvalOn
                  ? 'bg-[#81b64c]/25 text-[#a9da78] ring-1 ring-[#81b64c]/60'
                  : 'bg-[#3d3a36] text-[#d6d2c9] hover:bg-[#4b4742]'
              }`}
              title="Spectator-only local Stockfish eval bar"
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
            className="cursor-pointer rounded-lg bg-[#3d3a36] p-2 text-[#d6d2c9] hover:bg-[#4b4742]"
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowThemes((s) => !s)}
              className="cursor-pointer rounded-lg bg-[#3d3a36] p-2 text-[#d6d2c9] hover:bg-[#4b4742]"
              title="Board theme"
            >
              <Palette className="h-4 w-4" />
            </button>
            {showThemes && (
              <div className="absolute right-0 top-10 z-30 w-40 rounded-xl border border-white/10 bg-[#262421] p-1.5 shadow-2xl">
                {(Object.keys(BOARD_THEMES) as BoardThemeId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      onThemeChange(id);
                      setShowThemes(false);
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold ${
                      themeId === id ? 'bg-[#81b64c]/25 text-white' : 'text-[#b9b5ad] hover:bg-white/10'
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
            className="hidden cursor-pointer rounded-lg bg-[#3d3a36] p-2 text-[#d6d2c9] hover:bg-[#4b4742] sm:inline-flex"
            title="Toggle fullscreen"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Warning Banner if Host Sent Warning or Player Stopped Screen Share */}
      {isActiveParticipant && myProctorStatus?.warningMessage && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#ca3431]/60 bg-[#ca3431]/20 px-4 py-2.5 text-xs font-bold text-[#ffd2d0]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#ff6b66]" />
            <span>HOST WARNING: {myProctorStatus.warningMessage}</span>
          </div>
        </div>
      )}

      {isActiveParticipant && match.status === 'live' && (!screenOk || !cameraOk) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e58f2a]/60 bg-[#e58f2a]/15 px-4 py-2.5 text-xs font-semibold text-[#ffdba8]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#e58f2a]" />
            <span>
              Proctor check paused:{' '}
              {!screenOk ? 'Entire screen share stopped. ' : ''}
              {!cameraOk ? 'Camera disconnected. ' : ''}
              Please re-enable immediately.
            </span>
          </div>
          <div className="flex gap-2">
            {!screenOk && (
              <button type="button" onClick={handleEnableScreen} className="btn-chess-primary px-3 py-1 text-xs">
                Re-share Screen
              </button>
            )}
            {!cameraOk && (
              <button type="button" onClick={handleEnableCamera} className="btn-chess-secondary px-3 py-1 text-xs">
                Enable Camera
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Arena Layout */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Board column */}
        <div className="relative mx-auto flex w-full max-w-[650px] flex-col gap-2">
          {renderPlayerBar(topPlayer, topColor, topClock, topTurn, topCaptured, topAdv)}

          <div className="relative flex items-stretch gap-2">
            {!isActiveParticipant && spectatorEvalOn && (
              <EvalBar cp={spectatorEval.cp} mate={spectatorEval.mate} orientation={orientation} />
            )}

            <div className="relative flex-1">
              <ChessBoard
                fen={shownFen}
                orientation={orientation}
                themeId={themeId}
                interactive={isActiveParticipant && match.status === 'live' && viewPly === null}
                playerColor={playerColor}
                allowPremoves={true}
                lastMove={lastMoveObj}
                premoves={premoves}
                onPremovesChange={(next) => {
                  if (next.length > premoves.length) playPremoveSound();
                  setPremoves(next);
                }}
                onMove={handlePlayerMove}
              />

              {/* Floating Spectator Reactions */}
              <div className="pointer-events-none absolute bottom-4 right-4 z-20 flex flex-col items-end">
                {matchReactions.map((r) => (
                  <div
                    key={r.id}
                    className="animate-float-up flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-xl shadow-lg backdrop-blur-sm"
                  >
                    <span>{r.emoji}</span>
                    <span className="text-[10px] font-bold text-white">{r.senderName}</span>
                  </div>
                ))}
              </div>

              {/* Pre-Match Proctor Permission Gate Overlay */}
              {showProctorGate && (
                <div className="absolute inset-0 z-30 flex items-center justify-center rounded-md bg-[#1e1d1a]/92 p-4 backdrop-blur-sm">
                  <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#262421] p-5 shadow-2xl">
                    <div className="mb-3 flex items-center gap-2.5">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#81b64c]/20 text-[#81b64c]">
                        <ShieldCheck className="h-6 w-6" />
                      </div>
                      <div>
                        <h3 className="text-base font-extrabold text-white">Pre-Match Fair Play Check</h3>
                        <p className="text-[11px] text-[#b9b5ad]">
                          Policy:{' '}
                          <span className="font-bold text-[#a9da78] capitalize">
                            {match.proctorPolicy.replace('-', ' ')}
                          </span>
                        </p>
                      </div>
                    </div>

                    <p className="mb-3 text-xs leading-relaxed text-[#b9b5ad]">
                      {needsScreen
                        ? 'To keep the snack stakes fair, your browser will ask permission to share your Entire Screen' +
                          (needsCamera ? ' and Webcam' : '') +
                          '. Video goes directly P2P to the host — nothing is recorded or stored on any server.'
                        : 'Honor System enabled for this match — no camera or screen share required!'}
                    </p>

                    <div className="space-y-2">
                      {needsScreen && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#1d1b18] p-3">
                          <div className="flex items-center gap-2.5">
                            <MonitorUp
                              className={`h-5 w-5 ${screenOk ? 'text-[#81b64c]' : 'text-[#8b877f]'}`}
                            />
                            <div>
                              <div className="text-xs font-bold text-white">Entire Screen Share</div>
                              <div className="text-[10px] text-[#8b877f]">
                                {screenOk
                                  ? displaySurface === 'monitor'
                                    ? '✓ Full monitor verified'
                                    : `Shared: ${displaySurface} (prefer Entire Screen)`
                                  : 'Choose "Entire Screen" tab when prompted'}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleEnableScreen}
                            className={screenOk ? 'btn-chess-secondary px-3 py-1.5 text-xs' : 'btn-chess-primary px-3 py-1.5 text-xs'}
                          >
                            {screenOk ? 'Re-share' : 'Share Screen'}
                          </button>
                        </div>
                      )}

                      {needsCamera && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#1d1b18] p-3">
                          <div className="flex items-center gap-2.5">
                            <Camera
                              className={`h-5 w-5 ${cameraOk ? 'text-[#81b64c]' : 'text-[#8b877f]'}`}
                            />
                            <div>
                              <div className="text-xs font-bold text-white">Webcam Feed</div>
                              <div className="text-[10px] text-[#8b877f]">
                                {cameraOk ? '✓ Camera active' : 'Shown live only to the host'}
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
                      <div className="mt-3 rounded-lg bg-[#ca3431]/20 px-3 py-2 text-[11px] font-medium text-[#ffb0ac]">
                        {proctorError}
                      </div>
                    )}

                    <div className="mt-4 flex items-center justify-between gap-2 text-[11px] text-[#8b877f]">
                      <span>
                        White: {match.whiteReady ? '✅ Ready' : 'Waiting'} • Black:{' '}
                        {match.blackReady ? '✅ Ready' : 'Waiting'}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={!proctorReady || (playerColor === 'w' ? match.whiteReady : match.blackReady)}
                      onClick={handleReadyClick}
                      className="btn-chess-primary mt-3 flex w-full items-center justify-center gap-2 py-2.5 text-sm"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {(playerColor === 'w' ? match.whiteReady : match.blackReady)
                        ? 'Ready — Waiting for Opponent...'
                        : 'I’m Ready to Play!'}
                    </button>
                  </div>
                </div>
              )}

              {/* Match Finished Overlay Banner */}
              {match.status === 'finished' && (
                <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
                  <div className="animate-pop-in w-full max-w-sm rounded-2xl border border-white/15 bg-[#262421] p-5 text-center shadow-2xl">
                    <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f5b82e]/20 text-3xl">
                      {match.winnerId ? '🏆' : '🤝'}
                    </div>
                    <h3 className="text-xl font-extrabold text-white">
                      {match.winnerId
                        ? `${tournament.players.find((p) => p.id === match.winnerId)?.name || 'Winner'} Won!`
                        : 'Game Drawn'}
                    </h3>
                    <div className="mt-0.5 text-xs font-semibold text-[#c7e09f]">
                      {match.resultText} • {(match.endReason || '').replace(/_/g, ' ')}
                    </div>

                    <div className="mt-4 flex flex-col gap-2">
                      {match.moves.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onReviewGame(match.id)}
                          className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm"
                        >
                          <Sparkles className="h-4 w-4" />
                          Game Review (Stockfish 19)
                        </button>
                      )}
                      {role === 'host' && (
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
                            className="btn-chess-secondary py-2 text-xs text-[#f5b82e]"
                          >
                            Armageddon 5|4
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={onBackToBracket}
                        className="cursor-pointer py-1.5 text-xs font-semibold text-[#b9b5ad] hover:text-white"
                      >
                        Back to Knockout Bracket
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {renderPlayerBar(bottomPlayer, bottomColor, bottomClock, bottomTurn, bottomCaptured, bottomAdv)}

          {moveError && (
            <div className="rounded-lg bg-[#ca3431]/20 px-3 py-1.5 text-center text-xs text-[#ffb0ac]">
              {moveError}
            </div>
          )}

          {/* Opponent Draw Offer Toast */}
          {isOpponentDrawOffer && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#5c8bb0]/60 bg-[#5c8bb0]/20 px-4 py-2.5 text-xs font-bold text-white">
              <span>Your opponent offered a draw.</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'RESPOND_DRAW', matchId: match.id, playerId: myId!, accept: true })
                  }
                  className="btn-chess-primary px-3 py-1 text-xs"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'RESPOND_DRAW', matchId: match.id, playerId: myId!, accept: false })
                  }
                  className="btn-chess-secondary px-3 py-1 text-xs"
                >
                  Decline
                </button>
              </div>
            </div>
          )}

          {/* Opponent Takeback Request Toast */}
          {isOpponentTakebackOffer && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#8f5cc9]/70 bg-[#8f5cc9]/20 px-4 py-2.5 text-xs font-bold text-white">
              <div className="flex items-center gap-2">
                <Undo2 className="h-4 w-4 text-[#c599f5]" />
                <span>Your opponent requested to take back their last move.</span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'RESPOND_TAKEBACK', matchId: match.id, playerId: myId!, accept: true })
                  }
                  className="btn-chess-primary px-3 py-1 text-xs"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'RESPOND_TAKEBACK', matchId: match.id, playerId: myId!, accept: false })
                  }
                  className="btn-chess-secondary px-3 py-1 text-xs"
                >
                  Decline
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Chess.com Sidebar */}
        <div className="flex h-full min-h-[460px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#262421]">
          {/* Sidebar Tabs */}
          <div className="grid grid-cols-3 border-b border-white/10 bg-[#21201d] text-xs font-bold">
            {[
              { id: 'moves' as const, label: 'Moves' },
              { id: 'chat' as const, label: `Chat (${matchChat.length})` },
              { id: 'info' as const, label: 'Fair Play' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSidebarTab(t.id)}
                className={`cursor-pointer py-3 transition ${
                  sidebarTab === t.id
                    ? 'border-b-2 border-[#81b64c] text-white'
                    : 'text-[#8b877f] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Moves Tab */}
          {sidebarTab === 'moves' && (
            <div className="flex-1 overflow-y-auto p-3">
              {match.moves.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-10 text-center text-xs text-[#8b877f]">
                  <div className="mb-2 text-2xl">♟️</div>
                  {match.status === 'live'
                    ? 'White to make the first move. Clock starts after 1st move!'
                    : 'Waiting for match to begin.'}
                </div>
              ) : (
                <div className="space-y-0.5 font-mono text-xs">
                  {moveRows.map((row) => (
                    <div
                      key={row.num}
                      className={`grid grid-cols-[34px_1fr_1fr] items-center rounded px-1.5 py-1 ${
                        row.num % 2 === 0 ? 'bg-white/[0.03]' : ''
                      }`}
                    >
                      <span className="text-[#8b877f]">{row.num}.</span>
                      <button
                        type="button"
                        onClick={() => row.w && setViewPly(row.w.ply - 1)}
                        className={`cursor-pointer rounded px-2 py-0.5 text-left font-bold ${
                          viewPly === (row.w?.ply ?? -9) - 1 ||
                          (viewPly === null && row.w?.ply === match.moves.length)
                            ? 'bg-[#81b64c]/30 text-white'
                            : 'text-[#e5e2dc] hover:bg-white/10'
                        }`}
                      >
                        {row.w?.san || ''}
                      </button>
                      <button
                        type="button"
                        onClick={() => row.b && setViewPly(row.b.ply - 1)}
                        className={`cursor-pointer rounded px-2 py-0.5 text-left font-bold ${
                          row.b &&
                          (viewPly === row.b.ply - 1 ||
                            (viewPly === null && row.b.ply === match.moves.length))
                            ? 'bg-[#81b64c]/30 text-white'
                            : 'text-[#e5e2dc] hover:bg-white/10'
                        }`}
                      >
                        {row.b?.san || ''}
                      </button>
                    </div>
                  ))}
                  <div ref={moveListEndRef} />
                </div>
              )}
              {viewPly !== null && (
                <button
                  type="button"
                  onClick={() => setViewPly(null)}
                  className="btn-chess-secondary mt-3 w-full py-1.5 text-xs"
                >
                  Jump Back to Live Position
                </button>
              )}
            </div>
          )}

          {/* Chat & Live Reactions Tab */}
          {sidebarTab === 'chat' && (
            <div className="flex flex-1 flex-col">
              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {matchChat.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#8b877f]">
                    <MessageSquare className="mx-auto mb-1.5 h-6 w-6 opacity-50" />
                    No messages yet — cheer on your friends!
                  </div>
                ) : (
                  matchChat.map((m) => (
                    <div key={m.id} className="rounded-lg bg-[#21201d] px-2.5 py-2 text-xs">
                      <span
                        className={`mr-1.5 font-extrabold ${
                          m.senderRole === 'host'
                            ? 'text-[#f5b82e]'
                            : m.senderRole === 'player'
                            ? 'text-[#81b64c]'
                            : 'text-[#5c8bb0]'
                        }`}
                      >
                        {m.senderName}
                      </span>
                      <span className="text-[#e5e2dc]">{m.text}</span>
                    </div>
                  ))
                )}
              </div>

              {/* Reaction Emoji Bar */}
              <div className="flex items-center justify-around border-t border-white/10 bg-[#21201d] px-2 py-2">
                {REACTION_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => onSendReaction(match.id, em)}
                    className="cursor-pointer rounded-lg p-1.5 text-lg transition hover:scale-125 hover:bg-white/10"
                    title="Send reaction"
                  >
                    {em}
                  </button>
                ))}
              </div>

              {tournament.allowSpectatorChat || role !== 'spectator' ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatDraft.trim()) return;
                    onSendChat(match.id, chatDraft.trim());
                    setChatDraft('');
                  }}
                  className="flex gap-2 border-t border-white/10 p-2.5"
                >
                  <input
                    type="text"
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder="Send a message..."
                    className="flex-1 rounded-lg border border-white/10 bg-[#1a1917] px-3 py-1.5 text-xs text-white placeholder-[#6f6b64] focus:border-[#81b64c] focus:outline-none"
                  />
                  <button type="submit" className="btn-chess-primary px-3 py-1.5">
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              ) : null}
            </div>
          )}

          {/* Fair Play / Proctor Status Tab */}
          {sidebarTab === 'info' && (
            <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
              <div className="rounded-xl bg-[#21201d] p-3">
                <div className="mb-2 font-extrabold text-white">Proctor Status</div>
                {[whitePlayer, blackPlayer].filter(Boolean).map((p) => {
                  const st = tournament.proctorStatuses[`${match.id}:${p!.id}`];
                  return (
                    <div key={p!.id} className="mb-2 flex items-center justify-between border-b border-white/5 pb-2 last:mb-0 last:border-0 last:pb-0">
                      <span className="font-bold text-white">
                        {p!.emoji} {p!.name}
                      </span>
                      <div className="flex items-center gap-2 text-[10px]">
                        <span className={st?.screenActive ? 'text-[#81b64c]' : 'text-[#8b877f]'}>
                          🖥 {st?.screenActive ? st.displaySurface : 'Off'}
                        </span>
                        <span className={st?.cameraActive ? 'text-[#81b64c]' : 'text-[#8b877f]'}>
                          📷 {st?.cameraActive ? 'On' : 'Off'}
                        </span>
                        <span className={(st?.tabSwitchCount || 0) > 0 ? 'text-[#e58f2a]' : 'text-[#8b877f]'}>
                          Tabs: {st?.tabSwitchCount || 0}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="rounded-xl bg-[#21201d] p-3">
                <div className="mb-2 font-extrabold text-white">
                  Integrity Log ({match.integrityEvents.length})
                </div>
                {match.integrityEvents.length === 0 ? (
                  <div className="text-[#81b64c]">Clean match — no alerts logged.</div>
                ) : (
                  <div className="space-y-1.5">
                    {[...match.integrityEvents].reverse().slice(0, 20).map((ev) => (
                      <div
                        key={ev.id}
                        className={`rounded-md px-2 py-1.5 text-[11px] ${
                          ev.severity === 'critical'
                            ? 'bg-[#ca3431]/20 text-[#ffb0ac]'
                            : ev.severity === 'warn'
                            ? 'bg-[#e58f2a]/20 text-[#ffdba8]'
                            : 'bg-white/5 text-[#b9b5ad]'
                        }`}
                      >
                        <span className="font-bold">
                          {tournament.players.find((p) => p.id === ev.playerId)?.name || 'Player'}:
                        </span>{' '}
                        {ev.message}
                        <span className="ml-1 opacity-60">(ply {ev.ply})</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Action Footer */}
          <div className="border-t border-white/10 bg-[#21201d] p-2.5">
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
                  {tournament.allowTakebacks !== false && (
                    <button
                      type="button"
                      disabled={!canRequestTakeback || match.takebackOfferFrom === playerColor}
                      onClick={() =>
                        dispatch({ type: 'REQUEST_TAKEBACK', matchId: match.id, playerId: myId! })
                      }
                      className="btn-chess-secondary flex flex-1 items-center justify-center gap-1 py-2 text-xs"
                      title="Ask opponent to take back your last move"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      {match.takebackOfferFrom === playerColor ? 'Sent' : 'Takeback'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: 'OFFER_DRAW', matchId: match.id, playerId: myId! })
                    }
                    className="btn-chess-secondary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs"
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
                      Confirm!
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setResignConfirm(true);
                        setTimeout(() => setResignConfirm(false), 3500);
                      }}
                      className="btn-chess-secondary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs hover:text-[#ff8581]"
                    >
                      <Flag className="h-3.5 w-3.5" /> Resign
                    </button>
                  )}
                </>
              )}

              {match.moves.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(match.pgn || '');
                      setCopiedPgn(true);
                      setTimeout(() => setCopiedPgn(false), 1600);
                    }}
                    className="btn-chess-secondary flex items-center justify-center gap-1 px-2.5 py-2 text-xs"
                    title="Copy PGN"
                  >
                    {copiedPgn ? <CheckCircle2 className="h-3.5 w-3.5 text-[#81b64c]" /> : <Copy className="h-3.5 w-3.5" />}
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
    </div>
  );
};
