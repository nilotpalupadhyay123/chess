# ♟️ WinterArena — Knockout Chess Tournament & Live Proctor

A Chess.com-inspired knockout chess tournament web app built for friend groups (winter break tournaments, snack prizes like chips & chewing gum!), featuring:

- **Chess.com-style Live Board**: Pointer drag-and-drop & click-to-move, **premove queue**, right-click arrows & square highlights, promotion picker, clocks with tenths warning below 20s, procedural Web Audio sounds, captured pieces & material diff, and 4 board themes.
- **Knockout Tournament Engine & Host Panel**: Seeded brackets for any player count (with automatic BYEs), optional 3rd-place playoff, shuffle draw & manual Round 1 swapper, per-match time control overrides (Bullet/Blitz/Rapid/Custom), Armageddon tiebreaker (5|4, Black draw odds), snack prize pool tracker with **Paid ✓** checkboxes, and personal invite links.
- **Live Screen + Webcam Proctoring (WebRTC P2P)**: Automatically asks permission for **Entire Screen** (`displaySurface: 'monitor'` check) and **Webcam** before matches begin. Streams live video directly peer-to-peer to the Host Panel (zero video bandwidth on the server!). Also tracks tab switches, window blur, fullscreen exits, and suspiciously steady move timing.
- **Client-Side Stockfish 19 Game Review**: Uses `stockfish-19-lite-single.wasm` (**1.76 MB!**) inside a Web Worker directly in the reviewer's browser — **works on GitHub Pages with no COOP/COEP headers** and puts **zero CPU load** on the backend! Supports **depths up to 20**, Accuracy %, Estimated Elo, Evaluation Bar, Advantage Chart, custom SVG Move Classification icons including Chess.com's **Tricky (`!?`, purple)** badge (`!!`, `!`, `★`, `✓`, `Book`, `!?`, `?!`, `?`, `??`), Best-Move Arrows, and PGN import/export.
- **Play vs Bots (Local Stockfish 19)**: 6 fun bot personalities from ~550 to 3200 Elo (Chai, Rookie Rahul, Tactics Tara, Blitz Kabir, GM Yeti, Stockfish 19 Max) with instant Takeback, Hints, and 1-click Game Review.
- **Takeback Requests**: Players can ask their opponent to take back their last move (Accept/Decline banner, restores exact FEN & clocks!). Host can enable or disable takebacks per tournament.
- **Spectator Mode**: Watch live games, toggle an optional spectator-only Stockfish eval bar, send chat messages, and float live emoji reactions (`🔥`, `😱`, `👏`, `🧠`, `💀`, `🍿`).

---

## 1. Run Locally Right Now (Zero Setup)

```bash
npm install
npm run copy-stockfish
npm run build
npm start
```

Open `http://localhost:3001` (or share your PC's Wi-Fi IP like `http://192.168.x.x:3001` on LAN).  
For dev mode with hot reload:
- Terminal 1: `npm run dev:server`
- Terminal 2: `npm run dev` (opens `http://localhost:5173`)

---

## 2. Host 100% Free, 24/7 (Laptop OFF!)

### Recommended: GitHub Pages + Firebase Realtime Database (Never Sleeps, No Credit Card)

1. **Create a free Firebase project** at [console.firebase.google.com](https://console.firebase.google.com/) (Spark Free Plan — 100 simultaneous connections, 1 GB storage, 10 GB/month download).
2. Enable **Build → Realtime Database → Create Database**.
3. Copy the rules from `database.rules.json` into the **Rules** tab and click **Publish**.
4. In **Project Settings → General → Your Apps → Web (`</>`)**, copy your `firebaseConfig` JSON.
5. Push this folder to a GitHub repository.
6. In GitHub repo **Settings → Secrets and variables → Actions**, add a repository secret named `VITE_FIREBASE_CONFIG` with your JSON config (as valid JSON with double-quoted keys).
7. In **Settings → Pages → Source**, select **GitHub Actions**.
8. Wait ~60 seconds — your tournament site is live **24/7 for free**! (You can also paste the Firebase config directly inside the app via the **Cloud Setup** button without setting secrets.)

### Alternative: Server-Authoritative Node + WebSocket Backend (Render Free Tier)

If you want strict server-side clock & move validation (so nobody can tamper in DevTools):
1. Push this repo to GitHub.
2. Create a new **Blueprint** or **Web Service** on [render.com](https://render.com) pointing to this repo (`render.yaml` is already included!).
3. Note: Free Render instances sleep after 15 minutes idle and wake in ~30s when opened — once players are connected during your tournament, it stays awake continuously.

---

## 3. Honest Anti-Cheat Notes

Browser-based screen sharing (`getDisplayMedia`) + webcam + tab-blur logs + Stockfish review catch ~95% of casual cheating (second browser tabs, desktop engines, Alt-Tabbing). However, **no website alone can completely prevent someone from using a separate phone out of camera frame**. For snack-stakes tournaments, pair this with:
- Webcam angled slightly wide so hands/desk are visible,
- Strict `Entire Screen` requirement (flagged automatically if they share only a tab/window),
- Running Stockfish Game Review on suspicious games after they end!
