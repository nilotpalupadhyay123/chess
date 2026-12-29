import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  Copy,
  Gift,
  Link2,
  Maximize2,
  MonitorUp,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Shuffle,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { TournamentAction } from '../chess/actions';
import { uid } from '../chess/bracket';
import { HostProctorReceiver, RemotePlayerStreams } from '../proctor/webrtcProctor';
import {
  MatchGame,
  ProctorPolicy,
  TIME_CONTROL_PRESETS,
  TimeControl,
  Tournament,
  WebRTCSignal,
} from '../types/tournament';

interface HostPanelProps {
  tournament: Tournament;
  hostId: string;
  dispatch: (action: TournamentAction) => Promise<{ ok: boolean; error?: string }>;
  onSendSignal: (sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => void;
  incomingSignals: WebRTCSignal[];
  onOpenMatch: (matchId: string) => void;
}

function StreamVideo({
  stream,
  className = '',
}: {
  stream: MediaStream | null;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream || null;
  }, [stream]);
  if (!stream) return null;
  return <video ref={ref} autoPlay playsInline muted className={className} />;
}

export const HostPanel: React.FC<HostPanelProps> = ({
  tournament,
  hostId,
  dispatch,
  onSendSignal,
  incomingSignals,
  onOpenMatch,
}) => {
  const [subTab, setSubTab] = useState<'proctor' | 'roster' | 'matches' | 'prizes'>('proctor');
  const [newPlayerName, setNewPlayerName] = useState('');
  const [bulkNames, setBulkNames] = useState('');
  const [showBulk, setShowBulk] = useState(false);
  const [notice, setNotice] = useState('');
  const [swapPick, setSwapPick] = useState<{ matchId: string; slot: 'white' | 'black' } | null>(null);
  const [warningDraft, setWarningDraft] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState('');
  const [customMin, setCustomMin] = useState(5);
  const [customInc, setCustomInc] = useState(3);
  const [expandedFeed, setExpandedFeed] = useState<{
    matchId: string;
    playerId: string;
    playerName: string;
  } | null>(null);

  // Prize editing local state
  const [newPrizePlace, setNewPrizePlace] = useState('');
  const [newPrizeReward, setNewPrizeReward] = useState('');
  const [newPrizeEmoji, setNewPrizeEmoji] = useState('🍬');

  // WebRTC inbound streams map keyed by `${matchId}:${playerId}`
  const [remoteStreams, setRemoteStreams] = useState<Record<string, RemotePlayerStreams>>({});
  const receiverRef = useRef<HostProctorReceiver | null>(null);
  const seenSignalsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const rec = new HostProctorReceiver(hostId, onSendSignal, (matchId, playerId, data) => {
      setRemoteStreams((prev) => ({
        ...prev,
        [`${matchId}:${playerId}`]: data,
      }));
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

  const showFlash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2800);
  };

  const runAction = async (action: TournamentAction, okMsg?: string) => {
    const res = await dispatch(action);
    if (!res.ok) showFlash(`⚠️ ${res.error || 'Action failed'}`);
    else if (okMsg) showFlash(`✓ ${okMsg}`);
  };

  const allMatches = Object.values(tournament.matches).sort((a, b) => {
    if (a.round !== b.round) return a.round - b.round;
    return a.position - b.position;
  });

  const activeMatches = allMatches.filter(
    (m) => m.status === 'live' || m.status === 'waiting' || m.status === 'paused'
  );

  // Auto-request streams when players become active in Proctor Monitor
  useEffect(() => {
    if (subTab !== 'proctor' || !receiverRef.current) return;
    for (const m of activeMatches) {
      for (const pid of [m.whiteId, m.blackId]) {
        if (!pid) continue;
        const key = `${m.id}:${pid}`;
        const existing = remoteStreams[key];
        const status = tournament.proctorStatuses[key];
        if (
          (status?.screenActive || status?.cameraActive) &&
          (!existing || existing.connectionState === 'failed' || existing.connectionState === 'closed')
        ) {
          receiverRef.current.requestPlayerStream(m.id, pid);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, tournament.proctorStatuses, activeMatches.length]);

  const buildInviteUrl = (role: 'player' | 'spectator' | 'host', playerId?: string) => {
    const url = new URL(window.location.href.split('#')[0].split('?')[0]);
    url.searchParams.set('code', tournament.code);
    url.searchParams.set('role', role);
    if (playerId) url.searchParams.set('player', playerId);
    return url.toString();
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const playerMap = new Map(tournament.players.map((p) => [p.id, p]));
  const totalAlerts = allMatches.reduce(
    (sum, m) => sum + (m.integrityEvents || []).filter((e) => e.severity !== 'info').length,
    0
  );

  const renderMatchCardProctor = (m: MatchGame) => {
    const slots = [
      { id: m.whiteId, colorLabel: 'White' },
      { id: m.blackId, colorLabel: 'Black' },
    ];
    return (
      <div
        key={m.id}
        className="rounded-2xl border border-white/10 bg-[#21201d] p-4 shadow-lg"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                m.status === 'live'
                  ? 'bg-[#ca3431] text-white'
                  : m.status === 'paused'
                  ? 'bg-[#e58f2a] text-[#21201d]'
                  : 'bg-[#5c8bb0] text-white'
              }`}
            >
              {m.status}
            </span>
            <span className="text-sm font-extrabold text-white">{m.roundName}</span>
            <span className="text-xs text-[#8b877f]">• {m.timeControl.label}</span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {m.status === 'waiting' && (
              <button
                type="button"
                onClick={() => runAction({ type: 'START_MATCH', matchId: m.id }, 'Match started!')}
                className="btn-chess-primary flex items-center gap-1 px-2.5 py-1 text-xs"
              >
                <Play className="h-3 w-3" /> Force Start
              </button>
            )}
            {m.status === 'live' && (
              <button
                type="button"
                onClick={() => runAction({ type: 'PAUSE_MATCH', matchId: m.id }, 'Match paused')}
                className="btn-chess-secondary flex items-center gap-1 px-2.5 py-1 text-xs"
              >
                <Pause className="h-3 w-3" /> Pause
              </button>
            )}
            {m.status === 'paused' && (
              <button
                type="button"
                onClick={() => runAction({ type: 'RESUME_MATCH', matchId: m.id }, 'Match resumed')}
                className="btn-chess-primary flex items-center gap-1 px-2.5 py-1 text-xs"
              >
                <Play className="h-3 w-3" /> Resume
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenMatch(m.id)}
              className="btn-chess-secondary px-2.5 py-1 text-xs"
            >
              Open Board
            </button>
          </div>
        </div>

        {/* Two player live feeds */}
        <div className="grid gap-3 md:grid-cols-2">
          {slots.map(({ id: pid, colorLabel }) => {
            if (!pid) return null;
            const p = playerMap.get(pid);
            const key = `${m.id}:${pid}`;
            const st = tournament.proctorStatuses[key];
            const remote = remoteStreams[key];
            const pEvents = (m.integrityEvents || []).filter(
              (e) => e.playerId === pid && e.severity !== 'info'
            );
            const risk =
              !st?.screenActive && m.proctorPolicy !== 'honor'
                ? 'high'
                : pEvents.some((e) => e.severity === 'critical') || (st?.tabSwitchCount || 0) >= 3
                ? 'high'
                : (st?.tabSwitchCount || 0) > 0 || (st && st.screenActive && st.displaySurface !== 'monitor')
                ? 'warn'
                : 'ok';

            return (
              <div
                key={pid}
                className={`overflow-hidden rounded-xl border bg-[#191816] ${
                  risk === 'high'
                    ? 'border-[#ca3431]/70'
                    : risk === 'warn'
                    ? 'border-[#e58f2a]/70'
                    : 'border-[#81b64c]/40'
                }`}
              >
                {/* Header */}
                <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-base">{p?.emoji}</span>
                    <div>
                      <div className="text-xs font-bold text-white">
                        {p?.name}{' '}
                        <span className="text-[10px] font-normal text-[#8b877f]">({colorLabel})</span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-[#b9b5ad]">
                        <span className={st?.screenActive ? 'text-[#81b64c]' : 'text-[#ff8581]'}>
                          🖥 {st?.screenActive ? st.displaySurface : 'No screen'}
                        </span>
                        <span className={st?.cameraActive ? 'text-[#81b64c]' : 'text-[#8b877f]'}>
                          📷 {st?.cameraActive ? 'Cam OK' : 'No cam'}
                        </span>
                        <span>Tabs: {st?.tabSwitchCount || 0}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => receiverRef.current?.requestPlayerStream(m.id, pid)}
                      className="cursor-pointer rounded bg-white/10 p-1.5 text-[#d6d2c9] hover:bg-white/20"
                      title="Refresh WebRTC stream"
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                    {remote?.screen && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFeed({
                            matchId: m.id,
                            playerId: pid,
                            playerName: p?.name || 'Player',
                          })
                        }
                        className="cursor-pointer rounded bg-white/10 p-1.5 text-[#d6d2c9] hover:bg-white/20"
                        title="Expand fullscreen"
                      >
                        <Maximize2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Screen + Webcam PiP */}
                <div className="relative aspect-video w-full bg-black">
                  {remote?.screen ? (
                    <StreamVideo stream={remote.screen} className="h-full w-full object-contain" />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-[11px] text-[#6f6b64]">
                      <MonitorUp className="h-6 w-6 opacity-50" />
                      <span>
                        {st?.screenActive
                          ? 'Connecting WebRTC feed...'
                          : m.proctorPolicy === 'honor'
                          ? 'Honor System (No screen required)'
                          : 'Waiting for player to share screen'}
                      </span>
                    </div>
                  )}

                  {remote?.camera && (
                    <div className="absolute bottom-2 right-2 w-24 overflow-hidden rounded-lg border-2 border-[#81b64c]/80 bg-black shadow-xl sm:w-28">
                      <StreamVideo stream={remote.camera} className="aspect-video w-full object-cover" />
                    </div>
                  )}
                </div>

                {/* Quick warning + forfeit bar */}
                <div className="flex gap-1.5 p-2">
                  <input
                    type="text"
                    value={warningDraft[key] || ''}
                    onChange={(e) => setWarningDraft((d) => ({ ...d, [key]: e.target.value }))}
                    placeholder="Send warning message..."
                    className="flex-1 rounded bg-[#262421] px-2 py-1 text-[11px] text-white placeholder-[#6f6b64] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const msg = (warningDraft[key] || 'Please share your Entire Screen & keep focus on the game!').trim();
                      runAction(
                        { type: 'HOST_SEND_WARNING', matchId: m.id, playerId: pid, message: msg },
                        `Warning sent to ${p?.name}`
                      );
                      setWarningDraft((d) => ({ ...d, [key]: '' }));
                    }}
                    className="cursor-pointer rounded bg-[#e58f2a]/20 px-2 py-1 text-[10px] font-bold text-[#ffdba8] hover:bg-[#e58f2a]/35"
                  >
                    Warn
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const opp = pid === m.whiteId ? m.blackId : m.whiteId;
                      if (!opp) return;
                      runAction(
                        {
                          type: 'HOST_OVERRIDE_RESULT',
                          matchId: m.id,
                          winnerId: opp,
                          reason: 'forfeit',
                          resultText: 'Forfeit (Host)',
                        },
                        `${p?.name} forfeited`
                      );
                    }}
                    className="cursor-pointer rounded bg-[#ca3431]/25 px-2 py-1 text-[10px] font-bold text-[#ffb0ac] hover:bg-[#ca3431]/40"
                  >
                    DQ
                  </button>
                </div>

                {pEvents.length > 0 && (
                  <div className="border-t border-white/5 px-2.5 py-1.5 text-[10px] text-[#ffdba8]">
                    Latest alert: {pEvents[pEvents.length - 1].message}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#262421] p-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'proctor' as const, icon: Video, label: `Live Proctor${totalAlerts ? ` (${totalAlerts})` : ''}` },
            { id: 'roster' as const, icon: Users, label: `Players & Draw (${tournament.players.length})` },
            { id: 'matches' as const, icon: Shield, label: 'Matches & Rules' },
            { id: 'prizes' as const, icon: Gift, label: 'Prizes & Links' },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-[#81b64c] text-white shadow'
                    : 'text-[#b9b5ad] hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
        {notice && (
          <div className="rounded-lg bg-[#81b64c]/20 px-3 py-1 text-xs font-bold text-[#c7e09f]">
            {notice}
          </div>
        )}
      </div>

      {/* 1. LIVE PROCTOR MONITOR */}
      {subTab === 'proctor' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#81b64c]/30 bg-[#262421] p-3.5 text-xs leading-relaxed text-[#b9b5ad]">
            <span className="font-bold text-[#a9da78]">How Live Proctoring Works:</span> When you click{' '}
            <strong className="text-white">Open Check-In</strong> on any match, players are prompted to share their{' '}
            <strong className="text-white">Entire Screen + Webcam</strong>. Video streams directly P2P via WebRTC to
            your panel below (zero backend server bandwidth!).
          </div>

          {activeMatches.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#262421] p-10 text-center">
              <Video className="mx-auto mb-2 h-8 w-8 text-[#8b877f]" />
              <div className="text-sm font-bold text-white">No active matches right now</div>
              <p className="mt-1 text-xs text-[#8b877f]">
                Open a match from the <strong>Matches & Rules</strong> tab to summon players for their camera & screen check!
              </p>
              <button
                type="button"
                onClick={() => setSubTab('matches')}
                className="btn-chess-primary mt-4 px-4 py-2 text-xs"
              >
                Go to Matches & Rules
              </button>
            </div>
          ) : (
            <div className="space-y-4">{activeMatches.map(renderMatchCardProctor)}</div>
          )}

          {/* Global recent integrity alerts */}
          <div className="rounded-2xl border border-white/10 bg-[#262421] p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-extrabold text-white">
              <AlertTriangle className="h-4 w-4 text-[#e58f2a]" />
              Tournament Integrity Feed
            </div>
            {(() => {
              const allEvents = allMatches
                .flatMap((m) =>
                  (m.integrityEvents || []).map((ev) => ({ ...ev, roundName: m.roundName }))
                )
                .sort((a, b) => b.timestamp - a.timestamp)
                .slice(0, 20);
              if (!allEvents.length) {
                return <div className="text-xs text-[#81b64c]">All quiet — zero suspicious events recorded!</div>;
              }
              return (
                <div className="space-y-1.5">
                  {allEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs ${
                        ev.severity === 'critical'
                          ? 'bg-[#ca3431]/20 text-[#ffb0ac]'
                          : ev.severity === 'warn'
                          ? 'bg-[#e58f2a]/15 text-[#ffdba8]'
                          : 'bg-white/5 text-[#b9b5ad]'
                      }`}
                    >
                      <span>
                        <strong>{playerMap.get(ev.playerId)?.name || 'Player'}</strong> ({ev.roundName}):{' '}
                        {ev.message}
                      </span>
                      <span className="font-mono text-[10px] opacity-70">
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

      {/* 2. PLAYERS & DRAW */}
      {subTab === 'roster' && (
        <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
          <div className="space-y-4 rounded-2xl border border-white/10 bg-[#262421] p-4">
            <h3 className="text-sm font-extrabold text-white">Add Friends</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newPlayerName.trim()) return;
                runAction({ type: 'ADD_PLAYER', name: newPlayerName }, 'Player added');
                setNewPlayerName('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={newPlayerName}
                onChange={(e) => setNewPlayerName(e.target.value)}
                placeholder="Friend's name..."
                disabled={tournament.started}
                className="flex-1 rounded-lg border border-white/15 bg-[#1a1917] px-3 py-2 text-xs text-white focus:border-[#81b64c] focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={tournament.started}
                className="btn-chess-primary flex items-center gap-1 px-3 py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </form>

            <div>
              <button
                type="button"
                onClick={() => setShowBulk((b) => !b)}
                className="cursor-pointer text-xs font-semibold text-[#a9da78] hover:underline"
              >
                {showBulk ? 'Hide bulk paste' : '+ Bulk paste names (one per line)'}
              </button>
              {showBulk && (
                <div className="mt-2 space-y-2">
                  <textarea
                    rows={4}
                    value={bulkNames}
                    onChange={(e) => setBulkNames(e.target.value)}
                    placeholder={`Arjun\nMaya\nSiddharth\nZoya`}
                    className="w-full rounded-lg border border-white/15 bg-[#1a1917] p-2.5 text-xs text-white focus:border-[#81b64c] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={tournament.started}
                    onClick={() => {
                      const list = bulkNames
                        .split(/\r?\n|,/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                      if (!list.length) return;
                      runAction({ type: 'BULK_ADD_PLAYERS', names: list }, `Added ${list.length} players`);
                      setBulkNames('');
                      setShowBulk(false);
                    }}
                    className="btn-chess-secondary w-full py-1.5 text-xs"
                  >
                    Add All Listed Friends
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => runAction({ type: 'REBUILD_BRACKET', shuffle: true }, 'Draw shuffled!')}
                className="btn-chess-secondary flex w-full items-center justify-center gap-2 py-2 text-xs"
              >
                <Shuffle className="h-4 w-4 text-[#f5b82e]" />
                Shuffle Random Draw
              </button>
              <button
                type="button"
                onClick={() =>
                  runAction(
                    {
                      type: 'UPDATE_META',
                      includeThirdPlace: !tournament.includeThirdPlace,
                    },
                    '3rd place setting updated'
                  ).then(() => runAction({ type: 'REBUILD_BRACKET', shuffle: false }))
                }
                className="btn-chess-secondary w-full py-2 text-xs"
              >
                3rd Place Playoff: {tournament.includeThirdPlace ? 'ON ✓' : 'OFF'}
              </button>
              {!tournament.started ? (
                <button
                  type="button"
                  onClick={() => runAction({ type: 'START_TOURNAMENT' }, 'Tournament locked & started!')}
                  className="btn-chess-primary w-full py-2.5 text-sm"
                >
                  Lock Draw & Start Tournament
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Reset all match results and rebuild a fresh bracket?')) {
                      runAction({ type: 'REBUILD_BRACKET', shuffle: false }, 'Bracket reset');
                    }
                  }}
                  className="btn-chess-danger flex w-full items-center justify-center gap-1.5 py-2 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset Entire Bracket
                </button>
              )}
            </div>
          </div>

          <div className="space-y-4">
            {/* Seed list */}
            <div className="rounded-2xl border border-white/10 bg-[#262421] p-4">
              <h3 className="mb-3 text-sm font-extrabold text-white">
                Seeded Roster ({tournament.players.length} Players)
              </h3>
              <div className="space-y-1.5">
                {[...tournament.players]
                  .sort((a, b) => a.seed - b.seed)
                  .map((p, i, arr) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#21201d] px-3 py-2"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="w-6 font-mono text-xs font-bold text-[#8b877f]">
                          #{p.seed}
                        </span>
                        <div
                          className="flex h-7 w-7 items-center justify-center rounded-full text-sm"
                          style={{ backgroundColor: p.avatarColor }}
                        >
                          {p.emoji}
                        </div>
                        <span className="text-sm font-bold text-white">{p.name}</span>
                        {p.eliminated && (
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#8b877f]">
                            Out
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        {!tournament.started && (
                          <>
                            <button
                              type="button"
                              disabled={i === 0}
                              onClick={() => runAction({ type: 'MOVE_SEED', playerId: p.id, direction: 'up' })}
                              className="cursor-pointer rounded p-1 text-[#b9b5ad] hover:bg-white/10 disabled:opacity-25"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={i === arr.length - 1}
                              onClick={() => runAction({ type: 'MOVE_SEED', playerId: p.id, direction: 'down' })}
                              className="cursor-pointer rounded p-1 text-[#b9b5ad] hover:bg-white/10 disabled:opacity-25"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => runAction({ type: 'REMOVE_PLAYER', playerId: p.id })}
                              className="cursor-pointer rounded p-1 text-[#ff8581] hover:bg-[#ca3431]/20"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => copyText(`inv-${p.id}`, buildInviteUrl('player', p.id))}
                          className="cursor-pointer rounded bg-white/10 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/20"
                          title="Copy player's personal invite link"
                        >
                          {copiedKey === `inv-${p.id}` ? 'Copied!' : 'Invite'}
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>

            {/* Manual Draw Slot Swapper */}
            <div className="rounded-2xl border border-white/10 bg-[#262421] p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-white">Manual Round 1 Draw Swapper</h3>
                {swapPick && (
                  <button
                    type="button"
                    onClick={() => setSwapPick(null)}
                    className="cursor-pointer text-xs text-[#e58f2a] underline"
                  >
                    Cancel swap
                  </button>
                )}
              </div>
              <p className="mb-3 text-[11px] text-[#8b877f]">
                Click any player slot, then click a second slot to swap their Round 1 matchup directly!
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {allMatches
                  .filter((m) => m.round === 1)
                  .map((m) => (
                    <div key={m.id} className="space-y-1 rounded-xl border border-white/10 bg-[#21201d] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#8b877f]">
                        Match {m.position + 1}
                      </div>
                      {(['white', 'black'] as const).map((slot) => {
                        const pid = slot === 'white' ? m.whiteId : m.blackId;
                        const p = pid ? playerMap.get(pid) : null;
                        const selected = swapPick?.matchId === m.id && swapPick.slot === slot;
                        return (
                          <button
                            key={slot}
                            type="button"
                            onClick={() => {
                              if (!swapPick) {
                                setSwapPick({ matchId: m.id, slot });
                              } else {
                                runAction(
                                  {
                                    type: 'SWAP_MATCH_PLAYERS',
                                    matchAId: swapPick.matchId,
                                    slotA: swapPick.slot,
                                    matchBId: m.id,
                                    slotB: slot,
                                  },
                                  'Swapped players!'
                                );
                                setSwapPick(null);
                              }
                            }}
                            className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-bold transition ${
                              selected
                                ? 'bg-[#81b64c] text-white'
                                : 'bg-[#2a2825] text-white hover:bg-[#3a3733]'
                            }`}
                          >
                            <span>
                              {slot === 'white' ? '⬜' : '⬛'} {p ? p.name : 'BYE / Empty'}
                            </span>
                            <ArrowLeftRight className="h-3 w-3 opacity-50" />
                          </button>
                        );
                      })}
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. MATCHES & CONTROL */}
      {subTab === 'matches' && (
        <div className="space-y-3">
          {allMatches
            .filter((m) => m.endReason !== 'bye')
            .map((m) => {
              const w = m.whiteId ? playerMap.get(m.whiteId) : null;
              const b = m.blackId ? playerMap.get(m.blackId) : null;
              return (
                <div
                  key={m.id}
                  className="rounded-2xl border border-white/10 bg-[#262421] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                        <span>{m.roundName}</span>
                        <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] uppercase text-[#c7e09f]">
                          {m.status}
                        </span>
                        {m.resultText && (
                          <span className="font-mono text-xs text-[#f5b82e]">{m.resultText}</span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-[#d6d2c9]">
                        ⬜ <strong>{w?.name || 'TBD'}</strong> vs ⬛ <strong>{b?.name || 'TBD'}</strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Time control override */}
                      <select
                        value={m.timeControl.id}
                        disabled={m.status === 'live'}
                        onChange={(e) => {
                          const preset = TIME_CONTROL_PRESETS.find((tc) => tc.id === e.target.value);
                          if (preset) {
                            runAction({ type: 'CONFIGURE_MATCH', matchId: m.id, timeControl: preset }, `Set ${preset.label}`);
                          }
                        }}
                        className="rounded-lg border border-white/15 bg-[#1d1b18] px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
                      >
                        {TIME_CONTROL_PRESETS.map((tc) => (
                          <option key={tc.id} value={tc.id}>
                            {tc.label} ({tc.category})
                          </option>
                        ))}
                      </select>

                      {/* Proctor override */}
                      <select
                        value={m.proctorPolicy}
                        onChange={(e) =>
                          runAction(
                            {
                              type: 'CONFIGURE_MATCH',
                              matchId: m.id,
                              proctorPolicy: e.target.value as ProctorPolicy,
                            },
                            'Proctor policy updated'
                          )
                        }
                        className="rounded-lg border border-white/15 bg-[#1d1b18] px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="strict">Strict (Screen + Cam)</option>
                        <option value="screen-only">Screen Only</option>
                        <option value="honor">Honor System</option>
                      </select>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {m.whiteId && m.blackId && m.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => runAction({ type: 'OPEN_MATCH', matchId: m.id }, 'Match opened for check-in!')}
                        className="btn-chess-primary px-3 py-1.5 text-xs"
                      >
                        Open Check-In (Prompt Screen/Cam)
                      </button>
                    )}
                    {m.whiteId && m.blackId && (m.status === 'pending' || m.status === 'waiting') && (
                      <button
                        type="button"
                        onClick={() => runAction({ type: 'START_MATCH', matchId: m.id }, 'Match live!')}
                        className="btn-chess-secondary px-3 py-1.5 text-xs"
                      >
                        Force Start Now
                      </button>
                    )}
                    {m.status === 'live' && (
                      <button
                        type="button"
                        onClick={() => runAction({ type: 'PAUSE_MATCH', matchId: m.id })}
                        className="btn-chess-secondary px-3 py-1.5 text-xs"
                      >
                        Pause
                      </button>
                    )}
                    {m.status === 'paused' && (
                      <button
                        type="button"
                        onClick={() => runAction({ type: 'RESUME_MATCH', matchId: m.id })}
                        className="btn-chess-primary px-3 py-1.5 text-xs"
                      >
                        Resume
                      </button>
                    )}
                    {m.status !== 'live' && m.whiteId && m.blackId && (
                      <button
                        type="button"
                        onClick={() => runAction({ type: 'SWAP_MATCH_COLORS', matchId: m.id }, 'Colors swapped')}
                        className="btn-chess-secondary px-3 py-1.5 text-xs"
                      >
                        Swap Colors
                      </button>
                    )}
                    {m.whiteId && m.blackId && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            runAction({
                              type: 'HOST_OVERRIDE_RESULT',
                              matchId: m.id,
                              winnerId: m.whiteId,
                              resultText: '1-0 (Host)',
                            }, `${w?.name} advances!`)
                          }
                          className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
                        >
                          Award {w?.name}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            runAction({
                              type: 'HOST_OVERRIDE_RESULT',
                              matchId: m.id,
                              winnerId: m.blackId,
                              resultText: '0-1 (Host)',
                            }, `${b?.name} advances!`)
                          }
                          className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
                        >
                          Award {b?.name}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            runAction({ type: 'REMATCH_MATCH', matchId: m.id, armageddon: true }, 'Armageddon queued!')
                          }
                          className="cursor-pointer rounded-lg bg-[#e58f2a]/20 px-2.5 py-1.5 text-xs font-bold text-[#ffdba8] hover:bg-[#e58f2a]/35"
                        >
                          Armageddon 5|4
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenMatch(m.id)}
                      className="btn-chess-secondary ml-auto px-3 py-1.5 text-xs"
                    >
                      View Arena
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {/* 4. PRIZES, SETTINGS & INVITE LINKS */}
      {subTab === 'prizes' && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Snack Prize Pool */}
          <div className="space-y-3 rounded-2xl border border-white/10 bg-[#262421] p-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-white">
              <Gift className="h-4 w-4 text-[#f5b82e]" />
              Snack Stakes / Prize Pool
            </h3>
            <div className="space-y-2">
              {tournament.prizes.map((pr) => {
                const winner = pr.winnerId ? playerMap.get(pr.winnerId) : null;
                return (
                  <div
                    key={pr.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[#21201d] p-3"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="text-2xl">{pr.emoji}</span>
                      <div>
                        <div className="text-xs font-bold text-[#f5b82e]">{pr.place}</div>
                        <div className="text-sm font-bold text-white">{pr.reward}</div>
                        {winner && (
                          <div className="text-[11px] text-[#a9da78]">
                            Winner: {winner.emoji} {winner.name}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          runAction({
                            type: 'TOGGLE_PRIZE_PAID',
                            prizeId: pr.id,
                            paid: !pr.paid,
                          })
                        }
                        className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${
                          pr.paid
                            ? 'bg-[#81b64c]/25 text-[#a9da78]'
                            : 'bg-white/10 text-[#b9b5ad] hover:bg-white/20'
                        }`}
                      >
                        {pr.paid ? 'Paid ✓' : 'Mark Paid'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAction({
                            type: 'SET_PRIZES',
                            prizes: tournament.prizes.filter((x) => x.id !== pr.id),
                          })
                        }
                        className="cursor-pointer rounded p-1 text-[#ff8581] hover:bg-[#ca3431]/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <input
                type="text"
                value={newPrizeEmoji}
                onChange={(e) => setNewPrizeEmoji(e.target.value)}
                className="w-12 rounded-lg border border-white/15 bg-[#1a1917] px-2 py-1.5 text-center text-sm"
              />
              <input
                type="text"
                value={newPrizePlace}
                onChange={(e) => setNewPrizePlace(e.target.value)}
                placeholder="Place (e.g. MVP)"
                className="w-32 rounded-lg border border-white/15 bg-[#1a1917] px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="text"
                value={newPrizeReward}
                onChange={(e) => setNewPrizeReward(e.target.value)}
                placeholder="Reward (e.g. Oreos pack)"
                className="flex-1 rounded-lg border border-white/15 bg-[#1a1917] px-2.5 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newPrizePlace.trim() || !newPrizeReward.trim()) return;
                  runAction({
                    type: 'SET_PRIZES',
                    prizes: [
                      ...tournament.prizes,
                      {
                        id: uid('pr'),
                        place: newPrizePlace.trim(),
                        reward: newPrizeReward.trim(),
                        emoji: newPrizeEmoji || '🎁',
                        winnerId: null,
                        paid: false,
                      },
                    ],
                  });
                  setNewPrizePlace('');
                  setNewPrizeReward('');
                }}
                className="btn-chess-primary px-3 py-1.5 text-xs"
              >
                Add
              </button>
            </div>
          </div>

          {/* Defaults + Share Links */}
          <div className="space-y-4">
            <div className="space-y-3 rounded-2xl border border-white/10 bg-[#262421] p-4">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-white">
                <Link2 className="h-4 w-4 text-[#81b64c]" />
                Share Tournament Links (Code: <span className="font-mono text-[#f5b82e]">{tournament.code}</span>)
              </h3>
              {[
                { key: 'lnk-p', label: 'Player Join Link', url: buildInviteUrl('player') },
                { key: 'lnk-s', label: 'Spectator Watch Link', url: buildInviteUrl('spectator') },
                { key: 'lnk-h', label: 'Host Console Link', url: buildInviteUrl('host') },
              ].map((lnk) => (
                <div key={lnk.key} className="rounded-xl bg-[#21201d] p-2.5">
                  <div className="mb-1 text-[10px] font-bold uppercase text-[#8b877f]">{lnk.label}</div>
                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={lnk.url}
                      className="flex-1 truncate rounded bg-[#161513] px-2.5 py-1.5 font-mono text-[11px] text-[#d6d2c9]"
                    />
                    <button
                      type="button"
                      onClick={() => copyText(lnk.key, lnk.url)}
                      className="btn-chess-primary flex items-center gap-1 px-3 py-1.5 text-xs"
                    >
                      {copiedKey === lnk.key ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey === lnk.key ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 rounded-2xl border border-white/10 bg-[#262421] p-4">
              <h3 className="text-sm font-extrabold text-white">Default Time Control & Policy</h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={customMin}
                  onChange={(e) => setCustomMin(Number(e.target.value))}
                  className="w-20 rounded-lg border border-white/15 bg-[#1a1917] px-2.5 py-1.5 text-xs text-white"
                />
                <span className="self-center text-xs text-[#8b877f]">min +</span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={customInc}
                  onChange={(e) => setCustomInc(Number(e.target.value))}
                  className="w-20 rounded-lg border border-white/15 bg-[#1a1917] px-2.5 py-1.5 text-xs text-white"
                />
                <span className="self-center text-xs text-[#8b877f]">sec</span>
                <button
                  type="button"
                  onClick={() => {
                    const tc: TimeControl = {
                      id: `custom-${customMin}+${customInc}`,
                      label: `${customMin} | ${customInc}`,
                      category: 'Custom',
                      baseMs: customMin * 60_000,
                      incrementMs: customInc * 1000,
                    };
                    runAction({ type: 'UPDATE_META', defaultTimeControl: tc }, `Default set to ${tc.label}`);
                  }}
                  className="btn-chess-secondary px-3 py-1.5 text-xs"
                >
                  Apply Custom
                </button>
              </div>
              <div className="flex items-center justify-between text-xs text-[#b9b5ad]">
                <span>Takeback Requests</span>
                <button
                  type="button"
                  onClick={() =>
                    runAction({
                      type: 'UPDATE_META',
                      allowTakebacks: tournament.allowTakebacks === false,
                    })
                  }
                  className="btn-chess-secondary px-3 py-1 text-xs"
                >
                  {tournament.allowTakebacks === false ? 'Disabled' : 'Allowed ✓'}
                </button>
              </div>
              <div className="flex items-center justify-between text-xs text-[#b9b5ad]">
                <span>Spectator Chat</span>
                <button
                  type="button"
                  onClick={() =>
                    runAction({
                      type: 'UPDATE_META',
                      allowSpectatorChat: !tournament.allowSpectatorChat,
                    })
                  }
                  className="btn-chess-secondary px-3 py-1 text-xs"
                >
                  {tournament.allowSpectatorChat ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Fullscreen Proctor Feed Modal */}
      {expandedFeed && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/95 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-base font-extrabold text-white">
              <Camera className="h-5 w-5 text-[#81b64c]" />
              {expandedFeed.playerName} — Live Screen & Webcam
            </div>
            <button
              type="button"
              onClick={() => setExpandedFeed(null)}
              className="btn-chess-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <X className="h-4 w-4" /> Close
            </button>
          </div>
          <div className="relative flex-1 overflow-hidden rounded-xl border border-white/15 bg-black">
            <StreamVideo
              stream={remoteStreams[`${expandedFeed.matchId}:${expandedFeed.playerId}`]?.screen || null}
              className="h-full w-full object-contain"
            />
            {remoteStreams[`${expandedFeed.matchId}:${expandedFeed.playerId}`]?.camera && (
              <div className="absolute bottom-4 right-4 w-56 overflow-hidden rounded-xl border-2 border-[#81b64c] shadow-2xl">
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
