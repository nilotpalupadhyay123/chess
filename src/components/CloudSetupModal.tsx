import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  Globe,
  Monitor,
  X,
} from 'lucide-react';
import {
  getModePreference,
  getSavedFirebaseConfig,
  saveFirebaseConfig,
  saveModePreference,
} from '../config/tournamentConfig';
import { FirebaseConfigJson, TransportMode } from '../types/tournament';

interface CloudSetupModalProps {
  activeMode: TransportMode;
  onClose: () => void;
}

const RTDB_RULES_SNIPPET = `{
  "rules": {
    "tournaments": {
      "$code": {
        ".read": true,
        ".write": "auth != null && ((auth.token.email != null && auth.token.email.toLowerCase() === 'nilotpalupadhyay123@gmail.com') || (data.exists() && newData.exists()))",
        ".validate": "newData.hasChildren(['code', 'name', 'format', 'roundRobinLegs']) && newData.child('format').val() === 'league_playoffs' && (newData.child('roundRobinLegs').val() === 1 || newData.child('roundRobinLegs').val() === 2 || newData.child('roundRobinLegs').val() === 3) && ((auth.token.email != null && auth.token.email.toLowerCase() === 'nilotpalupadhyay123@gmail.com') || ((!data.hasChild('bans') || newData.hasChild('bans')) && (!data.hasChild('hostEmails') || newData.hasChild('hostEmails')) && (!data.hasChild('removedEmails') || newData.hasChild('removedEmails')) && (!data.hasChild('code') || newData.child('code').val() === data.child('code').val()) && (!data.hasChild('roundRobinLegs') || newData.child('roundRobinLegs').val() === data.child('roundRobinLegs').val()) && (!data.hasChild('isFreeTournament') || newData.child('isFreeTournament').val() === data.child('isFreeTournament').val()) && (!data.hasChild('registrationOpen') || newData.child('registrationOpen').val() === data.child('registrationOpen').val())))",
        "bans": {
          "$banKey": {
            ".validate": "(auth.token.email != null && auth.token.email.toLowerCase() === 'nilotpalupadhyay123@gmail.com') || (data.exists() && newData.child('status').val() === data.child('status').val() && newData.child('email').val() === data.child('email').val() && newData.child('reason').val() === data.child('reason').val() && newData.child('warningsCount').val() === data.child('warningsCount').val() && newData.child('issuedBy').val() === data.child('issuedBy').val() && newData.child('issuedAt').val() === data.child('issuedAt').val() && (!data.child('uid').exists() || newData.child('uid').val() === data.child('uid').val()))"
          }
        },
        "removedEmails": {
          "$remKey": {
            ".validate": "(auth.token.email != null && auth.token.email.toLowerCase() === 'nilotpalupadhyay123@gmail.com') || (data.exists() && newData.val() === data.val())"
          }
        }
      }
    },
    "index": {
      "$code": {
        ".read": true,
        ".write": "auth != null && newData.exists()",
        ".validate": "newData.hasChildren(['code', 'name', 'updatedAt'])"
      }
    },
    "chat": {
      "$code": {
        ".read": true,
        "$msgId": {
          ".write": "auth != null && newData.exists()",
          ".validate": "newData.hasChildren(['id', 'matchId', 'senderName', 'senderRole', 'text', 'timestamp']) && newData.child('text').isString() && newData.child('text').val().length >= 1 && newData.child('text').val().length <= 500 && (newData.child('senderRole').val() === 'player' || newData.child('senderRole').val() === 'spectator' || (newData.child('senderRole').val() === 'host' && auth.token.email != null && auth.token.email.toLowerCase() === 'nilotpalupadhyay123@gmail.com'))"
        }
      }
    },
    "reactions": {
      "$code": {
        ".read": true,
        "$rxId": {
          ".write": "auth != null && newData.exists()",
          ".validate": "newData.hasChildren(['id', 'matchId', 'emoji', 'senderName', 'timestamp']) && newData.child('emoji').isString() && newData.child('emoji').val().length <= 16"
        }
      }
    },
    "signals": {
      "$code": {
        ".read": "auth != null",
        "$sigId": {
          ".write": "auth != null && newData.exists()",
          ".validate": "newData.hasChildren(['id', 'matchId', 'fromPeerId', 'toPeerId', 'kind', 'timestamp'])"
        }
      }
    },
    "proctorSnapshots": {
      "$code": {
        ".read": true,
        "$matchId": {
          "$playerId": {
            ".write": "auth != null && newData.exists()",
            ".validate": "newData.hasChildren(['matchId', 'playerId', 'source', 'updatedAt']) && (newData.child('source').val() === 'host_relay' || newData.child('source').val() === 'player_fallback')"
          }
        }
      }
    },
    "friendly": {
      "$code": {
        ".read": true,
        "$gameId": {
          ".write": "auth != null && newData.exists()",
          ".validate": "newData.hasChildren(['id', 'tournamentCode', 'challengerEmail', 'opponentEmail', 'status', 'baseMs', 'incrementMs', 'fen']) && newData.child('baseMs').isNumber() && newData.child('baseMs').val() >= 30000 && newData.child('baseMs').val() <= 7200000"
        }
      }
    },
    "friendlyRooms": {
      "$roomCode": {
        ".read": true,
        ".write": true,
        ".validate": "newData.hasChildren(['roomCode', 'status', 'hostId', 'baseMs', 'incrementMs', 'fen']) && newData.child('roomCode').val() === $roomCode && (newData.child('status').val() === 'waiting' || newData.child('status').val() === 'active' || newData.child('status').val() === 'finished') && newData.child('baseMs').isNumber() && newData.child('baseMs').val() >= 30000 && newData.child('baseMs').val() <= 7200000"
      }
    }
  }
}`;

export const CloudSetupModal: React.FC<CloudSetupModalProps> = ({ activeMode, onClose }) => {
  const [modePref, setModePref] = useState<'local' | 'ws' | 'firebase' | 'auto'>(getModePreference());
  const [fbText, setFbText] = useState(() => {
    const existing = getSavedFirebaseConfig();
    return existing ? JSON.stringify(existing, null, 2) : '';
  });
  const [error, setError] = useState('');
  const [copiedRules, setCopiedRules] = useState(false);

  const handleSave = () => {
    setError('');
    if (modePref === 'firebase') {
      try {
        const parsed = JSON.parse(fbText) as FirebaseConfigJson;
        if (!parsed.apiKey || !parsed.databaseURL || !parsed.projectId) {
          setError('Firebase config must include "apiKey", "databaseURL", and "projectId".');
          return;
        }
        saveFirebaseConfig(parsed);
      } catch {
        setError('Invalid JSON. Paste the firebaseConfig object as valid JSON.');
        return;
      }
    } else if (fbText.trim()) {
      try {
        saveFirebaseConfig(JSON.parse(fbText) as FirebaseConfigJson);
      } catch {
        // ignore if switching away
      }
    }
    saveModePreference(modePref);
    window.location.reload();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#181d27] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-6 w-6 text-emerald-400" />
            <div>
              <h2 className="text-lg font-extrabold text-white">Firebase &amp; Cloud Sync Setup</h2>
              <p className="text-xs text-slate-400">
                Active backend:{' '}
                <span className="font-bold text-emerald-400">
                  {activeMode === 'firebase' ? 'Firebase Production (Auth + Firestore + RTDB)' : 'Local Browser Sandbox'}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-5 grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setModePref('firebase')}
            className={`cursor-pointer rounded-xl border p-4 text-left transition ${
              modePref === 'firebase'
                ? 'border-emerald-500 bg-emerald-500/10'
                : 'border-white/10 bg-[#131720] hover:border-white/20'
            }`}
          >
            <div className="mb-1.5 flex items-center justify-between">
              <Database className={`h-5 w-5 ${modePref === 'firebase' ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                PRODUCTION
              </span>
            </div>
            <div className="text-sm font-bold text-white">Firebase (Auth + Firestore + RTDB)</div>
            <div className="mt-1 text-[11px] leading-snug text-slate-400">
              Free Spark plan, real Email/Google login, ban enforcement, live games &amp; GitHub Pages ready.
            </div>
          </button>

          <button
            type="button"
            onClick={() => setModePref('local')}
            className={`cursor-pointer rounded-xl border p-4 text-left transition ${
              modePref === 'local'
                ? 'border-emerald-500 bg-emerald-500/10'
                : 'border-white/10 bg-[#131720] hover:border-white/20'
            }`}
          >
            <div className="mb-1.5 flex items-center justify-between">
              <Monitor className={`h-5 w-5 ${modePref === 'local' ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-bold text-slate-200">
                LOCAL TEST
              </span>
            </div>
            <div className="text-sm font-bold text-white">Local Browser Sandbox</div>
            <div className="mt-1 text-[11px] leading-snug text-slate-400">
              Multi-tab sync via BroadcastChannel for local testing before connecting Firebase.
            </div>
          </button>
        </div>

        {modePref === 'firebase' && (
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#131720] p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Globe className="h-4 w-4 text-emerald-400" />
              Connect Firebase Project (Spark Free Plan)
            </div>
            <ol className="list-inside list-decimal space-y-1 text-xs leading-relaxed text-slate-300">
              <li>Enable <strong>Authentication</strong> (Email/Password + Google) in Firebase Console.</li>
              <li>Create <strong>Cloud Firestore</strong> and publish rules from <code className="text-emerald-300">firestore.rules</code>.</li>
              <li>Create <strong>Realtime Database</strong> and publish the rules from <code className="text-emerald-300">database.rules.json</code>:</li>
            </ol>
            <div className="relative">
              <pre className="overflow-x-auto rounded-lg bg-[#0a0d12] p-3 font-mono text-[11px] text-emerald-300">
                {RTDB_RULES_SNIPPET}
              </pre>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(RTDB_RULES_SNIPPET)?.catch(() => {});
                  setCopiedRules(true);
                  setTimeout(() => setCopiedRules(false), 1800);
                }}
                className="absolute right-2 top-2 flex cursor-pointer items-center gap-1 rounded bg-white/10 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/20"
              >
                {copiedRules ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copiedRules ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="text-xs text-slate-400">
              4. Paste your Web App <code className="text-slate-200">firebaseConfig</code> JSON below (or set GitHub secret <code className="text-emerald-300">VITE_FIREBASE_CONFIG</code>):
            </p>
            <textarea
              value={fbText}
              onChange={(e) => setFbText(e.target.value)}
              rows={6}
              placeholder={`{\n  "apiKey": "...",\n  "authDomain": "your-project.firebaseapp.com",\n  "databaseURL": "https://your-project-default-rtdb.firebaseio.com",\n  "projectId": "your-project",\n  "appId": "..."\n}`}
              className="w-full rounded-xl border border-white/15 bg-[#0a0d12] p-3 font-mono text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-xs font-medium text-red-200">
            {error}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              saveModePreference('auto');
              window.location.reload();
            }}
            className="cursor-pointer text-xs text-slate-400 underline hover:text-white"
          >
            Reset to Auto-Detect
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn-chess-secondary px-4 py-2 text-sm">
              Cancel
            </button>
            <button type="button" onClick={handleSave} className="btn-chess-primary px-5 py-2 text-sm">
              Save &amp; Reload
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
