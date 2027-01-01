import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Check,
  Copy,
  Flag,
  FlipVertical,
  Handshake,
  Hash,
  Link2,
  LogIn,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Swords,
  Undo2,
  Users,
  Volume2,
  VolumeX,
  X,
  Eye,
} from 'lucide-react';
import { START_FEN, formatClock } from '../chess/bracket';
import {
  isSoundMuted,
  playCaptureSound,
  playCastleSound,
  playCheckSound,
  playGameEndSound,
  playGameStartSound,
  playMoveSound,
  playPromoteSound,
  setSoundMuted,
} from '../chess/sound';
import { normalizeEmail } from '../config/tournamentConfig';
import {
  FriendlyDirectoryMember,
  claimFriendlyTimeout,
  claimRoomTimeout,
  createFriendlyChallenge,
  createFriendlyRoom,
  getFriendlyLiveClocks,
  getOrCreateGuestId,
  getRoomLiveClocks,
  getSavedGuestName,
  joinFriendlyRoom,
  makeFriendlyMove,
  makeRoomMove,
  normalizeRoomCode,
  offerFriendlyDraw,
  offerRoomDraw,
  rematchFriendlyRoom,
  requestFriendlyTakeback,
  requestRoomTakeback,
  resignFriendlyGame,
  resignFriendlyRoom,
  respondFriendlyChallenge,
  respondFriendlyDraw,
  respondFriendlyTakeback,
  respondRoomDraw,
  respondRoomTakeback,
  saveGuestName,
  subscribeFriendlyRoom,
} from '../services/friendlyService';
import {
  BoardThemeId,
  Color,
  FriendlyGame,
  FriendlyRoom,
  ResolvedIdentity,
} from '../types/tournament';
import { PlayerAvatar } from './Badges';
import { ChessBoard, QueuedPremove } from './ChessBoard';
import { CapturedPiecesStrip, getSideMaterial, useCaptureSummary } from './CapturedPieces';
import { MoveHistoryControls, useMoveHistoryNavigation } from './MoveHistoryControls';

interface FriendlyArenaProps {
  tournamentCode: string;
  identity: ResolvedIdentity;
  directory: FriendlyDirectoryMember[];
  games: FriendlyGame[];
  initialRoomCode?: string | null;
  themeId: BoardThemeId;
  getServerNow: () => number;
  onOpenAuth: () => void;
  onReviewPgn: (pgn: string, white: string, black: string) => void;
}

const PRESETS = [
  { label: '1+0', min: 1, inc: 0 },
  { label: '2+1', min: 2, inc: 1 },
  { label: '3+0', min: 3, inc: 0 },
  { label: '3+2', min: 3, inc: 2 },
  { label: '5+0', min: 5, inc: 0 },
  { label: '5+3', min: 5, inc: 3 },
  { label: '10+0', min: 10, inc: 0 },
  { label: '10+5', min: 10, inc: 5 },
  { label: '15+10', min: 15, inc: 10 },
];

export const FriendlyArena: React.FC<FriendlyArenaProps> = ({
  tournamentCode,
  identity,
  directory,
  games,
  initialRoomCode,
  themeId,
  getServerNow,
  onOpenAuth,
  onReviewPgn,
}) => {
  const myEmail = normalizeEmail(identity.user?.email);
  const myEntry = directory.find((m) => m.email === myEmail);
  const canPlayRoster = Boolean(identity.user && (identity.role === 'host' || myEntry));
  const opponents = useMemo(
    () => directory.filter((m) => m.email !== myEmail),
    [directory, myEmail]
  );

  // Stable guest/player identity for Code Rooms (works with OR without login!)
  const roomPlayerId = useMemo(
    () => (identity.user?.uid ? `u_${identity.user.uid}` : getOrCreateGuestId()),
    [identity.user?.uid]
  );
  const defaultDisplayName =
    myEntry?.name || identity.user?.displayName || getSavedGuestName() || '';

  const [roomNameDraft, setRoomNameDraft] = useState(defaultDisplayName);
  const [joinCodeInput, setJoinCodeInput] = useState(() =>
    initialRoomCode ? normalizeRoomCode(initialRoomCode) : ''
  );
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<FriendlyRoom | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Roster direct challenge state
  const [selectedOpponent, setSelectedOpponent] = useState<string>('');
  const [baseMin, setBaseMin] = useState(5);
  const [incSec, setIncSec] = useState(3);
  const [baseMinText, setBaseMinText] = useState('5');
  const [incSecText, setIncSecText] = useState('3');
  const [colorPref, setColorPref] = useState<'random' | 'w' | 'b'>('random');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [openGameId, setOpenGameId] = useState<string | null>(null);

  const [orientation, setOrientation] = useState<Color>('w');
  const [premoves, setPremoves] = useState<QueuedPremove[]>([]);
  const [muted, setMuted] = useState(isSoundMuted());
  const [resignConfirm, setResignConfirm] = useState(false);
  const [copiedPgn, setCopiedPgn] = useState(false);
  const [nowMs, setNowMs] = useState(getServerNow());
  const timeoutClaimedRef = useRef(false);
  const inFlightPremoveFenRef = useRef<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const prevPlyRef = useRef(0);
  const prevStatusRef = useRef<string | null>(null);
  const prevItemKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (defaultDisplayName && !roomNameDraft) setRoomNameDraft(defaultDisplayName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultDisplayName]);

  useEffect(() => {
    if (initialRoomCode) {
      setJoinCodeInput(normalizeRoomCode(initialRoomCode));
    }
  }, [initialRoomCode]);

  useEffect(() => {
    if (opponents.length === 0) {
      if (selectedOpponent) setSelectedOpponent('');
    } else if (!selectedOpponent || !opponents.some((m) => m.email === selectedOpponent)) {
      setSelectedOpponent(opponents[0].email);
    }
  }, [opponents, selectedOpponent]);

  // Reset per-game guards when switching games/rooms
  useEffect(() => {
    timeoutClaimedRef.current = false;
    setResignConfirm(false);
    setPremoves([]);
    prevPlyRef.current = 0;
    prevStatusRef.current = null;
  }, [openGameId, activeRoomCode]);

  // Subscribe to active code room
  useEffect(() => {
    if (!activeRoomCode) {
      setActiveRoom(null);
      return;
    }
    return subscribeFriendlyRoom(activeRoomCode, (r) => {
      setActiveRoom(r);
    });
  }, [activeRoomCode]);

  const flash = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setNotice({ kind, text });
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setNotice(null);
    }, 4200);
  };

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // --- Shared live view data for either FriendlyRoom (code) OR FriendlyGame (direct) ---
  const activeGame = useMemo(
    () => (openGameId ? games.find((g) => g.id === openGameId) || null : null),
    [openGameId, games]
  );

  const isRoomView = Boolean(activeRoomCode && activeRoom);
  const liveItem = isRoomView ? activeRoom! : activeGame;

  const liveItemKey = isRoomView ? `room:${activeRoomCode}` : openGameId ? `game:${openGameId}` : null;

  const premovesRef = useRef<QueuedPremove[]>(premoves);
  premovesRef.current = premoves;

  const history = useMoveHistoryNavigation({
    totalMoves: liveItem?.moves.length ?? 0,
    enabled: Boolean(liveItem),
    resetKey: liveItemKey,
    onBeforeArrowLeft: () => {
      if (premovesRef.current.length > 0) {
        setPremoves([]);
        return true;
      }
      return false;
    },
  });

  const shownFenForCaptures = liveItem
    ? history.isViewingHistory
      ? history.viewPly === -1
        ? START_FEN
        : liveItem.moves[history.viewPly!]?.fen || liveItem.fen
      : liveItem.fen
    : START_FEN;
  const captureMovesSlice = useMemo(
    () =>
      liveItem && history.effectivePly >= 0
        ? liveItem.moves.slice(0, history.effectivePly + 1)
        : [],
    [liveItem, history.effectivePly]
  );
  const captureSummary = useCaptureSummary(shownFenForCaptures, captureMovesSlice);

  const myColor: Color | null = isRoomView
    ? activeRoom!.whiteId === roomPlayerId
      ? 'w'
      : activeRoom!.blackId === roomPlayerId
      ? 'b'
      : null
    : activeGame
    ? activeGame.whiteEmail === myEmail
      ? 'w'
      : activeGame.blackEmail === myEmail
      ? 'b'
      : null
    : null;

  useEffect(() => {
    if (myColor) setOrientation(myColor);
  }, [liveItem?.status, openGameId, activeRoomCode, myColor]);

  useEffect(() => {
    if (!liveItem || liveItem.status !== 'active') return;
    const id = window.setInterval(() => setNowMs(getServerNow()), 100);
    return () => clearInterval(id);
  }, [liveItem?.status, openGameId, activeRoomCode, getServerNow]);

  // Sounds & per-game state reset when switching between rooms/games
  useEffect(() => {
    if (!liveItem || !liveItemKey) {
      prevItemKeyRef.current = null;
      prevPlyRef.current = 0;
      prevStatusRef.current = null;
      return;
    }
    if (prevItemKeyRef.current !== liveItemKey) {
      prevItemKeyRef.current = liveItemKey;
      prevPlyRef.current = liveItem.moves.length;
      prevStatusRef.current = liveItem.status;
      setResignConfirm(false);
      setPremoves([]);
      setCopiedPgn(false);
      return;
    }
    if (prevStatusRef.current && prevStatusRef.current !== 'active' && liveItem.status === 'active') {
      playGameStartSound();
    }
    if (prevStatusRef.current && prevStatusRef.current !== 'finished' && liveItem.status === 'finished') {
      playGameEndSound();
      setPremoves([]);
    }
    if (liveItem.moves.length < prevPlyRef.current) {
      setPremoves([]);
    }
    if (liveItem.moves.length > prevPlyRef.current && prevStatusRef.current !== null) {
      const last = liveItem.moves[liveItem.moves.length - 1];
      if (last.san.includes('#') || last.san.includes('+')) playCheckSound();
      else if (last.san.includes('=')) playPromoteSound();
      else if (last.san === 'O-O' || last.san === 'O-O-O') playCastleSound();
      else if (last.san.includes('x')) playCaptureSound();
      else playMoveSound();
    }
    prevPlyRef.current = liveItem.moves.length;
    prevStatusRef.current = liveItem.status;
  }, [liveItem, liveItemKey]);

  // Auto-claim timeout when either player's server clock reaches 0 (participants only, retry on blip)
  const clocks = liveItem
    ? isRoomView
      ? getRoomLiveClocks(activeRoom!, nowMs)
      : getFriendlyLiveClocks(activeGame!, nowMs)
    : { w: 0, b: 0 };

  useEffect(() => {
    if (!liveItem || liveItem.status !== 'active' || liveItem.moves.length === 0 || !myColor) {
      timeoutClaimedRef.current = false;
      return;
    }
    if ((clocks.w <= 0 || clocks.b <= 0) && !timeoutClaimedRef.current) {
      timeoutClaimedRef.current = true;
      const promise = isRoomView
        ? claimRoomTimeout(activeRoom!.roomCode, getServerNow)
        : claimFriendlyTimeout(tournamentCode, activeGame!.id, getServerNow);
      promise.then((res) => {
        if (!res.ok) {
          window.setTimeout(() => {
            timeoutClaimedRef.current = false;
          }, 2500);
        }
      });
    }
  }, [clocks.w, clocks.b, liveItem, myColor, isRoomView, activeRoom, activeGame, tournamentCode, getServerNow]);

  // Execute queued premoves (guarded per FEN so async RTDB writes never drop/race pm2)
  useEffect(() => {
    if (!liveItem || liveItem.status !== 'active' || !myColor || liveItem.turn !== myColor || premoves.length === 0) {
      if (!liveItem || liveItem.turn !== myColor || premoves.length === 0) {
        inFlightPremoveFenRef.current = null;
      }
      return;
    }
    if (inFlightPremoveFenRef.current === liveItem.fen) return;
    const [nextPm, ...rest] = premoves;
    try {
      const c = new Chess(liveItem.fen);
      const legal = c.move({
        from: nextPm.from,
        to: nextPm.to,
        promotion: (nextPm.promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
      });
      if (!legal) {
        inFlightPremoveFenRef.current = null;
        setPremoves([]);
        return;
      }
      inFlightPremoveFenRef.current = liveItem.fen;
      setPremoves(rest);
      const submittedFen = liveItem.fen;
      const movePromise = isRoomView
        ? makeRoomMove(activeRoom!.roomCode, roomPlayerId, nextPm.from, nextPm.to, legal.promotion || nextPm.promotion, getServerNow)
        : makeFriendlyMove(tournamentCode, activeGame!.id, myEmail, nextPm.from, nextPm.to, legal.promotion || nextPm.promotion, getServerNow);
      movePromise.then((res) => {
        if (!res?.ok && inFlightPremoveFenRef.current === submittedFen) {
          inFlightPremoveFenRef.current = null;
          setPremoves([]);
        }
      }).catch(() => {
        if (inFlightPremoveFenRef.current === submittedFen) {
          inFlightPremoveFenRef.current = null;
          setPremoves([]);
        }
      });
    } catch {
      inFlightPremoveFenRef.current = null;
      setPremoves([]);
    }
  }, [liveItem, myColor, premoves, isRoomView, activeRoom, activeGame, roomPlayerId, tournamentCode, myEmail, getServerNow]);

  const handleCreateRoom = async () => {
    const cleanName = (roomNameDraft || defaultDisplayName || 'Player 1').trim();
    saveGuestName(cleanName);
    setBusy(true);
    const res = await createFriendlyRoom({
      hostId: roomPlayerId,
      hostName: cleanName,
      colorPref,
      baseMinutes: baseMin,
      incrementSec: incSec,
      getServerNow,
    });
    setBusy(false);
    if (!res.ok || !res.room) {
      flash(res.error || 'Could not create room.', 'err');
      return;
    }
    setOpenGameId(null);
    setActiveRoomCode(res.room.roomCode);
    setActiveRoom(res.room);
    flash(`Room ${res.room.roomCode} created! Share the code or link with your friend.`);
  };

  const handleJoinRoom = async () => {
    const code = normalizeRoomCode(joinCodeInput);
    if (!code) {
      flash('Enter the 6-character room code first.', 'err');
      return;
    }
    const cleanName = (roomNameDraft || defaultDisplayName || 'Friend').trim();
    saveGuestName(cleanName);
    setBusy(true);
    const res = await joinFriendlyRoom(code, roomPlayerId, cleanName, getServerNow);
    setBusy(false);
    if (!res.ok || !res.room) {
      flash(res.error || `Room ${code} not found.`, 'err');
      return;
    }
    setOpenGameId(null);
    setActiveRoomCode(code);
    setActiveRoom(res.room);
    if (res.role === 'spectator') flash(`Joined room ${code} as spectator.`);
    else flash(`Joined room ${code}! Good luck & have fun.`);
  };

  const handleBoardMove = async (from: string, to: string, promotion?: string) => {
    if (!liveItem || !myColor || liveItem.status !== 'active') return false;
    const res = isRoomView
      ? await makeRoomMove(activeRoom!.roomCode, roomPlayerId, from, to, promotion, getServerNow)
      : await makeFriendlyMove(tournamentCode, activeGame!.id, myEmail, from, to, promotion, getServerNow);
    if (!res.ok && res.error) flash(res.error, 'err');
    return res.ok;
  };

  const handleSendChallenge = async () => {
    if (!canPlayRoster || !selectedOpponent) return;
    const opp = opponents.find((m) => m.email === selectedOpponent);
    if (!opp) return;
    setBusy(true);
    const res = await createFriendlyChallenge({
      code: tournamentCode,
      challengerEmail: myEmail,
      challengerName: myEntry?.name || identity.user?.displayName || myEmail.split('@')[0],
      opponentEmail: opp.email,
      opponentName: opp.name,
      colorPref,
      baseMinutes: baseMin,
      incrementSec: incSec,
      getServerNow,
    });
    setBusy(false);
    if (!res.ok) flash(res.error || 'Could not send challenge.', 'err');
    else flash(`Challenge sent to ${opp.name} (${baseMin}+${incSec})!`);
  };

  const handleRematchDirect = async (g: FriendlyGame) => {
    const oppEmail = g.whiteEmail === myEmail ? g.blackEmail : g.whiteEmail;
    const oppName = g.whiteEmail === myEmail ? g.blackName : g.whiteName;
    if (!oppEmail || !oppName) return;
    const nextColorPref: 'w' | 'b' = g.whiteEmail === myEmail ? 'b' : 'w';
    const res = await createFriendlyChallenge({
      code: tournamentCode,
      challengerEmail: myEmail,
      challengerName: myEntry?.name || identity.user?.displayName || myEmail.split('@')[0],
      opponentEmail: oppEmail,
      opponentName: oppName,
      colorPref: nextColorPref,
      baseMinutes: Math.round(g.baseMs / 60_000),
      incrementSec: Math.round(g.incrementMs / 1000),
      getServerNow,
    });
    if (!res.ok) flash(res.error || 'Rematch challenge failed.', 'err');
    else {
      flash(`Rematch challenge sent to ${oppName}!`);
      setOpenGameId(null);
    }
  };

  const buildRoomInviteUrl = (code: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', code);
    return url.toString();
  };

  // --- WAITING / LIVE / FINISHED BOARD VIEW ---
  if (liveItem) {
    const topColor: Color = orientation === 'w' ? 'b' : 'w';
    const bottomColor: Color = orientation;
    const shownFen = history.isViewingHistory
      ? history.viewPly === -1
        ? START_FEN
        : liveItem.moves[history.viewPly!]?.fen || liveItem.fen
      : liveItem.fen;
    const lastMv =
      history.effectivePly >= 0 && liveItem.moves[history.effectivePly]
        ? {
            from: liveItem.moves[history.effectivePly].from,
            to: liveItem.moves[history.effectivePly].to,
          }
        : null;

    const renderPlayerBar = (c: Color) => {
      const name =
        c === 'w'
          ? liveItem.whiteName || (isRoomView && activeRoom!.status === 'waiting' ? 'Waiting for friend...' : 'White')
          : liveItem.blackName || (isRoomView && activeRoom!.status === 'waiting' ? 'Waiting for friend...' : 'Black');
      const clk = c === 'w' ? clocks.w : clocks.b;
      const isTurn = liveItem.status === 'active' && liveItem.turn === c;
      const sideMat = getSideMaterial(captureSummary, c);
      return (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#181d27] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <PlayerAvatar
              player={{
                name,
                initials: name.slice(0, 2).toUpperCase(),
                avatarColor: c === 'w' ? '#334155' : '#0f172a',
              }}
              size="sm"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-white">{name}</div>
              <div className="text-[10px] font-semibold uppercase text-slate-400">
                {c === 'w' ? 'White' : 'Black'} • Unrated Friendly
              </div>
              <div className="mt-0.5">
                <CapturedPiecesStrip
                  captured={sideMat.captured}
                  advantage={sideMat.advantage}
                  hasAnyCaptures={sideMat.hasAnyCaptures}
                  compact
                />
              </div>
            </div>
          </div>
          <div
            className={`font-mono-tabular shrink-0 rounded-lg px-3 py-1.5 text-lg font-black ${
              isTurn
                ? clk < 15_000
                  ? 'bg-red-600 text-white'
                  : 'bg-white text-slate-950'
                : 'bg-[#0e1117] text-slate-300'
            }`}
          >
            {formatClock(clk)}
          </div>
        </div>
      );
    };

    const incomingDraw =
      liveItem.status === 'active' && myColor && liveItem.drawOfferFrom && liveItem.drawOfferFrom !== myColor;
    const incomingTakeback =
      liveItem.status === 'active' && myColor && liveItem.takebackOfferFrom && liveItem.takebackOfferFrom !== myColor;
    const canRequestTakeback =
      liveItem.status === 'active' &&
      Boolean(myColor) &&
      liveItem.moves.some((mv) => mv.color === myColor);

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveRoomCode(null);
              setOpenGameId(null);
            }}
            className="btn-chess-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Friendly Lobby
          </button>
          <div className="flex items-center gap-2">
            {isRoomView && (
              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 font-mono-tabular text-[11px] font-extrabold text-emerald-200">
                CODE: {activeRoom!.roomCode}
              </span>
            )}
            <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
              Unrated • {liveItem.timeControlLabel}
            </span>
            <button
              type="button"
              onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
              className="btn-chess-secondary p-2"
              title="Flip board"
            >
              <FlipVertical className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                setSoundMuted(next);
              }}
              className="btn-chess-secondary p-2"
              title="Toggle sound"
            >
              {muted ? <VolumeX className="h-4 w-4 text-slate-400" /> : <Volume2 className="h-4 w-4 text-emerald-400" />}
            </button>
          </div>
        </div>

        {/* Shareable Room Invite Banner while waiting */}
        {isRoomView && activeRoom!.status === 'waiting' && (
          <div className="flex flex-col gap-2.5 rounded-2xl border border-emerald-400/40 bg-emerald-500/10 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                Waiting for your friend to join (No login needed!)
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <span className="font-mono-tabular text-3xl font-black tracking-widest text-white">
                  {activeRoom!.roomCode}
                </span>
                <span className="text-xs text-slate-300">
                  Clock: <strong className="text-white">{activeRoom!.timeControlLabel}</strong> • Pref:{' '}
                  <strong className="text-white">
                    {activeRoom!.hostColorPref === 'random'
                      ? 'Random'
                      : activeRoom!.hostColorPref === 'w'
                      ? 'Creator White'
                      : 'Creator Black'}
                  </strong>
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(activeRoom!.roomCode).catch(() => {});
                  setCopiedCode(true);
                  window.setTimeout(() => setCopiedCode(false), 1800);
                }}
                className="btn-chess-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
              >
                <Copy className="h-3.5 w-3.5" />
                {copiedCode ? 'Code Copied!' : 'Copy Code'}
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(buildRoomInviteUrl(activeRoom!.roomCode)).catch(() => {});
                  setCopiedLink(true);
                  window.setTimeout(() => setCopiedLink(false), 1800);
                }}
                className="btn-chess-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
              >
                <Link2 className="h-3.5 w-3.5" />
                {copiedLink ? 'Link Copied!' : 'Copy Invite Link'}
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div
            className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
              notice.kind === 'err'
                ? 'border border-red-500/40 bg-red-500/15 text-red-200'
                : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="mx-auto w-full max-w-[540px] space-y-2">
            {renderPlayerBar(topColor)}
            <ChessBoard
              fen={shownFen}
              orientation={orientation}
              themeId={themeId}
              interactive={Boolean(myColor && liveItem.status === 'active' && !history.isViewingHistory)}
              playerColor={myColor}
              allowPremoves={Boolean(myColor && liveItem.status === 'active')}
              premoves={history.isViewingHistory ? [] : premoves}
              onPremovesChange={history.isViewingHistory ? undefined : setPremoves}
              lastMove={lastMv}
              onMove={handleBoardMove}
            />
            {renderPlayerBar(bottomColor)}
          </div>

          <div className="surface-card flex flex-col gap-3 p-4">
            <div className="rounded-xl border border-white/8 bg-[#131720] p-3 text-xs">
              <div className="font-bold text-white">
                {liveItem.status === 'waiting'
                  ? 'Waiting for opponent to join...'
                  : liveItem.status === 'active'
                  ? liveItem.moves.length === 0
                    ? 'White to move (clock starts after Move 1)'
                    : `${liveItem.turn === 'w' ? 'White' : 'Black'} to move`
                  : liveItem.status === 'finished'
                  ? `Game Over — ${liveItem.resultText} (${liveItem.endReason?.replace(/_/g, ' ') || 'finished'})`
                  : liveItem.status.toUpperCase()}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Unrated casual game • No auto-abort • No proctoring • Zero effect on tournament standings.
              </div>
            </div>

            {incomingTakeback && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-purple-400/45 bg-purple-500/15 p-3 text-xs">
                <span className="font-bold text-purple-200">Opponent requested a takeback</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      isRoomView
                        ? respondRoomTakeback(activeRoom!.roomCode, roomPlayerId, true, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not accept takeback.', 'err');
                            else flash('Takeback accepted.');
                          })
                        : respondFriendlyTakeback(tournamentCode, activeGame!.id, myEmail, true, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not accept takeback.', 'err');
                            else flash('Takeback accepted.');
                          })
                    }
                    className="cursor-pointer rounded-lg bg-emerald-500 px-2.5 py-1 font-bold text-white"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      isRoomView
                        ? respondRoomTakeback(activeRoom!.roomCode, roomPlayerId, false, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not decline takeback.', 'err');
                          })
                        : respondFriendlyTakeback(tournamentCode, activeGame!.id, myEmail, false, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not decline takeback.', 'err');
                          })
                    }
                    className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 font-bold text-slate-200"
                  >
                    Decline
                  </button>
                </div>
              </div>
            )}

            {incomingDraw && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 p-3 text-xs">
                <span className="font-bold text-amber-200">Opponent offered a draw</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      isRoomView
                        ? respondRoomDraw(activeRoom!.roomCode, roomPlayerId, true, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not accept draw.', 'err');
                          })
                        : respondFriendlyDraw(tournamentCode, activeGame!.id, myEmail, true, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not accept draw.', 'err');
                          })
                    }
                    className="cursor-pointer rounded-lg bg-emerald-500 px-2.5 py-1 font-bold text-white"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      isRoomView
                        ? respondRoomDraw(activeRoom!.roomCode, roomPlayerId, false, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not decline draw.', 'err');
                          })
                        : respondFriendlyDraw(tournamentCode, activeGame!.id, myEmail, false, getServerNow).then((r) => {
                            if (!r.ok) flash(r.error || 'Could not decline draw.', 'err');
                          })
                    }
                    className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 font-bold text-slate-200"
                  >
                    Decline
                  </button>
                </div>
              </div>
            )}

            {myColor && liveItem.status === 'active' && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!canRequestTakeback || liveItem.takebackOfferFrom === myColor}
                  onClick={() =>
                    isRoomView
                      ? requestRoomTakeback(activeRoom!.roomCode, roomPlayerId, getServerNow).then((r) => {
                          if (!r.ok) flash(r.error || 'Could not request takeback.', 'err');
                          else flash('Takeback request sent to opponent.');
                        })
                      : requestFriendlyTakeback(tournamentCode, activeGame!.id, myEmail, getServerNow).then((r) => {
                          if (!r.ok) flash(r.error || 'Could not request takeback.', 'err');
                          else flash('Takeback request sent to opponent.');
                        })
                  }
                  className="btn-chess-secondary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs disabled:opacity-45"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  {liveItem.takebackOfferFrom === myColor ? 'Takeback Sent' : 'Takeback'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    isRoomView
                      ? offerRoomDraw(activeRoom!.roomCode, roomPlayerId, getServerNow).then((r) => {
                          if (!r.ok) flash(r.error || 'Could not offer draw.', 'err');
                        })
                      : offerFriendlyDraw(tournamentCode, activeGame!.id, myEmail, getServerNow).then((r) => {
                          if (!r.ok) flash(r.error || 'Could not offer draw.', 'err');
                        })
                  }
                  className="btn-chess-secondary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs"
                >
                  <Handshake className="h-3.5 w-3.5" />
                  {liveItem.drawOfferFrom === myColor ? 'Draw Offered' : 'Offer Draw'}
                </button>
                {resignConfirm ? (
                  <div className="flex flex-1 gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const r = isRoomView
                          ? await resignFriendlyRoom(activeRoom!.roomCode, roomPlayerId, getServerNow)
                          : await resignFriendlyGame(tournamentCode, activeGame!.id, myEmail, getServerNow);
                        setResignConfirm(false);
                        if (!r.ok) flash(r.error || 'Could not resign.', 'err');
                      }}
                      className="btn-chess-danger flex-1 py-2 text-xs"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setResignConfirm(false)}
                      className="btn-chess-secondary px-2.5 py-2 text-xs"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setResignConfirm(true)}
                    className="btn-chess-secondary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs text-red-300"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Resign
                  </button>
                )}
              </div>
            )}

            {liveItem.status === 'finished' && (
              <div className="flex flex-wrap gap-2">
                {myColor && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isRoomView) {
                        rematchFriendlyRoom(activeRoom!.roomCode, roomPlayerId, getServerNow).then((r) => {
                          if (!r.ok) flash(r.error || 'Rematch failed.', 'err');
                          else flash('Rematch started (colors swapped)!');
                        });
                      } else {
                        handleRematchDirect(activeGame!);
                      }
                    }}
                    className="btn-chess-primary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Rematch
                  </button>
                )}
                {liveItem.pgn && (
                  <button
                    type="button"
                    onClick={() =>
                      onReviewPgn(
                        liveItem.pgn,
                        liveItem.whiteName || 'White',
                        liveItem.blackName || 'Black'
                      )
                    }
                    className="btn-chess-secondary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs text-teal-300"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Review
                  </button>
                )}
              </div>
            )}

            <div className="flex-1 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <span>Moves ({liveItem.moves.length})</span>
                {liveItem.pgn && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(liveItem.pgn).catch(() => {});
                      setCopiedPgn(true);
                      window.setTimeout(() => setCopiedPgn(false), 1800);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 text-emerald-400 hover:underline"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedPgn ? 'Copied' : 'Copy PGN'}
                  </button>
                )}
              </div>
              <div
                ref={history.listContainerRef}
                className="max-h-64 overflow-y-auto rounded-xl bg-[#131720] p-2.5 font-mono-tabular text-xs"
              >
                {liveItem.moves.length === 0 ? (
                  <div className="text-slate-500">
                    {liveItem.status === 'waiting' ? 'Waiting for friend to join...' : "Waiting for White's first move..."}
                  </div>
                ) : (
                  <div className="grid grid-cols-[28px_1fr_1fr] items-center gap-0.5">
                    {Array.from({ length: Math.ceil(liveItem.moves.length / 2) }).map((_, i) => {
                      const wIdx = i * 2;
                      const bIdx = i * 2 + 1;
                      const wMove = liveItem.moves[wIdx];
                      const bMove = liveItem.moves[bIdx];
                      return (
                        <React.Fragment key={i}>
                          <span className="text-slate-500">{i + 1}.</span>
                          {wMove ? (
                            <button
                              type="button"
                              ref={(el) => history.registerMoveEl(wIdx, el)}
                              onClick={() => history.jumpToPly(wIdx)}
                              className={`cursor-pointer rounded px-1.5 py-0.5 text-left font-semibold transition ${
                                history.effectivePly === wIdx
                                  ? 'bg-emerald-500/25 text-white ring-1 ring-emerald-500/40'
                                  : 'text-white hover:bg-white/10'
                              }`}
                            >
                              {wMove.san}
                            </button>
                          ) : (
                            <span />
                          )}
                          {bMove ? (
                            <button
                              type="button"
                              ref={(el) => history.registerMoveEl(bIdx, el)}
                              onClick={() => history.jumpToPly(bIdx)}
                              className={`cursor-pointer rounded px-1.5 py-0.5 text-left font-semibold transition ${
                                history.effectivePly === bIdx
                                  ? 'bg-emerald-500/25 text-white ring-1 ring-emerald-500/40'
                                  : 'text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {bMove.san}
                            </button>
                          ) : (
                            <span />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
              <MoveHistoryControls history={history} totalMoves={liveItem.moves.length} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --- LOBBY VIEW ---
  const incomingChallenges = games.filter(
    (g) => g.status === 'pending' && g.opponentEmail === myEmail
  );
  const outgoingChallenges = games.filter(
    (g) => g.status === 'pending' && g.challengerEmail === myEmail
  );
  const liveFriendlyGames = games.filter((g) => g.status === 'active');
  const recentFriendlyGames = games.filter((g) => g.status === 'finished').slice(0, 12);

  return (
    <div className="space-y-5">
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
              Unrated • For Fun
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              Share Code (No Login Needed)
            </span>
          </div>
          <h1 className="mt-2 text-2xl font-black text-white">Friendly Matches — Play a Friend</h1>
          <p className="mt-1 text-xs text-slate-400">
            Create a 6-letter room code to play ANY friend even without logging in, or challenge a registered tournament player below. Unrated, no auto-abort, and zero impact on tournament standings.
          </p>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-bold ${
            notice.kind === 'err'
              ? 'border border-red-500/40 bg-red-500/15 text-red-200'
              : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* 1. SHAREABLE ROOM CODE (WORKS EVEN WITHOUT LOGIN!) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="surface-card space-y-3 border border-emerald-500/30 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-white">
              <Hash className="h-4 w-4 text-emerald-400" />
              Create Room Code (Guest Friendly)
            </h2>
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
              No Login
            </span>
          </div>
          <div className="space-y-1">
            <label className="block text-[10px] font-bold uppercase text-slate-400">Your Name</label>
            <input
              type="text"
              value={roomNameDraft}
              onChange={(e) => setRoomNameDraft(e.target.value)}
              placeholder="e.g. Nilotpal"
              maxLength={32}
              className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[10px] font-bold uppercase text-slate-400">Time Control</label>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => { setBaseMin(p.min); setIncSec(p.inc); setBaseMinText(String(p.min)); setIncSecText(String(p.inc)); }}
                  className={`cursor-pointer rounded-lg border px-2 py-1 font-mono-tabular text-[11px] font-bold ${
                    baseMin === p.min && incSec === p.inc
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-white/10 bg-[#131720] text-slate-300 hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-xs font-bold">
            {(['random', 'w', 'b'] as const).map((pref) => (
              <button
                key={pref}
                type="button"
                onClick={() => setColorPref(pref)}
                className={`cursor-pointer rounded-lg border py-1.5 ${
                  colorPref === pref
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/10 bg-[#131720] text-slate-300'
                }`}
              >
                {pref === 'random' ? 'Random' : pref === 'w' ? 'White' : 'Black'}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleCreateRoom}
            className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-xs"
          >
            <Hash className="h-4 w-4" />
            {busy ? 'Creating...' : `Create Room Code (${baseMin}+${incSec})`}
          </button>
        </div>

        <div className="surface-card flex flex-col justify-between space-y-3 border border-sky-500/30 p-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-extrabold text-white">
                <Link2 className="h-4 w-4 text-sky-400" />
                Join Friend&apos;s Room Code
              </h2>
              <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-200">
                No Login
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Got a 6-character code or link from a friend? Enter your nickname and the code to start playing immediately.
            </p>
            <div className="space-y-1">
              <label className="block text-[10px] font-bold uppercase text-slate-400">Your Name</label>
              <input
                type="text"
                value={roomNameDraft}
                onChange={(e) => setRoomNameDraft(e.target.value)}
                placeholder="Your nickname"
                maxLength={32}
                className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-bold uppercase text-slate-400">Room Code</label>
              <input
                type="text"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(normalizeRoomCode(e.target.value))}
                placeholder="e.g. CHX49K"
                maxLength={8}
                className="font-mono-tabular w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2.5 text-center text-lg font-black uppercase tracking-widest text-white placeholder-slate-500"
              />
            </div>
          </div>
          <button
            type="button"
            disabled={busy || joinCodeInput.length < 4}
            onClick={handleJoinRoom}
            className="btn-chess-gold flex w-full items-center justify-center gap-2 py-2.5 text-xs disabled:opacity-50"
          >
            <Swords className="h-4 w-4" />
            {busy ? 'Joining...' : 'Join Room & Play'}
          </button>
        </div>
      </div>

      {/* 2. REGISTERED PLAYER DIRECT CHALLENGES */}
      {!identity.user ? (
        <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-3 text-xs text-slate-300">
            <Users className="h-5 w-5 shrink-0 text-emerald-400" />
            <span>
              Want to send direct invites to registered tournament players? Sign in with your registered Email ID.
            </span>
          </div>
          <button type="button" onClick={onOpenAuth} className="btn-chess-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs">
            <LogIn className="h-3.5 w-3.5" />
            Sign In
          </button>
        </div>
      ) : !canPlayRoster ? (
        <div className="surface-card flex items-center gap-3 p-4 text-xs text-slate-300">
          <ShieldCheck className="h-5 w-5 shrink-0 text-amber-400" />
          <span>
            Direct roster challenges are for registered players only. You can still play anyone using <strong>Create / Join Room Code</strong> above!
          </span>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
          <div className="surface-card space-y-3 p-4">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-white">
              <Swords className="h-4 w-4 text-emerald-400" />
              Direct Challenge (Registered Players)
            </h2>
            {opponents.length === 0 ? (
              <div className="rounded-xl bg-[#131720] p-4 text-xs text-slate-400">
                No other registered players available yet.
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold uppercase text-slate-400">Opponent</label>
                  <select
                    value={selectedOpponent}
                    onChange={(e) => setSelectedOpponent(e.target.value)}
                    className="w-full rounded-xl border border-white/12 bg-[#0e1117] px-3 py-2 text-xs text-white"
                  >
                    {opponents.map((m) => (
                      <option key={m.email} value={m.email}>
                        {m.name}{m.elo ? ` (${m.elo})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400">Minutes</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={baseMinText}
                      onChange={(e) => {
                        setBaseMinText(e.target.value);
                        const n = Number(e.target.value);
                        if (Number.isFinite(n) && n >= 1) setBaseMin(Math.min(120, Math.round(n)));
                      }}
                      onBlur={() => {
                        const clamped = Math.max(1, Math.min(120, Math.round(Number(baseMinText) || 5)));
                        setBaseMin(clamped);
                        setBaseMinText(String(clamped));
                      }}
                      className="font-mono-tabular w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400">Increment (sec)</span>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={incSecText}
                      onChange={(e) => {
                        setIncSecText(e.target.value);
                        const n = Number(e.target.value);
                        if (Number.isFinite(n) && n >= 0) setIncSec(Math.min(60, Math.round(n)));
                      }}
                      onBlur={() => {
                        const clamped = Math.max(0, Math.min(60, Math.round(Number(incSecText) || 0)));
                        setIncSec(clamped);
                        setIncSecText(String(clamped));
                      }}
                      className="font-mono-tabular w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-white"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSendChallenge}
                  className="btn-chess-secondary flex w-full items-center justify-center gap-2 py-2.5 text-xs"
                >
                  <Swords className="h-4 w-4 text-emerald-400" />
                  {busy ? 'Sending...' : `Send Direct Challenge (${baseMin}+${incSec})`}
                </button>
              </>
            )}
          </div>

          <div className="space-y-4">
            {incomingChallenges.length > 0 && (
              <div className="surface-card space-y-2.5 border border-emerald-400/40 p-4">
                <div className="text-sm font-extrabold text-emerald-300">
                  Incoming Challenges ({incomingChallenges.length})
                </div>
                {incomingChallenges.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#131720] p-3 text-xs">
                    <div>
                      <div className="font-bold text-white">{g.challengerName} challenged you!</div>
                      <div className="font-mono-tabular text-[11px] text-slate-400">{g.timeControlLabel}</div>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await respondFriendlyChallenge(tournamentCode, g.id, myEmail, 'accept', getServerNow);
                          if (!res.ok) flash(res.error || 'Could not accept.', 'err');
                          else {
                            setActiveRoomCode(null);
                            setOpenGameId(g.id);
                          }
                        }}
                        className="btn-chess-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs"
                      >
                        <Check className="h-3.5 w-3.5" /> Accept
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await respondFriendlyChallenge(tournamentCode, g.id, myEmail, 'decline', getServerNow);
                          if (!r.ok) flash(r.error || 'Could not decline.', 'err');
                        }}
                        className="btn-chess-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs text-red-300"
                      >
                        <X className="h-3.5 w-3.5" /> Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {outgoingChallenges.length > 0 && (
              <div className="surface-card space-y-2 p-4">
                <div className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                  Sent Challenges Waiting ({outgoingChallenges.length})
                </div>
                {outgoingChallenges.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#131720] px-3 py-2 text-xs">
                    <span>
                      Waiting for <strong className="text-white">{g.opponentName}</strong>{' '}
                      <span className="font-mono-tabular text-slate-400">({g.timeControlLabel})</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await respondFriendlyChallenge(tournamentCode, g.id, myEmail, 'cancel', getServerNow);
                        if (!r.ok) flash(r.error || 'Could not cancel.', 'err');
                      }}
                      className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="surface-card space-y-2.5 p-4">
              <div className="text-sm font-extrabold text-white">
                Active Direct Games ({liveFriendlyGames.length})
              </div>
              {liveFriendlyGames.length === 0 ? (
                <div className="rounded-xl bg-[#131720] p-4 text-xs text-slate-400">
                  No live direct friendly games right now.
                </div>
              ) : (
                liveFriendlyGames.map((g) => {
                  const isMine = g.whiteEmail === myEmail || g.blackEmail === myEmail;
                  return (
                    <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-[#131720] p-3 text-xs">
                      <div>
                        <div className="font-bold text-white">
                          {g.whiteName} <span className="text-slate-500">vs</span> {g.blackName}
                        </div>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          {g.timeControlLabel} • {g.moves.length} plies • Unrated
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveRoomCode(null);
                          setOpenGameId(g.id);
                        }}
                        className={isMine ? 'btn-chess-primary px-3.5 py-1.5 text-xs' : 'btn-chess-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs'}
                      >
                        {isMine ? 'Resume Game' : <><Eye className="h-3.5 w-3.5" /> Watch</>}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {recentFriendlyGames.length > 0 && (
        <div className="surface-card space-y-2.5 p-4">
          <div className="text-sm font-extrabold text-white">Recent Direct Friendly Games</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {recentFriendlyGames.map((g) => {
              const isMine = g.whiteEmail === myEmail || g.blackEmail === myEmail;
              return (
                <div key={g.id} className="space-y-2 rounded-xl border border-white/8 bg-[#131720] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-bold text-white">
                      {g.whiteName} vs {g.blackName}
                    </span>
                    <span className="font-mono-tabular font-bold text-emerald-300">{g.resultText || '—'}</span>
                  </div>
                  <div className="font-mono-tabular text-[10px] text-slate-400">
                    {g.timeControlLabel} • {g.endReason?.replace(/_/g, ' ') || 'finished'}
                  </div>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => { setActiveRoomCode(null); setOpenGameId(g.id); }} className="btn-chess-secondary flex-1 py-1 text-[11px]">
                      View Board
                    </button>
                    {g.pgn && (
                      <button
                        type="button"
                        onClick={() => onReviewPgn(g.pgn, g.whiteName || 'White', g.blackName || 'Black')}
                        className="btn-chess-secondary flex-1 py-1 text-[11px] text-teal-300"
                      >
                        Review
                      </button>
                    )}
                    {isMine && canPlayRoster && (
                      <button type="button" onClick={() => handleRematchDirect(g)} className="btn-chess-primary px-2.5 py-1 text-[11px]">
                        Rematch
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
