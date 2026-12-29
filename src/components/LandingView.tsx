import React, { useState } from 'react';
import {
  Cloud,
  Crown,
  Eye,
  Flame,
  Swords,
  X,
} from 'lucide-react';
import { createEmptyTournament, sha256Hex } from '../chess/bracket';
import { createWinterDemoTournament } from '../net/demoSeed';
import {
  ProctorPolicy,
  TIME_CONTROL_PRESETS,
  Tournament,
  TransportMode,
  UserRole,
} from '../types/tournament';
import { ChessBoard } from './ChessBoard';
import {
  ClassificationIcon,
  NavBotIcon,
  NavFriendIcon,
  NavHostIcon,
  NavPlayIcon,
  NavReviewIcon,
  NavTrophyIcon,
} from './ClassificationIcon';

interface LandingViewProps {
  mode: TransportMode;
  recentTournaments: Array<{ code: string; name: string; players: number; started: boolean }>;
  onCreateTournament: (t: Tournament, hostPassHash: string) => Promise<void>;
  onJoinTournament: (code: string, role: UserRole, displayName: string, passcode?: string) => Promise<string | null>;
  onOpenQuickReview: () => void;
  onOpenBots: () => void;
  onOpenCloudSetup: () => void;
}

export const LandingView: React.FC<LandingViewProps> = ({
  mode,
  recentTournaments,
  onCreateTournament,
  onJoinTournament,
  onOpenQuickReview,
  onOpenBots,
  onOpenCloudSetup,
}) => {
  const [modal, setModal] = useState<'create' | 'join' | null>(null);
  const [quickTcId, setQuickTcId] = useState<'10+0' | '1+0' | '5+3'>('5+3');

  // Create form state
  const [tName, setTName] = useState('Winter Break Chess Cup');
  const [hostName, setHostName] = useState('Tournament Host');
  const [hostPass, setHostPass] = useState('winter26');
  const [playersText, setPlayersText] = useState(
    'Aarav\nRohan\nPriya\nKabir\nAnanya\nDev\nSneha\nVikram'
  );
  const [tcId, setTcId] = useState('5+3');
  const [proctorPolicy, setProctorPolicy] = useState<ProctorPolicy>('strict');
  const [thirdPlace, setThirdPlace] = useState(true);
  const [prize1, setPrize1] = useState('2 Jumbo Packs of Chips + Gum');
  const [prize2, setPrize2] = useState('1 Pack of Chips');
  const [prize3, setPrize3] = useState('Chewing Gum Pack');

  // Join form state
  const [joinCode, setJoinCode] = useState('');
  const [joinRole, setJoinRole] = useState<UserRole>('player');
  const [joinName, setJoinName] = useState('');
  const [joinPass, setJoinPass] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!hostPass.trim()) {
      setError('Please set a Host Passcode so only you can control the tournament.');
      return;
    }
    const names = playersText
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length < 2) {
      setError('Add at least 2 friend names.');
      return;
    }
    setBusy(true);
    try {
      const hash = await sha256Hex(hostPass.trim());
      const tc = TIME_CONTROL_PRESETS.find((x) => x.id === tcId) || TIME_CONTROL_PRESETS[5];
      const t = createEmptyTournament({
        name: tName,
        hostName,
        hostPassHash: hash,
        playerNames: names,
        defaultTimeControl: tc,
        proctorPolicy,
        includeThirdPlace: thirdPlace,
        prizes: [
          { place: '1st Place', reward: prize1 || 'Grand Snack Pack', emoji: '🥇' },
          { place: '2nd Place', reward: prize2 || 'Chips Pack', emoji: '🥈' },
          { place: '3rd Place', reward: prize3 || 'Chewing Gum', emoji: '🥉' },
        ],
      });
      await onCreateTournament(t, hash);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tournament.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!joinCode.trim()) {
      setError('Enter the 6-character tournament code.');
      return;
    }
    setBusy(true);
    const err = await onJoinTournament(
      joinCode.trim().toUpperCase(),
      joinRole,
      joinName.trim() || (joinRole === 'host' ? 'Host' : 'Friend'),
      joinPass.trim()
    );
    if (err) setError(err);
    setBusy(false);
  };

  const handleLaunchDemo = async () => {
    setBusy(true);
    setError('');
    try {
      const demo = await createWinterDemoTournament('winter26');
      const tc = TIME_CONTROL_PRESETS.find((t) => t.id === quickTcId);
      if (tc) demo.defaultTimeControl = tc;
      await onCreateTournament(demo, demo.hostPassHash);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not launch demo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#302e2b] md:flex-row">
      {/* Slim Chess.com-style Left Sidebar Rail */}
      <aside className="flex w-full shrink-0 items-center justify-between border-b border-white/10 bg-[#262421] px-3 py-2 md:sticky md:top-0 md:h-screen md:w-[178px] md:flex-col md:items-stretch md:border-b-0 md:border-r md:px-2.5 md:py-4">
        <div className="flex items-center gap-2 md:mb-5 md:px-1.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#81b64c] text-xl shadow-[0_3px_0_#457526]">
            ♟
          </div>
          <div>
            <div className="text-[15px] font-extrabold leading-none tracking-tight text-white">
              Winter<span className="text-[#81b64c]">Arena</span>
            </div>
            <div className="mt-0.5 text-[10px] font-semibold text-[#8b877f]">Snack Cup Edition</div>
          </div>
        </div>

        <nav className="flex flex-1 items-center justify-center gap-1 md:flex-col md:items-stretch md:justify-start">
          <button
            type="button"
            onClick={() => { setTcId(quickTcId); setModal('create'); setError(''); }}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-bold text-[#e5e2dc] hover:bg-white/[0.06] md:text-sm"
          >
            <NavPlayIcon className="h-5 w-5 shrink-0" />
            <span className="hidden sm:inline">Play</span>
          </button>
          <button
            type="button"
            onClick={onOpenBots}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-bold text-[#e5e2dc] hover:bg-white/[0.06] md:text-sm"
          >
            <NavBotIcon className="h-5 w-5 shrink-0" />
            <span className="hidden sm:inline">Bots</span>
          </button>
          <button
            type="button"
            onClick={onOpenQuickReview}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-bold text-[#e5e2dc] hover:bg-white/[0.06] md:text-sm"
          >
            <NavReviewIcon className="h-5 w-5 shrink-0" />
            <span className="hidden sm:inline">Review</span>
          </button>
          <button
            type="button"
            onClick={() => { setModal('join'); setError(''); }}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-bold text-[#e5e2dc] hover:bg-white/[0.06] md:text-sm"
          >
            <NavTrophyIcon className="h-5 w-5 shrink-0" />
            <span className="hidden sm:inline">Join Cup</span>
          </button>
        </nav>

        <div className="hidden space-y-2 border-t border-white/10 pt-3 md:block">
          <button
            type="button"
            onClick={onOpenCloudSetup}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg bg-[#21201d] px-2.5 py-2 text-left text-[11px] font-semibold text-[#c7e09f] hover:bg-[#312e2b]"
          >
            <Cloud className="h-4 w-4 shrink-0 text-[#81b64c]" />
            <span className="truncate">
              {mode === 'firebase'
                ? 'Firebase 24/7'
                : mode === 'ws'
                ? 'WS Server Live'
                : 'Local Demo Mode'}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Content Area (Chess.com Home layout!) */}
      <main className="min-w-0 flex-1 overflow-x-hidden px-4 py-5 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-[1040px] space-y-5">
          {/* Top Compact Hero Strip (mirrors Chess.com banner slot!) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-gradient-to-r from-[#202d3d] via-[#262421] to-[#27331d] px-5 py-3.5 shadow-lg">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f5b82e]/20 text-xl ring-1 ring-[#f5b82e]/50">
                🏆
              </div>
              <div>
                <div className="text-sm font-extrabold text-white sm:text-base">
                  Winter Break Knockout Cup — <span className="text-[#81b64c]">Chips & Glory</span>
                </div>
                <div className="text-[11px] text-[#b9b5ad]">
                  Live Screen + Cam Proctor • Takebacks • Stockfish 19 Review (Depth 20) • Tricky (!?) Moves
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 rounded-full bg-[#e58f2a]/20 px-2.5 py-1 text-[11px] font-bold text-[#ffd089]">
                <Flame className="h-3.5 w-3.5" /> Stockfish 19
              </span>
              <button
                type="button"
                onClick={onOpenCloudSetup}
                className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/20 md:hidden"
              >
                Cloud
              </button>
            </div>
          </div>

          {/* Chess.com Home Main Card: Left Quick Play Panel + 3 Visual Preview Board Cards */}
          <div className="rounded-xl bg-[#262421] p-4 shadow-xl ring-1 ring-white/[0.06] sm:p-5">
            <div className="grid gap-4 lg:grid-cols-[235px_repeat(3,minmax(0,1fr))]">
              {/* Left Action Column (Chess.com exact proportions!) */}
              <div className="flex flex-col gap-2.5">
                <div className="text-xs font-bold text-[#c7c3bb]">Play Tournament</div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: '10+0' as const, label: '10 min' },
                    { id: '1+0' as const, label: '1 min' },
                    { id: '5+3' as const, label: '5 min' },
                  ].map((tc) => (
                    <button
                      key={tc.id}
                      type="button"
                      onClick={() => setQuickTcId(tc.id)}
                      className={`cursor-pointer rounded-lg py-2 text-xs font-bold transition ${
                        quickTcId === tc.id
                          ? 'bg-[#36332f] text-white ring-2 ring-[#81b64c]'
                          : 'bg-[#312e2b] text-[#c7c3bb] hover:bg-[#3d3a36]'
                      }`}
                    >
                      {tc.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleLaunchDemo}
                  className="btn-chess-primary w-full py-3 text-[15px]"
                >
                  {busy ? 'Starting...' : 'Start Game'}
                </button>

                <button
                  type="button"
                  onClick={() => { setTcId(quickTcId); setModal('create'); setError(''); }}
                  className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg bg-[#383531] px-3 py-2.5 text-sm font-bold text-white shadow-[0_2px_0_#21201d] transition hover:bg-[#44403b]"
                >
                  <NavHostIcon className="h-5 w-5" />
                  Host Tournament
                </button>

                <button
                  type="button"
                  onClick={onOpenBots}
                  className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg bg-[#383531] px-3 py-2.5 text-sm font-bold text-white shadow-[0_2px_0_#21201d] transition hover:bg-[#44403b]"
                >
                  <NavBotIcon className="h-5 w-5" />
                  Play Bots
                </button>

                <button
                  type="button"
                  onClick={onOpenQuickReview}
                  className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg bg-[#383531] px-3 py-2.5 text-sm font-bold text-white shadow-[0_2px_0_#21201d] transition hover:bg-[#44403b]"
                >
                  <NavReviewIcon className="h-5 w-5" />
                  Game Review
                </button>

                <button
                  type="button"
                  onClick={() => { setModal('join'); setError(''); }}
                  className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg bg-[#383531] px-3 py-2.5 text-sm font-bold text-white shadow-[0_2px_0_#21201d] transition hover:bg-[#44403b]"
                >
                  <NavFriendIcon className="h-5 w-5" />
                  Play a Friend
                </button>
              </div>

              {/* Card 1: Knockout Demo Cup */}
              <div className="flex flex-col rounded-lg bg-[#21201d] p-2">
                <ChessBoard
                  fen="rnbqkb1r/pppp1ppp/5n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3"
                  orientation="w"
                  themeId="green"
                  interactive={false}
                  showCoordinates={false}
                  lastMove={{ from: 'd1', to: 'h5' }}
                />
                <div className="mt-2.5 flex items-center gap-2 px-1">
                  <NavTrophyIcon className="h-5 w-5 shrink-0" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-extrabold text-white">Demo Cup • WNTR26</div>
                    <div className="text-[10px] text-[#8b877f]">8 Players • Screen & Cam</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLaunchDemo}
                  disabled={busy}
                  className="btn-chess-secondary mt-2.5 w-full py-2 text-xs font-bold"
                >
                  Open Knockout
                </button>
              </div>

              {/* Card 2: Play Bots */}
              <div className="flex flex-col rounded-lg bg-[#21201d] p-2">
                <ChessBoard
                  fen="r1bq1rk1/ppp2ppp/2n2n2/3pp3/1bPP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 2 7"
                  orientation="w"
                  themeId="green"
                  interactive={false}
                  showCoordinates={false}
                  lastMove={{ from: 'f8', to: 'g8' }}
                />
                <div className="mt-2.5 flex items-center gap-2 px-1">
                  <NavBotIcon className="h-5 w-5 shrink-0" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-extrabold text-white">Warm Up vs Bots</div>
                    <div className="text-[10px] text-[#8b877f]">550 to 3200 Elo • Local SF19</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenBots}
                  className="btn-chess-secondary mt-2.5 w-full py-2 text-xs font-bold"
                >
                  Play Bots
                </button>
              </div>

              {/* Card 3: Stockfish 19 Game Review with Purple Tricky Badge! */}
              <div className="flex flex-col rounded-lg bg-[#21201d] p-2">
                <ChessBoard
                  fen="r2qkb1r/ppp2ppp/2n5/3pN1N1/2B1n3/8/PPPP1PPP/RNBQK2R b KQkq - 0 6"
                  orientation="w"
                  themeId="green"
                  interactive={false}
                  showCoordinates={false}
                  lastMove={{ from: 'f3', to: 'g5' }}
                  badge={{ square: 'g5', classification: 'tricky' }}
                />
                <div className="mt-2.5 flex items-center gap-2 px-1">
                  <ClassificationIcon classification="tricky" size={20} className="shrink-0" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-extrabold text-white">Stockfish 19 Review</div>
                    <div className="text-[10px] text-[#c599f5]">Tricky (!?) • Up to Depth 20</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenQuickReview}
                  className="btn-chess-secondary mt-2.5 w-full py-2 text-xs font-bold"
                >
                  Review Game
                </button>
              </div>
            </div>
          </div>

          {/* Active / Recent Tournaments Shelf (mirrors "Challenges" section in Chess.com screenshot!) */}
          <div className="rounded-xl bg-[#262421] p-4 shadow-lg ring-1 ring-white/[0.06]">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                <span>Active Tournaments</span>
                <span className="rounded bg-[#3d3a36] px-1.5 py-0.5 text-[11px] font-bold text-[#e5e2dc]">
                  {recentTournaments.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => { setModal('join'); setError(''); }}
                className="cursor-pointer text-xs font-bold text-[#81b64c] hover:underline"
              >
                Join with Code →
              </button>
            </div>

            {recentTournaments.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#21201d] px-4 py-3 text-xs text-[#b9b5ad]">
                <span>No live cups yet. Click <strong className="text-white">Start Game</strong> for the 8-player demo or <strong className="text-white">Host Tournament</strong> to add your friends!</span>
                <button
                  type="button"
                  onClick={() => { setModal('create'); setError(''); }}
                  className="btn-chess-primary px-4 py-1.5 text-xs"
                >
                  Create Cup
                </button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {recentTournaments.slice(0, 6).map((rt) => (
                  <button
                    key={rt.code}
                    type="button"
                    onClick={() => {
                      setJoinCode(rt.code);
                      setModal('join');
                    }}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-[#21201d] p-3 text-left transition hover:border-[#81b64c]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-extrabold text-white">{rt.name}</div>
                      <div className="text-[11px] text-[#8b877f]">
                        {rt.players} Players • {rt.started ? 'Live' : 'Check-In'}
                      </div>
                    </div>
                    <span className="rounded bg-[#81b64c]/20 px-2 py-1 font-mono text-xs font-bold text-[#a9da78]">
                      {rt.code}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Host Create / Join Modal */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#262421] p-5 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                {modal === 'create' ? <NavHostIcon className="h-6 w-6" /> : <NavFriendIcon className="h-6 w-6" />}
                <h2 className="text-lg font-extrabold text-white">
                  {modal === 'create' ? 'Host New Knockout Cup' : 'Join a Tournament'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="cursor-pointer rounded-lg p-1.5 text-[#b9b5ad] hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {modal === 'create' ? (
              <form onSubmit={handleCreate} className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b9b5ad]">
                    Tournament Name
                  </label>
                  <input
                    value={tName}
                    onChange={(e) => setTName(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-sm text-white focus:border-[#81b64c] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b9b5ad]">
                      Host Name
                    </label>
                    <input
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-xs text-white focus:border-[#81b64c] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b9b5ad]">
                      Host Passcode
                    </label>
                    <input
                      value={hostPass}
                      onChange={(e) => setHostPass(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-xs text-white focus:border-[#81b64c] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b9b5ad]">
                    Friends / Players (one per line)
                  </label>
                  <textarea
                    rows={4}
                    value={playersText}
                    onChange={(e) => setPlayersText(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-xs leading-relaxed text-white focus:border-[#81b64c] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b9b5ad]">
                      Time Control
                    </label>
                    <select
                      value={tcId}
                      onChange={(e) => setTcId(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-2.5 py-2 text-xs text-white"
                    >
                      {TIME_CONTROL_PRESETS.map((tc) => (
                        <option key={tc.id} value={tc.id}>
                          {tc.label} ({tc.category})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b9b5ad]">
                      Anti-Cheat Proctor
                    </label>
                    <select
                      value={proctorPolicy}
                      onChange={(e) => setProctorPolicy(e.target.value as ProctorPolicy)}
                      className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-2.5 py-2 text-xs text-white"
                    >
                      <option value="strict">Strict (Screen + Cam)</option>
                      <option value="screen-only">Screen Only</option>
                      <option value="honor">Honor System</option>
                    </select>
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-[#21201d] p-3">
                  <div className="mb-2 text-[10px] font-extrabold uppercase tracking-wider text-[#f5b82e]">
                    Snack Prizes
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-3">
                    <input value={prize1} onChange={(e) => setPrize1(e.target.value)} className="rounded border border-white/10 bg-[#1a1917] px-2 py-1.5 text-[11px] text-white" />
                    <input value={prize2} onChange={(e) => setPrize2(e.target.value)} className="rounded border border-white/10 bg-[#1a1917] px-2 py-1.5 text-[11px] text-white" />
                    <input value={prize3} onChange={(e) => setPrize3(e.target.value)} className="rounded border border-white/10 bg-[#1a1917] px-2 py-1.5 text-[11px] text-white" />
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#b9b5ad]">
                  <input
                    type="checkbox"
                    checked={thirdPlace}
                    onChange={(e) => setThirdPlace(e.target.checked)}
                    className="accent-[#81b64c]"
                  />
                  Include 3rd Place Playoff Match
                </label>

                {error && <div className="rounded-lg bg-[#ca3431]/20 px-3 py-2 text-xs text-[#ffb0ac]">{error}</div>}

                <button type="submit" disabled={busy} className="btn-chess-primary w-full py-3 text-sm">
                  {busy ? 'Creating...' : 'Create Tournament & Open Host Panel'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoin} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b9b5ad]">
                    Tournament Code
                  </label>
                  <input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="e.g. WNTR26"
                    maxLength={10}
                    className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2.5 font-mono text-lg font-bold tracking-widest text-white uppercase focus:border-[#81b64c] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'player' as const, icon: Swords, label: 'Player' },
                    { id: 'spectator' as const, icon: Eye, label: 'Spectator' },
                    { id: 'host' as const, icon: Crown, label: 'Host' },
                  ].map((r) => {
                    const Icon = r.icon;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setJoinRole(r.id)}
                        className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border py-2.5 text-xs font-bold transition ${
                          joinRole === r.id
                            ? 'border-[#81b64c] bg-[#81b64c]/20 text-white'
                            : 'border-white/10 bg-[#1a1917] text-[#b9b5ad]'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        {r.label}
                      </button>
                    );
                  })}
                </div>

                {joinRole === 'host' ? (
                  <input
                    type="password"
                    value={joinPass}
                    onChange={(e) => setJoinPass(e.target.value)}
                    placeholder="Enter Host Passcode"
                    className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-sm text-white focus:border-[#81b64c] focus:outline-none"
                  />
                ) : (
                  <input
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                    placeholder="Your display name (optional)"
                    className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-sm text-white focus:border-[#81b64c] focus:outline-none"
                  />
                )}

                {error && <div className="rounded-lg bg-[#ca3431]/20 px-3 py-2 text-xs text-[#ffb0ac]">{error}</div>}

                <button type="submit" disabled={busy} className="btn-chess-primary w-full py-3 text-sm">
                  {busy ? 'Joining...' : 'Enter Tournament'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
