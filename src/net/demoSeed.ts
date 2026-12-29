import { createEmptyTournament, sha256Hex, uid } from '../chess/bracket';
import { TIME_CONTROL_PRESETS, Tournament } from '../types/tournament';

export async function createWinterDemoTournament(passcode = 'winter26'): Promise<Tournament> {
  const hash = await sha256Hex(passcode);
  const t = createEmptyTournament({
    name: 'Winter Break Chess Cup 2026',
    hostName: 'Host',
    hostPassHash: hash,
    playerNames: ['Aarav', 'Rohan', 'Priya', 'Kabir', 'Ananya', 'Dev', 'Sneha', 'Vikram'],
    defaultTimeControl: TIME_CONTROL_PRESETS.find((tc) => tc.id === '5+3')!,
    proctorPolicy: 'strict',
    includeThirdPlace: true,
    prizes: [
      { place: '1st Place', reward: '2 Jumbo Chips Packs + Mint Gum', emoji: '🥇' },
      { place: '2nd Place', reward: '1 Party Chips Pack', emoji: '🥈' },
      { place: '3rd Place', reward: 'Chewing Gum Multi-Pack', emoji: '🥉' },
      { place: 'Best Brilliancy', reward: 'Mystery Chocolate Bar', emoji: '✨' },
    ],
  });
  t.code = 'WNTR26';
  return t;
}

export function getQuickSamplePgn(): string {
  return `[Event "Winter Break Demo Game"]
[Site "Winter Arena"]
[Date "2026.12.28"]
[White "Aarav"]
[Black "Rohan"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5 9. exd5 Nxd5 10. Qb3 Nce7 11. O-O O-O 12. Rfe1 c6 13. Ne5 Nf5 14. Ndf3 Nh4 15. Nxh4 Qxh4 16. Bxd5 cxd5 17. Qxd5 Be6 18. Qxb7 Qxd4 19. Rad1 Qb6 20. Qxb6 axb6 21. a3 Rfd8 22. Rxd8+ Rxd8 23. Nc6 Rd2 24. b4 g6 25. h3 Ra2 26. Re3 Kg7 27. Nd4 Bd5 28. Nb5 Bc4 29. Nd6 Bd5 30. Nc8 b5 31. Nd6 Bc4 32. Nxc4 bxc4 33. Rc3 Kf6 34. Rxc4 Rxa3 35. Rc7 Rb3 36. Rb7 h5 37. h4 Ke6 38. g3 f6 39. Kg2 g5 40. hxg5 fxg5 41. Rb5 Kf6 42. Kf1 Rb2 43. Rb8 Kf5 44. b5 Kg4 45. Kg2 h4 46. gxh4 gxh4 47. b6 h3+ 48. Kf1 Rb1+ 49. Ke2 h2 50. Rh8 Rxb6 51. Rxh2 1-0`;
}

export function makeDemoChat(matchId: string, text: string, senderName: string, senderRole: 'host' | 'player' | 'spectator') {
  return {
    id: uid('msg'),
    matchId,
    senderName,
    senderRole,
    text,
    timestamp: Date.now(),
  };
}
