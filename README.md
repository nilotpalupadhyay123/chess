# New Year Chess Arena 2027

Production chess tournament web app for **New Year Chess Arena 2027 (Jan 1–5, 2027)** built with React 19, TypeScript, Tailwind CSS, Firebase (Auth + Cloud Firestore + Realtime Database), WebRTC proctoring, and local Stockfish WASM (`public/stockfish/`).

## Key Features

- **Zero Placeholder Data**: All tournament metadata is driven from `src/config/tournamentConfig.ts` and Firestore `config/tournament`. Clean empty states until players register/sync.
- **Role-Based Email Login (Firebase Auth)**: Supports Email + Password and Google Sign-In. Roles (`HOST`, `PLAYER`, `SPECTATOR`) are resolved strictly from authenticated email addresses. Host Panel is completely hidden from non-hosts.
- **Fair Play Enforcement & Ban System**: Host controls to **Warn**, **Suspend**, or **Permanently Ban (Cheating)** tied to both Firebase UID and Email ID in Firestore (`bans` & `bannedUids`). Mid-match bans forfeit active and remaining matches, strip all payouts/refunds/brilliancies, and lock the user out. Built-in Stockfish **Bots**, **Game Review**, and live **Eval toggle** are automatically locked during active matches.
- **100% Free Entry (Registration Closed) & Google Sheet Live Sync**: Registration is closed (Google Form locked). The tournament has been converted to a 100% Free event (`₹0` entry fee, no cash pool/payouts). Existing player registrations still sync live from the Google Apps Script Web App (`google-apps-script/Code.gs`) — zero API keys on the frontend. Best Brilliant Move Award is unlocked for all players as a Stockfish-verified title honor, tracked in a **separate column and separate Brilliant Move Honors table** (it does **not** stack onto match points).
- **Two-Stage Tournament Format**:
  - **League Stage**: **1× Round-Robin (Single Round-Robin)** — each pair plays **1 game** at **Rapid `10+3`**.
    - **7 players**: 6 opponents × 1 = **6 league games/player** (**21 total league games**).
    - **8 players**: 7 opponents × 1 = **7 league games/player** (**28 total league games**).
    - **Adding an 8th player**: You can add an 8th player anytime in **Host Panel → Roster & Sync** — before games start the schedule automatically rebuilds to include everyone; mid-league their `10+3` matches are appended without affecting completed games.
  - **Playoffs (Top 4)**:
    - **Semifinals**: **Best of 3** (`#1 vs #4`, `#2 vs #3`) — **Rapid `10+3`**.
    - **3rd Place Match**: **1 game** — **Rapid `10+3`**.
    - **Grand Final**: **Best of 5** — **Games 1–2: Rapid `15+10`**, **Games 3–5: Rapid `10+3`**.
  - **Exact Game Count (7 & 8 Players)**:

    | Finish | 7 Players | 8 Players |
    | --- | --- | --- |
    | Non-qualifiers (League only) | 6 (`#5–#7`) | 7 (`#5–#8`) |
    | Semifinal losers (3rd Place Match) | 9–10 | 10–11 |
    | Finalists (Grand Final Bo5) | 11–14 | 12–15 |

- **Equal Standard Chess Scoring**: Every player earns identical match points regardless of Elo rating — **Win: `1.0`**, **Draw: `0.5`**, **Loss: `0.0`** (DQ/forfeit with a winner awards `1.0` to the winner and `0.0` to the forfeiting/DQ player; banned players finish with `0.0` points ranked last). Sonneborn-Berger tiebreak uses pure league match points only. Host-verified **Brilliant Move Honors** (awarded inside Game Review across league and playoff matches) are tracked in a **separate column and separate Brilliant Move Honors table** and do **not** stack onto match points.
- **Official Time Controls**: **Rapid `10+3`** (League, Semifinals, 3rd Place, and Grand Final Games 3–5) and **Rapid `15+10`** (Grand Final Games 1–2). Host can reapply the official format anytime with **`Apply Official Clocks (10+3 • Final G1–2: 15+10)`**, pick presets (`1+0` to `15+10`), set custom White/Black clocks, or apply optional Elo-based Time Odds.
- **Host-Controlled Clock Start & Parallel Boards**: Player check-in (`PLAYER_READY`) does **not** auto-start a game — once both players share Entire Screen + Webcam and mark ready, the match displays **`Both Ready` / `Both Players Ready — Waiting for Host to Start Game`**. The Host starts individual boards with **`Start Game (Start Clocks)`** or launches an entire round in parallel with **`Start Round X (N boards)`**, which immediately begins White's clock! Multiple games can run simultaneously, and spectators/Host can jump between parallel boards using the Arena's **Parallel Boards** switcher bar or the Hub's **Live Broadcast Boards**.
- **Strict Entire-Screen Proctoring & Spectator Live Screen/Camera Feeds**: Blocks single-tab/window shares (`displaySurface !== 'monitor'`), caps webcam (`320×240 @ 10fps`) and screen (`854×480 @ 6–8fps`), runs WebRTC P2P to Host (`LIVE P2P`), and reliably broadcasts compressed snapshots via Host-Relay (`LIVE RELAY`) or DOM-mounted Player-Fallback (`LIVE CAM`) — keeping active track snapshots on transient capture blips and subscribing cleanly per tournament code so live feeds never drop on moves or heartbeats. Spectators can click to expand both the player's **Entire Screen** and **Webcam (`Cam`)**.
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
