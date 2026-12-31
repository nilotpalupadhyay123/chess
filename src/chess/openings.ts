// Comprehensive ECO opening theory book mapping SAN move prefixes -> ECO & Opening Name.
// All lines are validated legally with chess.js in automated tests.
export interface OpeningEntry {
  eco: string;
  name: string;
  moves: string[];
}

export const OPENING_BOOK: OpeningEntry[] = [
  // ---- A00-A39: Flank Openings ----
  { eco: 'A00', name: 'Polish Opening (Orangutan)', moves: ['b4'] },
  { eco: 'A00', name: 'Grob Opening', moves: ['g4'] },
  { eco: 'A00', name: "King's Indian Attack", moves: ['Nf3', 'd5', 'g3'] },
  { eco: 'A00', name: 'Van Geet (Dunst) Opening', moves: ['Nc3'] },
  { eco: 'A01', name: 'Nimzo-Larsen Attack', moves: ['b3'] },
  { eco: 'A01', name: 'Nimzo-Larsen: Classical', moves: ['b3', 'e5', 'Bb2', 'Nc6', 'e3'] },
  { eco: 'A02', name: "Bird's Opening", moves: ['f4'] },
  { eco: 'A03', name: "Bird's Opening: Dutch Variation", moves: ['f4', 'd5', 'Nf3', 'Nf6', 'e3'] },
  { eco: 'A04', name: 'Réti Opening', moves: ['Nf3'] },
  { eco: 'A05', name: 'Réti: King’s Indian Attack', moves: ['Nf3', 'Nf6', 'g3', 'g6', 'Bg2', 'Bg7', 'O-O', 'O-O'] },
  { eco: 'A06', name: 'Réti: Zukertort Variation', moves: ['Nf3', 'd5'] },
  { eco: 'A09', name: 'Réti Gambit', moves: ['Nf3', 'd5', 'c4'] },
  { eco: 'A09', name: 'Réti Gambit: Accepted', moves: ['Nf3', 'd5', 'c4', 'dxc4'] },
  { eco: 'A09', name: 'Réti: Advance Variation', moves: ['Nf3', 'd5', 'c4', 'd4'] },
  { eco: 'A10', name: 'English Opening', moves: ['c4'] },
  { eco: 'A13', name: 'English: Agincourt Defense', moves: ['c4', 'e6', 'Nf3', 'd5'] },
  { eco: 'A15', name: 'English: Anglo-Indian', moves: ['c4', 'Nf6'] },
  { eco: 'A20', name: 'English: Reversed Sicilian', moves: ['c4', 'e5'] },
  { eco: 'A22', name: 'English: Bremen System', moves: ['c4', 'e5', 'Nc3', 'Nf6', 'g3'] },
  { eco: 'A25', name: 'English: Closed Reversed Sicilian', moves: ['c4', 'e5', 'Nc3', 'Nc6', 'g3', 'g6', 'Bg2', 'Bg7'] },
  { eco: 'A28', name: 'English: Four Knights', moves: ['c4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6'] },
  { eco: 'A29', name: 'English: Four Knights Fianchetto', moves: ['c4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6', 'g3', 'Bb4'] },
  { eco: 'A30', name: 'English: Symmetrical', moves: ['c4', 'c5'] },
  { eco: 'A34', name: 'English: Symmetrical Four Knights', moves: ['c4', 'c5', 'Nc3', 'Nc6', 'Nf3', 'Nf6'] },

  // ---- A40-A99: 1.d4 Irregular, Benoni, Benko, Dutch ----
  { eco: 'A40', name: "Queen's Pawn Game", moves: ['d4'] },
  { eco: 'A40', name: 'Englund Gambit', moves: ['d4', 'e5'] },
  { eco: 'A40', name: 'Englund Gambit Declined / Accepted', moves: ['d4', 'e5', 'dxe5', 'Nc6', 'Nf3', 'Qe7'] },
  { eco: 'A43', name: 'Old Benoni', moves: ['d4', 'c5'] },
  { eco: 'A45', name: 'Trompowsky Attack', moves: ['d4', 'Nf6', 'Bg5'] },
  { eco: 'A45', name: 'Trompowsky: Classical', moves: ['d4', 'Nf6', 'Bg5', 'Ne4', 'Bf4', 'd5'] },
  { eco: 'A46', name: 'Torre Attack', moves: ['d4', 'Nf6', 'Nf3', 'e6', 'Bg5'] },
  { eco: 'A47', name: 'London System (Indian)', moves: ['d4', 'Nf6', 'Nf3', 'e6', 'Bf4'] },
  { eco: 'A48', name: 'London System vs KID', moves: ['d4', 'Nf6', 'Nf3', 'g6', 'Bf4'] },
  { eco: 'A52', name: 'Budapest Gambit', moves: ['d4', 'Nf6', 'c4', 'e5'] },
  { eco: 'A52', name: 'Budapest Gambit: Accepted', moves: ['d4', 'Nf6', 'c4', 'e5', 'dxe5', 'Ng4'] },
  { eco: 'A53', name: 'Old Indian Defense', moves: ['d4', 'Nf6', 'c4', 'd6'] },
  { eco: 'A57', name: 'Benko Gambit', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'b5'] },
  { eco: 'A58', name: 'Benko Gambit Accepted', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'b5', 'cxb5', 'a6'] },
  { eco: 'A60', name: 'Modern Benoni', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6'] },
  { eco: 'A65', name: 'Modern Benoni: Main Line', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6', 'Nc3', 'exd5', 'cxd5', 'd6'] },
  { eco: 'A80', name: 'Dutch Defense', moves: ['d4', 'f5'] },
  { eco: 'A84', name: 'Dutch: Classical', moves: ['d4', 'f5', 'c4', 'Nf6', 'g3', 'e6', 'Bg2', 'Be7'] },
  { eco: 'A87', name: 'Dutch: Leningrad', moves: ['d4', 'f5', 'c4', 'Nf6', 'g3', 'g6', 'Bg2', 'Bg7'] },
  { eco: 'A90', name: 'Dutch: Stonewall', moves: ['d4', 'f5', 'c4', 'Nf6', 'g3', 'e6', 'Bg2', 'd5'] },

  // ---- B00-B19: 1.e4 Semi-Open (Scandinavian, Pirc, Modern, Alekhine, Caro-Kann) ----
  { eco: 'B00', name: "King's Pawn Game", moves: ['e4'] },
  { eco: 'B00', name: 'Owen Defense', moves: ['e4', 'b6'] },
  { eco: 'B00', name: 'Nimzowitsch Defense', moves: ['e4', 'Nc6'] },
  { eco: 'B01', name: 'Scandinavian Defense', moves: ['e4', 'd5'] },
  { eco: 'B01', name: 'Scandinavian: Mieses-Kotrč', moves: ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5'] },
  { eco: 'B01', name: 'Scandinavian: Main Line', moves: ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'Nf6', 'Nf3', 'c6'] },
  { eco: 'B01', name: 'Scandinavian: Modern', moves: ['e4', 'd5', 'exd5', 'Nf6'] },
  { eco: 'B01', name: 'Scandinavian: Portuguese Gambit', moves: ['e4', 'd5', 'exd5', 'Nf6', 'd4', 'Bg4'] },
  { eco: 'B02', name: 'Alekhine Defense', moves: ['e4', 'Nf6'] },
  { eco: 'B03', name: 'Alekhine: Four Pawns Attack', moves: ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6', 'c4', 'Nb6', 'f4'] },
  { eco: 'B04', name: 'Alekhine: Modern Variation', moves: ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6', 'Nf3'] },
  { eco: 'B06', name: 'Modern Defense', moves: ['e4', 'g6'] },
  { eco: 'B06', name: 'Modern: Robatsch', moves: ['e4', 'g6', 'd4', 'Bg7', 'Nc3', 'd6'] },
  { eco: 'B07', name: 'Pirc Defense', moves: ['e4', 'd6', 'd4', 'Nf6'] },
  { eco: 'B08', name: 'Pirc: Classical System', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Nf3', 'Bg7'] },
  { eco: 'B09', name: 'Pirc: Austrian Attack', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'f4', 'Bg7', 'Nf3'] },
  { eco: 'B10', name: 'Caro-Kann Defense', moves: ['e4', 'c6'] },
  { eco: 'B11', name: 'Caro-Kann: Two Knights', moves: ['e4', 'c6', 'Nc3', 'd5', 'Nf3', 'Bg4'] },
  { eco: 'B12', name: 'Caro-Kann: Advance', moves: ['e4', 'c6', 'd4', 'd5', 'e5'] },
  { eco: 'B12', name: 'Caro-Kann: Advance Main Line', moves: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5'] },
  { eco: 'B12', name: 'Caro-Kann: Advance Short', moves: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'h4', 'h5'] },
  { eco: 'B12', name: 'Caro-Kann: Fantasy Variation', moves: ['e4', 'c6', 'd4', 'd5', 'f3'] },
  { eco: 'B13', name: 'Caro-Kann: Exchange', moves: ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5'] },
  { eco: 'B14', name: 'Caro-Kann: Panov-Botvinnik', moves: ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'c4', 'Nf6', 'Nc3'] },
  { eco: 'B15', name: 'Caro-Kann: Tartakower', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Nxf6+', 'exf6'] },
  { eco: 'B17', name: 'Caro-Kann: Karpov Variation', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7'] },
  { eco: 'B18', name: 'Caro-Kann: Classical', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5'] },
  { eco: 'B19', name: 'Caro-Kann: Classical Main Line', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6', 'Nf3', 'Nd7'] },

  // ---- B20-B99: Sicilian Defense ----
  { eco: 'B20', name: 'Sicilian Defense', moves: ['e4', 'c5'] },
  { eco: 'B21', name: 'Smith-Morra Gambit', moves: ['e4', 'c5', 'd4', 'cxd4', 'c3'] },
  { eco: 'B21', name: 'Smith-Morra Gambit Accepted', moves: ['e4', 'c5', 'd4', 'cxd4', 'c3', 'dxc3', 'Nxc3', 'Nc6', 'Nf3'] },
  { eco: 'B22', name: 'Sicilian: Alapin Variation', moves: ['e4', 'c5', 'c3'] },
  { eco: 'B22', name: 'Sicilian: Alapin Main Line', moves: ['e4', 'c5', 'c3', 'd5', 'exd5', 'Qxd5', 'd4', 'Nf6', 'Nf3'] },
  { eco: 'B22', name: 'Sicilian: Alapin vs Nf6', moves: ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5', 'd4', 'cxd4'] },
  { eco: 'B23', name: 'Closed Sicilian', moves: ['e4', 'c5', 'Nc3'] },
  { eco: 'B23', name: 'Sicilian: Grand Prix Attack', moves: ['e4', 'c5', 'Nc3', 'Nc6', 'f4', 'g6', 'Nf3', 'Bg7'] },
  { eco: 'B27', name: 'Sicilian: Hyperaccelerated Dragon', moves: ['e4', 'c5', 'Nf3', 'g6'] },
  { eco: 'B30', name: 'Sicilian: Rossolimo', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'Bb5'] },
  { eco: 'B30', name: 'Sicilian: Rossolimo Main', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'Bb5', 'g6', 'O-O', 'Bg7'] },
  { eco: 'B32', name: 'Sicilian: Kalashnikov', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'e5'] },
  { eco: 'B33', name: 'Sicilian: Sveshnikov', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5'] },
  { eco: 'B33', name: 'Sicilian: Sveshnikov Main Line', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5', 'Ndb5', 'd6', 'Bg5', 'a6', 'Na3', 'b5'] },
  { eco: 'B34', name: 'Sicilian: Accelerated Dragon', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'g6'] },
  { eco: 'B36', name: 'Sicilian: Maróczy Bind', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'g6', 'c4'] },
  { eco: 'B40', name: 'Sicilian: French Variation', moves: ['e4', 'c5', 'Nf3', 'e6'] },
  { eco: 'B42', name: 'Sicilian: Kan Variation', moves: ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'a6'] },
  { eco: 'B44', name: 'Sicilian: Taimanov', moves: ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'Nc6'] },
  { eco: 'B48', name: 'Sicilian: Taimanov Bastrikov', moves: ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'Nc6', 'Nc3', 'Qc7'] },
  { eco: 'B50', name: 'Open Sicilian', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4'] },
  { eco: 'B51', name: 'Sicilian: Moscow Variation', moves: ['e4', 'c5', 'Nf3', 'd6', 'Bb5+'] },
  { eco: 'B60', name: 'Sicilian: Richter-Rauzer', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6', 'Bg5'] },
  { eco: 'B70', name: 'Sicilian: Dragon', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6'] },
  { eco: 'B76', name: 'Sicilian: Dragon Yugoslav Attack', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7', 'f3', 'O-O', 'Qd2'] },
  { eco: 'B80', name: 'Sicilian: Scheveningen', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e6'] },
  { eco: 'B90', name: 'Sicilian: Najdorf', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'] },
  { eco: 'B90', name: 'Sicilian: Najdorf English Attack', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e5', 'Nb3', 'Be6', 'f3'] },
  { eco: 'B92', name: 'Sicilian: Najdorf Opocensky', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2', 'e5', 'Nb3'] },
  { eco: 'B96', name: 'Sicilian: Najdorf Bg5', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Bg5', 'e6', 'f4'] },

  // ---- C00-C19: French Defense ----
  { eco: 'C00', name: 'French Defense', moves: ['e4', 'e6'] },
  { eco: 'C01', name: 'French: Exchange Variation', moves: ['e4', 'e6', 'd4', 'd5', 'exd5', 'exd5'] },
  { eco: 'C02', name: 'French: Advance Variation', moves: ['e4', 'e6', 'd4', 'd5', 'e5'] },
  { eco: 'C02', name: 'French: Advance Main Line', moves: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6'] },
  { eco: 'C03', name: 'French: Tarrasch Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nd2'] },
  { eco: 'C05', name: 'French: Tarrasch Closed', moves: ['e4', 'e6', 'd4', 'd5', 'Nd2', 'Nf6', 'e5', 'Nfd7'] },
  { eco: 'C07', name: 'French: Tarrasch Open', moves: ['e4', 'e6', 'd4', 'd5', 'Nd2', 'c5'] },
  { eco: 'C10', name: 'French: Rubinstein', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'dxe4'] },
  { eco: 'C11', name: 'French: Classical', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6'] },
  { eco: 'C11', name: 'French: Steinitz Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6', 'e5', 'Nfd7', 'f4', 'c5', 'Nf3'] },
  { eco: 'C15', name: 'French: Winawer', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Bb4'] },
  { eco: 'C18', name: 'French: Winawer Poisoned Pawn', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Bb4', 'e5', 'c5', 'a3', 'Bxc3+', 'bxc3', 'Ne7', 'Qg4'] },

  // ---- C20-C99: Open Games (1.e4 e5) ----
  { eco: 'C20', name: "King's Pawn Opening", moves: ['e4', 'e5'] },
  { eco: 'C20', name: "Scholar's Mate Attempt", moves: ['e4', 'e5', 'Qh5'] },
  { eco: 'C20', name: 'Wayward Queen Attack', moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'] },
  { eco: 'C20', name: 'Wayward Queen: Kiddie Countergambit', moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6'] },
  { eco: 'C21', name: 'Danish Gambit', moves: ['e4', 'e5', 'd4', 'exd4', 'c3', 'dxc3', 'Bc4'] },
  { eco: 'C23', name: "Bishop's Opening", moves: ['e4', 'e5', 'Bc4'] },
  { eco: 'C24', name: "Bishop's Opening: Berlin", moves: ['e4', 'e5', 'Bc4', 'Nf6'] },
  { eco: 'C25', name: 'Vienna Game', moves: ['e4', 'e5', 'Nc3'] },
  { eco: 'C26', name: 'Vienna: Falkbeer', moves: ['e4', 'e5', 'Nc3', 'Nf6'] },
  { eco: 'C28', name: 'Vienna: Frankenstein-Dracula', moves: ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4', 'Nxe4'] },
  { eco: 'C29', name: 'Vienna Gambit', moves: ['e4', 'e5', 'Nc3', 'Nf6', 'f4'] },
  { eco: 'C30', name: "King's Gambit", moves: ['e4', 'e5', 'f4'] },
  { eco: 'C31', name: "King's Gambit: Falkbeer Countergambit", moves: ['e4', 'e5', 'f4', 'd5'] },
  { eco: 'C33', name: "King's Gambit Accepted", moves: ['e4', 'e5', 'f4', 'exf4'] },
  { eco: 'C36', name: "King's Gambit: Modern Defense", moves: ['e4', 'e5', 'f4', 'exf4', 'Nf3', 'd5'] },
  { eco: 'C40', name: 'Elephant Gambit', moves: ['e4', 'e5', 'Nf3', 'd5'] },
  { eco: 'C40', name: 'Latvian Gambit', moves: ['e4', 'e5', 'Nf3', 'f5'] },
  { eco: 'C41', name: 'Philidor Defense', moves: ['e4', 'e5', 'Nf3', 'd6'] },
  { eco: 'C41', name: 'Philidor: Hanham / Exchange', moves: ['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Nxd4'] },
  { eco: 'C42', name: 'Petrov Defense', moves: ['e4', 'e5', 'Nf3', 'Nf6'] },
  { eco: 'C42', name: 'Stafford Gambit', moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nc6'] },
  { eco: 'C42', name: 'Petrov: Classical Variation', moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4', 'd4', 'd5'] },
  { eco: 'C43', name: 'Petrov: Modern Attack', moves: ['e4', 'e5', 'Nf3', 'Nf6', 'd4'] },
  { eco: 'C44', name: 'Scotch Gambit', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Bc4'] },
  { eco: 'C44', name: 'Ponziani Opening', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'c3'] },
  { eco: 'C45', name: 'Scotch Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4'] },
  { eco: 'C45', name: 'Scotch: Schmidt Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nxc6', 'bxc6'] },
  { eco: 'C45', name: 'Scotch: Classical Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Bc5', 'Be3', 'Qf6', 'c3'] },
  { eco: 'C46', name: 'Three Knights / Four Knights', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6'] },
  { eco: 'C47', name: 'Four Knights: Scotch', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'd4'] },
  { eco: 'C47', name: 'Halloween Gambit', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Nxe5'] },
  { eco: 'C48', name: 'Four Knights: Spanish', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bb5'] },
  { eco: 'C49', name: 'Four Knights: Symmetrical', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bb5', 'Bb4', 'O-O', 'O-O'] },
  { eco: 'C50', name: 'Italian Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
  { eco: 'C50', name: 'Blackburne Shilling Gambit', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4'] },
  { eco: 'C50', name: 'Rousseau Gambit', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'f5'] },
  { eco: 'C52', name: 'Evans Gambit', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4'] },
  { eco: 'C52', name: 'Evans Gambit Accepted', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4', 'c3', 'Ba5'] },
  { eco: 'C53', name: 'Italian Game: Giuoco Piano', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'] },
  { eco: 'C54', name: 'Giuoco Pianissimo', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3', 'Nf6', 'O-O', 'd6'] },
  { eco: 'C54', name: 'Giuoco Piano: Main Line', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6'] },
  { eco: 'C54', name: 'Giuoco Piano: Greco Attack', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4', 'exd4', 'cxd4', 'Bb4+'] },
  { eco: 'C55', name: 'Two Knights Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'] },
  { eco: 'C56', name: 'Two Knights: Modern Bishop', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5'] },
  { eco: 'C57', name: 'Two Knights: Traxler Counterattack', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'Bc5'] },
  { eco: 'C57', name: 'Fried Liver Attack', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5', 'Nxf7'] },
  { eco: 'C58', name: 'Two Knights: Polerio Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Na5', 'Bb5+', 'c6', 'dxc6', 'bxc6'] },
  { eco: 'C60', name: 'Ruy López', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
  { eco: 'C62', name: 'Ruy López: Old Steinitz', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'd6'] },
  { eco: 'C63', name: 'Ruy López: Schliemann', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'f5'] },
  { eco: 'C65', name: 'Ruy López: Berlin Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6'] },
  { eco: 'C67', name: 'Ruy López: Berlin Endgame', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nxe4', 'd4', 'Nd6', 'Bxc6', 'dxc6', 'dxe5', 'Nf5', 'Qxd8+', 'Kxd8'] },
  { eco: 'C68', name: 'Ruy López: Exchange Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6'] },
  { eco: 'C70', name: 'Ruy López: Morphy Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'] },
  { eco: 'C78', name: 'Ruy López: Archangel / Closed', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O'] },
  { eco: 'C80', name: 'Ruy López: Open Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Nxe4'] },
  { eco: 'C84', name: 'Ruy López: Closed Main Line', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O'] },
  { eco: 'C89', name: 'Ruy López: Marshall Attack', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'O-O', 'c3', 'd5'] },

  // ---- D00-D99: Closed Games (1.d4 d5 & Grünfeld) ----
  { eco: 'D00', name: "Queen's Pawn Game", moves: ['d4', 'd5'] },
  { eco: 'D00', name: 'London System', moves: ['d4', 'd5', 'Bf4'] },
  { eco: 'D00', name: 'Jobava London', moves: ['d4', 'd5', 'Nc3', 'Nf6', 'Bf4'] },
  { eco: 'D00', name: 'Blackmar-Diemer Gambit', moves: ['d4', 'd5', 'e4'] },
  { eco: 'D02', name: 'London System: Main Line', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4', 'e6', 'e3', 'c5', 'c3'] },
  { eco: 'D05', name: 'Colle System', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'e3', 'e6', 'Bd3', 'c5', 'c3'] },
  { eco: 'D06', name: "Queen's Gambit", moves: ['d4', 'd5', 'c4'] },
  { eco: 'D07', name: 'Chigorin Defense', moves: ['d4', 'd5', 'c4', 'Nc6'] },
  { eco: 'D08', name: 'Albin Countergambit', moves: ['d4', 'd5', 'c4', 'e5'] },
  { eco: 'D10', name: 'Slav Defense', moves: ['d4', 'd5', 'c4', 'c6'] },
  { eco: 'D11', name: 'Slav: Main Line', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4', 'a4', 'Bf5'] },
  { eco: 'D13', name: 'Slav: Exchange Variation', moves: ['d4', 'd5', 'c4', 'c6', 'cxd5', 'cxd5'] },
  { eco: 'D20', name: "Queen's Gambit Accepted", moves: ['d4', 'd5', 'c4', 'dxc4'] },
  { eco: 'D26', name: "QGA: Classical Main Line", moves: ['d4', 'd5', 'c4', 'dxc4', 'Nf3', 'Nf6', 'e3', 'e6', 'Bxc4', 'c5'] },
  { eco: 'D30', name: "Queen's Gambit Declined", moves: ['d4', 'd5', 'c4', 'e6'] },
  { eco: 'D35', name: 'QGD: Exchange Variation', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'cxd5', 'exd5', 'Bg5'] },
  { eco: 'D37', name: 'QGD: Classical / Ragozin', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Nf3', 'Bb4'] },
  { eco: 'D43', name: 'Semi-Slav Defense', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'e6'] },
  { eco: 'D45', name: 'Semi-Slav: Meran / Anti-Moscow', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'e6', 'e3', 'Nbd7', 'Bd3', 'dxc4', 'Bxc4', 'b5'] },
  { eco: 'D52', name: 'QGD: Cambridge Springs', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'e3', 'c6', 'Nf3', 'Qa5'] },
  { eco: 'D60', name: 'QGD: Orthodox Defense', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'Nbd7'] },
  { eco: 'D80', name: 'Grünfeld Defense', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'] },
  { eco: 'D85', name: 'Grünfeld: Exchange Variation', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'cxd5', 'Nxd5', 'e4', 'Nxc3', 'bxc3', 'Bg7'] },
  { eco: 'D90', name: 'Grünfeld: Russian System', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'Nf3', 'Bg7', 'Qb3'] },

  // ---- E00-E99: Catalan, Indian Defenses ----
  { eco: 'E00', name: 'Catalan Opening', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3'] },
  { eco: 'E04', name: 'Catalan: Open Main Line', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2', 'dxc4', 'Nf3'] },
  { eco: 'E06', name: 'Catalan: Closed', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2', 'Be7', 'Nf3', 'O-O', 'O-O'] },
  { eco: 'E11', name: 'Bogo-Indian Defense', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'Bb4+'] },
  { eco: 'E12', name: "Queen's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'] },
  { eco: 'E15', name: "Queen's Indian: Fianchetto", moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6', 'g3', 'Ba6'] },
  { eco: 'E20', name: 'Nimzo-Indian Defense', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'] },
  { eco: 'E32', name: 'Nimzo-Indian: Classical', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'Qc2'] },
  { eco: 'E46', name: 'Nimzo-Indian: Rubinstein', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'O-O'] },
  { eco: 'E60', name: "King's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'g6'] },
  { eco: 'E62', name: "King's Indian: Fianchetto", moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'Nf3', 'd6', 'g3', 'O-O', 'Bg2'] },
  { eco: 'E70', name: "King's Indian: Classical", moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6'] },
  { eco: 'E76', name: "King's Indian: Four Pawns Attack", moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'f4'] },
  { eco: 'E80', name: "King's Indian: Sämisch", moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'f3'] },
  { eco: 'E92', name: "King's Indian: Petrosian / Classical", moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6'] },
  { eco: 'E97', name: "King's Indian: Mar del Plata", moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7'] },
];

export function detectOpening(sanHistory: string[]): { eco: string; name: string; bookPly: number } | null {
  let best: { eco: string; name: string; bookPly: number } | null = null;
  for (const entry of OPENING_BOOK) {
    if (entry.moves.length > sanHistory.length) continue;
    let match = true;
    for (let i = 0; i < entry.moves.length; i++) {
      if (sanHistory[i] !== entry.moves[i]) {
        match = false;
        break;
      }
    }
    if (match && (!best || entry.moves.length >= best.bookPly)) {
      best = { eco: entry.eco, name: entry.name, bookPly: entry.moves.length };
    }
  }
  return best;
}

const MAX_BOOK_PLY = OPENING_BOOK.reduce((max, e) => Math.max(max, e.moves.length), 10);

export function isBookPly(sanHistory: string[], plyIndexZeroBased: number): boolean {
  const prefix = sanHistory.slice(0, plyIndexZeroBased + 1);
  if (prefix.length > MAX_BOOK_PLY) return false;
  for (const entry of OPENING_BOOK) {
    if (entry.moves.length < prefix.length) continue;
    let match = true;
    for (let i = 0; i < prefix.length; i++) {
      if (entry.moves[i] !== prefix[i]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}
