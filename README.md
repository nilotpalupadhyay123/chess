# New Year Chess Arena 2027

Production chess tournament web app for **New Year Chess Arena 2027 (Jan 1–5, 2027)** built with React 19, TypeScript, Tailwind CSS, Firebase (Auth + Cloud Firestore + Realtime Database), WebRTC proctoring, and local Stockfish WASM (`public/stockfish/`).

## Key Features

- **Zero Placeholder Data**: All tournament metadata is driven from `src/config/tournamentConfig.ts` and Firestore `config/tournament`. Clean empty states until players register/sync.
- **Role-Based Email Login (Firebase Auth)**: Supports Email + Password and Google Sign-In. Roles (`HOST`, `PLAYER`, `SPECTATOR`) are resolved strictly from authenticated email addresses. Host Panel is completely hidden from non-hosts.
- **Fair Play Enforcement & Ban System**: Host controls to **Warn**, **Suspend**, or **Permanently Ban (Cheating)** tied to both Firebase UID and Email ID in Firestore (`bans` & `bannedUids`). Mid-match bans forfeit active and remaining matches, strip all payouts/refunds/brilliancies, and lock the user out. Built-in Stockfish **Bots**, **Game Review**, and live **Eval toggle** are automatically locked during active matches.
- **Hybrid Entry (Free + Paid ₹50) & Google Sheet Live Sync**: Pulls registered players from a deployed Google Apps Script Web App (`google-apps-script/Code.gs`) — zero API keys on the frontend. Community-funded roll-down ₹ Prize Pool calculator (`Paid × ₹50`), 1-click `PAID`/`FREE` host toggle, `[All Players]` vs `[Cash Standings]` filter, and ₹25 Best Brilliant Move prize unlocked at 7+ Paid players (open to ALL players).
- **Two-Stage Tournament Format**: Berger Round-Robin scheduler (1× or 2× with balanced White/Black colors) feeding Top 4 Playoffs (`#1 vs #4`, `#2 vs #3`, 3rd Place Match, Grand Final).
- **Elo-Weighted Scoring (100-Elo Dead-Zone)**: Exact Win/Draw/Loss stakes shown before and during every match (`Tier 0/1/2/3`), plus Host `+1.0` Brilliant Move bonus right inside Game Review.
- **Asymmetric Time Odds**: Independent White/Black starting clocks & increments auto-suggested from Elo difference (editable per match).
- **Strict Entire-Screen Proctoring & Spectator Broadcast**: Blocks single-tab/window shares (`displaySurface !== 'monitor'`), caps webcam (`320×240 @ 10fps`) and screen (`854×480 @ 6–8fps`), runs WebRTC P2P to Host, and broadcasts compressed Host-Relay/Player-Fallback snapshots to ALL spectators with click-to-expand.
- **Local Stockfish WASM Engine**: High-contrast locally bundled `cburnett` SVG pieces, Practice Bots, and Game Review (Depth up to 20, Tricky `!?` badge, Variation Sandbox, PGN export).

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

- Firestore rules: [`firestore.rules`](./firestore.rules)
- Realtime Database rules: [`database.rules.json`](./database.rules.json)
- Google Sheets Apps Script endpoint: [`google-apps-script/Code.gs`](./google-apps-script/Code.gs)
