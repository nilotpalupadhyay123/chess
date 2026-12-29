import React, { useState } from 'react';
import { Cloud, Database, Globe, Monitor, Server, X, CheckCircle2, Copy } from 'lucide-react';
import {
  getModePreference,
  getSavedFirebaseConfig,
  getSavedWsUrl,
  saveFirebaseConfig,
  saveModePreference,
  saveWsUrl,
} from '../net/transport';
import { FirebaseConfigJson, TransportMode } from '../types/tournament';

interface CloudSetupModalProps {
  activeMode: TransportMode;
  onClose: () => void;
}

const RULES_SNIPPET = `{
  "rules": {
    "tournaments": { ".read": true, ".write": true },
    "index": { ".read": true, ".write": true },
    "chat": { ".read": true, ".write": true },
    "reactions": { ".read": true, ".write": true },
    "signals": { ".read": true, ".write": true }
  }
}`;

export const CloudSetupModal: React.FC<CloudSetupModalProps> = ({ activeMode, onClose }) => {
  const [modePref, setModePref] = useState<TransportMode | 'auto'>(getModePreference());
  const [fbText, setFbText] = useState(() => {
    const existing = getSavedFirebaseConfig();
    return existing ? JSON.stringify(existing, null, 2) : '';
  });
  const [wsUrl, setWsUrl] = useState(getSavedWsUrl());
  const [error, setError] = useState('');
  const [copiedRules, setCopiedRules] = useState(false);

  const handleSave = () => {
    setError('');
    if (modePref === 'firebase') {
      try {
        const parsed = JSON.parse(fbText) as FirebaseConfigJson;
        if (!parsed.apiKey || !parsed.databaseURL) {
          setError('Firebase config must include "apiKey" and "databaseURL".');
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
    saveWsUrl(wsUrl);
    saveModePreference(modePref);
    window.location.reload();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#262421] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-6 w-6 text-[#81b64c]" />
            <div>
              <h2 className="text-lg font-bold text-white">24/7 Free Hosting & Sync Backend</h2>
              <p className="text-xs text-[#b9b5ad]">
                Active mode:{' '}
                <span className="font-semibold text-[#81b64c]">
                  {activeMode === 'firebase'
                    ? 'Firebase Cloud (24/7 Free)'
                    : activeMode === 'ws'
                    ? 'WebSocket Server'
                    : 'Local Browser Demo'}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-[#b9b5ad] hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-5 grid gap-2.5 sm:grid-cols-3">
          {[
            {
              id: 'firebase' as const,
              icon: Database,
              title: 'Firebase RTDB',
              desc: '100% Free, never sleeps, works straight on GitHub Pages!',
              badge: 'BEST 24/7',
            },
            {
              id: 'ws' as const,
              icon: Server,
              title: 'Node + WS Server',
              desc: 'Server-authoritative clocks & moves (local or Render/Fly).',
              badge: 'STRICT',
            },
            {
              id: 'local' as const,
              icon: Monitor,
              title: 'Local Demo',
              desc: 'Same-browser multi-tab testing with zero setup.',
              badge: 'OFFLINE',
            },
          ].map((opt) => {
            const Icon = opt.icon;
            const active = modePref === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setModePref(opt.id)}
                className={`cursor-pointer rounded-xl border p-3.5 text-left transition ${
                  active
                    ? 'border-[#81b64c] bg-[#81b64c]/15'
                    : 'border-white/10 bg-[#21201d] hover:border-white/20'
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <Icon className={`h-5 w-5 ${active ? 'text-[#81b64c]' : 'text-[#b9b5ad]'}`} />
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-[#f1f0ee]">
                    {opt.badge}
                  </span>
                </div>
                <div className="text-sm font-bold text-white">{opt.title}</div>
                <div className="mt-0.5 text-[11px] leading-snug text-[#b9b5ad]">{opt.desc}</div>
              </button>
            );
          })}
        </div>

        {modePref === 'firebase' && (
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#21201d] p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Globe className="h-4 w-4 text-[#81b64c]" />
              Connect Your Free Firebase Realtime Database (No Credit Card)
            </div>
            <ol className="list-inside list-decimal space-y-1 text-xs leading-relaxed text-[#b9b5ad]">
              <li>Go to <span className="text-white">console.firebase.google.com</span> → Create Project (Spark Free plan).</li>
              <li>Open <span className="text-white">Build → Realtime Database → Create Database</span>.</li>
              <li>In the <span className="text-white">Rules</span> tab, paste these rules & click Publish:</li>
            </ol>
            <div className="relative">
              <pre className="overflow-x-auto rounded-lg bg-[#161513] p-3 text-[11px] text-[#c7e09f]">
                {RULES_SNIPPET}
              </pre>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(RULES_SNIPPET);
                  setCopiedRules(true);
                  setTimeout(() => setCopiedRules(false), 1800);
                }}
                className="absolute right-2 top-2 flex cursor-pointer items-center gap-1 rounded bg-white/10 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/20"
              >
                {copiedRules ? <CheckCircle2 className="h-3 w-3 text-[#81b64c]" /> : <Copy className="h-3 w-3" />}
                {copiedRules ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="text-xs text-[#b9b5ad]">
              4. Project Settings → Your Apps → Web (`&lt;/&gt;`) → Paste the JSON config below:
            </p>
            <textarea
              value={fbText}
              onChange={(e) => setFbText(e.target.value)}
              rows={6}
              placeholder={`{\n  "apiKey": "AIza...",\n  "databaseURL": "https://your-project-default-rtdb.firebaseio.com",\n  "projectId": "your-project"\n}`}
              className="w-full rounded-lg border border-white/15 bg-[#161513] p-3 font-mono text-xs text-white placeholder-[#6f6b64] focus:border-[#81b64c] focus:outline-none"
            />
          </div>
        )}

        {modePref === 'ws' && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-[#21201d] p-4">
            <label className="block text-sm font-bold text-white">WebSocket Server URL</label>
            <input
              type="text"
              value={wsUrl}
              onChange={(e) => setWsUrl(e.target.value)}
              placeholder="Leave blank for same-origin (/ws) or e.g. https://winter-chess.onrender.com"
              className="w-full rounded-lg border border-white/15 bg-[#161513] px-3 py-2 text-xs text-white placeholder-[#6f6b64] focus:border-[#81b64c] focus:outline-none"
            />
            <p className="text-[11px] text-[#b9b5ad]">
              Tip: Stockfish Game Review runs inside each player's browser, and WebRTC screen/camera streams go directly P2P — so even the smallest free server stays ultra-fast!
            </p>
          </div>
        )}

        {modePref === 'local' && (
          <div className="rounded-xl border border-white/10 bg-[#21201d] p-4 text-xs leading-relaxed text-[#b9b5ad]">
            Local Demo stores tournaments in your browser and syncs instantaneously across multiple tabs via{' '}
            <code className="text-[#c7e09f]">BroadcastChannel</code>. Open two tabs side-by-side to test live games, premoves, WebRTC screen/cam proctoring, and Stockfish 18 review!
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-lg bg-[#ca3431]/20 px-3 py-2 text-xs font-medium text-[#ff9f9b]">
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
            className="cursor-pointer text-xs text-[#b9b5ad] underline hover:text-white"
          >
            Reset to Auto-Detect
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn-chess-secondary px-4 py-2 text-sm">
              Cancel
            </button>
            <button type="button" onClick={handleSave} className="btn-chess-primary px-5 py-2 text-sm">
              Save & Reload
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
