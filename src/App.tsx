import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Crown,
  LogOut,
  Shield,
  UserCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { TournamentAction } from './chess/actions';
import { sha256Hex, uid } from './chess/bracket';
import { BotsArena } from './components/BotsArena';
import { BracketView } from './components/BracketView';
import {
  NavBotIcon,
  NavHostIcon,
  NavPlayIcon,
  NavReviewIcon,
  NavTrophyIcon,
} from './components/ClassificationIcon';
import { CloudSetupModal } from './components/CloudSetupModal';
import { GameReviewView } from './components/GameReviewView';
import { HostPanel } from './components/HostPanel';
import { LandingView } from './components/LandingView';
import { MatchArena } from './components/MatchArena';
import { initializeTransport, TournamentTransport } from './net/transport';
import {
  BoardThemeId,
  ChatMessage,
  ReactionBurst,
  Tournament,
  UserRole,
  UserSession,
  WebRTCSignal,
} from './types/tournament';

const LS_SESSION = 'wca_session_v1';
const LS_THEME = 'wca_board_theme_v1';

type AppTab = 'bracket' | 'match' | 'bots' | 'host' | 'review';

export function App() {
  const [transport, setTransport] = useState<TournamentTransport | null>(null);
  const [connected, setConnected] = useState(true);
  const [recentList, setRecentList] = useState<Array<{ code: string; name: string; players: number; started: boolean }>>([]);

  const [session, setSession] = useState<UserSession | null>(() => {
    try {
      const saved = localStorage.getItem(LS_SESSION);
      return saved ? (JSON.parse(saved) as UserSession) : null;
    } catch {
      return null;
    }
  });

  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [tab, setTab] = useState<AppTab>('bracket');
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [reviewMatchId, setReviewMatchId] = useState<string | null>(null);
  const [reviewPgn, setReviewPgn] = useState<{ pgn: string; white: string; black: string } | null>(null);
  const [standaloneMode, setStandaloneMode] = useState<'none' | 'review' | 'bots'>('none');
  const [showCloudModal, setShowCloudModal] = useState(false);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [reactions, setReactions] = useState<ReactionBurst[]>([]);
  const [incomingSignals, setIncomingSignals] = useState<WebRTCSignal[]>([]);
  const [themeId, setThemeId] = useState<BoardThemeId>(() => {
    try {
      return (localStorage.getItem(LS_THEME) as BoardThemeId) || 'green';
    } catch {
      return 'green';
    }
  });

  const [showPlayerPicker, setShowPlayerPicker] = useState(false);
  const [hostPassPrompt, setHostPassPrompt] = useState('');
  const [hostPassError, setHostPassError] = useState('');
  const hostClientIdRef = useRef(uid('h'));

  const saveSession = (next: UserSession | null) => {
    setSession(next);
    try {
      if (next) localStorage.setItem(LS_SESSION, JSON.stringify(next));
      else localStorage.removeItem(LS_SESSION);
    } catch {
      // ignore
    }
  };

  const handleThemeChange = (id: BoardThemeId) => {
    setThemeId(id);
    try {
      localStorage.setItem(LS_THEME, id);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let active = true;
    initializeTransport().then((tr) => {
      if (!active) return;
      setTransport(tr);
      tr.listTournamentCodes().then((list) => {
        if (active) setRecentList(list);
      });
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!transport) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code')?.toUpperCase();
    const role = params.get('role') as UserRole | null;
    const playerParam = params.get('player') || undefined;
    if (code && role) {
      saveSession({
        tournamentCode: code,
        role,
        playerId: playerParam,
        displayName: role === 'host' ? 'Host' : role === 'spectator' ? 'Spectator' : 'Player',
        hostToken: session?.tournamentCode === code ? session.hostToken : undefined,
      });
      if (role === 'player' && !playerParam) setShowPlayerPicker(true);
      if (role === 'host') setTab('host');
      window.history.replaceState({}, '', window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport]);

  useEffect(() => {
    const onEcho = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (!detail || !session || detail.code !== session.tournamentCode) return;
      if (detail.kind === 'chat') {
        setChatMessages((prev) => (prev.some((m) => m.id === detail.payload.id) ? prev : [...prev.slice(-80), detail.payload]));
      } else if (detail.kind === 'reaction') {
        setReactions((prev) => [...prev.slice(-20), detail.payload]);
      }
    };
    window.addEventListener('wca-local-echo', onEcho);
    return () => window.removeEventListener('wca-local-echo', onEcho);
  }, [session]);

  useEffect(() => {
    if (!transport || !session?.tournamentCode) {
      setTournament(null);
      return;
    }
    setChatMessages([]);
    setReactions([]);
    setIncomingSignals([]);

    const unsub = transport.subscribeTournament(session.tournamentCode, {
      onTournament: (t) => {
        setTournament(t);
        if (t && session.role === 'player' && !session.playerId) {
          setShowPlayerPicker(true);
        }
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
  }, [transport, session?.tournamentCode]);

  const dispatch = useCallback(
    async (action: TournamentAction) => {
      if (!transport || !session?.tournamentCode) return { ok: false, error: 'Not connected' };
      return transport.dispatchAction(session.tournamentCode, action, session.hostToken);
    },
    [transport, session]
  );

  const handleCreateTournament = async (t: Tournament, hostPassHash: string) => {
    if (!transport) return;
    await transport.createTournament(t);
    saveSession({
      tournamentCode: t.code,
      role: 'host',
      displayName: t.hostName,
      hostToken: hostPassHash,
    });
    setTournament(t);
    setStandaloneMode('none');
    setTab('host');
  };

  const handleJoinTournament = async (
    code: string,
    role: UserRole,
    displayName: string,
    passcode?: string
  ): Promise<string | null> => {
    if (!transport) return 'Initializing connection...';
    let hostToken: string | undefined;
    if (role === 'host') {
      if (!passcode) return 'Please enter the Host Passcode.';
      hostToken = await sha256Hex(passcode);
    }
    saveSession({
      tournamentCode: code,
      role,
      displayName,
      hostToken,
    });
    setStandaloneMode('none');
    setTab(role === 'host' ? 'host' : 'bracket');
    if (role === 'player') setShowPlayerPicker(true);
    return null;
  };

  const handleSendChat = (matchId: string, text: string) => {
    if (!transport || !session) return;
    const playerName =
      session.playerId && tournament
        ? tournament.players.find((p) => p.id === session.playerId)?.name || session.displayName
        : session.displayName;
    transport.sendChat(session.tournamentCode, {
      matchId,
      senderName: playerName,
      senderRole: session.role,
      text,
    });
  };

  const handleSendReaction = (matchId: string, emoji: string) => {
    if (!transport || !session) return;
    const playerName =
      session.playerId && tournament
        ? tournament.players.find((p) => p.id === session.playerId)?.name || session.displayName
        : session.displayName;
    transport.sendReaction(session.tournamentCode, {
      matchId,
      emoji,
      senderName: playerName,
    });
  };

  const handleSendSignal = useCallback(
    (sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => {
      if (!transport || !session) return;
      transport.sendSignal(session.tournamentCode, sig);
    },
    [transport, session]
  );

  const openMatch = (matchId: string) => {
    setActiveMatchId(matchId);
    setTab('match');
  };

  const openReview = (matchId: string) => {
    setReviewPgn(null);
    setReviewMatchId(matchId);
    setTab('review');
  };

  const openBotReview = (pgn: string, white: string, black: string) => {
    setReviewPgn({ pgn, white, black });
    setReviewMatchId(null);
    if (session) setTab('review');
    else setStandaloneMode('review');
  };

  const leaveTournament = () => {
    saveSession(null);
    setTournament(null);
    setActiveMatchId(null);
    setStandaloneMode('none');
    setReviewPgn(null);
    setTab('bracket');
    transport?.listTournamentCodes().then(setRecentList);
  };

  if (!transport) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#302e2b] text-white">
        <div className="flex items-center gap-3 text-sm font-semibold text-[#b9b5ad]">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#81b64c] border-t-transparent" />
          Starting Winter Arena...
        </div>
      </div>
    );
  }

  // Standalone Game Review OR Bots (accessible right from Home!)
  if (standaloneMode !== 'none' && !session) {
    return (
      <div className="min-h-screen bg-[#302e2b] p-4 sm:p-6">
        <div className="mx-auto max-w-6xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#81b64c] text-xl shadow-[0_2px_0_#457526]">
                ♟
              </div>
              <div>
                <div className="text-base font-extrabold text-white">
                  WinterArena • {standaloneMode === 'bots' ? 'Play Bots' : 'Game Review (Stockfish 19)'}
                </div>
                <div className="text-[11px] text-[#8b877f]">
                  {standaloneMode === 'bots'
                    ? 'Local Stockfish 19 opponents — 0 server load'
                    : 'Depth up to 20 • Tricky (!?) detection • Paste any PGN'}
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStandaloneMode(standaloneMode === 'bots' ? 'review' : 'bots')}
                className="btn-chess-secondary px-3.5 py-2 text-xs"
              >
                {standaloneMode === 'bots' ? 'Game Review' : 'Play Bots'}
              </button>
              <button
                type="button"
                onClick={() => { setStandaloneMode('none'); setReviewPgn(null); }}
                className="btn-chess-primary px-4 py-2 text-xs"
              >
                Back Home
              </button>
            </div>
          </div>

          {standaloneMode === 'review' ? (
            <GameReviewView
              key={reviewPgn ? reviewPgn.pgn.slice(0, 40) : 'default-review'}
              tournament={null}
              initialPgn={reviewPgn?.pgn}
              initialWhiteName={reviewPgn?.white}
              initialBlackName={reviewPgn?.black}
              themeId={themeId}
            />
          ) : (
            <BotsArena
              themeId={themeId}
              onThemeChange={handleThemeChange}
              onReviewPgn={openBotReview}
            />
          )}
        </div>
      </div>
    );
  }

  // Chess.com-style Landing Home
  if (!session) {
    return (
      <>
        <LandingView
          mode={transport.mode}
          recentTournaments={recentList}
          onCreateTournament={handleCreateTournament}
          onJoinTournament={handleJoinTournament}
          onOpenQuickReview={() => { setReviewPgn(null); setStandaloneMode('review'); }}
          onOpenBots={() => setStandaloneMode('bots')}
          onOpenCloudSetup={() => setShowCloudModal(true)}
        />
        {showCloudModal && (
          <CloudSetupModal activeMode={transport.mode} onClose={() => setShowCloudModal(false)} />
        )}
      </>
    );
  }

  const hostVerified = Boolean(
    session.role === 'host' && tournament && session.hostToken === tournament.hostPassHash
  );

  const resolvedMatch =
    activeMatchId && tournament?.matches[activeMatchId]
      ? tournament.matches[activeMatchId]
      : tournament && session.playerId
      ? Object.values(tournament.matches).find(
          (m) =>
            (m.whiteId === session.playerId || m.blackId === session.playerId) &&
            m.status !== 'finished'
        ) || Object.values(tournament.matches)[0]
      : tournament
      ? Object.values(tournament.matches).find((m) => m.status === 'live') ||
        Object.values(tournament.matches)[0]
      : undefined;

  const currentPlayer =
    session.playerId && tournament
      ? tournament.players.find((p) => p.id === session.playerId)
      : undefined;

  return (
    <div className="flex min-h-screen flex-col bg-[#302e2b] md:flex-row">
      {/* Slim Chess.com Left Sidebar with Colorful Custom Icons */}
      <aside className="flex w-full shrink-0 items-center justify-between border-b border-white/10 bg-[#262421] px-3 py-2 md:sticky md:top-0 md:h-screen md:w-[192px] md:flex-col md:items-stretch md:border-b-0 md:border-r md:px-3 md:py-4">
        <div className="flex items-center gap-2.5 md:mb-5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#81b64c] text-xl shadow-[0_3px_0_#457526]">
            ♟
          </div>
          <div className="hidden md:block">
            <div className="text-sm font-extrabold tracking-tight text-white">
              Winter<span className="text-[#81b64c]">Arena</span>
            </div>
            <div className="font-mono text-[10px] font-bold text-[#f5b82e]">
              {session.tournamentCode}
            </div>
          </div>
        </div>

        <nav className="flex flex-1 items-center justify-center gap-1 md:flex-col md:items-stretch md:justify-start">
          {[
            { id: 'bracket' as const, icon: <NavTrophyIcon className="h-5 w-5 shrink-0" />, label: 'Bracket' },
            { id: 'match' as const, icon: <NavPlayIcon className="h-5 w-5 shrink-0" />, label: 'Live Match' },
            { id: 'bots' as const, icon: <NavBotIcon className="h-5 w-5 shrink-0" />, label: 'Bots' },
            { id: 'review' as const, icon: <NavReviewIcon className="h-5 w-5 shrink-0" />, label: 'Game Review' },
            ...(session.role === 'host'
              ? [{ id: 'host' as const, icon: <NavHostIcon className="h-5 w-5 shrink-0" />, label: 'Host Panel' }]
              : []),
          ].map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-bold transition md:px-3 md:py-2.5 md:text-sm ${
                  active
                    ? 'bg-[#36332f] text-white shadow-inner ring-1 ring-white/10'
                    : 'text-[#d6d2c9] hover:bg-white/5 hover:text-white'
                }`}
              >
                {item.icon}
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden space-y-2 border-t border-white/10 pt-3 md:block">
          <div className="rounded-xl bg-[#21201d] p-2.5">
            <div className="flex items-center gap-2">
              {session.role === 'host' ? (
                <Crown className="h-4 w-4 text-[#f5b82e]" />
              ) : (
                <UserCheck className="h-4 w-4 text-[#81b64c]" />
              )}
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-white">
                  {currentPlayer ? `${currentPlayer.emoji} ${currentPlayer.name}` : session.displayName}
                </div>
                <div className="text-[10px] uppercase text-[#8b877f]">{session.role}</div>
              </div>
            </div>
            {session.role === 'player' && tournament && (
              <button
                type="button"
                onClick={() => setShowPlayerPicker(true)}
                className="mt-1.5 w-full cursor-pointer rounded bg-white/10 py-1 text-[10px] font-semibold text-[#d6d2c9] hover:bg-white/15"
              >
                Switch Player
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowCloudModal(true)}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg bg-[#21201d] px-2.5 py-2 text-[11px] font-semibold text-[#b9b5ad] hover:text-white"
          >
            <span className="flex items-center gap-1.5">
              {connected ? (
                <Wifi className="h-3.5 w-3.5 text-[#81b64c]" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-[#ca3431]" />
              )}
              {transport.mode === 'firebase'
                ? 'Firebase'
                : transport.mode === 'ws'
                ? 'WS Server'
                : 'Local Demo'}
            </span>
            <Cloud className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={leaveTournament}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold text-[#8b877f] hover:bg-[#ca3431]/15 hover:text-[#ff9f9b]"
          >
            <LogOut className="h-3.5 w-3.5" /> Leave Cup
          </button>
        </div>

        <button
          type="button"
          onClick={leaveTournament}
          className="cursor-pointer rounded-lg p-2 text-[#8b877f] hover:text-white md:hidden"
          title="Leave tournament"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </aside>

      {/* Main Content */}
      <main className="min-w-0 flex-1 overflow-x-hidden p-3 sm:p-5 lg:p-6">
        <div className="mx-auto min-w-0 max-w-6xl space-y-4">
          {!tournament ? (
            <div className="rounded-2xl border border-white/10 bg-[#262421] p-10 text-center">
              <div className="mb-2 text-3xl">🔍</div>
              <h2 className="text-lg font-extrabold text-white">
                Looking for tournament <span className="font-mono text-[#f5b82e]">{session.tournamentCode}</span>...
              </h2>
              <p className="mt-2 text-xs text-[#b9b5ad]">
                Make sure you are connected to the same backend mode where this tournament was created.
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <button type="button" onClick={() => setShowCloudModal(true)} className="btn-chess-secondary px-4 py-2 text-xs">
                  Check Sync Mode
                </button>
                <button type="button" onClick={leaveTournament} className="btn-chess-primary px-4 py-2 text-xs">
                  Back Home
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-lg font-extrabold text-white sm:text-2xl">
                    {tournament.name}
                  </h1>
                  <p className="text-xs text-[#b9b5ad]">
                    Code: <span className="font-mono font-bold text-[#f5b82e]">{tournament.code}</span> •{' '}
                    {tournament.players.length} Players • {tournament.defaultTimeControl.label}
                  </p>
                </div>
                {session.role === 'host' && tab !== 'host' && (
                  <button
                    type="button"
                    onClick={() => setTab('host')}
                    className="btn-chess-primary flex items-center gap-1.5 px-3.5 py-2 text-xs"
                  >
                    <Shield className="h-3.5 w-3.5" /> Open Proctor Console
                  </button>
                )}
              </div>

              {tab === 'bracket' && (
                <BracketView
                  tournament={tournament}
                  currentPlayerId={session.playerId}
                  isHost={hostVerified}
                  onOpenMatch={openMatch}
                  onReviewMatch={openReview}
                />
              )}

              {tab === 'match' && resolvedMatch && (
                <MatchArena
                  tournament={tournament}
                  match={resolvedMatch}
                  role={session.role}
                  currentPlayerId={session.playerId}
                  displayName={session.displayName}
                  themeId={themeId}
                  onThemeChange={handleThemeChange}
                  getServerNow={() => transport.getServerNow()}
                  dispatch={dispatch}
                  chatMessages={chatMessages}
                  reactions={reactions}
                  onSendChat={handleSendChat}
                  onSendReaction={handleSendReaction}
                  onSendSignal={handleSendSignal}
                  incomingSignals={incomingSignals}
                  onBackToBracket={() => setTab('bracket')}
                  onReviewGame={openReview}
                />
              )}

              {tab === 'bots' && (
                <BotsArena
                  themeId={themeId}
                  onThemeChange={handleThemeChange}
                  onReviewPgn={openBotReview}
                />
              )}

              {tab === 'review' && (
                <GameReviewView
                  key={reviewPgn ? `bot-${reviewPgn.pgn.length}` : `m-${reviewMatchId || 'auto'}`}
                  tournament={tournament}
                  initialMatchId={reviewMatchId}
                  initialPgn={reviewPgn?.pgn}
                  initialWhiteName={reviewPgn?.white}
                  initialBlackName={reviewPgn?.black}
                  themeId={themeId}
                />
              )}

              {tab === 'host' && session.role === 'host' && (
                hostVerified ? (
                  <HostPanel
                    tournament={tournament}
                    hostId={hostClientIdRef.current}
                    dispatch={dispatch}
                    onSendSignal={handleSendSignal}
                    incomingSignals={incomingSignals}
                    onOpenMatch={openMatch}
                  />
                ) : (
                  <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#262421] p-6 text-center">
                    <Crown className="mx-auto mb-2 h-8 w-8 text-[#f5b82e]" />
                    <h3 className="text-base font-extrabold text-white">Enter Host Passcode</h3>
                    <p className="mt-1 text-xs text-[#b9b5ad]">
                      Unlock draws, match controls, snack payouts & the live proctor wall.
                    </p>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const hash = await sha256Hex(hostPassPrompt.trim());
                        if (hash !== tournament.hostPassHash) {
                          setHostPassError('Incorrect passcode.');
                          return;
                        }
                        setHostPassError('');
                        saveSession({ ...session, hostToken: hash });
                      }}
                      className="mt-4 space-y-2.5"
                    >
                      <input
                        type="password"
                        value={hostPassPrompt}
                        onChange={(e) => setHostPassPrompt(e.target.value)}
                        placeholder="Passcode"
                        className="w-full rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-sm text-white focus:border-[#81b64c] focus:outline-none"
                      />
                      {hostPassError && <div className="text-xs text-[#ff9f9b]">{hostPassError}</div>}
                      <button type="submit" className="btn-chess-primary w-full py-2 text-sm">
                        Unlock Host Panel
                      </button>
                    </form>
                  </div>
                )
              )}
            </>
          )}
        </div>
      </main>

      {showPlayerPicker && tournament && session.role === 'player' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#262421] p-5 shadow-2xl">
            <h3 className="text-lg font-extrabold text-white">Who are you playing as?</h3>
            <p className="mt-1 text-xs text-[#b9b5ad]">
              Select your name from the tournament bracket to join your match.
            </p>
            <div className="mt-4 grid max-h-72 grid-cols-2 gap-2 overflow-y-auto">
              {tournament.players.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    saveSession({ ...session, playerId: p.id, displayName: p.name });
                    setShowPlayerPicker(false);
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-[#21201d] p-2.5 text-left hover:border-[#81b64c] hover:bg-[#81b64c]/15"
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm"
                    style={{ backgroundColor: p.avatarColor }}
                  >
                    {p.emoji}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-white">{p.name}</div>
                    <div className="text-[10px] text-[#8b877f]">Seed #{p.seed}</div>
                  </div>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                saveSession({ ...session, role: 'spectator', playerId: undefined });
                setShowPlayerPicker(false);
              }}
              className="mt-3 w-full cursor-pointer text-xs text-[#b9b5ad] underline hover:text-white"
            >
              Just watch as a spectator instead
            </button>
          </div>
        </div>
      )}

      {showCloudModal && (
        <CloudSetupModal activeMode={transport.mode} onClose={() => setShowCloudModal(false)} />
      )}
    </div>
  );
}

export default App;
