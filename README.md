# New Year Chess Arena 2027

Production chess tournament web app for **New Year Chess Arena 2027 (Jan 1–5, 2027)** built with React 19, TypeScript, Tailwind CSS, Firebase (Auth + Cloud Firestore + Realtime Database), WebRTC proctoring, and local Stockfish WASM (`public/stockfish/`).

## Key Features

- **Zero Placeholder Data**: All tournament metadata is driven from `src/config/tournamentConfig.ts` and Firestore `config/tournament`. Clean empty states until players register/sync.
- **Role-Based Email Login (Firebase Auth)**: Supports Email + Password and Google Sign-In. Roles (`HOST`, `PLAYER`, `SPECTATOR`) are resolved strictly from authenticated email addresses. Host Panel is completely hidden from non-hosts.
- **Fair Play Enforcement & Ban System**: Host controls to **Warn**, **Suspend**, or **Permanently Ban (Cheating)** tied to both Firebase UID and Email ID in Firestore (`bans` & `bannedUids`). Mid-match bans forfeit active and remaining matches, strip all payouts/refunds/brilliancies, and lock the user out. Built-in Stockfish **Bots**, **Game Review**, and live **Eval toggle** are automatically locked during active matches.
- **100% Free Entry (Registration Closed) & Google Sheet Live Sync**: Registration is closed (Google Form locked). The tournament has been converted to a 100% Free event (`₹0` entry fee, no cash pool/payouts). Existing player registrations still sync live from the Google Apps Script Web App (`google-apps-script/Code.gs`) — zero API keys on the frontend. Best Brilliant Move Award (`+1.0 pt`) is unlocked for all players as a Stockfish-verified title honor.
- **Two-Stage Tournament Format**:
  - **League Stage**: **3× Round-Robin** (each pair plays **3 games total**). For 7 players: 6 opponents × 3 = **18 league games per player** (**63 total league games**).
  - **Playoffs (Top 4)**: Semifinals **Best of 3** (`#1 vs #4`, `#2 vs #3`), **3rd Place Match (1 match)**, and **Grand Final Best of 5**.
  - **7-Player Game Count**:

    | Finish | Total Games |
    | --- | --- |
    | `#5–#7` (League only) | 18 |
    | Semifinal losers (3rd Place Match) | 21–22 |
    | Finalists (Grand Final Bo5) | 23–26 |

- **Elo-Weighted Scoring (100-Elo Dead-Zone)**: Exact Win/Draw/Loss stakes shown before and during every league match (`Even Match`, `Tier 1/2/3`). When a lower-Elo player beats a higher-Elo player, the underdog gains bonus points (`+3.75 / +4.5 / +5.25`) and the higher-Elo player loses points (`-0.5 / -1.0 / -1.5`). Plus Host `+1.0` Brilliant Move bonus right inside Game Review.
- **Default Time Control**: **Rapid `10+0` (10 min)** for all league and playoff games (Host can adjust per match in Host Panel via 1-click presets `3+0` to `15+10`, custom independent White/Black clocks, or optional Elo-based Time Odds).
- **Strict Entire-Screen Proctoring & Spectator Broadcast**: Blocks single-tab/window shares (`displaySurface !== 'monitor'`), caps webcam (`320×240 @ 10fps`) and screen (`854×480 @ 6–8fps`), runs WebRTC P2P to Host, and broadcasts compressed Host-Relay/Player-Fallback snapshots to ALL spectators with click-to-expand.
- **Local Stockfish WASM Engine**: High-contrast locally bundled `cburnett` SVG pieces, Practice Bots, and Game Review (Depth up to 20, Tricky `!?` badge, Variation Sandbox, PGN export).
- **Unrated Friend Challenges (`Play Friend`)**: Includes **Shareable 6-Char Room Codes** (works even **without logging in** via `?room=XXXXXX` invite link under `/friendlyRooms`!) plus direct invites for registered players and the Host (under `/friendly`). Server-synced clocks, premoves, draw offer, 2-step resign confirm, instant rematch, Game Review, zero auto-abort, no proctoring, and automatically locked during active official matches.

## Local Development

```bash
npm install
npm run copy-stockfish
npm run dev
```

## Production Build

```bash
npm run build
```

Deploy automatically to GitHub Pages via `.github/workflows/deploy.yml` with repository secrets:
- `VITE_FIREBASE_CONFIG`
- `VITE_HOST_EMAILS`
- `VITE_APPS_SCRIPT_URL`
- `VITE_GOOGLE_FORM_URL`

## Go-Live Configuration Files

Both Firebase rule sets are hardened to protect Host-only fields, bans, removed emails, chat roles, and document schemas — publish both before going live:

- Firestore rules: [`firestore.rules`](./firestore.rules)
- Realtime Database rules: [`database.rules.json`](./database.rules.json) (mirrors the in-app snippet in `src/components/CloudSetupModal.tsx`)
- Google Sheets Apps Script endpoint: [`google-apps-script/Code.gs`](./google-apps-script/Code.gs)
