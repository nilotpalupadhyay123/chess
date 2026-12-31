import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  Flag,
  FlipVertical,
  Handshake,
  LogIn,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Swords,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatClock } from '../chess/bracket';
import {
  isSoundMuted,
  playCaptureSound,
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
  createFriendlyChallenge,
  getFriendlyLiveClocks,
  makeFriendlyMove,
  offerFriendlyDraw,
  resignFriendlyGame,
  respondFriendlyChallenge,
  respondFriendlyDraw,
} from '../services/friendlyService';
import {
  BoardThemeId,
  Color,
  FriendlyGame,
  ResolvedIdentity,
} from '../types/tournament';
import { PlayerAvatar } from './Badges';
import { ChessBoard, QueuedPremove } from './ChessBoard';

interface FriendlyArenaProps {
  tournamentCode: string;
  identity: ResolvedIdentity;
  directory: FriendlyDirectoryMember[];
  games: FriendlyGame[];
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
  themeId,
  getServerNow,
  onOpenAuth,
  onReviewPgn,
}) => {
  const myEmail = normalizeEmail(identity.user?.email);
  const myEntry = directory.find((m) => m.email === myEmail);
  const canPlay = Boolean(identity.user && (identity.role === 'host' || myEntry));
  const opponents = useMemo(
    () => directory.filter((m) => m.email !== myEmail),
    [directory, myEmail]
  );

  const [selectedOpponent, setSelectedOpponent] = useState<string>('');
  const [baseMin, setBaseMin] = useState(5);
  const [incSec, setIncSec] = useState(3);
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
  const prevPlyRef = useRef(0);
  const prevStatusRef = useRef<string | null>(null);

  useEffect(() => {
    if (!selectedOpponent && opponents.length > 0) {
      setSelectedOpponent(opponents[0].email);
    }
  }, [opponents, selectedOpponent]);

  const flash = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice(null), 4000);
  };

  const activeGame = useMemo(
    () => (openGameId ? games.find((g) => g.id === openGameId) || null : null),
    [openGameId, games]
  );

  const myColor: Color | null = activeGame
    ? activeGame.whiteEmail === myEmail
      ? 'w'
      : activeGame.blackEmail === myEmail
      ? 'b'
      : null
    : null;

  useEffect(() => {
    if (myColor) setOrientation(myColor);
  }, [activeGame?.id, myColor]);

  useEffect(() => {
    if (!activeGame || activeGame.status !== 'active') return;
    const id = window.setInterval(() => setNowMs(getServerNow()), 100);
    return () => clearInterval(id);
  }, [activeGame?.id, activeGame?.status, getServerNow]);

  // Sounds
  useEffect(() => {
    if (!activeGame) {
      prevPlyRef.current = 0;
      prevStatusRef.current = null;
      return;
    }
    if (prevStatusRef.current && prevStatusRef.current !== 'active' && activeGame.status === 'active') {
      playGameStartSound();
    }
    if (prevStatusRef.current && prevStatusRef.current !== 'finished' && activeGame.status === 'finished') {
      playGameEndSound();
      setPremoves([]);
    }
    if (activeGame.moves.length > prevPlyRef.current && prevStatusRef.current !== null) {
      const last = activeGame.moves[activeGame.moves.length - 1];
      if (last.san.includes('#') || last.san.includes('+')) playCheckSound();
      else if (last.san.includes('=')) playPromoteSound();
      else if (last.san.includes('x')) playCaptureSound();
      else playMoveSound();
    }
    prevPlyRef.current = activeGame.moves.length;
    prevStatusRef.current = activeGame.status;
  }, [activeGame?.id, activeGame?.moves.length, activeGame?.status, activeGame]);

  // Auto-claim timeout when either player's clock hits 0 (participants only, with retry)
  const clocks = activeGame ? getFriendlyLiveClocks(activeGame, nowMs) : { w: 0, b: 0 };
  useEffect(() => {
    if (!activeGame || activeGame.status !== 'active' || activeGame.moves.length === 0 || !myColor) {
      timeoutClaimedRef.current = false;
      return;
    }
    if ((clocks.w <= 0 || clocks.b <= 0) && !timeoutClaimedRef.current) {
      timeoutClaimedRef.current = true;
      claimFriendlyTimeout(tournamentCode, activeGame.id, getServerNow).then((res) => {
        if (!res.ok) {
          window.setTimeout(() => {
            timeoutClaimedRef.current = false;
          }, 2500);
        }
      });
    }
  }, [clocks.w, clocks.b, activeGame, myColor, tournamentCode, getServerNow]);

  // Execute queued premoves
  useEffect(() => {
    if (!activeGame || activeGame.status !== 'active' || !myColor || activeGame.turn !== myColor || premoves.length === 0) {
      return;
    }
    const [nextPm, ...rest] = premoves;
    try {
      const c = new Chess(activeGame.fen);
      const legal = c.move({
        from: nextPm.from,
        to: nextPm.to,
        promotion: (nextPm.promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
      });
      if (!legal) {
        setPremoves([]);
        return;
      }
      setPremoves(rest);
      makeFriendlyMove(tournamentCode, activeGame.id, myEmail, nextPm.from, nextPm.to, legal.promotion || nextPm.promotion, getServerNow);
    } catch {
      setPremoves([]);
    }
  }, [activeGame, myColor, premoves, tournamentCode, myEmail, getServerNow]);

  const handleMove = async (from: string, to: string, promotion?: string) => {
    if (!activeGame || !myColor || activeGame.status !== 'active') return false;
    const res = await makeFriendlyMove(tournamentCode, activeGame.id, myEmail, from, to, promotion, getServerNow);
    if (!res.ok && res.error) flash(res.error, 'err');
    return res.ok;
  };

  const handleSendChallenge = async () => {
    if (!canPlay || !selectedOpponent) return;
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

  const handleRematch = async (g: FriendlyGame) => {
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

  // --- LIVE / VIEWING A FRIENDLY GAME ---
  if (activeGame) {
    const topColor: Color = orientation === 'w' ? 'b' : 'w';
    const bottomColor: Color = orientation;
    const lastMv = activeGame.moves.length
      ? { from: activeGame.moves[activeGame.moves.length - 1].from, to: activeGame.moves[activeGame.moves.length - 1].to }
      : null;

    const renderPlayerBar = (c: Color) => {
      const name = c === 'w' ? activeGame.whiteName || 'White' : activeGame.blackName || 'Black';
      const clk = c === 'w' ? clocks.w : clocks.b;
      const isTurn = activeGame.status === 'active' && activeGame.turn === c;
      return (
        <div className="flex items-center justify-between rounded-xl border border-white/8 bg-[#181d27] px-3 py-2">
          <div className="flex items-center gap-2.5">
            <PlayerAvatar
              player={{
                name,
                initials: name.slice(0, 2).toUpperCase(),
                avatarColor: c === 'w' ? '#334155' : '#0f172a',
              }}
              size="sm"
            />
            <div>
              <div className="text-sm font-bold text-white">{name}</div>
              <div className="text-[10px] font-semibold uppercase text-slate-400">
                {c === 'w' ? 'White' : 'Black'} • Unrated Friendly
              </div>
            </div>
          </div>
          <div
            className={`font-mono-tabular rounded-lg px-3 py-1.5 text-lg font-black ${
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

    const incomingDraw = activeGame.status === 'active' && myColor && activeGame.drawOfferFrom && activeGame.drawOfferFrom !== myColor;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpenGameId(null)}
            className="btn-chess-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Friendly Lobby
          </button>
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
              Unrated Friendly • {activeGame.timeControlLabel}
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
          <div className="mx-auto w-full max-w-[600px] space-y-2.5">
            {renderPlayerBar(topColor)}
            <ChessBoard
              fen={activeGame.fen}
              orientation={orientation}
              themeId={themeId}
              interactive={Boolean(myColor && activeGame.status === 'active')}
              playerColor={myColor}
              allowPremoves={Boolean(myColor && activeGame.status === 'active')}
              premoves={premoves}
              onPremovesChange={setPremoves}
              lastMove={lastMv}
              onMove={handleMove}
            />
            {renderPlayerBar(bottomColor)}
          </div>

          <div className="surface-card flex flex-col gap-3 p-4">
            <div className="rounded-xl border border-white/8 bg-[#131720] p-3 text-xs">
              <div className="font-bold text-white">
                {activeGame.status === 'active'
                  ? `${activeGame.turn === 'w' ? 'White' : 'Black'} to move`
                  : activeGame.status === 'finished'
                  ? `Game Over — ${activeGame.resultText} (${activeGame.endReason?.replace(/_/g, ' ') || 'finished'})`
                  : activeGame.status.toUpperCase()}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Casual unrated game • No proctoring • Does not affect tournament standings or Elo points.
              </div>
            </div>

            {incomingDraw && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 p-3 text-xs">
                <span className="font-bold text-amber-200">Opponent offered a draw</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => respondFriendlyDraw(tournamentCode, activeGame.id, myEmail, true, getServerNow)}
                    className="cursor-pointer rounded-lg bg-emerald-500 px-2.5 py-1 font-bold text-white"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => respondFriendlyDraw(tournamentCode, activeGame.id, myEmail, false, getServerNow)}
                    className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 font-bold text-slate-200"
                  >
                    Decline
                  </button>
                </div>
              </div>
            )}

            {myColor && activeGame.status === 'active' && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => offerFriendlyDraw(tournamentCode, activeGame.id, myEmail, getServerNow)}
                  className="btn-chess-secondary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs"
                >
                  <Handshake className="h-3.5 w-3.5" />
                  {activeGame.drawOfferFrom === myColor ? 'Draw Offered' : 'Offer Draw'}
                </button>
                {resignConfirm ? (
                  <div className="flex flex-1 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        resignFriendlyGame(tournamentCode, activeGame.id, myEmail, getServerNow);
                        setResignConfirm(false);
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

            {activeGame.status === 'finished' && (
              <div className="flex flex-wrap gap-2">
                {myColor && (
                  <button
                    type="button"
                    onClick={() => handleRematch(activeGame)}
                    className="btn-chess-primary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Rematch
                  </button>
                )}
                {activeGame.pgn && (
                  <button
                    type="button"
                    onClick={() =>
                      onReviewPgn(
                        activeGame.pgn,
                        activeGame.whiteName || 'White',
                        activeGame.blackName || 'Black'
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
                <span>Moves ({activeGame.moves.length})</span>
                {activeGame.pgn && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(activeGame.pgn).catch(() => {});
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
              <div className="max-h-64 overflow-y-auto rounded-xl bg-[#131720] p-2.5 font-mono-tabular text-xs">
                {activeGame.moves.length === 0 ? (
                  <div className="text-slate-500">Waiting for White&apos;s first move...</div>
                ) : (
                  <div className="grid grid-cols-[28px_1fr_1fr] gap-y-1">
                    {Array.from({ length: Math.ceil(activeGame.moves.length / 2) }).map((_, i) => (
                      <React.Fragment key={i}>
                        <span className="text-slate-500">{i + 1}.</span>
                        <span className="font-semibold text-white">{activeGame.moves[i * 2]?.san}</span>
                        <span className="text-slate-300">{activeGame.moves[i * 2 + 1]?.san || ''}</span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>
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
              Registered Players Only
            </span>
          </div>
          <h1 className="mt-2 text-2xl font-black text-white">Friendly Matches — Play a Friend</h1>
          <p className="mt-1 text-xs text-slate-400">
            Challenge any registered tournament player or the Host for a casual, unrated game. No webcam/screen proctoring and zero effect on tournament standings.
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

      {!identity.user ? (
        <div className="surface-card p-8 text-center">
          <Users className="mx-auto mb-3 h-9 w-9 text-sky-400" />
          <h2 className="text-base font-extrabold text-white">Sign in to challenge a registered friend</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            Only registered tournament players and the Host can send or accept friendly challenges.
          </p>
          <button type="button" onClick={onOpenAuth} className="btn-chess-primary mt-4 inline-flex items-center gap-2 px-5 py-2.5 text-xs">
            <LogIn className="h-4 w-4" />
            Sign In with Email / Google
          </button>
        </div>
      ) : !canPlay ? (
        <div className="surface-card p-8 text-center">
          <ShieldCheck className="mx-auto mb-3 h-9 w-9 text-amber-400" />
          <h2 className="text-base font-extrabold text-white">Registered Players Only</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            Your email (<span className="font-mono-tabular text-white">{myEmail}</span>) is not on the tournament roster. You can still watch live friendly games below!
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
          {/* Send Challenge Card */}
          <div className="surface-card space-y-3 p-4">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-white">
              <Swords className="h-4 w-4 text-emerald-400" />
              Challenge a Friend
            </h2>

            {opponents.length === 0 ? (
              <div className="rounded-xl bg-[#131720] p-4 text-xs text-slate-400">
                No other registered players available yet.
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold uppercase text-slate-400">Opponent (Registered)</label>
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

                <div className="space-y-1">
                  <label className="block text-[10px] font-bold uppercase text-slate-400">Time Control</label>
                  <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => { setBaseMin(p.min); setIncSec(p.inc); }}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1 font-mono-tabular text-[11px] font-bold ${
                          baseMin === p.min && incSec === p.inc
                            ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                            : 'border-white/10 bg-[#131720] text-slate-300 hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400">Minutes</span>
                      <input
                        type="number"
                        min={1}
                        max={120}
                        value={baseMin}
                        onChange={(e) => setBaseMin(Math.max(1, Math.min(120, Number(e.target.value) || 5)))}
                        className="font-mono-tabular w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-white"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400">Increment (sec)</span>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={incSec}
                        onChange={(e) => setIncSec(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
                        className="font-mono-tabular w-full rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1.5 text-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-bold uppercase text-slate-400">Your Color</label>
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
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSendChallenge}
                  className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-xs"
                >
                  <Swords className="h-4 w-4" />
                  {busy ? 'Sending...' : `Send Challenge (${baseMin}+${incSec})`}
                </button>
              </>
            )}
          </div>

          {/* Challenges & Active Games */}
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
                      <div className="font-mono-tabular text-[11px] text-slate-400">
                        {g.timeControlLabel} • Pref: {g.challengerColorPref === 'random' ? 'Random' : g.challengerColorPref === 'w' ? 'You play Black' : 'You play White'}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await respondFriendlyChallenge(tournamentCode, g.id, myEmail, 'accept', getServerNow);
                          if (!res.ok) flash(res.error || 'Could not accept.', 'err');
                          else setOpenGameId(g.id);
                        }}
                        className="btn-chess-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs"
                      >
                        <Check className="h-3.5 w-3.5" /> Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => respondFriendlyChallenge(tournamentCode, g.id, myEmail, 'decline', getServerNow)}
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
                      onClick={() => respondFriendlyChallenge(tournamentCode, g.id, myEmail, 'cancel', getServerNow)}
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
                Active Friendly Games ({liveFriendlyGames.length})
              </div>
              {liveFriendlyGames.length === 0 ? (
                <div className="rounded-xl bg-[#131720] p-4 text-xs text-slate-400">
                  No live friendly games right now. Send a challenge on the left!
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
                        onClick={() => setOpenGameId(g.id)}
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
          <div className="text-sm font-extrabold text-white">Recent Friendly Games</div>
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
                    <button type="button" onClick={() => setOpenGameId(g.id)} className="btn-chess-secondary flex-1 py-1 text-[11px]">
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
                    {isMine && canPlay && (
                      <button type="button" onClick={() => handleRematch(g)} className="btn-chess-primary px-2.5 py-1 text-[11px]">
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
