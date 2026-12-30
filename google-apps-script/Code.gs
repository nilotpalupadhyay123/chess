/**
 * New Year Chess Arena 2027 — Google Sheets Live Roster Sync (Apps Script)
 * Matches the exact headers in "New Year Chess Arena (Jan 1-5) - Registration (Responses)".
 * PRIVACY: Intentionally EXCLUDES Column J ("UPI ID or Phone Number for Payouts").
 */
function doGet() {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    var data = sheet.getDataRange().getValues();
    if (!data || data.length < 2) {
      return jsonOut({ ok: true, count: 0, players: [], updatedAt: new Date().toISOString() });
    }

    var headers = data[0].map(function (h) {
      return String(h || '').trim().toLowerCase();
    });

    function findIdx(candidates) {
      for (var c = 0; c < candidates.length; c++) {
        var exact = headers.indexOf(candidates[c]);
        if (exact !== -1) return exact;
      }
      for (var c2 = 0; c2 < candidates.length; c2++) {
        for (var i = 0; i < headers.length; i++) {
          if (headers[i].indexOf(candidates[c2]) !== -1) return i;
        }
      }
      return -1;
    }

    var iTs      = findIdx(['timestamp', 'submitted']);
    var iEmail   = findIdx(['email address', 'email id', 'email']);
    var iName    = findIdx(['full name', 'player name', 'name']);
    var iClass   = findIdx(['class / section', 'class', 'section', 'grade']);
    var iElo     = findIdx(['your chess elo rating', 'elo rating', 'elo', 'rating']);
    var iProfile = findIdx(['chess.com or lichess profile link (or username)', 'lichess', 'chess.com', 'profile']);
    var iPaidQ   = findIdx(['are you willing to pay the 50 inr entry fee via upi?', 'willing to pay', 'entry tier', 'entry fee', 'tier']);
    var iRef     = findIdx(['upi / payment ref (optional — for paid entry)', 'upi / payment ref', 'payment ref', 'utr', 'transaction']);

    // Deduplicate by email (latest response wins)
    var byEmail = {};
    for (var r = 1; r < data.length; r++) {
      var row = data[r];
      var email = iEmail >= 0 ? String(row[iEmail] || '').trim().toLowerCase() : '';
      var name  = iName >= 0 ? String(row[iName] || '').trim() : '';
      if (!email || email.indexOf('@') === -1 || !name) continue;

      var rawTier = iPaidQ >= 0 ? String(row[iPaidQ] || '').trim().toLowerCase() : '';
      // Strictly exclude UPI ID / phone number column — read only the Yes/No entry tier choice!
      var isPaid =
        rawTier.indexOf('yes,') === 0 ||
        rawTier === 'yes' ||
        rawTier.indexOf('paid') !== -1 ||
        (rawTier.indexOf('50') !== -1 && rawTier.indexOf('free') === -1 && rawTier.indexOf('no') === -1);

      var rawElo = iElo >= 0 ? parseInt(String(row[iElo] || '').replace(/[^\d]/g, ''), 10) : 1000;
      var elo = !isNaN(rawElo) && rawElo >= 100 ? Math.min(3500, rawElo) : 1000;

      byEmail[email] = {
        email: email,
        name: name,
        className: iClass >= 0 ? String(row[iClass] || 'Open').trim() : 'Open',
        elo: elo,
        profile: iProfile >= 0 ? String(row[iProfile] || '').trim() : '',
        entryTier: isPaid ? 'PAID' : 'FREE',
        paymentRef: iRef >= 0 ? String(row[iRef] || '').trim() : '',
        timestamp: iTs >= 0 && row[iTs] ? new Date(row[iTs]).toISOString() : '',
      };
    }

    var players = Object.keys(byEmail).map(function (k) { return byEmail[k]; });
    return jsonOut({
      ok: true,
      count: players.length,
      players: players,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return jsonOut({
      ok: false,
      error: err && err.message ? err.message : String(err),
      players: [],
    });
  }
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
