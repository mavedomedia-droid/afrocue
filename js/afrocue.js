/* ============================================================
   afrocue.js — shared script for all AfroCue pages
   ============================================================ */

// 👇 Set your Google Apps Script URL once here
var AFROCUE_SCRIPT_URL = '/**
 * VybeChek.gs  (website project)
 *
 * The VybeChek backend, living inside the AfroCue website project so it
 * answers on the same /exec URL as everything else. Entries go to their
 * OWN spreadsheet, the AfroCue VybeChek sheet, linked once with connectVybeChek(). Nothing here
 * touches the website sheet.
 *
 * Every name starts with vc or VC so nothing can collide with Code.gs,
 * PartiesApi.gs, AfroCueMail.gs or EditionsSetup.gs. This file has no
 * doGet, doPost or onOpen on purpose: a second one of any of those
 * silently replaces the site's own and breaks every form.
 *
 * ── SET UP ────────────────────────────────────────────────────────
 *  1. Paste this file into the website Apps Script project.
 *  2. Add the two routing lines to Code.gs (shown at the bottom of
 *     this file) and save.
 *  3. Run connectVybeChek('<link to your VybeChek sheet>') once, with
 *     the link or id of the sheet that already exists. Authorise when
 *     asked. It checks the sheet, adds any column the page needs that
 *     is missing, and stores the id in Script Properties as
 *     VYBECHEK_SHEET_ID. Nothing in the sheet is overwritten.
 *  4. Deploy > Manage deployments > edit > New version.
 *  5. Run vcCheck() and read the log.
 *
 * Photos use the IMGBB_KEY Script Property the site already has.
 * Add another party later: addVybeChekParty('Party Name').
 * createVybeChekSheet() builds a brand new sheet. Only for starting over.
 * ──────────────────────────────────────────────────────────────── */

var VC = {
  DEFAULT_SHEET_ID: '1IepR40v2RXu-bVn-onJzyv79VDh4MLrnaqoFFKZdQeY',
  PROP_SHEET: 'VYBECHEK_SHEET_ID',
  REG_PARTIES: '_Parties',
  REG_EDITIONS: '_Editions',
  ENTRY_ROW: 9,           // header row of the entries; the settings boxes sit above it, data starts below
  SLOTS: 8,               // DJ and sponsor slots per party
  PHOTO_MAX_CHARS: 1800000,   // base64 length, about 1.3 MB of image
  CACHE_SEC: 120,
  ENTRY_COLS: [
    'timestamp', 'entry_id', 'edition_date', 'edition_name', 'first_name',
    'email', 'phone', 'instagram', 'entry_route', 'crew', 'ride', 'spot', 'photo_url',
    'draw_state', 'prize_won', 'notified', 'source', 'draw_time', 'entry_mail', 'card_url', 'card_urls', 'mirror',
    'answers', 'vybe_score', 'dj_picks', 'card_style', 'shared_on'
  ],
  /* Every entry from every party, one row each. */
  REG_ALL: '_All entries',
  ALL_COLS: [
    'timestamp', 'party_id', 'party_name', 'edition_date', 'edition_name', 'first_name', 'email', 'instagram',
    'entry_route', 'crew', 'ride', 'spot', 'draw_state', 'prize_won', 'card_url', 'entry_id'
  ],
  /* TEST MODE. The page now works on any day (see the party states below),
     so you rarely need this. While it is true the page is forced into its
     live state, emails are tagged [TEST], and the page shows a TEST MODE
     tag. Leave it false. vcCheck() says out loud whenever it is on. */
  TEST_OPEN: false,
  WINNER_ALERT: ['info@afrocue.xyz', 'afrocueonline@gmail.com'],   // who is told, in full, who won
  CLOSE_BEFORE_MIN: 10,   // entries close this many minutes before the draw time
  TZ: 'Africa/Lagos'
};

/* Set to true only inside vcTest, so a test can run on a non-party day.
   A public request never sets it. */
var VC_SKIP_WINDOW_ = false;
/* True only while vcTestColumns runs: its test entry stays off the Users tab and _All entries. */
var VC_TEST_ENTRY_ = false;

/* ═══ THE SHEET ═══════════════════════════════════════════════════ */

function vcSs_() {
  var id = PropertiesService.getScriptProperties().getProperty(VC.PROP_SHEET) || VC.DEFAULT_SHEET_ID;
  if (!id) throw new Error('VybeChek has no sheet yet. Run connectVybeChek() first.');
  return SpreadsheetApp.openById(id);
}

function vcPartyTemplate_() {
  return {
    party_id: 'south-social', party_name: 'South Social', organizer: 'The Chibyverse',
    organizer_handle: '@thechibyverse', logo_url: '', status: 'live',
    edition_name: 'Black Friday Special', edition_date: '2026-11-27', start_time: '8PM',
    venue: 'Shiro Lagos', address: 'Landmark Village, Water Corporation Road, Oniru, Lagos',
    flyer_url: '', draw_time: '1AM', claim_note: '',
    prizes: [['cocktails', 'cocktail', '5', '']],
    djs: ['Tohbahd', 'Shawn', 'Titanium', 'Salt', 'Hayzee', 'Naffy'],
    sponsor_names: ['Pepsi', 'Smirnoff Ice', 'Chowdeck', 'Munch It'], sponsor_logos: []
  };
}

/* ═══ THE PARTY TAB LAYOUT ════════════════════════════════════════
   Four boxes side by side in rows 1 to 8, the entry header in row 9,
   entries from row 10. A setting is a key cell with its value in the
   cell to its right, so the boxes can sit anywhere above row 9.

     A:B  PARTY     party_id, party_name, organizer, organizer_handle,
                    status, logo_url, party_photo
     C:D  TONIGHT   edition_name, edition_date, start_time, draw_time,
                    venue, address, flyer_url
     E:I  PRIZES    prize_1 to prize_3 across: the prize as it reads in a
                    sentence (cocktails), one of them (cocktail), how
                    many (5), given by (optional). Then claim_note.
     J:R  LINEUP    djs, sponsor_names, sponsor_logos, 8 across; then
                    vybe_items (the sliders, 8 across) and organizer_x */
/* The sliders on "Check your vybe", when a tab has no vybe_items row of its own.
   Each one reads  Name | word at 1 | word at 10. */
var VC_VYBE_DEFAULT = [
  'Drink bar | Water \uD83D\uDCA7 | Drunk \uD83E\uDD74',
  'Outfit | Threw it on | Head turner',
  'Social battery | Drained \uD83D\uDE34 | Talkative \uD83D\uDDE3\uFE0F',
  'The music | Missing | Hitting',
  'Dance floor | Standing | Sweating'
];
var VC_BOX_ = [
  { title: 'PARTY', col: 1, w: 2, rows: [
    ['party_id', 'lowercase, no spaces. the page link is afrocue.xyz/vybechek/<party_id>'],
    ['party_name', ''], ['organizer', ''], ['organizer_handle', 'their Instagram handle'],
    ['status', 'live / upcoming / archived. archived stops new entries'],
    ['logo_url', 'direct link to a WIDE wordmark (PNG). it sits top right on the card'],
    ['party_photo', 'a photo from the party (direct link, portrait). it fills the phone on the page'] ] },
  { title: 'THE NIGHT', col: 3, w: 2, rows: [
    ['edition_name', ''], ['edition_date', 'YYYY-MM-DD'],
    ['start_time', 'when entries start counting for the draw, eg 8PM'],
    ['draw_time', 'the morning after, eg 1AM. entries close 10 minutes before'],
    ['venue', ''], ['address', ''], ['flyer_url', 'direct image link (i.ibb.co/...), 4:5 portrait'] ] },
  { title: 'STATUS AND DRAW', col: 5, w: 5 },
  { title: 'DJS, SPONSORS, STAMPS', col: 10, w: 9 }
];

/* ═══ PRIZES AND HOW TO CLAIM ═════════════════════════════════════
   The full prize list lives in its own box, columns S to X, so a night
   can have up to six prizes and each one can carry its own claiming
   instruction:

     S         T                         U            V         W            X
     prize_1   power banks               power bank   5         (optional)   Collect at the AfroCue desk before 3AM
     prize_2   electric fans             electric fan 10                     ...
     prize_3   tickets to South Social   ticket ...   2

   The first names picked win prize_1, the next win prize_2, and so on.
   A winner's email names their prize and shows THAT prize's claiming
   line. A prize with no line of its own uses claim_note (E7).
   The three rows that used to sit in the PRIZES box (E3 to E5) are still
   read on a tab that has not been fixed yet. */
var VC_PRIZE_COL = 19, VC_PRIZE_ROWS = 6;

function vcPrizeBox_(sh, prizes) {
  var c = VC_PRIZE_COL, H = VC.ENTRY_ROW - 1;
  if (sh.getMaxColumns() < c + 5) sh.insertColumnsAfter(sh.getMaxColumns(), c + 5 - sh.getMaxColumns());
  var pad = function (a) { a = (a || []).slice(0, 5); while (a.length < 5) a.push(''); return a.map(function (x) { return x == null ? '' : String(x); }); };
  sh.getRange(1, c, H, 6).setNumberFormat('@').setVerticalAlignment('middle').setWrap(false);
  sh.getRange(1, c).setValue('PRIZES AND HOW TO CLAIM');
  sh.getRange(1, c, 1, 6).setBackground('#111111').setFontColor('#dedc00').setFontWeight('bold');
  sh.getRange(1, c, H, 6).setBorder(true, true, true, true, null, null, '#111111', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  sh.getRange(2, c + 1, 1, 5).setValues([['prize, as it reads in a sentence', 'one winner gets (leave blank)', 'how many', 'given by (optional)', 'how the winner claims it']])
    .setFontColor('#9a9a9a').setFontSize(9);
  for (var p = 0; p < VC_PRIZE_ROWS; p++) {
    sh.getRange(3 + p, c).setValue('prize_' + (p + 1)).setFontWeight('bold').setFontColor('#555555').setBackground('#f3f3ee')
      .setNote(p ? 'leave blank for no prize' : 'eg  power banks | power bank | 5 |  | Collect at the AfroCue desk before 3AM');
    sh.getRange(3 + p, c + 1, 1, 5).setValues([pad((prizes || [])[p])]);
  }
  /* The old three rows now point here, so there is one place to type prizes. */
  var old = sh.getRange(3, 5, 3, 5);
  old.clearContent().clearNote().setBackground(null).setFontWeight('normal');
  sh.getRange(1, 5).setNote('The prizes are in column S: PRIZES AND HOW TO CLAIM');
}

/* ═══ THE STATUS BOX ══════════════════════════════════════════════
   The box at E used to hold three prize rows. The prizes now live in
   column S, so E3 to E5 carry the night's status instead:

     E3  night_status   written by the script: Setting up, Ready, Live,
                        Entries closed, Drawn, Closed, with the numbers
     E4  do_next        written by the script: the one thing to do next
     E5  end_time       you type it: when the party closes, eg 6AM
     J8  stamps         you type it: the ten stamp names, first to last,
                        separated by commas. Blank uses AfroCue's ten.

   Adds what is missing and renames three labels. Never moves or deletes
   a value you typed. */
var VC_STAMPS_DEFAULT = 'OPENER, EARLYGANZA, WARMER UP, PUNCTUALITY PREFECT, PRIME TIMER, PEAK VULTURE, DRAW DODGER, ENCORE CHASER, NIGHT SHIFT, LIGHTS ON';
function vcFixStatusBox_(sh, g, notes) {
  var key = function (r, c, k, note) { sh.getRange(r, c).setValue(k).setFontWeight('bold').setFontColor('#555555').setBackground('#f3f3ee').setNote(note); };
  var cur = function (r, c) { return String(sh.getRange(r, c).getValue() || '').trim(); };
  if (cur(1, 3) === 'TONIGHT') { sh.getRange(1, 3).setValue('THE NIGHT'); notes.push('TONIGHT renamed THE NIGHT'); }
  if (cur(1, 5) === 'PRIZES') { sh.getRange(1, 5).setValue('STATUS AND DRAW'); notes.push('PRIZES box renamed STATUS AND DRAW'); }
  if (cur(1, 10) === 'LINEUP AND SPONSORS') { sh.getRange(1, 10).setValue('DJS, SPONSORS, STAMPS'); notes.push('LINEUP AND SPONSORS renamed DJS, SPONSORS, STAMPS'); }
  if (cur(2, VC_PRIZE_COL + 2) === 'one of them') sh.getRange(2, VC_PRIZE_COL + 2).setValue('one winner gets (leave blank)');
  /* The old prize headings over F2:I2 no longer head anything. */
  if (cur(2, 6) === 'prize, as it reads in a sentence') sh.getRange(2, 6, 1, 4).clearContent();
  var rows = [[3, 'night_status', 'Written by the script every five minutes. Do not type here.'],
              [4, 'do_next', 'Written by the script: the one thing to do next. Do not type here.'],
              [5, 'end_time', 'when the party closes, eg 6AM. The ten stamps divide the night from start_time to this. Blank = 4 hours after the draw.']];
  rows.forEach(function (x) {
    if (g[x[1]]) return;
    var c = cur(x[0], 5);
    if (c && c !== x[1] && c.indexOf('The prizes are in column S') !== 0) { notes.push('E' + x[0] + ' already holds "' + c + '", so ' + x[1] + ' was not added'); return; }
    key(x[0], 5, x[1], x[2]);
    try { sh.getRange(x[0], 6, 1, 4).breakApart().merge().setNumberFormat('@').setFontColor(x[1] === 'end_time' ? '#111111' : '#555555'); } catch (e) {}
    notes.push(x[1] + ' added (E' + x[0] + ')');
  });
  if (!g.stamps) {
    var j = cur(8, 10);
    if (!j) {
      key(8, 10, 'stamps', 'the ten stamp names, first to last, separated by commas, all in the one cell to the right. Blank uses AfroCue\'s ten.');
      try { sh.getRange(8, 11, 1, VC.SLOTS).breakApart().merge().setNumberFormat('@'); } catch (e) {}
      if (!cur(8, 11)) sh.getRange(8, 11).setValue(VC_STAMPS_DEFAULT);
      notes.push('stamps added (J8)');
    } else if (j !== 'stamps') notes.push('J8 already holds "' + j + '", so stamps was not added');
  }
}

function vcLayout_(sh, v, entryCols) {
  v = v || {};
  var H = VC.ENTRY_ROW - 1;
  var pad = function (a, n) { a = (a || []).slice(0, n); while (a.length < n) a.push(''); return a.map(function (x) { return x == null ? '' : String(x); }); };
  var key = function (r, c, k, note) {
    var cell = sh.getRange(r, c).setValue(k).setFontWeight('bold').setFontColor('#555555').setBackground('#f3f3ee');
    if (note) cell.setNote(note);
  };
  sh.getRange(1, 1, H, 18).setNumberFormat('@').setVerticalAlignment('middle').setWrap(false);

  VC_BOX_.forEach(function (b) {
    sh.getRange(1, b.col).setValue(b.title);
    sh.getRange(1, b.col, 1, b.w).setBackground('#111111').setFontColor('#dedc00').setFontWeight('bold');
    sh.getRange(1, b.col, H, b.w).setBorder(true, true, true, true, null, null, '#111111', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
    (b.rows || []).forEach(function (row, i) {
      key(2 + i, b.col, row[0], row[1]);
      sh.getRange(2 + i, b.col + 1).setValue(v[row[0]] == null ? '' : String(v[row[0]]));
    });
  });

  /* STATUS AND DRAW. The prizes themselves are in column S. */
  key(3, 5, 'night_status', 'Written by the script every five minutes. Do not type here.');
  key(4, 5, 'do_next', 'Written by the script: the one thing to do next. Do not type here.');
  key(5, 5, 'end_time', 'when the party closes, eg 6AM. The ten stamps divide the night from start_time to this. Blank = 4 hours after the draw.');
  sh.getRange(3, 6, 1, 4).merge(); sh.getRange(4, 6, 1, 4).merge();
  sh.getRange(5, 6, 1, 4).merge().setValue(v.end_time == null ? '' : String(v.end_time));
  key(6, 5, 'prizes_shown', 'yes = the prizes are listed on the page. no = the page only says Prizes to be won. Winners are still told what they won.');
  sh.getRange(6, 6).setValue(/^(no|n|hide|hidden|off|false)$/i.test(String(v.prizes_shown || '')) ? 'no' : 'yes');
  key(7, 5, 'claim_note', 'how winners claim, eg Show this email at the ticket stand');
  sh.getRange(7, 6, 1, 4).merge().setValue(v.claim_note == null ? '' : String(v.claim_note));
  key(8, 5, 'team_emails', 'extra addresses for the winners email, separated by commas. info@afrocue.xyz and afrocueonline@gmail.com always get it.');
  sh.getRange(8, 6, 1, 4).merge().setValue(v.team_emails == null ? '' : String(v.team_emails));
  vcPrizeBox_(sh, v.prizes);

  /* LINEUP AND SPONSORS */
  var nums = []; for (var n = 1; n <= VC.SLOTS; n++) nums.push(String(n));
  sh.getRange(2, 11, 1, VC.SLOTS).setValues([nums]).setFontColor('#9a9a9a').setFontSize(9).setHorizontalAlignment('center');
  key(3, 10, 'djs');
  key(4, 10, 'sponsor_names', 'shown as text when there is no logo');
  key(5, 10, 'sponsor_logos', 'paste the ImgBB DIRECT link (i.ibb.co/...), not the page link');
  sh.getRange(3, 11, 1, VC.SLOTS).setValues([pad(v.djs, VC.SLOTS)]);
  sh.getRange(4, 11, 1, VC.SLOTS).setValues([pad(v.sponsor_names, VC.SLOTS)]);
  sh.getRange(5, 11, 1, VC.SLOTS).setValues([pad(v.sponsor_logos, VC.SLOTS)]);
  key(6, 10, 'vybe_items', 'the sliders on "Check your vybe". one per cell, written  Name | word at 1 | word at 10');
  key(7, 10, 'organizer_x', 'their X (Twitter) handle, used in the X share caption. optional');
  var vyItems = (v.vybe_items || []).filter(String);
  sh.getRange(6, 11, 1, VC.SLOTS).setValues([pad(vyItems.length ? vyItems : VC_VYBE_DEFAULT, VC.SLOTS)]);
  sh.getRange(7, 11).setValue(v.organizer_x == null ? '' : String(v.organizer_x));
  key(8, 10, 'stamps', 'the ten stamp names, first to last, separated by commas, all in the one cell to the right. Blank uses AfroCue\'s ten.');
  sh.getRange(8, 11, 1, VC.SLOTS).merge().setValue(v.stamps ? String(v.stamps) : VC_STAMPS_DEFAULT);

  /* Entries */
  var cols = entryCols || VC.ENTRY_COLS;
  sh.getRange(VC.ENTRY_ROW, 1, 1, cols.length).setValues([cols]);
  vcStyleHeader_(sh, VC.ENTRY_ROW, cols.length);
  sh.setFrozenRows(VC.ENTRY_ROW);
  [120, 210, 110, 210, 80, 170, 110, 80, 120, 115].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  for (var c = 11; c <= 18; c++) sh.setColumnWidth(c, 100);
}

/* Reads every setting above the entry header, wherever its box sits: a
   cell holding a key, then its value(s) in the cells to its right. Works
   on this layout and on the old one-key-per-row layout alike. */
function vcGrid_(sh, upTo) {
  var rows = Math.max(Math.min(upTo, sh.getLastRow()), 1), cols = Math.max(sh.getLastColumn(), 2);
  var g = sh.getRange(1, 1, rows, cols).getValues(), out = {};
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var k = g[r][c];
      if (typeof k !== 'string' || !/^[a-z][a-z0-9_]*$/.test(k.trim())) continue;
      k = k.trim();
      var n = /^(djs|sponsor_names|sponsor_logos|vybe_items)$/.test(k) ? VC.SLOTS : (/^prize_\d$/.test(k) ? (c >= VC_PRIZE_COL - 1 ? 5 : 4) : 1);
      if (!out[k]) out[k] = g[r].slice(c + 1, c + 1 + n);
      c += n;
    }
  }
  return out;
}

/* Run once from the editor. Rebuilds every party tab in the layout
   above and keeps everything that matters:
     - a full copy of each tab is made first, named "<tab> (before rebuild)"
     - the settings are carried over, old names included (draw_prize,
       edition_time, edition_venue, home_venue and the rest)
     - every entry is kept, column by column, by header name. Old columns
       the page no longer uses stay, at the end of the header.
   Then it sets up the _All entries tab and fills it. Safe to run again. */
function vcRebuildPartyTabs() {
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), out = [];
  if (!reg || reg.getLastRow() < 2) throw new Error('No parties listed in _Parties.');
  reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var sh = ss.getSheetByName(String(t[0] || '').trim());
    if (sh) out.push(vcRebuildTab_(ss, sh));
  });
  out.push(vcSetupAllEntries());
  Logger.log(out.join('\n'));
  return out.join('\n');
}

function vcRebuildTab_(ss, sh) {
  var name = sh.getName();
  var backupName = name + ' (before rebuild)', k = 2;
  while (ss.getSheetByName(backupName)) backupName = name + ' (before rebuild ' + (k++) + ')';
  sh.copyTo(ss).setName(backupName);

  var lastRow = Math.max(sh.getLastRow(), 1), lastCol = Math.max(sh.getLastColumn(), 1);
  var all = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var hr = -1;
  for (var i = 0; i < all.length; i++) if (String(all[i][0]).trim() === 'timestamp') { hr = i; break; }

  var old = vcGrid_(sh, hr < 0 ? all.length : hr);
  var val = function (key) { return old[key] ? vcCell_(old[key][0], key) : ''; };
  var row = function (key) { return old[key] ? old[key].map(function (x) { return vcCell_(x, key); }) : []; };

  /* The prizes. New tabs have prize_1 to prize_3; older ones have
     reward_name and reward_count, or one draw_prize cell ("5 cocktails"). */
  var prizes = [];
  for (var pn = 1; pn <= VC_PRIZE_ROWS; pn++) { var pk = 'prize_' + pn; if (old[pk]) prizes.push(row(pk).slice(0, 5)); }
  if (!prizes.some(function (x) { return x[0] || x[1]; })) {
    var rn = val('reward_name'), rc = val('reward_count'), dp = val('draw_prize');
    if (!rn && dp) { var m = /^\s*(\d+)\s+(.+)$/.exec(dp); if (m) { rc = rc || m[1]; rn = m[2]; } else rn = dp; }
    prizes = rn ? [[rn, vcSingular_(rn), rc || '1', '']] : [];
  }
  var start = val('start_time') || val('edition_time');
  if (!start && val('rewards_window')) start = String(val('rewards_window')).split(/\s+(?:-|\u2013|to)\s+/i)[0];

  var v = {
    party_id: val('party_id'), party_name: val('party_name'), organizer: val('organizer'),
    party_photo: val('party_photo'),
    organizer_handle: val('organizer_handle'), logo_url: val('logo_url'), status: val('status'),
    edition_name: val('edition_name'), edition_date: val('edition_date'), start_time: start,
    venue: val('venue') || val('edition_venue') || val('home_venue'),
    address: val('address') || val('edition_address'),
    flyer_url: val('flyer_url'), draw_time: val('draw_time'), claim_note: val('claim_note'),
    end_time: val('end_time'), stamps: val('stamps'),
    accent: val('accent'), accent_from: val('accent_from'),
    vybe_items: row('vybe_items'), organizer_x: val('organizer_x'), prizes_shown: val('prizes_shown'), team_emails: val('team_emails'),
    prizes: prizes, djs: row('djs'), sponsor_names: row('sponsor_names'), sponsor_logos: row('sponsor_logos')
  };

  var headers = hr < 0 ? [] : all[hr].map(function (h) { return String(h || '').trim(); });
  var entries = hr < 0 ? [] : all.slice(hr + 1).filter(function (r) {
    return r.some(function (c) { return c !== '' && c !== null; });
  });
  var cols = VC.ENTRY_COLS.slice();
  headers.forEach(function (h) { if (h && cols.indexOf(h) === -1) cols.push(h); });
  var rows = entries.map(function (r) {
    return cols.map(function (c) { var x = headers.indexOf(c); return x < 0 ? '' : r[x]; });
  });

  sh.setFrozenRows(0);
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  sh.clear();
  sh.clearNotes();
  vcLayout_(sh, v, cols);
  if (rows.length) sh.getRange(VC.ENTRY_ROW + 1, 1, rows.length, cols.length).setValues(rows);
  vcRegister_(sh, name);
  CacheService.getScriptCache().remove('vc_cfg_' + (v.party_id || ''));
  return name + ': rebuilt, ' + rows.length + ' entries kept. The old tab is saved as "' + backupName + '".';
}

/** Links the script to a sheet that already exists. Link or id both work. */
function connectVybeChek(linkOrId) {
  var m = /[-\w]{25,}/.exec(String(linkOrId || VC.DEFAULT_SHEET_ID));
  if (!m) throw new Error('Give me the sheet link, eg connectVybeChek("https://docs.google.com/spreadsheets/d/.../edit").');
  var ss = SpreadsheetApp.openById(m[0]);
  if (!ss.getSheetByName(VC.REG_PARTIES)) {
    throw new Error('That sheet has no _Parties tab, so it does not look like the VybeChek sheet.');
  }
  PropertiesService.getScriptProperties().setProperty(VC.PROP_SHEET, m[0]);

  var reg = ss.getSheetByName(VC.REG_PARTIES);
  var last = reg.getLastRow(), added = 0;
  if (last > 1) {
    reg.getRange(2, 7, last - 1, 1).getValues().forEach(function (r) {
      var sh = ss.getSheetByName(String(r[0]));
      if (sh) added += vcEnsureCols_(sh);
    });
  }
  Logger.log('Connected to: ' + ss.getName() + '  ' + ss.getUrl());
  Logger.log(added ? 'Added ' + added + ' column(s) the page needs. Nothing else was changed.' : 'All the columns the page needs are already there.');
  Logger.log('Now deploy a New version and run vcCheck().');
  return ss.getUrl();
}

/** Only for starting over: builds a brand new VybeChek sheet. */
function createVybeChekSheet() {
  var props = PropertiesService.getScriptProperties();
  var ss = SpreadsheetApp.create('AfroCue VybeChek');
  props.setProperty(VC.PROP_SHEET, ss.getId());
  vcBuildRegistry_(ss);
  addVybeChekParty('South Social');
  var def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  Logger.log('Created a new VybeChek sheet: ' + ss.getUrl());
  return ss.getUrl();
}

/* The entry header row is read by NAME, never by position, so a sheet
   built by an earlier version keeps working. Any column the page needs
   that is not there yet is added at the end of the header row. */
function vcEnsureCols_(sh) {
  var width = Math.max(sh.getLastColumn(), 1);
  var have = sh.getRange(VC.ENTRY_ROW, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
  var next = have.length;
  while (next > 0 && !have[next - 1]) next--;
  var added = 0;
  VC.ENTRY_COLS.forEach(function (name) {
    if (have.indexOf(name) === -1) {
      sh.getRange(VC.ENTRY_ROW, next + 1).setValue(name)
        .setFontWeight('bold').setBackground('#1d1d1d').setFontColor('#ffffff');
      have[next] = name; next++; added++;
    }
  });
  return added;
}

function vcHeaders_(sh) {
  vcEnsureCols_(sh);
  var width = sh.getLastColumn();
  return sh.getRange(VC.ENTRY_ROW, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
}

function vcBuildRegistry_(ss) {
  var p = ss.getSheetByName(VC.REG_PARTIES);
  if (!p) {
    p = ss.insertSheet(VC.REG_PARTIES);
    p.getRange(1, 1, 1, 7).setValues([['party_id', 'party_name', 'organizer', 'handle', 'city', 'status', 'tab_name']]);
    vcStyleHeader_(p, 1, 7);
    p.setFrozenRows(1);
  }
  var e = ss.getSheetByName(VC.REG_EDITIONS);
  if (!e) {
    e = ss.insertSheet(VC.REG_EDITIONS);
    e.getRange(1, 1, 1, 8).setValues([['party_id', 'edition_name', 'date', 'time', 'venue', 'address', 'flyer_url', 'status']]);
    vcStyleHeader_(e, 1, 8);
    e.setFrozenRows(1);
  }
}

function vcStyleHeader_(sh, row, n) {
  sh.getRange(row, 1, 1, n)
    .setFontWeight('bold').setBackground('#1d1d1d').setFontColor('#ffffff')
    .setVerticalAlignment('middle');
  sh.setRowHeight(row, 26);
}

/** Creates a party tab, fully laid out, and registers it. */
function addVybeChekParty(name) {
  /* Run from the editor with no name: there is nothing to add. Use the
     VybeChek menu in the sheet, or vcAddAmapianoDistrict. */
  name = String(name || '').trim();
  if (!name) throw new Error('No party name. In the sheet use VybeChek > Add a party, or run vcAddAmapianoDistrict for Amapiano District.');
  var ss = vcSs_();
  if (ss.getSheetByName(name)) throw new Error('A tab called "' + name + '" already exists.');
  vcBuildRegistry_(ss);
  var sh = ss.insertSheet(name);
  var v = (name === 'South Social') ? vcPartyTemplate_()
    : { party_id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), party_name: name, status: 'upcoming' };
  vcLayout_(sh, v, VC.ENTRY_COLS);
  vcRegister_(sh, name);
  return sh;
}

function vcRegister_(sh, tabName) {
  var ss = vcSs_();
  var cfg = vcReadParty_(sh);
  var reg = ss.getSheetByName(VC.REG_PARTIES);
  var last = reg.getLastRow();
  var ids = last > 1 ? reg.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  var vals = [[cfg.party_id || tabName.toLowerCase().replace(/\s+/g, '-'),
    cfg.party_name || tabName, cfg.organizer || '', cfg.organizer_handle || '',
    cfg.city || '', cfg.status || 'upcoming', tabName]];
  var at = ids.indexOf(cfg.party_id);
  if (at === -1) reg.getRange(last + 1, 1, 1, 7).setValues(vals);
  else reg.getRange(at + 2, 1, 1, 7).setValues(vals);
}

/* ═══ READING A PARTY ═════════════════════════════════════════════ */

function vcTz_() {
  try { return vcSs_().getSpreadsheetTimeZone() || 'Africa/Lagos'; } catch (e) { return 'Africa/Lagos'; }
}

/* A time typed into a cell ("1:00 AM") comes back as a Date in 1899. It
   is read in the sheet's own timezone, or it can come out minutes off. */
function vcCell_(v, key) {
  if (v instanceof Date) {
    if (/_time$/.test(key)) {
      return Utilities.formatDate(v, vcTz_(), 'h:mma').replace(':00', '').toUpperCase();
    }
    return Utilities.formatDate(v, vcTz_(), 'yyyy-MM-dd');
  }
  return String(v == null ? '' : v).trim();
}

function vcReadParty_(sh) {
  var g = vcGrid_(sh, VC.ENTRY_ROW - 1);
  var cfg = {}, prizes = [];
  var list = function (k) { return (g[k] || []).map(function (x) { return String(x == null ? '' : x).trim(); }); };
  var djs = list('djs').filter(String), spNames = list('sponsor_names'), spLogos = list('sponsor_logos');
  Object.keys(g).forEach(function (k) {
    if (/^(djs|sponsor_names|sponsor_logos|vybe_items)$/.test(k)) return;
    if (/^prize_\d$/.test(k)) { var x = g[k]; prizes.push({ name: vcCell_(x[0], k), unit: vcCell_(x[1], k), count: vcCell_(x[2], k), by: vcCell_(x[3], k), claim: vcCell_(x[4], k) }); return; }
    cfg[k] = vcCell_(g[k][0], k);
  });

  var sponsors = [];
  for (var s = 0; s < VC.SLOTS; s++) {
    var nm = spNames[s] || '', lg = spLogos[s] || '';
    if (nm || lg) sponsors.push({ name: nm, logo: lg });
  }
  cfg.djs = djs;
  cfg.vybe_items = list('vybe_items').filter(String);
  cfg.sponsors = sponsors;
  cfg.prizes = prizes;
  /* The new layout's names, read into the names the rest of the code uses. */
  if (cfg.start_time && !cfg.edition_time) cfg.edition_time = cfg.start_time;
  if (cfg.venue && !cfg.edition_venue) cfg.edition_venue = cfg.venue;
  if (cfg.address && !cfg.edition_address) cfg.edition_address = cfg.address;
  if (!cfg.edition_venue && cfg.home_venue) cfg.edition_venue = cfg.home_venue;
  vcReward_(cfg);
  vcApplyCampaign_(cfg);
  return cfg;
}

/* ═══ THE CAMPAIGN ════════════════════════════════════════════════
   A brand that runs across many parties at once, eg BetWinner in
   December 2026. It lives on one tab, _Campaign, in the VybeChek sheet:
   a key in column A, its value in column B. Run vcSetupCampaign() once
   to make the tab. When it is on, the party is on its list and the night
   falls inside its dates, the brand shows on the party page, on the
   postcard, in the welcome email, and in the 1AM result email. Off,
   nothing anywhere changes. */
var VC_CAMPAIGN_TAB = '_Campaign';
var VC_CAMPAIGN_KEYS_ = [
  ['on', 'no', 'yes switches the campaign on everywhere. no switches it off'],
  ['partner_name', 'BetWinner', 'the brand, as it reads'],
  ['partner_logo_url', '', 'direct link to a WIDE logo, light on a transparent background (PNG). it sits beside the AfroCue logo on the postcard and on the page'],
  ['page_line', 'Win with BetWinner', 'the campaign line on the party page'],
  ['offer', '', 'the sign-up offer in the result email, eg Get a 100% bonus on your first deposit'],
  ['code', '', 'the sign-up code, shown in the result email'],
  ['signup_url', '', 'where the result email sends people who did not win'],
  ['giveaway_line', 'You are also in the AfroCue December giveaway, with tickets to raves.', 'the line in the result email'],
  ['adult_note', '18+. Play responsibly.', 'shown under every line that carries the brand'],
  ['start_date', '2026-12-01', 'first night of the campaign, YYYY-MM-DD'],
  ['end_date', '2026-12-31', 'last night of the campaign, YYYY-MM-DD'],
  ['party_ids', 'all', 'all, or the party_ids in the campaign, comma separated. leave a party with its own betting sponsor out']
];

/** Makes the _Campaign tab. Safe to run again: a key already there keeps its value. */
function vcSetupCampaign() {
  var ss = vcSs_(), sh = ss.getSheetByName(VC_CAMPAIGN_TAB);
  if (!sh) sh = ss.insertSheet(VC_CAMPAIGN_TAB);
  var have = {};
  if (sh.getLastRow()) sh.getRange(1, 1, sh.getLastRow(), 1).getValues().forEach(function (r) { if (r[0]) have[String(r[0]).trim()] = 1; });
  var add = VC_CAMPAIGN_KEYS_.filter(function (k) { return !have[k[0]]; });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 3).setValues(add);
  sh.getRange(1, 1, sh.getLastRow(), 1).setFontWeight('bold');
  sh.getRange(1, 3, sh.getLastRow(), 1).setFontColor('#888888').setFontStyle('italic');
  sh.getRange(1, 2, sh.getLastRow(), 1).setNumberFormat('@');
  sh.setColumnWidth(1, 150); sh.setColumnWidth(2, 360); sh.setColumnWidth(3, 520);
  CacheService.getScriptCache().remove('vc_campaign');
  return '_Campaign: ' + add.length + ' settings added.';
}

/** The _Campaign tab as { key: value }, cached for a couple of minutes. */
function vcCampaign_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('vc_campaign');
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  var c = {};
  try {
    var sh = vcSs_().getSheetByName(VC_CAMPAIGN_TAB);
    if (sh && sh.getLastRow()) sh.getRange(1, 1, sh.getLastRow(), 2).getValues().forEach(function (r) {
      var k = String(r[0] || '').trim();
      if (k) c[k] = vcCell_(r[1], k);
    });
  } catch (e) { console.error('VybeChek campaign read:', e); }
  try { cache.put('vc_campaign', JSON.stringify(c), VC.CACHE_SEC); } catch (e) {}
  return c;
}

/** The campaign, when it covers this party on this night. Otherwise null. */
function vcCampaignFor_(cfg) {
  var c = vcCampaign_();
  if (!/^(yes|y|on|true)$/i.test(String(c.on || '').trim()) || !c.partner_name) return null;
  var d = String((cfg && cfg.edition_date) || '');
  if (d && c.start_date && d < String(c.start_date)) return null;
  if (d && c.end_date && d > String(c.end_date)) return null;
  var ids = String(c.party_ids || 'all').toLowerCase().split(/[\s,]+/).filter(String);
  if (ids.length && ids.indexOf('all') < 0 && ids.indexOf(String((cfg && cfg.party_id) || '').toLowerCase()) < 0) return null;
  return c;
}

/* What the page and the postcard need, and nothing more: the offer and
   the code stay in the email. Prizes with no "given by" of their own are
   given by the campaign brand, so the winner reads "a cocktail from BetWinner". */
function vcApplyCampaign_(cfg) {
  var c = vcCampaignFor_(cfg);
  if (!c) { cfg.campaign = null; return cfg; }
  cfg.campaign = {
    partner_name: c.partner_name,
    partner_logo_url: c.partner_logo_url || '',
    page_line: c.page_line || ('Win with ' + c.partner_name),
    adult_note: c.adult_note || ''
  };
  (cfg.prizes || []).forEach(function (p) { if (!p.by) p.by = c.partner_name; });
  return cfg;
}

/* The block everyone who did not win sees in the 1AM email. */
function vcCampaignBox_(c) {
  var offer = String(c.offer || '').trim(), code = String(c.code || '').trim(), url = String(c.signup_url || '').trim();
  if (offer) offer = offer.charAt(0).toLowerCase() + offer.slice(1).replace(/\.$/, '');
  var inner =
    '<p style="margin:0 0 6px;font-size:10px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:' + AC.FAINT + ';">' + acEsc(c.partner_name) + '</p>' +
    '<p style="margin:0;font-size:17px;font-weight:700;line-height:1.35;color:' + AC.INK + ';">Sorry you didn’t win, but you can still be a winner.</p>' +
    '<p style="margin:8px 0 0;font-size:14px;line-height:1.6;color:' + AC.INK + ';">Sign up with ' + acEsc(c.partner_name) + (offer ? ' and ' + acEsc(offer) : '') + '.</p>' +
    (code ? '<p style="margin:12px 0 0;"><span style="display:inline-block;border:1px dashed ' + AC.INK + ';border-radius:8px;padding:7px 14px;font-size:17px;font-weight:700;letter-spacing:0.14em;color:' + AC.INK + ';">' + acEsc(code) + '</span></p>' : '') +
    (c.adult_note ? '<p style="margin:12px 0 0;font-size:12px;color:' + AC.MUTE + ';">' + acEsc(c.adult_note) + '</p>' : '');
  return acRow(acT() + ' style="background:' + AC.SOFT + ';border:1px solid ' + AC.EDGE + ';border-radius:10px;"><tr>' +
    '<td style="padding:16px 18px;font-family:' + AC.SANS + ';">' + inner + '</td></tr></table>', AC_SPACE.BLOCK) +
    (url ? acButton('Sign up on ' + c.partner_name, url) : '');
}

/* The AfroCue December giveaway: everyone who did a VybeChek at a
   campaign party during the campaign, once each by email. Picks at
   random and sends the team the full list of winners. Nobody is emailed
   from here. drawDecemberGiveaway(5) picks five. */
function drawDecemberGiveaway(howMany) {
  var c = vcCampaign_(), n = parseInt(howMany, 10) || 5;
  var sh = vcSs_().getSheetByName(VC.REG_ALL);
  if (!sh || sh.getLastRow() < 2) throw new Error('No entries in ' + VC.REG_ALL + ' yet.');
  var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var col = function (k) { return hdr.indexOf(k); };
  var ids = String(c.party_ids || 'all').toLowerCase().split(/[\s,]+/).filter(String);
  var seen = {}, pool = [];
  sh.getRange(2, 1, sh.getLastRow() - 1, hdr.length).getValues().forEach(function (r) {
    var ed = r[col('edition_date')];
    if (ed instanceof Date) ed = Utilities.formatDate(ed, VC.TZ, 'yyyy-MM-dd');
    ed = String(ed || '');
    if (c.start_date && ed < String(c.start_date)) return;
    if (c.end_date && ed > String(c.end_date)) return;
    var pid = String(r[col('party_id')] || '').toLowerCase();
    if (ids.length && ids.indexOf('all') < 0 && ids.indexOf(pid) < 0) return;
    var email = String(r[col('email')] || '').trim().toLowerCase();
    if (!email || seen[email]) return;
    seen[email] = 1;
    pool.push({ name: r[col('first_name')], email: email, instagram: r[col('instagram')], party: r[col('party_name')], date: ed });
  });
  for (var i = pool.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
  var picked = pool.slice(0, n);
  var body = picked.map(function (p, k) {
    return (k + 1) + '. ' + p.name + ', ' + p.email + (p.instagram ? ', ' + p.instagram : '') + ' (' + p.party + ', ' + p.date + ')';
  }).join('\n');
  MailApp.sendEmail(VC.WINNER_ALERT.join(','), 'AfroCue December giveaway: ' + picked.length + ' winners from ' + pool.length,
    'Picked at random from ' + pool.length + ' people who did a VybeChek during the campaign.\n\n' + body);
  Logger.log(body);
  return picked;
}

/* The reward, worked out once from the sheet so every screen and email
   says the same thing. reward_name "cocktails" and reward_count 5 read
   "5 cocktails" everywhere. An older sheet that only has draw_prize
   ("5 cocktails") still works. */
function vcSingular_(w) {
  w = String(w || '');
  if (/ies$/i.test(w)) return w.replace(/ies$/i, 'y');
  if (/(ch|sh|ss|x)es$/i.test(w)) return w.replace(/es$/i, '');
  if (/[^s]s$/i.test(w)) return w.replace(/s$/i, '');
  return w;
}

/* "a cocktail", "an espresso martini" */
function vcA_(unit) { unit = String(unit || '').trim(); return (/^[aeiou]/i.test(unit) ? 'an ' : 'a ') + unit; }

/* One prize as it reads: "5 cocktails", or "a bottle of Hennessy" when there is one. */
function vcPrizeLine_(p) { return p.count === 1 ? vcA_(p.unit) : p.count + ' ' + p.name; }

/* What is written in a winner's prize_won cell for this prize. */
function vcPrizeWonText_(p) { return vcA_(p.unit) + (p.by ? ' from ' + p.by : ''); }
/* The prize a prize_won cell came from, or null. */
function vcPrizeOf_(cfg, prizeWon) {
  var t = String(prizeWon || '').trim().toLowerCase(), hit = null;
  if (t) (cfg.prizes || []).forEach(function (p) { if (!hit && vcPrizeWonText_(p).toLowerCase() === t) hit = p; });
  return hit;
}
/* How THIS prize is claimed: its own line, else claim_note, else the plain default. */
function vcClaimFor_(cfg, prizeWon) {
  var p = vcPrizeOf_(cfg, prizeWon);
  return (p && p.claim) || cfg.claim_note || 'Keep this email. It is your proof.';
}
/* Winners grouped under their prize, in the order of the prize rows.
   line(w) turns one winner into a line of HTML. Winners whose prize is
   not in the list (the rows were edited after the draw) come last. */
function vcByPrize_(cfg, winners, line, head) {
  var left = winners.slice(), out = '';
  (cfg.prizes || []).forEach(function (p) {
    var mine = left.filter(function (w) { return String(w.prize || '').trim().toLowerCase() === vcPrizeWonText_(p).toLowerCase(); });
    if (!mine.length) return;
    left = left.filter(function (w) { return mine.indexOf(w) === -1; });
    var label = (p.count === 1 ? '1 ' + p.unit : p.count + ' ' + p.name).replace(/\.+$/, '') + (p.by ? ', from ' + p.by : '');
    out += head(label.charAt(0).toUpperCase() + label.slice(1), mine.length, p) + mine.map(line).join('');
  });
  if (left.length) out += head(out ? 'Other winners' : 'Winners', left.length, null) + left.map(line).join('');
  return out;
}

/* "a and b", "a, b and c" */
function vcJoin_(a) { return a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }

/* ═══ PRIZES: SHOWN OR KEPT BACK ═════════════════════════════════
   One cell in the PRIZES box decides it. Key  prizes_shown  in E6, and
   beside it in F6:
       yes (or blank)   the prizes are listed on the page and in the
                        welcome email, as before
       no               the page and the welcome email say only
                        "Various prizes to be won". Nothing about what they are
                        or how many leaves the script.
   Either way the prize rows stay filled in: the draw still gives them
   out, and each WINNER'S email still names exactly what they won. */
var VC_PRIZES_HIDDEN_LINE = 'Various prizes to be won';
function vcPrizesHidden_(cfg) {
  return /^(no|n|hide|hidden|off|false)$/i.test(String((cfg && cfg.prizes_shown) || '').trim());
}
/* The prize line a guest may read before the draw. */
function vcRewardShown_(cfg, list) {
  if (vcPrizesHidden_(cfg)) return VC_PRIZES_HIDDEN_LINE;
  return list && (cfg.prizes || []).length > 1 ? cfg.reward_list : cfg.reward_line;
}

function vcReward_(cfg) {
  /* The PRIZES rows, when the tab has them. */
  var ps = (cfg.prizes || []).map(function (p) {
    var o = { name: String(p.name || '').trim(), unit: String(p.unit || '').trim(),
              count: parseInt(p.count, 10) || 0, by: String(p.by || '').trim(), claim: String(p.claim || '').trim() };
    if (!o.unit) o.unit = vcSingular_(o.name);
    if (!o.name) o.name = o.unit;
    if (o.count < 1) o.count = 1;
    return o;
  }).filter(function (p) { return p.name; });
  if (ps.length) {
    var total = ps.reduce(function (t, p) { return t + p.count; }, 0);
    cfg.prizes = ps;
    cfg.reward_count = total;
    cfg.reward_name = ps.length === 1 ? ps[0].name : 'prizes';
    cfg.reward_unit = ps.length === 1 ? ps[0].unit : 'prize';
    cfg.reward_list = vcJoin_(ps.map(function (x) { return vcPrizeLine_(x).replace(/\.+$/, ''); }));
    cfg.reward_line = ps.length === 1 ? vcPrizeLine_(ps[0]) : total + ' prizes';
    return cfg;
  }
  var name = String(cfg.reward_name || ''), n = parseInt(cfg.reward_count, 10);
  if ((!name || !n) && cfg.draw_prize) {
    var m = /^\s*(\d+)\s+(.+)$/.exec(String(cfg.draw_prize));
    if (m) { n = n || parseInt(m[1], 10); name = name || m[2]; }
    else if (!name) name = String(cfg.draw_prize);
  }
  if (!n || n < 1) n = 1;
  cfg.reward_count = n;
  cfg.reward_name = name || 'gifts';
  cfg.reward_unit = cfg.reward_unit || vcSingular_(cfg.reward_name);
  cfg.reward_line = n + ' ' + (n === 1 ? cfg.reward_unit : cfg.reward_name);
  cfg.prizes = [{ name: cfg.reward_name, unit: cfg.reward_unit, count: n, by: '' }];
  cfg.reward_list = cfg.reward_line;
  return cfg;
}

var VC_NUMWORDS_ = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function vcNum_(n) { var w = VC_NUMWORDS_[n]; return w ? w.charAt(0).toUpperCase() + w.slice(1) : String(n); }

function vcTab_(partyId) {
  var ss = vcSs_();
  var reg = ss.getSheetByName(VC.REG_PARTIES);
  if (!reg || reg.getLastRow() < 2) return null;
  var rows = reg.getRange(2, 1, reg.getLastRow() - 1, 7).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === String(partyId).trim()) return ss.getSheetByName(rows[i][6]);
  }
  return null;
}

function vcJson_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ═══ THE PARTY STATES ═══════════════════════════════════════════
   The form is always open and always saves the email. What changes is
   the screen and the email, by the clock (Lagos time):

     before   until rewards_window opens  "not live yet", countdown
     live     rewards_window start to 10 minutes before draw_time
     closing  those 10 minutes: entries closed, the draw runs
     drawn    draw_time to rewards_window end: winners are shown
     over     after the window, or status archived

   Only entries made in "live" are in the draw. Everyone else gets a
   kind email that says why. */

function vcAt_(dateStr, h, m, addDays) {
  var p = String(dateStr).split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + (addDays || 0), h - 1, m || 0));  // Lagos is UTC+1, no DST
}

function vcParseHour_(t) {
  var m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(String(t || ''));
  if (!m) return null;
  var h = +m[1], mi = +(m[2] || 0), ap = (m[3] || '').toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return { h: h, m: mi };
}

function vcLabel_(d, withDay) {
  return Utilities.formatDate(d, VC.TZ, withDay ? 'EEEE d MMMM, h:mma' : 'h:mma').replace(':00', '');
}

function vcWindow_(cfg) {
  var ed = String(cfg.edition_date || '');
  var none = { state: 'before', note: '', start: null, close: null, draw: null, end: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ed)) { none.note = 'No party date is set.'; return none; }
  var parts = String(cfg.rewards_window || '').split(/\s+(?:-|\u2013|to)\s+/i);
  var s = vcParseHour_(parts[0]) || vcParseHour_(cfg.edition_time);
  var e = parts.length > 1 ? vcParseHour_(parts[1]) : vcParseHour_(cfg.end_time);
  var d = vcParseHour_(cfg.draw_time);
  if (!s) { none.note = 'No start time is set (rewards_window).'; return none; }
  var smin = s.h * 60 + s.m;
  var nextDay = function (t) { return t.h * 60 + t.m <= smin ? 1 : 0; };
  var start = vcAt_(ed, s.h, s.m, 0);
  var draw = d ? vcAt_(ed, d.h, d.m, nextDay(d)) : null;
  var end = e ? vcAt_(ed, e.h, e.m, nextDay(e)) : (draw ? new Date(draw.getTime() + 4 * 3600000) : vcAt_(ed, 5, 0, 1));
  if (!draw) draw = end;
  var close = new Date(draw.getTime() - VC.CLOSE_BEFORE_MIN * 60000);
  var now = new Date(), state;
  if (String(cfg.status || '').toLowerCase() === 'archived') state = 'over';
  else if (now < start) state = 'before';
  else if (now < close) state = 'live';
  else if (now < draw) state = 'closing';
  else if (now < end) state = 'drawn';
  else state = 'over';
  if (VC.TEST_OPEN) state = 'live';
  return { state: state, note: '', start: start, close: close, draw: draw, end: end,
    start_label: vcLabel_(start, true), start_time: vcLabel_(start), close_label: vcLabel_(close), draw_label: vcLabel_(draw), end_label: vcLabel_(end) };
}

/* Winners as the public may see them: part-hidden. */
function vcWinnersMasked_(sh) {
  var headers = vcHeaders_(sh), cfg = vcReadParty_(sh), out = [];
  var last = sh.getLastRow();
  if (last <= VC.ENTRY_ROW) return out;
  var rows = sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues();
  var cEd = headers.indexOf('edition_date');
  rows.forEach(function (r) {
    var ed = r[cEd]; if (ed instanceof Date) ed = Utilities.formatDate(ed, VC.TZ, 'yyyy-MM-dd');
    if (String(ed) !== String(cfg.edition_date) || String(r[headers.indexOf('draw_state')]) !== 'won') return;
    var em = vcHalfEmail_(r[headers.indexOf('email')]);
    out.push(vcHalf_(r[headers.indexOf('first_name')]) + (em ? '  /  ' + em : ''));
  });
  return out;
}

/* ═══ GET: the page asks for its party ════════════════════════════ */

function vcHandleConfig(e) {
  var id = String((e && e.parameter && e.parameter.party) || '').trim();
  if (!id) return vcJson_({ ok: false, error: 'No party given.' });
  try {
    var cache = CacheService.getScriptCache();
    var key = 'vc_cfg_' + id;
    var hit = cache.get(key), cfg;
    if (hit) cfg = JSON.parse(hit);
    else {
      var sh = vcTab_(id);
      if (!sh) return vcJson_({ ok: false, error: 'No party with id "' + id + '"' });
      cfg = vcReadParty_(sh);
      cfg.ok = true;
      try { cache.put(key, JSON.stringify(cfg), VC.CACHE_SEC); } catch (c) {}
    }
    /* Worked out on every request, never cached: it depends on the clock. */
    var w = vcWindow_(cfg);
    cfg.test_mode = !!VC.TEST_OPEN;
    cfg.state = w.state;
    cfg.state_note = w.note || '';
    cfg.start_ms = w.start ? w.start.getTime() : 0;
    cfg.close_ms = w.close ? w.close.getTime() : 0;
    cfg.draw_ms = w.draw ? w.draw.getTime() : 0;
    cfg.end_ms = w.end ? w.end.getTime() : 0;
    cfg.now_ms = Date.now();          // the script's clock, so a phone with a wrong clock still gets the right stamp
    cfg.badges = cfg.stamps || '';
    delete cfg.stamps; delete cfg.night_status; delete cfg.do_next;
    cfg.start_label = w.start_label || ''; cfg.start_time = w.start_time || '';
    cfg.close_label = w.close_label || ''; cfg.draw_label = w.draw_label || '';
    /* Prizes kept back: the page is told there are prizes and nothing else.
       This runs after the cache is written, so the cached copy the draw and
       the emails read from still has every prize. */
    cfg.prizes_hidden = vcPrizesHidden_(cfg);
    if (cfg.prizes_hidden) {
      cfg.prizes = []; cfg.reward_list = ''; cfg.reward_line = VC_PRIZES_HIDDEN_LINE;
      cfg.reward_name = ''; cfg.reward_unit = ''; cfg.reward_count = 0;
    }
    delete cfg.prizes_shown;
    /* Never for the page: who the team is, and how prizes are claimed. */
    delete cfg.team_emails; delete cfg.claim_note;
    (cfg.prizes || []).forEach(function (p) { delete p.claim; });
    cfg.winners = [];
    if (w.state === 'drawn' || w.state === 'over') {
      var tab = vcTab_(id);
      if (tab) cfg.winners = vcWinnersMasked_(tab);
    }
    return vcJson_(cfg);
  } catch (err) {
    return vcJson_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ═══ POST: an entry, or the photo that goes with one ═════════════ */

/* A cell that starts with = + - or @ is read as a formula. Anyone can
   type anything into a public form, so each of those gets a leading
   apostrophe and the text stays text. */
function vcSafe_(v, max) {
  var s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 120);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function vcHandlePost(data) {
  try {
    var source = String(data.source || '').trim().toLowerCase();
    if (source === 'vybechek_photo') return vcHandlePhoto(data);
    return vcHandleEntry(data);
  } catch (err) {
    console.error('VybeChek post:', err);
    return vcJson_({ ok: false, error: String(err && err.message || err) });
  }
}

var vcLastMirrorRow_ = 0;
var VC_MIRROR_TAB = 'VybeChek';
var VC_MIRROR_COLS = ['timestamp', 'party_id', 'party_name', 'edition_date', 'first_name',
                      'email', 'instagram', 'entry_id', 'entry_route', 'crew', 'ride', 'spot', 'news_optin',
                      'photo_url', 'card_url', 'card_urls', 'source',
                      'answers', 'vybe_score', 'dj_picks', 'card_style', 'shared_on'];

/* Run this once from the editor to create the VybeChek tab in the AfroCue
   website sheet. Safe to run again: it never touches existing rows, it only
   adds any missing headers and tidies the look. */
function vcSetupTab() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sh = ss.getSheetByName(VC_MIRROR_TAB) || ss.insertSheet(VC_MIRROR_TAB);
  var have = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); }) : [];
  while (have.length && !have[have.length - 1]) have.pop();
  var added = [];
  VC_MIRROR_COLS.forEach(function (c) {
    if (have.indexOf(c) === -1) { have.push(c); sh.getRange(1, have.length).setValue(c); added.push(c); }
  });
  sh.getRange(1, 1, 1, have.length).setFontWeight('bold').setBackground('#1d1d1d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  console.log('VybeChek tab is ready in the website sheet (' + ss.getName() + '). Added: ' + (added.join(', ') || 'nothing, it was complete'));
  return 'ok';
}

/** RUN THIS ONCE after pasting this version (pick vcFixTabs in the editor, press Run).
 *  For every party tab in the VybeChek sheet (South Social, Amapiano District and any
 *  other), and for the VybeChek tab in the website sheet:
 *    - adds the new entry columns at the end of the header row:
 *      answers, vybe_score, dj_picks, card_style, shared_on
 *    - adds two settings to the LINEUP AND SPONSORS box: vybe_items (row 6, the sliders,
 *      filled with the five defaults) and organizer_x (row 7, the party's X handle)
 *  It never moves or deletes anything, a setting that already has a value keeps it,
 *  and it is safe to run again. Read the log after: it says what it did on each tab. */
function vcFixTabs() {
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), log = [];
  try { vcSetupTab(); log.push('Website sheet, VybeChek tab: ready'); }
  catch (e) { log.push('Website sheet, VybeChek tab: FAILED, ' + (e && e.message || e)); }
  if (!reg || reg.getLastRow() < 2) { log.push('No party tabs found in ' + VC.REG_PARTIES); Logger.log(log.join('\n')); return log; }
  reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var sh = ss.getSheetByName(String(t[0])); if (!sh) return;
    var notes = [vcEnsureCols_(sh) + ' columns added'];
    var g = vcGrid_(sh, VC.ENTRY_ROW - 1);
    var put = function (r, k, note) {
      var cell = sh.getRange(r, 10), cur = String(cell.getValue() || '').trim();
      if (cur === k) return true;
      if (cur) { notes.push('J' + r + ' already holds "' + cur + '", so ' + k + ' was not added'); return false; }
      cell.setValue(k).setFontWeight('bold').setFontColor('#555555').setBackground('#f3f3ee').setNote(note);
      return true;
    };
    if (!g.vybe_items && put(6, 'vybe_items', 'the sliders on "Check your vybe". one per cell, written  Name | word at 1 | word at 10')) {
      var rng = sh.getRange(6, 11, 1, VC.SLOTS);
      if (!rng.getValues()[0].some(function (x) { return String(x).trim(); })) {
        var row = VC_VYBE_DEFAULT.slice(0, VC.SLOTS); while (row.length < VC.SLOTS) row.push('');
        rng.setNumberFormat('@').setValues([row]);
      }
      notes.push('vybe_items added');
    }
    if (!g.organizer_x && put(7, 'organizer_x', 'their X (Twitter) handle, used in the X share caption. optional')) notes.push('organizer_x added');
    /* The full prize list, with a claiming line per prize, in its own box (S to X). */
    if (String(sh.getRange(1, VC_PRIZE_COL).getValue() || '').trim() !== 'PRIZES AND HOW TO CLAIM') {
      var had = [];
      for (var pn = 1; pn <= VC_PRIZE_ROWS; pn++) if (g['prize_' + pn]) had.push(g['prize_' + pn].map(function (x) { return x == null ? '' : String(x).trim(); }));
      vcPrizeBox_(sh, had);
      notes.push('prizes moved to column S (' + had.filter(function (x) { return x[0] || x[1]; }).length + ' carried over), with a claiming line per prize');
    }
    /* PRIZES box, E8: extra people who get the team's winners email for this party. */
    if (!g.team_emails) {
      var tk = sh.getRange(8, 5), tcur = String(tk.getValue() || '').trim();
      if (!tcur) {
        tk.setValue('team_emails').setFontWeight('bold').setFontColor('#555555').setBackground('#f3f3ee')
          .setNote('extra addresses for the winners email, separated by commas. info@afrocue.xyz and afrocueonline@gmail.com always get it.');
        notes.push('team_emails added (E8)');
      } else notes.push('E8 already holds "' + tcur + '", so team_emails was not added');
    }
    /* PRIZES box, E6: are the prizes listed on the page, or kept back. */
    if (!g.prizes_shown) {
      var pk = sh.getRange(6, 5), pcur = String(pk.getValue() || '').trim();
      if (!pcur) {
        pk.setValue('prizes_shown').setFontWeight('bold').setFontColor('#555555').setBackground('#f3f3ee')
          .setNote('yes = the prizes are listed on the page. no = the page only says Prizes to be won. Winners are still told what they won.');
        if (!String(sh.getRange(6, 6).getValue() || '').trim()) sh.getRange(6, 6).setNumberFormat('@').setValue('yes');
        notes.push('prizes_shown added (E6), set to yes');
      } else notes.push('E6 already holds "' + pcur + '", so prizes_shown was not added');
    }
    try { vcFixStatusBox_(sh, vcGrid_(sh, VC.ENTRY_ROW - 1), notes); } catch (sb) { notes.push('status box: ' + (sb && sb.message || sb)); }
    try { var pid = g.party_id ? String(g.party_id[0] || '').trim() : ''; if (pid) CacheService.getScriptCache().remove('vc_cfg_' + pid); } catch (c) {}
    log.push(sh.getName() + ': ' + notes.join(', '));
  });
  Logger.log(log.join('\n'));
  return log;
}

/* One run to get every tab ready: the VybeChek tab in the website sheet,
   and every party tab in the VybeChek sheet. Adds missing columns at the
   end of the header row, never moves or deletes anything. */
function vcSetupColumns() {
  vcSetupTab();
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), out = [];
  if (reg && reg.getLastRow() > 1) {
    reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
      var sh = ss.getSheetByName(String(t[0])); if (!sh) return;
      out.push(sh.getName() + ': ' + vcEnsureCols_(sh) + ' columns added');
    });
  }
  Logger.log('Website VybeChek tab: ready. Party tabs: ' + (out.join('; ') || 'none found'));
  return out;
}

function vcMirror_(rec, cfg, d) {
  try {
    return vcMirrorWrite_({
      timestamp: rec.timestamp, party_id: String(d.party_id || ''), party_name: cfg.party_name || '',
      edition_date: rec.edition_date, first_name: rec.first_name, email: rec.email,
      instagram: rec.instagram, entry_id: rec.entry_id, entry_route: rec.entry_route,
      crew: rec.crew, ride: rec.ride, spot: rec.spot,
      answers: rec.answers, vybe_score: rec.vybe_score, dj_picks: rec.dj_picks,
      news_optin: String(d.news || '').toLowerCase() === 'yes' ? 'yes' : '', source: 'vybechek'
    });
  } catch (err) {
    console.error('VybeChek mirror:', err);
    vcMirrorErr_ = String(err && err.message || err).slice(0, 200);
    return 0;
  }
}
var vcMirrorErr_ = '';

function vcMirrorAlert_(cfg, msg) {
  var props = PropertiesService.getScriptProperties(), now = new Date().getTime();
  if (now - Number(props.getProperty('vc_mirror_alert') || 0) < 3600000) return;
  props.setProperty('vc_mirror_alert', String(now));
  try {
    vcSendMail_(VC.WINNER_ALERT, 'VybeChek: entries are not reaching the website sheet',
      acShell({ title: 'Entries are not reaching the website sheet', note: 'VybeChek\u2122', list: false,
        preheader: 'The copy to the VybeChek tab failed.', why: 'Internal alert for the AfroCue team.',
        blocks: [
          acPara('An entry for ' + acEsc(cfg.party_name || 'a party') + ' saved in the VybeChek sheet, but the copy to the VybeChek tab in the website sheet failed.'),
          acPara('Error: ' + acEsc(msg)),
          acPara('Fix it, then run vcMirrorBackfill to copy the missed entries.')
        ] }));
  } catch (e) { console.error('VybeChek mirror alert:', e); }
}

/* Writes one row into the website sheet's VybeChek tab by header name, so
   the column order of the tab does not matter. Throws on any problem. */
function vcMirrorWrite_(row) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);     // the AfroCue website sheet
  var sh = ss.getSheetByName(VC_MIRROR_TAB);
  if (!sh) {
    sh = ss.insertSheet(VC_MIRROR_TAB);
    sh.getRange(1, 1, 1, VC_MIRROR_COLS.length).setValues([VC_MIRROR_COLS])
      .setFontWeight('bold').setBackground('#1d1d1d').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(function (h) { return String(h).trim(); });
  /* Any column the tab is missing is added at the end. */
  VC_MIRROR_COLS.forEach(function (c) {
    if (head.indexOf(c) === -1 && head.some(String)) {
      sh.getRange(1, head.length + 1).setValue(c).setFontWeight('bold').setBackground('#1d1d1d').setFontColor('#ffffff');
      head.push(c);
    }
  });
  if (head.indexOf('entry_id') === -1) throw new Error('The VybeChek tab has no entry_id header in row 1.');
  sh.appendRow(head.map(function (h) { return row[h] === undefined ? '' : row[h]; }));
  return sh.getLastRow();
}

/* Run this once. It writes one test row to the website sheet's VybeChek
   tab and shows the exact error if it cannot. Delete the row after. */
function vcMirrorCheck() {
  try {
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    Logger.log('Website sheet: %s', ss.getName());
    var n = vcMirrorWrite_({ timestamp: new Date(), party_id: 'mirror-check', party_name: 'Mirror check',
      first_name: 'Check', email: 'check@example.com', entry_id: 'mirrorcheck', source: 'vybechek' });
    Logger.log('OK. Wrote row %s of the "%s" tab. Delete it.', n, VC_MIRROR_TAB);
  } catch (err) {
    Logger.log('FAILED: %s', err && err.message || err);
  }
}

/* Copies every entry that is in a party tab but not yet in the website
   sheet's VybeChek tab. Safe to run again: it skips entry ids already there. */
function vcMirrorBackfill() {
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), added = 0;
  if (!reg || reg.getLastRow() < 2) return 0;
  var web = SpreadsheetApp.openById(SPREADSHEET_ID), mt = web.getSheetByName(VC_MIRROR_TAB);
  var have = {};
  if (mt && mt.getLastRow() > 1) {
    var mh = mt.getRange(1, 1, 1, mt.getLastColumn()).getValues()[0].map(String), ic = mh.indexOf('entry_id');
    if (ic > -1) mt.getRange(2, ic + 1, mt.getLastRow() - 1, 1).getValues().forEach(function (r) { have[String(r[0])] = true; });
  }
  reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var sh = ss.getSheetByName(String(t[0])); if (!sh || sh.getLastRow() <= VC.ENTRY_ROW) return;
    var headers = vcHeaders_(sh), cfg = vcReadParty_(sh);
    sh.getRange(VC.ENTRY_ROW + 1, 1, sh.getLastRow() - VC.ENTRY_ROW, headers.length).getValues().forEach(function (r) {
      var rec = {}; headers.forEach(function (h, i) { rec[h] = r[i]; });
      if (!rec.entry_id || have[String(rec.entry_id)]) return;
      vcMirrorWrite_({ timestamp: rec.timestamp, party_id: String(t[0]), party_name: cfg.party_name || '',
        edition_date: rec.edition_date, first_name: rec.first_name, email: rec.email, instagram: rec.instagram,
        entry_id: rec.entry_id, entry_route: rec.entry_route, crew: rec.crew, ride: rec.ride, spot: rec.spot,
        photo_url: rec.photo_url, card_url: rec.card_url, card_urls: rec.card_urls, source: 'vybechek' });
      added++;
    });
  });
  Logger.log('%s entries copied to the website sheet.', added);
  return added;
}

/* A phone number as the guest typed it, trimmed to what a number can be.
   Fewer than 7 digits is not one, so it is left out. */
function vcPhone_(v) {
  var t = String(v == null ? '' : v).replace(/[^\d+\s()-]/g, '').trim().slice(0, 24);
  return (t.replace(/\D/g, '').length >= 7) ? "'" + t : '';
}

function vcHandleEntry(d) {
  /* A hidden field real people never see. Bots fill it. */
  if (String(d.website || '').trim()) return vcJson_({ ok: true });

  var sh = vcTab_(d.party_id || '');
  if (!sh) return vcJson_({ ok: false, error: 'unknown party' });

  var cfg = vcReadParty_(sh);
  var win = vcWindow_(cfg);
  /* The form is never refused for the hour. The state decides whether the
     entry is in the draw and which email it gets. */
  var stateNow = VC_SKIP_WINDOW_ ? 'live' : win.state;
  /* The draw box on the page is ticked for them. Someone who unticks it still
     gets the card and the welcome, and is left out of the pool. */
  var optOut = String(d.draw_optin || '').toLowerCase() === 'no';
  var drawState = stateNow === 'live' ? (optOut ? 'out' : 'in') : (stateNow === 'before' ? 'early' : (stateNow === 'over' ? 'over' : 'late'));

  var email = String(d.email || '').trim().toLowerCase().slice(0, 120);
  var name = vcSafe_(d.first_name, 40);
  if (!name) return vcJson_({ ok: false, error: 'We need a first name.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return vcJson_({ ok: false, error: 'That email does not look right.' });

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return vcJson_({ ok: false, error: 'busy, try again' });
  var newRow = 0, headers = [], id = '';
  try {
    headers = vcHeaders_(sh);
    var cEmail = headers.indexOf('email'), cEd = headers.indexOf('edition_date'), cId = headers.indexOf('entry_id');
    var edition = cfg.edition_date || '';

    /* One entry per email per edition. A second tap, a retry after a
       dropped connection, or someone entering twice for a better shot
       at the draw all land here and get the first entry's id back. */
    var last = sh.getLastRow();
    if (last > VC.ENTRY_ROW) {
      var rows = sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues();
      for (var i = 0; i < rows.length; i++) {
        var ed = rows[i][cEd];
        if (ed instanceof Date) ed = Utilities.formatDate(ed, 'Africa/Lagos', 'yyyy-MM-dd');
        if (String(rows[i][cEmail]).toLowerCase() === email && String(ed) === String(edition)) {
          return vcJson_({ ok: true, duplicate: true, entry_id: String(rows[i][cId]), state: stateNow });
        }
      }
    }

    id = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
    var rec = {
      timestamp: new Date(), entry_id: id, edition_date: edition, edition_name: cfg.edition_name || '',
      first_name: name, email: email,
      /* Optional. Kept as text so a leading zero survives, and anything that is
         not a plausible number is dropped rather than stored as noise. */
      phone: vcPhone_(d.phone),
      instagram: vcSafe_(String(d.instagram || '').replace(/^@+/, '').replace(/\s/g, ''), 40),
      entry_route: vcSafe_(d.entry_route, 40), crew: vcSafe_(d.crew, 40), ride: vcSafe_(d.ride, 40), spot: vcSafe_(d.spot, 40),
      /* Every quiz answer in one cell ("Drink bar: 8 | Outfit: 9"), so the questions can
         change without the sheet needing new columns. */
      answers: vcSafe_(d.answers, 400), vybe_score: vcSafe_(d.vybe_score, 6), dj_picks: vcSafe_(d.dj_picks, 120),
      card_style: '', shared_on: '',
      photo_url: '', draw_state: drawState, notified: '', source: 'vybechek',
      draw_time: cfg.draw_time || '', entry_mail: ''
    };
    /* Put the @ back, then guard it again. Prefixing the @ on its own undid
       vcSafe_'s work: a handle typed as "+1+1" came out as "@+1+1", and a
       cell opening with @ is one of the four a spreadsheet may read as a
       formula, which is the exact thing vcSafe_ exists to stop. Google
       Sheets ignores a leading apostrophe, so nothing looks different. */
    if (rec.instagram) rec.instagram = vcSafe_('@' + rec.instagram.replace(/^'/, ''), 41);
    sh.appendRow(headers.map(function (h) { return rec[h] === undefined ? '' : rec[h]; }));
    newRow = sh.getLastRow();
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }

  /* A flat copy in the website sheet's own VybeChek tab, so the emails
     live with the rest of the AfroCue data. Its own tab, never Users:
     these people agreed to a draw, not the newsletter. A failure here
     never fails the entry. */
  /* And one row on _All entries, every party in one list. */
  if (!VC_TEST_ENTRY_) { try { vcAllAppend_(rec, cfg); } catch (eAll) { console.error('VybeChek _All entries:', eAll); } }

  /* And on the website sheet's Users tab, with everyone else. */
  if (!VC_TEST_ENTRY_) { try { vcUsersAdd_(rec, cfg); } catch (eU) { console.error('VybeChek Users copy:', eU); } }

  vcMirrorErr_ = '';
  var mirrorRow = vcMirror_(rec, cfg, d);
  if (VC_SKIP_WINDOW_) vcLastMirrorRow_ = mirrorRow;
  /* Never silent: the result is written on the entry row itself, and a
     failure emails the team (at most once an hour). The entry still goes
     through either way. */
  try {
    var cM = headers.indexOf('mirror') + 1;
    if (cM && newRow) sh.getRange(newRow, cM).setValue(mirrorRow ? 'ok' : 'FAILED: ' + vcMirrorErr_);
    if (!mirrorRow) vcMirrorAlert_(cfg, vcMirrorErr_);
  } catch (e2) { console.error('VybeChek mirror note:', e2); }

  /* The welcome email waits for the card, which the page sends a moment
     later (vcHandleCard_). If the card never arrives, the pending sender
     sweeps it up, see vcSendPendingEntryMails. */
  return vcJson_({ ok: true, entry_id: id, state: stateNow });
}

function vcHandlePhoto(d) {
  if (String(d.kind || '') === 'card') return vcHandleCard_(d);
  if (String(d.kind || '') === 'share') return vcHandleShare_(d);
  var sh = vcTab_(d.party_id || '');
  if (!sh) return vcJson_({ ok: false, error: 'unknown party' });
  var entryId = String(d.entry_id || '').trim();
  var img = String(d.image || '');
  if (!/^[a-f0-9]{20}$/.test(entryId)) return vcJson_({ ok: false, error: 'bad entry' });
  if (!img || img.length > VC.PHOTO_MAX_CHARS) return vcJson_({ ok: false, error: 'photo too large' });

  var key = PropertiesService.getScriptProperties().getProperty('IMGBB_KEY');
  if (!key) return vcJson_({ ok: false, error: 'photo storage is not set up' });

  var headers = vcHeaders_(sh);
  var cId = headers.indexOf('entry_id') + 1, cPh = headers.indexOf('photo_url') + 1;
  var last = sh.getLastRow();
  if (last <= VC.ENTRY_ROW) return vcJson_({ ok: false, error: 'no such entry' });

  var ids = sh.getRange(VC.ENTRY_ROW + 1, cId, last - VC.ENTRY_ROW, 1).getValues();
  var row = 0;
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === entryId) { row = VC.ENTRY_ROW + 1 + i; break; }
  if (!row) return vcJson_({ ok: false, error: 'no such entry' });
  if (String(sh.getRange(row, cPh).getValue() || '')) return vcJson_({ ok: true, kept: true });

  /* The upload takes a few seconds, so it runs outside the lock. */
  var res = UrlFetchApp.fetch('https://api.imgbb.com/1/upload', {
    method: 'post', muteHttpExceptions: true,
    payload: { image: img.split(',').pop(), key: key, name: 'vybechek_' + entryId }
  });
  var out = JSON.parse(res.getContentText());
  if (!out.success) return vcJson_({ ok: false, error: (out.error && out.error.message) || 'upload failed' });

  var lock = LockService.getScriptLock();
  if (lock.tryLock(10000)) {
    try { sh.getRange(row, cPh).setValue(out.data.url); vcMirrorSet_(entryId, 'photo_url', out.data.url); } finally { try { lock.releaseLock(); } catch (x) {} }
  }
  return vcJson_({ ok: true });
}

/* ═══ THE CARD, KEPT IN DRIVE ═════════════════════════════════════
   Each finished card is saved in Drive under VybeChek / <party tab> / <the night's date>,
   shared by link so it shows inside an email, and the link is written
   to the entry (and its copy in the website sheet). Share a party's
   folder with that party and they see their own cards. The folder is
   made for you the first time. */

function vcDriveFolder_(tabName, edition) {
  var props = PropertiesService.getScriptProperties();
  var root = null, rid = props.getProperty('VYBECHEK_DRIVE_ROOT');
  if (rid) { try { root = DriveApp.getFolderById(rid); } catch (e) { root = null; } }
  if (!root) { root = DriveApp.createFolder('VybeChek'); props.setProperty('VYBECHEK_DRIVE_ROOT', root.getId()); }
  var it = root.getFoldersByName(tabName);
  var party = it.hasNext() ? it.next() : root.createFolder(tabName);
  if (!edition) return party;
  /* One folder per night, so the team can be sent a single link to every
     postcard made that night. Anyone with the link can view, like the cards. */
  var nights = party.getFoldersByName(String(edition));
  if (nights.hasNext()) return nights.next();
  var night = party.createFolder(String(edition));
  try { night.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  return night;
}

function vcFindRow_(sh, headers, entryId) {
  var cId = headers.indexOf('entry_id') + 1, last = sh.getLastRow();
  if (last <= VC.ENTRY_ROW) return 0;
  var ids = sh.getRange(VC.ENTRY_ROW + 1, cId, last - VC.ENTRY_ROW, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === entryId) return VC.ENTRY_ROW + 1 + i;
  return 0;
}

/* Sets one cell in the website sheet's VybeChek tab, found by entry id. */
function vcMirrorSet_(entryId, field, value) {
  try {
    var sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(VC_MIRROR_TAB);
    if (!sh || sh.getLastRow() < 2) return;
    var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
    var c = head.indexOf(field);
    if (c === -1) {
      c = head.length; sh.getRange(1, c + 1).setValue(field).setFontWeight('bold').setBackground('#1d1d1d').setFontColor('#ffffff');
    }
    var idCol = head.indexOf('entry_id') + 1;
    var ids = sh.getRange(2, idCol, sh.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === entryId) { sh.getRange(i + 2, c + 1).setValue(value); return; }
    }
  } catch (err) { console.error('VybeChek mirror set:', err); }
}

/* The welcome email for one entry row. Safe to call twice. */
function vcSendEntryMail_(sh, headers, row, cfg, cardUrl) {
  var cMail = headers.indexOf('entry_mail') + 1;
  if (String(sh.getRange(row, cMail).getValue()) === 'yes') return false;
  var r = sh.getRange(row, 1, 1, headers.length).getValues()[0];
  var email = String(r[headers.indexOf('email')] || '').trim(), name = String(r[headers.indexOf('first_name')] || '').trim();
  if (!email) return false;
  try {
    var st = String(r[headers.indexOf('draw_state')] || 'in');
    if (st === 'in' || st === 'won') {
      vcSendMail_(email, 'Welcome to ' + cfg.party_name + ', ' + (name || 'see you there'), vcEntryMailHtml_(cfg, name, cardUrl));
    } else {
      vcSendMail_(email, st === 'out' ? 'Your VybeChek card' + (name ? ', ' + name : '')
                       : st === 'early' ? 'Thanks for the VybeChek, ' + (name || 'see you soon')
                       : st === 'late' ? 'Thanks for coming to ' + cfg.party_name + (name ? ', ' + name : '')
                       : 'Thanks for the VybeChek' + (name ? ', ' + name : ''),
        vcOffMailHtml_(cfg, name, cardUrl, st));
    }
    sh.getRange(row, cMail).setValue('yes');
    return true;
  } catch (err) {
    console.error('VybeChek entry mail:', err);
    sh.getRange(row, cMail).setValue('failed');
    return false;
  }
}

/* The page says which share button was tapped and which card was showing.
   shared_on collects the apps ("instagram, x"); card_style is the last card. */
var VC_SHARE_APPS_ = ['instagram', 'x', 'whatsapp', 'more'];
var VC_CARD_STYLES_ = ['dark', 'ticket', 'print', 'yellow'];
function vcHandleShare_(d) {
  var sh = vcTab_(d.party_id || '');
  if (!sh) return vcJson_({ ok: false, error: 'unknown party' });
  var entryId = String(d.entry_id || '').trim();
  if (!/^[a-f0-9]{20}$/.test(entryId)) return vcJson_({ ok: false, error: 'bad entry' });
  var app = String(d.platform || '').toLowerCase(), style = String(d.card_style || '').toLowerCase();
  if (VC_SHARE_APPS_.indexOf(app) === -1) return vcJson_({ ok: false, error: 'bad platform' });
  var headers = vcHeaders_(sh), row = vcFindRow_(sh, headers, entryId);
  if (!row) return vcJson_({ ok: false, error: 'no such entry' });
  var cS = headers.indexOf('shared_on') + 1, cC = headers.indexOf('card_style') + 1;
  var lock = LockService.getScriptLock(), got = lock.tryLock(8000);
  try {
    if (cS) {
      var have = String(sh.getRange(row, cS).getValue() || '').split(',').map(function (x) { return x.trim(); }).filter(String);
      if (have.indexOf(app) === -1) have.push(app);
      sh.getRange(row, cS).setValue(have.join(', '));
      vcMirrorSet_(entryId, 'shared_on', have.join(', '));
    }
    if (cC && VC_CARD_STYLES_.indexOf(style) > -1) {
      sh.getRange(row, cC).setValue(style);
      vcMirrorSet_(entryId, 'card_style', style);
    }
  } finally {
    if (got) { try { lock.releaseLock(); } catch (x) {} }
  }
  return vcJson_({ ok: true });
}

function vcHandleCard_(d) {
  var sh = vcTab_(d.party_id || '');
  if (!sh) return vcJson_({ ok: false, error: 'unknown party' });
  var entryId = String(d.entry_id || '').trim(), img = String(d.image || '');
  if (!/^[a-f0-9]{20}$/.test(entryId)) return vcJson_({ ok: false, error: 'bad entry' });
  if (!img || img.length > VC.PHOTO_MAX_CHARS) return vcJson_({ ok: false, error: 'card too large' });
  var idx = Math.max(0, Math.min(4, parseInt(d.idx, 10) || 0));
  var total = Math.max(1, Math.min(5, parseInt(d.total, 10) || 1));

  var headers = vcHeaders_(sh), row = vcFindRow_(sh, headers, entryId);
  if (!row) return vcJson_({ ok: false, error: 'no such entry' });
  var cCard = headers.indexOf('card_url') + 1, cAll = headers.indexOf('card_urls') + 1, cfg = vcReadParty_(sh);

  /* All of an entry's cards live in one cell, pipe separated, by position.
     A card already stored for this position is kept, so a retry is safe. */
  var list = String(sh.getRange(row, cAll).getValue() || '').split('|');
  if (!list[0] && cCard) list = [String(sh.getRange(row, cCard).getValue() || '')];
  if (!list[idx]) {
    try {
      var rec = sh.getRange(row, 1, 1, headers.length).getValues()[0];
      var ed = String(cfg.edition_date || '') || 'edition';
      var blob = Utilities.newBlob(Utilities.base64Decode(img.split(',').pop()), 'image/jpeg',
        ed + '_' + String(rec[headers.indexOf('first_name')] || 'card').replace(/[^\w]+/g, '') + '_' + entryId.slice(0, 6) + '_' + (idx + 1) + '.jpg');
      var file = vcDriveFolder_(sh.getName(), /^\d{4}-\d{2}-\d{2}$/.test(ed) ? ed : '').createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      while (list.length < idx) list.push('');
      list[idx] = 'https://lh3.googleusercontent.com/d/' + file.getId();
      sh.getRange(row, cAll).setValue(list.join('|'));
      if (list[0]) { sh.getRange(row, cCard).setValue(list[0]); vcMirrorSet_(entryId, 'card_url', list[0]); vcAllSet_(entryId, 'card_url', list[0]); }
      vcMirrorSet_(entryId, 'card_urls', list.join('|'));
    } catch (err) {
      console.error('VybeChek card save:', err);   // most often: Drive permission not granted yet
    }
  }
  var have = list.filter(String).length;
  /* The email goes when every card is in. If one never arrives, the sweep
     sends it after three minutes with whatever did. */
  if (have >= total || (idx === total - 1)) vcSendEntryMail_(sh, headers, row, cfg, list.filter(String).join('|'));
  return vcJson_({ ok: true, card: have > 0, cards: have });
}

/* Sweeps up entries whose card never arrived (page closed early, signal
   dropped): sends the welcome without the picture. Run it by hand, or
   install the trigger once with vcInstallMailTrigger(). */
function vcSendPendingEntryMails() {
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), sent = 0;
  if (!reg || reg.getLastRow() < 2) return 0;
  var cutoff = new Date().getTime() - 3 * 60 * 1000;
  /* Normally a trickle: the welcome email goes out as the entry lands and
     this only sweeps the ones whose card was slow. But if the provider is
     refusing, the unsent pile grows and an uncapped sweep would throw the
     whole pile at it every five minutes, which is the burst the cap is
     there to stop. Same ceiling as the result emails. */
  var room = VC_SEND_PER_RUN;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) { Logger.log('A send run is already going. The welcome sweep stands down.'); return 0; }
  try {
  reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var sh = ss.getSheetByName(String(t[0])); if (!sh || sh.getLastRow() <= VC.ENTRY_ROW) return;
    var headers = vcHeaders_(sh), cfg = vcReadParty_(sh);
    var data = sh.getRange(VC.ENTRY_ROW + 1, 1, sh.getLastRow() - VC.ENTRY_ROW, headers.length).getValues();
    data.forEach(function (r, i) {
      if (String(r[headers.indexOf('entry_mail')]) === 'yes') return;
      var ts = r[headers.indexOf('timestamp')];
      if (!(ts instanceof Date) || ts.getTime() > cutoff) return;
      if (room <= 0 || vcRunLeft_() <= 0) return;
      room--;
      if (vcSendEntryMail_(sh, headers, VC.ENTRY_ROW + 1 + i, cfg, String(r[headers.indexOf('card_urls')] || r[headers.indexOf('card_url')] || ''))) sent++;
    });
  });
  Logger.log('%s pending welcome emails sent', sent);
  return sent;
  } finally { try { lock.releaseLock(); } catch (eL) {} }
}

/* The clock. Runs every 5 minutes once installed (vcInstallMailTrigger).
   For each live party: at entries-close time it runs the draw and mails
   the team; at the draw time it mails every entrant their result; and it
   sweeps up any welcome email whose card never arrived. Each step runs
   once only. */
function vcTick() {
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES);
  if (!reg || reg.getLastRow() < 2) return;
  vcRunMark_();
  var props = PropertiesService.getScriptProperties(), now = new Date();
  var rows = reg.getRange(2, 1, reg.getLastRow() - 1, 7).getValues();
  /* A party with five hundred people waiting can spend the whole tick on its
     own emails. Starting every tick at the top of the list would mean the
     party below it never gets reached at all, so the starting point moves on
     by one each tick and they take it in turns. */
  if (rows.length > 1) {
    var cur = (parseInt(props.getProperty('vc_tick_cursor'), 10) || 0) % rows.length;
    rows = rows.slice(cur).concat(rows.slice(0, cur));
    props.setProperty('vc_tick_cursor', String((cur + 1) % rows.length));
  }
  rows.forEach(function (t) {
    var tab = String(t[6]), sh = ss.getSheetByName(tab);
    if (!sh || String(t[5]).toLowerCase() === 'archived') return;
    try {
      var cfg = vcReadParty_(sh), w = vcWindow_(cfg);
      try { vcStatusWrite_(sh, cfg, w); } catch (serr) { console.error('vcTick status ' + tab + ':', serr); }
      if (!w.close || !cfg.edition_date) return;
      if (now.getTime() > w.end.getTime() + 12 * 3600000) return;   // an old edition, leave it alone
      var key = 'vc_drawn_' + (cfg.party_id || tab) + '_' + cfg.edition_date;
      if (now >= w.close && !props.getProperty(key)) {
        props.setProperty(key, now.toISOString());        // set first, so a slow run cannot draw twice
        drawVybeChek(tab);
      }
      /* Only the emails are rationed. The status write, the draw, the log
         and the report are cheap and have to happen at their minute. */
      if (now >= w.draw && props.getProperty(key)) {
        if (vcRunLeft_() > 0) notifyVybeChek(tab);
        else Logger.log('Out of time this tick. %s result emails go on the next one.', tab);
      }
      /* The morning after: the night's final numbers go on the log, once.
         Its own try, so a logging problem can never touch a draw or an email. */
      try {
        var lkey = 'vc_logged_' + (cfg.party_id || tab) + '_' + cfg.edition_date;
        if (now >= w.end && !props.getProperty(lkey)) { vcLogNight(tab, 'final'); props.setProperty(lkey, now.toISOString()); }
      } catch (lerr) { console.error('vcTick night log ' + tab + ':', lerr); }
      /* An hour after the night closed, the team's report. Its own try and its
         own key, so it can never hold up a draw, an email or the log. */
      try {
        var rkey = 'vc_report_' + (cfg.party_id || tab) + '_' + cfg.edition_date;
        if (now.getTime() >= w.end.getTime() + VC_REPORT_AFTER_MIN * 60000 && !props.getProperty(rkey)) {
          /* On a big night the result emails are still draining at this
             hour. Hold the report until they are done, so its numbers are
             final rather than a snapshot of a queue, but never hold it past
             the grace window: a late report beats no report. */
          var pending = vcNightCounts_(sh, cfg).unsent;
          var late = now.getTime() > w.end.getTime() + (VC_REPORT_AFTER_MIN + VC_REPORT_WAIT_MIN) * 60000;
          if (pending > 0 && !late) {
            Logger.log('Report for %s held: %s result emails still queued.', tab, pending);
          } else {
            props.setProperty(rkey, now.toISOString());
            vcSendNightReport(sh);
          }
        }
      } catch (rerr) { console.error('vcTick report ' + tab + ':', rerr); }
    } catch (err) { console.error('vcTick ' + tab + ':', err); }
  });
  vcSendPendingEntryMails();
}

/* ═══ THE NIGHT'S STATUS ══════════════════════════════════════════
   One answer to "where is this night": before it, during it, after it.

     Setting up      something the night needs is missing. do_next names it.
     Ready           nothing is missing. It opens on its own at start_time.
     Live            entries are counting. Do not edit the boxes.
     Entries closed  the last ten minutes before the draw.
     Drawn           winners picked and emailed. Results are on _Results.
     Closed          the night is over. Once it is on the log (_Editions)
                     the tab is free for the next date.

   vcTick writes it to E3 and E4 of every party tab every five minutes,
   and the admin page shows the same thing.

     vcCheckReady()   run from the editor: writes every tab's status now
                      and logs the full list of what is missing. */
function vcNightCounts_(sh, cfg) {
  var t = { entries: 0, in_draw: 0, cards: 0, shared: 0, won: 0, test: 0, unsent: 0 };
  var last = sh.getLastRow(); if (last <= VC.ENTRY_ROW) return t;
  var headers = vcHeaders_(sh), col = {}; headers.forEach(function (h, i) { if (h) col[h] = i; });
  var get = function (r, n) { var v = col[n] === undefined ? '' : r[col[n]]; return v == null ? '' : v; };
  sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues().forEach(function (r) {
    var ed = get(r, 'edition_date'); if (ed instanceof Date) ed = Utilities.formatDate(ed, VC.TZ, 'yyyy-MM-dd');
    if (String(ed) !== String(cfg.edition_date) || !String(get(r, 'entry_id')).trim()) return;
    var st = String(get(r, 'draw_state')).toLowerCase();
    if (st === 'test' || VC_TEST_MAIL_.test(String(get(r, 'email')).trim())) { t.test++; return; }
    t.entries++;
    if (st === 'in' || st === 'won') t.in_draw++;
    if (st === 'won') t.won++;
    /* Still owed a result email. Before the draw that is everybody, so it
       only means anything once the draw has run. */
    var nf = String(get(r, 'notified')).toLowerCase();
    if ((st === 'in' || st === 'won') && nf !== 'yes' && nf !== 'failed') t.unsent++;
    if (String(get(r, 'card_url')).trim()) t.cards++;
    if (String(get(r, 'shared_on')).trim()) t.shared++;
  });
  return t;
}

function vcNightStatus_(sh, cfg, w) {
  cfg = cfg || vcReadParty_(sh); w = w || vcWindow_(cfg);
  var c = vcNightCounts_(sh, cfg), fixes = [], notes = [];
  var has = function (k) { return String(cfg[k] == null ? '' : cfg[k]).trim(); };
  if (!has('party_id')) fixes.push('No party_id (PARTY box).');
  if (!has('party_name')) fixes.push('No party_name (PARTY box).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(has('edition_date'))) fixes.push('No party date. Type edition_date as YYYY-MM-DD.');
  else if (w.note) fixes.push(w.note);
  if (!vcParseHour_(cfg.draw_time)) fixes.push('No draw time. Type draw_time, eg 2AM.');
  if (!/^https?:\/\//i.test(has('flyer_url'))) fixes.push('No flyer. Paste the direct image link in flyer_url.');
  var prizes = (cfg.prizes || []).filter(function (p) { return p && String(p.name || '').trim(); });
  if (!prizes.length) fixes.push('No prize is set. Type them in column S.');
  prizes.forEach(function (p) {
    if (!(parseInt(p.count, 10) > 0)) fixes.push('The prize "' + p.name + '" has no number (how many).');
    if (!String(p.claim || '').trim() && !has('claim_note')) fixes.push('The prize "' + p.name + '" has no claiming line, and claim_note is empty.');
  });
  if (c.test) fixes.push(c.test + ' test ' + (c.test === 1 ? 'entry is' : 'entries are') + ' still on this night. Run vcTestColumnsRemove.');
  if (VC.TEST_OPEN) fixes.push('TEST_OPEN is on in the script. Set it to false and deploy.');
  try {
    if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'vcTick'; }))
      fixes.push('The five-minute timer is not installed, so nothing would draw or email. Run vcInstallMailTrigger.');
  } catch (e) {}
  if (!vcParseHour_(cfg.end_time) && String(cfg.rewards_window || '').split(/\s+(?:-|–|to)\s+/i).length < 2) notes.push('No closing time (end_time). Using 4 hours after the draw.');
  if (!(cfg.djs || []).length) notes.push('No lineup, so the DJ question is skipped.');
  if (!has('organizer_handle')) notes.push('No organizer_handle, so the share line tags only @afro.cue');
  if (!has('logo_url')) notes.push('No logo_url.');

  var key = (cfg.party_id || sh.getName()) + '_' + cfg.edition_date, props = PropertiesService.getScriptProperties();
  var logged = !!props.getProperty('vc_logged_' + key), s = w.state, phase, next;
  var n = function (x, one, many) { return x + ' ' + (x === 1 ? one : many); };
  var nums = n(c.entries, 'entry', 'entries') + ', ' + c.in_draw + ' in the draw, ' + n(c.cards, 'postcard', 'postcards') + ', ' + c.shared + ' shared';
  if (s === 'over') {
    phase = 'Closed';
    next = logged ? 'This night is on the log. Type the next date when you are ready.' : 'Run vcLogNights before you change anything on this tab.';
  } else if (s === 'drawn') {
    phase = 'Drawn'; next = n(c.won, 'winner', 'winners') + ' picked. See the _Results tab and tick collected as prizes go out.';
  } else if (s === 'closing') {
    phase = 'Entries closed'; next = 'Nothing to do. The draw runs on its own at ' + (cfg.draw_time || '') + '.';
  } else if (s === 'live') {
    phase = 'Live'; next = fixes.length ? 'FIX NOW: ' + fixes[0] : 'Nothing to do. Leave the boxes as they are until the draw at ' + (cfg.draw_time || '') + '.';
  } else if (fixes.length) {
    phase = 'Setting up'; next = fixes[0] + (fixes.length > 1 ? ' And ' + (fixes.length - 1) + ' more.' : '');
  } else {
    phase = 'Ready'; next = 'Nothing to do. It opens on its own' + (w.start_label ? ', ' + w.start_label : '') + '.';
  }
  var text = phase + ((s === 'live' || s === 'closing' || s === 'drawn' || (s === 'over' && c.entries)) ? '. ' + nums : '');
  return { phase: phase, state: s, text: text, next: next, fixes: fixes, notes: notes, counts: c, logged: logged,
           opens: w.start ? w.start.toISOString() : '', draws: w.draw ? w.draw.toISOString() : '', ends: w.end ? w.end.toISOString() : '' };
}

/* Writes E3 and E4, only when they changed. While the night is live the
   settings boxes carry a warning, so a slip of the hand is caught. */
function vcStatusWrite_(sh, cfg, w) {
  var st = vcNightStatus_(sh, cfg, w), g = vcGrid_(sh, VC.ENTRY_ROW - 1);
  if (!g.night_status || !g.do_next) return st;       // the tab has not been through Fix tabs yet
  var find = function (k) {
    var v = sh.getRange(1, 1, VC.ENTRY_ROW - 1, Math.max(sh.getLastColumn(), 2)).getValues();
    for (var r = 0; r < v.length; r++) for (var c = 0; c < v[r].length; c++) if (String(v[r][c]).trim() === k) return sh.getRange(r + 1, c + 2);
    return null;
  };
  var put = function (k, val) { var cell = find(k); if (cell && String(cell.getValue()) !== val) cell.setValue(val); };
  put('night_status', st.text); put('do_next', st.next);
  try {
    var tag = 'VybeChek: the night is live', live = st.state === 'live' || st.state === 'closing';
    var mine = sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).filter(function (p) { return p.getDescription() === tag; });
    if (live && !mine.length) sh.getRange(1, 1, VC.ENTRY_ROW - 1, sh.getMaxColumns()).protect().setDescription(tag).setWarningOnly(true);
    if (!live) mine.forEach(function (p) { p.remove(); });
  } catch (e) {}
  return st;
}

function vcCheckReady() {
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), log = [];
  if (!reg || reg.getLastRow() < 2) { Logger.log('No party tabs found in ' + VC.REG_PARTIES); return; }
  reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var sh = ss.getSheetByName(String(t[0])); if (!sh) return;
    try {
      var cfg = vcReadParty_(sh), st = vcStatusWrite_(sh, cfg, vcWindow_(cfg));
      log.push('', sh.getName() + ' (' + (cfg.edition_date || 'no date') + '): ' + st.text, '  Next: ' + st.next);
      st.fixes.forEach(function (f) { log.push('  MISSING: ' + f); });
      st.notes.forEach(function (f) { log.push('  note: ' + f); });
    } catch (e) { log.push(sh.getName() + ': could not be read, ' + (e && e.message || e)); }
  });
  Logger.log(log.join('\n'));
  return log;
}

/* ═══ OLD COPIES ══════════════════════════════════════════════════
   Every rebuild left a full copy of the tab behind, named
   "<tab> (before rebuild)". vcListOldTabs() names them and how many rows
   each holds. vcDeleteOldTabs('DELETE') removes them, and nothing else:
   a tab is only touched when its name ends in "(before rebuild)" or
   "(before rebuild N)". It cannot be undone, so look at the list first. */
function vcOldTabs_() {
  return vcSs_().getSheets().filter(function (sh) { return /\(before rebuild(?: \d+)?\)$/.test(sh.getName()); });
}
function vcListOldTabs() {
  var tabs = vcOldTabs_(), log = tabs.map(function (sh) { return sh.getName() + ': ' + Math.max(sh.getLastRow() - VC.ENTRY_ROW, 0) + ' rows under the header'; });
  if (!log.length) log.push('No old copies found.');
  else log.push('', 'To remove these ' + tabs.length + ', run vcDeleteOldTabs with the word DELETE:   vcDeleteOldTabs(\'DELETE\')');
  Logger.log(log.join('\n'));
  return log;
}
function vcDeleteOldTabs(confirm) {
  if (confirm !== 'DELETE') { Logger.log('Nothing was deleted. Run vcListOldTabs first, then vcDeleteOldTabs(\'DELETE\').'); return; }
  var ss = vcSs_(), log = [];
  vcOldTabs_().forEach(function (sh) { var nm = sh.getName(); ss.deleteSheet(sh); log.push('Deleted: ' + nm); });
  if (!log.length) log.push('No old copies found.');
  Logger.log(log.join('\n'));
  return log;
}
function vcDeleteOldTabsNow() { return vcDeleteOldTabs('DELETE'); }

/* ═══ THE REVAMP: ONE MOVE ═══════════════════════════════════════
   vcRevamp() builds the new sheet beside the old one and fills it:

     Parties   one row per party
     Nights    one row per date of a party
     Prizes    one row per prize on a night
     Entries   one row per guest on a night, every party together

   It only ever ADDS. No existing tab is edited, renamed or deleted, and
   a row that is already on a new tab is left exactly as it is, so the
   function can be run again at any time (after Friday's night, say) to
   bring across what is new. The log ends with old against new counts.

   Until the switch is turned on, the page, the draw, the emails and the
   admin all still read the party tabs. These four tabs are a copy.

     vcRevamp()         run it from the editor
     vcRevampCheck()    counts only, changes nothing */
var VC_NEW = {
  PARTIES: 'Parties', NIGHTS: 'Nights', PRIZES: 'Prizes', ENTRIES: 'Entries',
  PARTY_COLS: ['party_id', 'party_name', 'organizer', 'organizer_handle', 'organizer_x', 'status', 'logo_url', 'party_photo',
    'rep_email_1', 'rep_email_2', 'rep_email_3', 'stamps', 'approved', 'page_link', 'old_tab', 'added_at'],
  NIGHT_COLS: ['night_id', 'party_id', 'party_name', 'edition_date', 'edition_name', 'start_time', 'draw_time', 'end_time', 'venue', 'address',
    'flyer_url', 'djs', 'sponsor_names', 'sponsor_logos', 'prizes_shown', 'claim_note', 'team_emails', 'night_status', 'do_next',
    'entries', 'in_draw', 'winners', 'postcards', 'shared', 'postcards_folder', 'source', 'added_at'],
  PRIZE_COLS: ['night_id', 'party_id', 'edition_date', 'order', 'prize', 'one_winner_gets', 'how_many', 'given_by', 'how_to_claim', 'source'],
  ENTRY_LEAD: ['night_id', 'party_id', 'party_name']
};

/* Opens a new tab, or makes it. A tab of that name whose first row is not
   ours is never written to: the move stops and says so. */
function vcNewTab_(name, cols, dry) {
  var ss = vcSs_(), sh = ss.getSheetByName(name);
  if (!sh) {
    if (dry) return { sh: null, heads: cols.slice(), made: true };
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    try { vcStyleHeader_(sh, 1, cols.length); sh.setFrozenRows(1); } catch (e) {}
    return { sh: sh, heads: cols.slice(), made: true };
  }
  var heads = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(function (h) { return String(h).trim(); });
  if (heads[0] !== cols[0]) throw new Error('There is already a tab called "' + name + '" that is not the new layout (its first cell is "' + heads[0] + '"). Rename it, then run again.');
  heads = heads.filter(String);
  var add = cols.filter(function (c) { return heads.indexOf(c) === -1; });
  if (add.length && !dry) { sh.getRange(1, heads.length + 1, 1, add.length).setValues([add]); try { vcStyleHeader_(sh, 1, heads.length + add.length); } catch (e) {} }
  return { sh: sh, heads: heads.concat(add), made: false };
}
function vcNewKeys_(tab, keyCol) {
  var out = {}; if (!tab.sh || tab.sh.getLastRow() < 2) return out;
  var c = tab.heads.indexOf(keyCol); if (c < 0) return out;
  tab.sh.getRange(2, c + 1, tab.sh.getLastRow() - 1, 1).getValues().forEach(function (r) { var k = String(r[0]).trim(); if (k) out[k] = true; });
  return out;
}
function vcNewAppend_(tab, objs) {
  if (!objs.length || !tab.sh) return;
  var rows = objs.map(function (o) { return tab.heads.map(function (h) { var v = o[h]; return v === undefined || v === null ? '' : v; }); });
  var at = tab.sh.getLastRow() + 1;
  if (tab.sh.getMaxRows() < at + rows.length - 1) tab.sh.insertRowsAfter(tab.sh.getMaxRows(), at + rows.length - 1 - tab.sh.getMaxRows());
  for (var i = 0; i < rows.length; i += 2000) {
    var part = rows.slice(i, i + 2000);
    tab.sh.getRange(at + i, 1, part.length, tab.heads.length).setValues(part);
  }
}

function vcRevampCheck() { return vcRevamp(true); }

function vcRevamp(dry) {
  dry = dry === true;
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), log = [dry ? 'CHECK ONLY. Nothing is being written.' : 'THE MOVE', ''];
  if (!reg || reg.getLastRow() < 2) { log.push('No party tabs found in ' + VC.REG_PARTIES + '. Nothing to move.'); Logger.log(log.join('\n')); return log; }
  var day = function (v) { return v instanceof Date ? Utilities.formatDate(v, VC.TZ, 'yyyy-MM-dd') : String(v == null ? '' : v).trim(); };
  var str = function (v) { return String(v == null ? '' : v).trim(); };
  var now = new Date();

  /* What is on the night log, by party and date. */
  var logged = {};
  var ed = ss.getSheetByName(VC.REG_EDITIONS);
  if (ed && ed.getLastRow() > 1) {
    var eh = ed.getRange(1, 1, 1, ed.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
    ed.getRange(2, 1, ed.getLastRow() - 1, eh.length).getValues().forEach(function (r) {
      var o = {}; eh.forEach(function (h, i) { if (h) o[h] = r[i]; });
      var k = str(o.party_id) + '|' + day(o.night); if (str(o.party_id) && day(o.night)) logged[k] = o;
    });
  }

  /* Read every party tab first. Nothing is written until all of them read cleanly. */
  var parties = [], nights = [], prizes = [], entries = [], extra = [], perTab = [];
  reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var tabName = str(t[0]), sh = ss.getSheetByName(tabName); if (!sh) return;
    var g = vcGrid_(sh, VC.ENTRY_ROW - 1);
    var val = function (k) { return g[k] ? vcCell_(g[k][0], k) : ''; };
    var row = function (k) { return (g[k] || []).map(function (x) { return vcCell_(x, k); }).filter(String); };
    var pid = val('party_id'); if (!pid) { log.push(tabName + ': no party_id, left out.'); return; }
    var pname = val('party_name') || tabName, current = val('edition_date');
    parties.push({ party_id: pid, party_name: pname, organizer: val('organizer'), organizer_handle: val('organizer_handle'), organizer_x: val('organizer_x'),
      status: val('status'), logo_url: val('logo_url'), party_photo: val('party_photo'), stamps: val('stamps'), approved: 'yes',
      page_link: 'afrocue.xyz/vybechek/' + pid, old_tab: tabName, added_at: now });

    var headers = vcHeaders_(sh), col = {}; headers.forEach(function (h, i) { if (h) col[h] = i; });
    headers.forEach(function (h) { if (h && VC.ENTRY_COLS.indexOf(h) === -1 && extra.indexOf(h) === -1) extra.push(h); });
    var last = sh.getLastRow(), rows = last > VC.ENTRY_ROW ? sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues() : [];
    var byNight = {}, kept = 0;
    rows.forEach(function (r, i) {
      if (!r.some(function (c) { return c !== '' && c !== null; })) return;
      var d = day(col.edition_date === undefined ? '' : r[col.edition_date]) || 'no-date';
      var o = { night_id: pid + '|' + d, party_id: pid, party_name: pname };
      headers.forEach(function (h, c) { if (h) o[h] = r[c]; });
      /* The key that stops a second run copying the same guest twice. */
      o._key = str(o.entry_id) || (pid + '|' + str(o.email).toLowerCase() + '|' + (o.timestamp instanceof Date ? o.timestamp.getTime() : str(o.timestamp)) + '|' + i);
      entries.push(o); kept++;
      var st = str(o.draw_state).toLowerCase(), b = byNight[d] = byNight[d] || { entries: 0, in_draw: 0, winners: 0, postcards: 0, shared: 0, name: '' };
      if (st === 'test') return;
      b.entries++; if (st === 'in' || st === 'won') b.in_draw++; if (st === 'won') b.winners++;
      if (str(o.card_url)) b.postcards++; if (str(o.shared_on)) b.shared++;
      if (!b.name) b.name = str(o.edition_name);
    });
    if (/^\d{4}-\d{2}-\d{2}$/.test(current) && !byNight[current]) byNight[current] = { entries: 0, in_draw: 0, winners: 0, postcards: 0, shared: 0, name: '' };

    Object.keys(byNight).sort().forEach(function (d) {
      var b = byNight[d], id = pid + '|' + d, lg = logged[id], base = { night_id: id, party_id: pid, party_name: pname, edition_date: d,
        entries: b.entries, in_draw: b.in_draw, winners: b.winners, postcards: b.postcards, shared: b.shared, added_at: now };
      if (d === current) {
        /* The night on the tab right now: everything, straight from the boxes. */
        var o = { edition_name: val('edition_name'), start_time: val('start_time') || val('edition_time'), draw_time: val('draw_time'), end_time: val('end_time'),
          venue: val('venue') || val('edition_venue') || val('home_venue'), address: val('address') || val('edition_address'), flyer_url: val('flyer_url'),
          djs: row('djs').join(', '), sponsor_names: row('sponsor_names').join(', '), sponsor_logos: row('sponsor_logos').join(' | '),
          prizes_shown: val('prizes_shown'), claim_note: val('claim_note'), team_emails: val('team_emails'),
          postcards_folder: lg ? str(lg.postcards_folder) : '', source: 'settings boxes' };
        Object.keys(o).forEach(function (k) { base[k] = o[k]; });
        var n = 0;
        for (var p = 1; p <= VC_PRIZE_ROWS; p++) {
          var x = (g['prize_' + p] || []).map(function (c) { return str(c); });
          if (!x[0] && !x[1]) continue;
          prizes.push({ night_id: id, party_id: pid, edition_date: d, order: ++n, prize: x[0] || '', one_winner_gets: x[1] || '', how_many: x[2] || '', given_by: x[3] || '', how_to_claim: x[4] || '', source: 'settings boxes' });
        }
      } else if (lg) {
        /* A past night that made it onto the night log. */
        var q = { edition_name: str(lg.edition_name), start_time: vcCell_(lg.start_time, 'start_time'), draw_time: vcCell_(lg.draw_time, 'draw_time'), venue: str(lg.venue), address: str(lg.address),
          flyer_url: str(lg.flyer_url), djs: str(lg.lineup), prizes_shown: str(lg.prizes_shown), postcards_folder: str(lg.postcards_folder), source: 'night log' };
        Object.keys(q).forEach(function (k) { base[k] = q[k]; });
        if (str(lg.prizes)) prizes.push({ night_id: id, party_id: pid, edition_date: d, order: 1, prize: str(lg.prizes), how_to_claim: str(lg.how_to_claim), source: 'night log, as one line' });
      } else {
        /* A past night whose settings were typed over before it was logged. */
        base.edition_name = b.name; base.source = d === 'no-date' ? 'entries with no date' : 'entries only, settings were overwritten';
      }
      nights.push(base);
    });
    perTab.push({ tab: tabName, pid: pid, rows: kept, nights: Object.keys(byNight).length });
  });

  /* Now the new tabs. */
  var entryCols = VC_NEW.ENTRY_LEAD.concat(VC.ENTRY_COLS, extra);
  var T = { p: vcNewTab_(VC_NEW.PARTIES, VC_NEW.PARTY_COLS, dry), n: vcNewTab_(VC_NEW.NIGHTS, VC_NEW.NIGHT_COLS, dry),
            z: vcNewTab_(VC_NEW.PRIZES, VC_NEW.PRIZE_COLS, dry), e: vcNewTab_(VC_NEW.ENTRIES, entryCols, dry) };
  var haveP = vcNewKeys_(T.p, 'party_id'), haveN = vcNewKeys_(T.n, 'night_id'), haveZ = vcNewKeys_(T.z, 'night_id');
  var haveE = vcNewKeys_(T.e, 'entry_id');
  /* Entries without an id are matched on party, email and time. */
  if (T.e.sh && T.e.sh.getLastRow() > 1) {
    var eh2 = T.e.heads, ci = function (h) { return eh2.indexOf(h); };
    T.e.sh.getRange(2, 1, T.e.sh.getLastRow() - 1, eh2.length).getValues().forEach(function (r, i) {
      if (str(r[ci('entry_id')])) return;
      var ts = r[ci('timestamp')]; haveE[str(r[ci('party_id')]) + '|' + str(r[ci('email')]).toLowerCase() + '|' + (ts instanceof Date ? ts.getTime() : str(ts))] = true;
    });
  }
  var addP = parties.filter(function (o) { return !haveP[o.party_id]; });
  var addN = nights.filter(function (o) { return !haveN[o.night_id]; });
  var addZ = prizes.filter(function (o) { return !haveZ[o.night_id]; });
  var addE = entries.filter(function (o) { return !(haveE[o._key] || haveE[o._key.replace(/\|\d+$/, '')]); });
  if (!dry) { vcNewAppend_(T.p, addP); vcNewAppend_(T.n, addN); vcNewAppend_(T.z, addZ); vcNewAppend_(T.e, addE); }

  var word = dry ? 'would add ' : 'added ';
  log.push('Parties: ' + word + addP.length + ' (' + (parties.length - addP.length) + ' already there)');
  log.push('Nights:  ' + word + addN.length + ' (' + (nights.length - addN.length) + ' already there)');
  log.push('Prizes:  ' + word + addZ.length + ' (' + (prizes.length - addZ.length) + ' already there)');
  log.push('Entries: ' + word + addE.length + ' (' + (entries.length - addE.length) + ' already there)');
  log.push('', 'OLD AGAINST NEW, entries by party tab:');
  var onNew = {};
  if (!dry && T.e.sh && T.e.sh.getLastRow() > 1) {
    T.e.sh.getRange(2, T.e.heads.indexOf('party_id') + 1, T.e.sh.getLastRow() - 1, 1).getValues().forEach(function (r) { var k = str(r[0]); onNew[k] = (onNew[k] || 0) + 1; });
  }
  var allMatch = true;
  perTab.forEach(function (x) {
    var n = dry ? '(not written)' : (onNew[x.pid] || 0), same = dry || n === x.rows; if (!same) allMatch = false;
    log.push('  ' + x.tab + ': ' + x.rows + ' on the old tab, ' + n + ' on Entries, ' + x.nights + ' night(s)' + (same ? '' : '   <-- DOES NOT MATCH'));
  });
  var thin = nights.filter(function (o) { return /overwritten|no date/.test(o.source || ''); });
  if (thin.length) log.push('', thin.length + ' past night(s) have the date and the numbers only, because their settings were typed over before they were logged: ' + thin.map(function (o) { return o.night_id; }).join(', '));
  log.push('', dry ? 'Nothing was written. Run vcRevamp to do it.' : (allMatch ? 'Every entry is across. No old tab was changed.' : 'COUNTS DO NOT MATCH. Do not delete anything. Send this log.'));
  Logger.log(log.join('\n'));
  return log;
}

/* ═══ SOUTH SOCIAL, FRIDAY 4 DECEMBER 2026 ═══════════════════════
   One run types this night into the South Social tab, from the flyer:
   the date, the start, the venue, the address, the sponsors on the flyer,
   and DJ 1, DJ 2, DJ 3 in place of last week's lineup, as stand-ins.
   It does NOT touch the prizes, the flyer link, the logo link, the draw
   time, the closing time or any entry. Run vcLogNights first, so the
   27 November night is on the log before its settings are typed over. */
function vcSetSouthSocialDec4() {
  var sh = vcTab_('south-social'), log = [];
  if (!sh) { Logger.log('No party with the party_id south-social was found.'); return; }
  var grid = sh.getRange(1, 1, VC.ENTRY_ROW - 1, Math.max(sh.getLastColumn(), 2)).getValues();
  var find = function (k) { for (var r = 0; r < grid.length; r++) for (var c = 0; c < grid[r].length; c++) if (String(grid[r][c]).trim() === k) return [r + 1, c + 1]; return null; };
  var put = function (k, v) {
    var at = find(k); if (!at) { log.push(k + ': not on the tab, skipped'); return; }
    var cell = sh.getRange(at[0], at[1] + 1), was = String(cell.getValue());
    cell.setNumberFormat('@').setValue(v); log.push(k + ': "' + was + '" -> "' + v + '"');
  };
  var putRow = function (k, vals, onlyIfEmpty) {
    var at = find(k); if (!at) { log.push(k + ': not on the tab, skipped'); return; }
    var rng = sh.getRange(at[0], at[1] + 1, 1, VC.SLOTS), was = rng.getValues()[0].map(function (x) { return String(x).trim(); }).filter(String);
    if (onlyIfEmpty && was.length) { log.push(k + ': left as it is (' + was.join(', ') + ')'); return; }
    var row = vals.slice(0, VC.SLOTS); while (row.length < VC.SLOTS) row.push('');
    rng.setNumberFormat('@').setValues([row]); log.push(k + ': ' + (was.join(', ') || 'empty') + ' -> ' + vals.join(', '));
  };
  put('edition_name', 'South Social');
  put('edition_date', '2026-12-04');
  put('start_time', '8PM');
  put('venue', 'Curate Lagos & Shiro Lagos');
  put('address', 'Landmark Village, Water Corporation Road, Oniru');
  putRow('sponsor_names', ['Pepsi', 'Smirnoff Ice', 'Chowdeck', 'Nonii']);
  putRow('djs', ['DJ 1', 'DJ 2', 'DJ 3']);
  try { CacheService.getScriptCache().remove('vc_cfg_south-social'); } catch (e) {}
  log.push('', 'Still yours to type: flyer_url, logo_url, draw_time, end_time, and the prizes in column S.');
  Logger.log(log.join('\n'));
  return log;
}

/* ═══ THE THREE EMAILS, AS SAMPLES ═══════════════════════════════
   vcSendSamples() sends the three emails a guest can get to
   fxmionline@gmail.com, right now, built from what is on the party tab
   today (the date, venue, flyer, prizes and claiming lines). Nothing is
   written to the sheet and nobody is entered into anything.

   To send them elsewhere, or to several people at once, name the
   addresses: vcSendSamples('abayomi@theirmail.com, info@afrocue.xyz').

     1  the welcome, sent the moment they enter, with a postcard
     2  "You won", naming the first prize and how to claim it
     3  the results, for everyone who did not win

   Each subject starts with [SAMPLE]. The postcard shown is the most
   recent real one on the tab; with none yet, the welcome has no picture.
   A second argument picks another party: vcSendSamples('you@x.com', 'amapiano-district'). */
var VC_SAMPLES_TO = 'fxmionline@gmail.com';
/* ═══ ONE RUN THAT PROVES THE WHOLE NIGHT ═════════════════════════
   vcPreflight checks the wiring without sending. vcSendSamples sends
   the three emails a guest gets. Neither touches the two that go to
   the team, the winners alert and the morning report, which are the
   ones nobody sees until the night is over and it is too late.

   This does all of it, and sends every one of the five to the single
   address you give it rather than to the team, so you can read them
   all in your own inbox without anyone else getting a test.

   The alert and the report address the team from inside themselves,
   so rather than rebuild them here, which would test a copy instead
   of the real thing, the address list is pointed at you for the
   length of the run and put back afterwards, even if something
   throws halfway.

     vcTestAll('you@email.com')                 tonight's South Social
     vcTestAll('you@email.com', 'set-club')     any other party

   Nothing is written, nothing is drawn, nothing changes on the sheet. */
function vcTestAll(to, partyId) {
  var addr = String(to || VC_SAMPLES_TO || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) {
    throw new Error('Give it one address: vcTestAll("you@email.com")');
  }
  var L = [], pass = 0, fail = 0;
  var say = function (t) { L.push(t); };
  var good = function (t) { pass++; say('  OK    ' + t); };
  var bad  = function (t) { fail++; say('  FAIL  ' + t); };

  say('VYBECHEK FULL TEST  ' + Utilities.formatDate(new Date(), VC.TZ || 'Africa/Lagos', 'EEE d MMM, h:mm a'));
  say('Everything goes to ' + addr + ' and nowhere else.');
  say('');

  /* ── 1. the wiring, without sending ─────────────────────────── */
  say('1. THE WIRING');
  try {
    var pf = vcPreflight();
    say('  The preflight ran. Its own log is above this one, read it too.');
    if (pf && pf.fail) bad('The preflight found ' + pf.fail + ' thing(s) that would break tonight.');
    else good('The preflight found nothing broken.');
  } catch (e) { bad('The preflight threw: ' + (e && e.message || e)); }
  say('');

  /* ── 2. the three a guest gets ──────────────────────────────── */
  say('2. THE GUEST EMAILS');
  try {
    var n = vcSendSamples(addr, partyId);
    good('Sent the welcome, the winner and the non-winner to ' + addr + '.');
  } catch (e) { bad('The guest samples failed: ' + (e && e.message || e)); }
  say('');

  /* ── 3. and 4. the two the team gets ────────────────────────── */
  say('3. THE TEAM EMAILS');
  var sh;
  try { sh = vcTab_(partyId || 'south-social'); } catch (e) { sh = null; }
  if (!sh) {
    bad('No tab for "' + (partyId || 'south-social') + '", so neither team email could be tried.');
  } else {
    var cfg = vcReadParty_(sh);
    var realList = vcTeamList_;
    try {
      /* Point the team list at you, for this run only. */
      vcTeamList_ = function () { return [addr]; };

      /* The winners alert. Real winners if the night has drawn, invented
         ones if it has not, so the email still renders either way. */
      try {
        var w = vcWinnersSoFar_(sh, cfg);
        var made = !w.length;
        if (made) {
          var pz = (cfg.prizes || []).filter(function (p) { return p && p.name; })[0];
          w = ['Adaeze', 'Tunde', 'Chidinma'].map(function (nm, i) {
            return { name: nm, email: nm.toLowerCase() + '@example.com', instagram: '@' + nm.toLowerCase(),
                     prize: pz ? vcPrizeWonText_(pz) : 'a prize', shared: i === 0 ? 'instagram' : '' };
          });
        }
        vcWinnersAlert_(cfg, w, Math.max(w.length, 10), sh.getName());
        good('Sent the winners alert' + (made ? ' with three made-up winners, because this night has not drawn yet.' : ' with the ' + w.length + ' real winner(s) from this night.'));
      } catch (e) { bad('The winners alert failed: ' + (e && e.message || e)); }

      /* The morning report, off this night's real numbers. */
      try {
        var r = vcSendNightReport(sh);
        good('Sent the morning report. It counted ' + (r && r.stats ? r.stats.entries : '?') + ' entries.');
      } catch (e) { bad('The morning report failed: ' + (e && e.message || e)); }

    } finally { vcTeamList_ = realList; }   /* always put it back */
  }

  say('');
  say(fail ? '=== ' + fail + ' of ' + (pass + fail) + ' checks failed. Read the FAIL lines.'
           : '=== All ' + pass + ' checks passed. Five emails are on their way to ' + addr + '.');
  say('    Open each one on a phone before tonight.');
  Logger.log(L.join('\n'));
  return { pass: pass, fail: fail, to: addr };
}

/* The winners already on a tab, for an alert that is being re-sent or
   tested. Empty when the night has not drawn. */
function vcWinnersSoFar_(sh, cfg) {
  var out = [];
  try {
    var H = vcHeaders_(sh), c = function (k) { return H.indexOf(k); };
    if (sh.getLastRow() <= VC.ENTRY_ROW) return out;
    sh.getRange(VC.ENTRY_ROW + 1, 1, sh.getLastRow() - VC.ENTRY_ROW, H.length).getValues()
      .forEach(function (r) {
        if (String(r[c('edition_date')]) !== String(cfg.edition_date)) return;
        if (String(r[c('draw_state')]) !== 'won') return;
        out.push({ name: String(r[c('first_name')] || ''), email: String(r[c('email')] || ''),
                   instagram: c('instagram') > -1 ? String(r[c('instagram')] || '') : '',
                   prize: c('prize_won') > -1 ? String(r[c('prize_won')] || '') : '',
                   shared: c('shared_on') > -1 ? String(r[c('shared_on')] || '') : '' });
      });
  } catch (e) {}
  return out;
}

function vcSendSamples(to, partyId) {
  var list = String(to || VC_SAMPLES_TO).split(/[,;\s]+/).filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); });
  if (!list.length) throw new Error('No usable address in "' + to + '". Leave it blank to send to ' + VC_SAMPLES_TO + ', or name addresses: vcSendSamples(\'them@gmail.com\')');
  var sh = vcTab_(partyId || 'south-social');
  if (!sh) throw new Error('No party with the party_id "' + (partyId || 'south-social') + '".');
  var cfg = vcReadParty_(sh), headers = vcHeaders_(sh), card = '';
  var cCard = headers.indexOf('card_url'), last = sh.getLastRow();
  if (cCard > -1 && last > VC.ENTRY_ROW) {
    var col = sh.getRange(VC.ENTRY_ROW + 1, cCard + 1, last - VC.ENTRY_ROW, 1).getValues();
    for (var i = col.length - 1; i >= 0 && !card; i--) card = String(col[i][0] || '').trim();
  }
  var first = (cfg.prizes || []).filter(function (p) { return p && p.name; })[0];
  var prize = first ? vcPrizeWonText_(first) : '';
  var winners = 'Fe**  /  fe***@gmail.com<br>Ad***  /  ad***@yahoo.com', log = [];
  list.forEach(function (addr) {
    var name = addr.split('@')[0].replace(/[^a-zA-Z]+.*$/, ''); name = name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Tobi';
    if (addr === VC_SAMPLES_TO) name = 'Femi';
    var sent = 0;
    [['Welcome to ' + cfg.party_name + ', ' + name, function () { return vcEntryMailHtml_(cfg, name, card); }],
     [vcResultSubject_(cfg, true), function () { return vcMailHtml_(cfg, name, true, winners, prize, null, card); }],
     [vcResultSubject_(cfg, false), function () { return vcMailHtml_(cfg, name, false, winners, '', null, card); }]
    ].forEach(function (m) {
      try { vcSendMail_(addr, '[SAMPLE] ' + m[0], m[1]()); sent++; }
      catch (e) { log.push(addr + ': "' + m[0] + '" did not send, ' + (e && e.message || e)); }
    });
    log.push(addr + ': ' + sent + ' of 3 sent');
  });
  log.push('', 'Built from the ' + sh.getName() + ' tab as it is now (' + (cfg.edition_date || 'no date') + '). Winner sample prize: ' + (prize || 'none set') + '.');
  Logger.log(log.join('\n'));
  return log;
}

/* ═══ A TEST PARTY, FOR A FULL REHEARSAL ═════════════════════════
   vcMakeTestParty() builds a whole party you can rehearse on without
   touching South Social: its own tab, its own page link, its own draw,
   and ten dummy guests already in the pool so the draw has something to
   pick from.

     The page:  afrocue.xyz/vybechek/set-club
     The night: by default it starts at 4PM on the day you run it, draws
                at 6PM and closes at 8PM, so entries close at 5:50PM and
                the morning report lands at 9PM. Pass your own times to
                change that:  vcMakeTestParty(null, '4PM', '6PM', '8PM')
     Prizes:    five winners in all, across two prizes.
     Guests:    ten dummies, already marked in with a postcard, so they
                are in the pool. Their addresses are all +tags on your
                own Gmail, so every email they get lands in your inbox
                and nothing bounces at a stranger.

   Real people testing on the night are entered exactly like any guest.
   At 12PM the draw shuffles everyone in the pool, real and dummy alike,
   picks five, and sends the three emails.

     vcMakeTestParty()       build it, or reset it to new times
     vcTestPartyAddGuests()  put the ten dummies back after a draw
     vcTestPartyClear()      wipe tonight's entries so you can run it again
     vcRemoveTestParty()     delete the tab and its registry row

   Change any of these four lines and run it again. */
var VC_TEST = {
  PARTY_ID: 'set-club',
  PARTY_NAME: 'Set Club',
  MAIL: 'fxmionline+sc',          // becomes fxmionline+sc1@gmail.com and so on
  DOMAIN: '@gmail.com'
};

function vcTestSettings_(dateStr, startTime, drawTime, endTime) {
  return {
    party_id: VC_TEST.PARTY_ID, party_name: VC_TEST.PARTY_NAME, organizer: 'AfroCue',
    organizer_handle: '@afro.cue', status: 'live', logo_url: '', party_photo: '',
    edition_name: 'Set Club 001', edition_date: dateStr,
    start_time: startTime || '4PM', draw_time: drawTime || '6PM', end_time: endTime || '8PM',
    venue: 'Lekki', address: 'Lagos', flyer_url: '',
    prizes_shown: 'no', claim_note: 'Reply to this email and we will sort it out.',
    team_emails: '',
    prizes: [
      ['bottles', 'bottle', '3', '', 'Collect at the desk before the night ends'],
      ['Set Club 002 invites', 'Set Club 002 invite', '2', '', 'We email you the invite on Monday']
    ],
    djs: ['DJ 1', 'DJ 2', 'DJ 3'],
    sponsor_names: [], sponsor_logos: []
  };
}

function vcMakeTestParty(dateStr, startTime, drawTime, endTime) {
  var ss = vcSs_(), log = [];
  if (!dateStr) dateStr = Utilities.formatDate(new Date(), VC.TZ, 'yyyy-MM-dd');
  var v = vcTestSettings_(dateStr, startTime, drawTime, endTime);
  var tabName = v.party_name;
  var sh = vcTab_(v.party_id) || ss.getSheetByName(tabName);
  var fresh = !sh;
  if (fresh) { sh = ss.insertSheet(tabName); log.push('Made the tab "' + tabName + '".'); }
  else log.push('The tab "' + sh.getName() + '" is already there, so its settings were refreshed.');

  vcLayout_(sh, v, VC.ENTRY_COLS);
  try { vcPrizeBox_(sh, v.prizes); } catch (e) { log.push('prize box: ' + (e && e.message || e)); }
  try { vcFixStatusBox_(sh, vcGrid_(sh, VC.ENTRY_ROW - 1), []); } catch (e) { log.push('status box: ' + (e && e.message || e)); }
  /* vcLayout_ does not know the newer settings, so they go in by name. */
  vcTestPut_(sh, { start_time: v.start_time, draw_time: v.draw_time, end_time: v.end_time,
                   prizes_shown: v.prizes_shown, claim_note: v.claim_note, team_emails: v.team_emails });
  /* A rerun is a fresh run: let it draw, log and report again. */
  vcTestKeysClear_(v.party_id, dateStr);
  try { vcEnsureCols_(sh); } catch (e) {}
  vcRegister_(sh, sh.getName());
  try { CacheService.getScriptCache().remove('vc_cfg_' + v.party_id); } catch (e) {}

  var w = vcWindow_(vcReadParty_(sh));
  log.push('Entries count from ' + (w.start_label || v.start_time) + '.');
  log.push('Entries close ' + (w.close_label || '') + ', the draw runs then, and the emails go out at ' + (w.draw_label || v.draw_time) + '.');
  log.push('The night closes ' + (w.end_label || v.end_time) + ', and the team report follows an hour later.');
  log.push('Five winners: 3 bottles, then 2 Set Club 002 invites.');
  log.push('');
  log.push(vcTestPartyAddGuests().join('\n'));
  log.push('');
  log.push('The page is afrocue.xyz/vybechek/' + v.party_id + '. Upload the same HTML there.');
  log.push('When you are done: vcRemoveTestParty() deletes the tab and its registry row.');
  Logger.log(log.join('\n'));
  return log;
}

/* Writes a setting by its key name, wherever that key sits. */
function vcTestPut_(sh, obj) {
  var grid = sh.getRange(1, 1, VC.ENTRY_ROW - 1, Math.max(sh.getLastColumn(), 2)).getValues();
  Object.keys(obj).forEach(function (k) {
    for (var r = 0; r < grid.length; r++) for (var c = 0; c < grid[r].length; c++) {
      if (String(grid[r][c]).trim() === k) { sh.getRange(r + 1, c + 2).setNumberFormat('@').setValue(obj[k]); return; }
    }
  });
}

var VC_TEST_NAMES_ = ['Ada', 'Tunde', 'Zainab', 'Chidi', 'Kemi', 'Seyi', 'Nneka', 'Bayo', 'Amaka', 'Dami'];

/* Ten dummies, already in the pool. The draw needs a saved postcard, so each
   one carries a marker in card_url. They are only ever added to the night the
   tab is set to now, and an address that is already on that night is skipped. */
function vcTestPartyAddGuests(howMany) {
  var sh = vcTab_(VC_TEST.PARTY_ID);
  if (!sh) throw new Error('No test party yet. Run vcMakeTestParty() first.');
  var cfg = vcReadParty_(sh), headers = vcHeaders_(sh), col = {};
  headers.forEach(function (h, i) { if (h) col[h] = i; });
  var n = Math.min(parseInt(howMany, 10) || 10, VC_TEST_NAMES_.length);
  var have = {}, last = sh.getLastRow();
  if (last > VC.ENTRY_ROW && col.email !== undefined) {
    sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues().forEach(function (r) {
      var d = r[col.edition_date]; if (d instanceof Date) d = Utilities.formatDate(d, VC.TZ, 'yyyy-MM-dd');
      if (String(d) === String(cfg.edition_date)) have[String(r[col.email]).trim().toLowerCase()] = true;
    });
  }
  var stamps = String(cfg.stamps || '').split(',').map(function (x) { return x.trim(); }).filter(String);
  if (stamps.length !== 10) stamps = ['OPENER', 'EARLYGANZA', 'WARMER UP', 'PUNCTUALITY PREFECT', 'PRIME TIMER', 'PEAK VULTURE', 'DRAW DODGER', 'ENCORE CHASER', 'NIGHT SHIFT', 'LIGHTS ON'];
  var routes = ['Online ticket', 'At the door', 'Guest list'], rows = [], added = [];
  for (var i = 0; i < n; i++) {
    var mail = VC_TEST.MAIL + (i + 1) + VC_TEST.DOMAIN;
    if (have[mail.toLowerCase()]) continue;
    var o = {};
    o.timestamp = new Date();
    o.entry_id = 'sctest' + Utilities.getUuid().replace(/-/g, '').slice(0, 14);
    o.edition_date = cfg.edition_date; o.edition_name = cfg.edition_name;
    o.first_name = VC_TEST_NAMES_[i]; o.email = mail;
    o.instagram = '@' + VC_TEST_NAMES_[i].toLowerCase();
    o.entry_route = routes[i % 3];
    o.draw_state = 'in';
    o.card_url = 'test-entry-no-postcard';
    o.source = 'test party';
    o.entry_mail = 'skipped';
    o.answers = 'Got in: ' + o.entry_route + ' | Badge: ' + stamps[i % 10];
    o.dj_picks = (cfg.djs || [])[i % Math.max((cfg.djs || []).length, 1)] || '';
    rows.push(headers.map(function (h) { return o[h] === undefined ? '' : o[h]; }));
    added.push(VC_TEST_NAMES_[i] + ' <' + mail + '>');
  }
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  var out = [rows.length + ' dummy guest(s) added, all in the draw:'].concat(added.map(function (x) { return '  ' + x; }));
  if (!rows.length) out = ['All ten dummies are already on this night. Nothing added.'];
  out.push('Every one of those addresses delivers to your own inbox.');
  return out;
}

/* The script remembers that a night has drawn, logged and reported, so it
   never does any of them twice. A rerun of the test needs that memory gone. */
function vcTestKeysClear_(partyId, dateStr) {
  var props = PropertiesService.getScriptProperties();
  ['vc_drawn_', 'vc_logged_', 'vc_report_'].forEach(function (k) {
    try { props.deleteProperty(k + partyId + '_' + dateStr); } catch (e) {}
  });
  try {
    var all = props.getProperties(), pre = 'vc_try_' + partyId + '_' + dateStr + '_';
    Object.keys(all).forEach(function (k) { if (k.indexOf(pre) === 0) props.deleteProperty(k); });
  } catch (e) {}
}

/* Wipes this night's entries off the test tab, dummies and real testers alike,
   and forgets that it ever drew. The tab, its settings and its prizes stay, so
   the next run is one call away. It never touches another party. */
function vcTestPartyClear(confirm) {
  var sh = vcTab_(VC_TEST.PARTY_ID);
  if (!sh) { Logger.log('There is no test party. Run vcMakeTestParty() first.'); return; }
  var cfg = vcReadParty_(sh), headers = vcHeaders_(sh), col = {};
  headers.forEach(function (h, i) { if (h) col[h] = i; });
  var last = sh.getLastRow(), kill = [];
  if (last > VC.ENTRY_ROW) {
    sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues().forEach(function (r, i) {
      var d = r[col.edition_date]; if (d instanceof Date) d = Utilities.formatDate(d, VC.TZ, 'yyyy-MM-dd');
      if (String(d) === String(cfg.edition_date)) kill.push(VC.ENTRY_ROW + 1 + i);
    });
  }
  if (confirm !== 'CLEAR') {
    Logger.log('Nothing was cleared. This would delete ' + kill.length + ' row(s) from the ' + cfg.edition_date +
      ' night on "' + sh.getName() + '", dummies and real testers alike.\nRun:  vcTestPartyClear(\'CLEAR\')');
    return;
  }
  for (var i = kill.length - 1; i >= 0; i--) sh.deleteRow(kill[i]);
  vcTestKeysClear_(cfg.party_id, cfg.edition_date);
  try { CacheService.getScriptCache().remove('vc_cfg_' + cfg.party_id); } catch (e) {}
  var log = ['Cleared ' + kill.length + ' row(s) from ' + cfg.edition_date + ' on "' + sh.getName() + '".',
             'It can draw, log and report again.',
             'Run vcTestPartyAddGuests() to put the ten dummies back.'];
  Logger.log(log.join('\n'));
  return log;
}
function vcTestPartyClearNow() { return vcTestPartyClear('CLEAR'); }

function vcRemoveTestParty(confirm) {
  var ss = vcSs_(), sh = vcTab_(VC_TEST.PARTY_ID) || ss.getSheetByName(VC_TEST.PARTY_NAME);
  if (!sh) { Logger.log('There is no test party tab to remove.'); return; }
  if (confirm !== 'DELETE') { Logger.log('Nothing was deleted. This removes the whole "' + sh.getName() + '" tab and cannot be undone.\nRun:  vcRemoveTestParty(\'DELETE\')'); return; }
  var name = sh.getName(), log = [];
  ss.deleteSheet(sh); log.push('Deleted the tab "' + name + '".');
  var reg = ss.getSheetByName(VC.REG_PARTIES);
  if (reg && reg.getLastRow() > 1) {
    var ids = reg.getRange(2, 1, reg.getLastRow() - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]).trim() === VC_TEST.PARTY_ID) { reg.deleteRow(i + 2); log.push('Removed its row from ' + VC.REG_PARTIES + '.'); }
  }
  try { CacheService.getScriptCache().remove('vc_cfg_' + VC_TEST.PARTY_ID); } catch (e) {}
  log.push('South Social was not touched.');
  Logger.log(log.join('\n'));
  return log;
}
function vcRemoveTestPartyNow() { return vcRemoveTestParty('DELETE'); }

/* ═══ THE MORNING REPORT ═════════════════════════════════════════
   An hour after the night closes, one email to the team with everything
   the night produced: the numbers, the winners in full, when the room
   filled, how people got in, who they came for, the Drive folder, and,
   most useful of all, anyone whose result email did not get through.

   It goes to the same people as the winners email: info@afrocue.xyz,
   afrocueonline@gmail.com, and whoever is typed in team_emails.

     vcSendNightReport(tabName)   build and send it
     vcSendReportNow(partyId)     run it by hand, any time, to see it
   vcTick sends it once, an hour after end_time. Change that hour here. */
var VC_REPORT_AFTER_MIN = 60;

/* One pass over the night's rows. Everything the report needs. */
function vcNightStats_(sh, cfg) {
  var st = { entries: 0, in_draw: 0, cards: 0, shared: 0, won: 0, test: 0, early: 0, late: 0, out: 0,
             winners: [], stamps: {}, routes: {}, djs: {}, missed: [], first: null, last: null };
  var last = sh.getLastRow(); if (last <= VC.ENTRY_ROW) return st;
  var headers = vcHeaders_(sh), col = {};
  headers.forEach(function (h, i) { if (h) col[h] = i; });
  var get = function (r, n) { var v = col[n] === undefined ? '' : r[col[n]]; return v == null ? '' : v; };
  var str = function (v) { return String(v).trim(); };
  var bump = function (o, k) { k = str(k); if (k) o[k] = (o[k] || 0) + 1; };
  sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues().forEach(function (r) {
    var ed = get(r, 'edition_date'); if (ed instanceof Date) ed = Utilities.formatDate(ed, VC.TZ, 'yyyy-MM-dd');
    if (str(ed) !== str(cfg.edition_date) || !str(get(r, 'entry_id'))) return;
    var state = str(get(r, 'draw_state')).toLowerCase(), mail = str(get(r, 'email'));
    if (state === 'test' || VC_TEST_MAIL_.test(mail)) { st.test++; return; }
    st.entries++;
    if (state === 'early') st.early++; else if (state === 'late') st.late++; else if (state === 'out') st.out++;
    if (state === 'in' || state === 'won') {
      st.in_draw++;
      /* notified is stamped when the result email goes. Blank after the draw means it never arrived. */
      var note = str(get(r, 'notified'));
      if (note !== 'yes') st.missed.push({ name: str(get(r, 'first_name')), email: mail, gaveUp: note === 'failed' });
    }
    if (state === 'won') {
      st.won++;
      st.winners.push({ name: str(get(r, 'first_name')), email: mail, instagram: str(get(r, 'instagram')),
                        prize: str(get(r, 'prize_won')), shared: str(get(r, 'shared_on')), card: str(get(r, 'card_url')) });
    }
    if (str(get(r, 'card_url'))) st.cards++;
    if (str(get(r, 'shared_on'))) st.shared++;
    bump(st.routes, get(r, 'entry_route'));
    var bm = /(?:^|\|)\s*Badge:\s*([^|]+)/i.exec(str(get(r, 'answers')));
    if (bm) bump(st.stamps, bm[1]);
    str(get(r, 'dj_picks')).split(',').forEach(function (d) { bump(st.djs, d); });
    var at = get(r, 'timestamp');
    if (at instanceof Date) { if (!st.first || at < st.first) st.first = at; if (!st.last || at > st.last) st.last = at; }
  });
  return st;
}

/* A bar, drawn as a table so every mail client renders it. */
function vcBar_(label, value, max, sub) {
  var w = max > 0 ? Math.round(value / max * 190) : 0;
  return '<tr>' +
    '<td style="padding:3px 10px 3px 0;font-family:' + AC.SANS + ';font-size:12px;color:' + AC.INK + ';white-space:nowrap;">' + acEsc(label) +
      (sub ? ' <span style="color:' + AC.FAINT + ';font-size:12px;">' + acEsc(sub) + '</span>' : '') + '</td>' +
    '<td style="padding:3px 0;width:200px;">' +
      '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="width:190px;background:' + AC.LINE + ';border-radius:3px;"><tr>' +
        '<td style="height:10px;width:' + w + 'px;background:' + AC.YELLOW + ';border-radius:3px;font-size:1px;line-height:10px;">&nbsp;</td>' +
        '<td style="font-size:1px;line-height:10px;">&nbsp;</td></tr></table></td>' +
    '<td style="padding:3px 0 3px 10px;font-family:' + AC.SANS + ';font-size:14px;font-weight:800;color:' + AC.INK + ';text-align:right;width:30px;">' + value + '</td></tr>';
}
function vcBars_(pairs, max) {
  if (!pairs.length) return '<p style="margin:0;font-family:' + AC.SANS + ';font-size:14px;color:' + AC.MUTE + ';">Nothing recorded.</p>';
  return '<table role="presentation" cellspacing="0" cellpadding="0" border="0">' +
    pairs.map(function (p) { return vcBar_(p[0], p[1], max, p[2]); }).join('') + '</table>';
}
function vcTop_(obj, n) {
  return Object.keys(obj).map(function (k) { return [k, obj[k]]; })
    .sort(function (a, b) { return b[1] - a[1]; }).slice(0, n || 8);
}
function vcMax_(pairs) { return pairs.reduce(function (m, p) { return Math.max(m, p[1]); }, 0); }

function vcReportHtml_(cfg, st, folder) {
  var P = 'margin:0 0 12px;font-family:' + AC.SANS + ';font-size:14.5px;line-height:1.55;color:' + AC.INK + ';';
  var cell = function (v, label, key) {
    return '<td align="center" width="25%" style="padding:14px 8px;background:' + (key ? AC.YELLOW : 'transparent') + ';' +
      'border:1px solid ' + (key ? AC.YELLOW : AC.LINE) + ';border-radius:10px;">' +
      '<div style="font-family:' + AC.SANS + ';font-size:26px;font-weight:900;line-height:1;color:' + (key ? '#0a0a0a' : AC.INK) + ';">' + v + '</div>' +
      '<div style="font-family:' + AC.SANS + ';font-size:10px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;padding-top:5px;color:' + (key ? 'rgba(0,0,0,.6)' : AC.FAINT) + ';">' + label + '</div></td>';
  };
  var nums = '<table role="presentation" cellspacing="6" cellpadding="0" border="0" width="100%"><tr>' +
    cell(st.entries, 'VybeCheks', true) + cell(st.in_draw, 'In the draw') + cell(st.cards, 'Postcards') + cell(st.shared, 'Posted') + '</tr></table>';

  /* The winners, in full. This copy is for the team, so nothing is hidden. */
  var n = 0;
  var line = function (w) {
    return '<p style="' + P + '"><b>' + (++n) + '. ' + acEsc(w.name) + '</b><br>' +
      '<a href="mailto:' + acEsc(w.email) + '" style="color:' + AC.INK + ';">' + acEsc(w.email) + '</a>' +
      (w.instagram ? '<br>' + acEsc(w.instagram.replace(/^'/, '')) : '') +
      '<br><span style="color:' + AC.MUTE + ';font-size:14px;">' + (w.shared ? 'Tapped share: ' + acEsc(w.shared) : 'Did not tap a share button') + '</span></p>';
  };
  /* vcByPrize_ hands the heading its label already written, the count, and the
     prize itself. The claiming line goes under it, so whoever mans the desk
     has it in front of them. */
  var head = function (label, count, p) {
    return '<p style="margin:18px 0 8px;padding-top:14px;border-top:1px solid ' + AC.LINE + ';font-family:' + AC.SANS + ';font-size:12px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:' + AC.INK + ';">' +
      acEsc(label) + ' &nbsp;&middot;&nbsp; ' + count + (count === 1 ? ' winner' : ' winners') + '</p>' +
      (p && (p.claim || cfg.claim_note) ? '<p style="margin:0 0 12px;font-family:' + AC.SANS + ';font-size:14px;line-height:1.5;color:' + AC.MUTE + ';">To claim: ' + acEsc(p.claim || cfg.claim_note) + '</p>' : '');
  };
  var wins = st.winners.length
    ? vcByPrize_(cfg, st.winners, line, head)
    : '<p style="' + P + '">Nobody won, because nobody was in the pool.</p>';

  /* The stamps read in the order of the night, not by size. */
  var order = String(cfg.stamps || '').split(',').map(function (x) { return x.trim(); }).filter(String);
  if (order.length !== 10) order = Object.keys(st.stamps);
  var stampPairs = order.filter(function (k) { return st.stamps[k]; }).map(function (k) { return [k, st.stamps[k]]; });
  var routePairs = vcTop_(st.routes, 6), djPairs = vcTop_(st.djs, 8);

  var when = '';
  if (st.first && st.last) {
    when = acEsc(Utilities.formatDate(st.first, VC.TZ, 'h:mma')) + ' to ' + acEsc(Utilities.formatDate(st.last, VC.TZ, 'h:mma'));
  }
  var aside = [];
  if (st.early) aside.push(st.early + ' before the start');
  if (st.late) aside.push(st.late + ' after entries closed');
  if (st.out) aside.push(st.out + ' chose not to enter the draw');
  if (st.test) aside.push(st.test + ' test ' + (st.test === 1 ? 'entry' : 'entries') + ' left out of every figure');

  var missed = st.missed.length ? acRow(
      '<p style="margin:0 0 10px;font-family:' + AC.SANS + ';font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#c8553d;">' +
        st.missed.length + ' did not get their result email</p>' +
      '<p style="' + P + '">' + st.missed.map(function (m) {
          return acEsc(m.name) + ' &middot; ' + acEsc(m.email) + (m.gaveUp ? ' <span style="color:#c8553d;">(refused three times, check the address)</span>' : '');
        }).join('<br>') + '</p>' +
      '<p style="margin:0;font-family:' + AC.SANS + ';font-size:14px;line-height:1.5;color:' + AC.MUTE + ';">' +
        'Usually the hourly sending cap. Open the admin page and press "Send the results emails". It is safe to press twice, and only these people get anything.</p>',
      AC_SPACE.BLOCK) : '';

  return acShell({
    title: 'VybeChek report: ' + cfg.party_name, note: 'VybeChek™', list: false,
    preheader: st.entries + ' VybeCheks at ' + cfg.party_name + '. Here is the night.',
    why: 'Internal copy for the AfroCue team.',
    blocks: [
      acOpen({ date: vcNiceDate_(cfg.edition_date),
        headline: acEsc(st.entries + ' VybeCheks at ' + cfg.party_name + '.'),
        lines: [acEsc(st.won + (st.won === 1 ? ' person won something, out of ' : ' people won something, out of ') + st.in_draw + ' in the draw.') +
                (when ? ' Entries ran from ' + when + '.' : ''),
                aside.length ? acEsc('Also: ' + aside.join(', ') + '.') : ''].filter(String) }),
      acRow(nums, AC_SPACE.BLOCK),
      missed,
      acRow(acLabel('The winners, prize by prize') + wins, AC_SPACE.BLOCK),
      stampPairs.length ? acRow(acLabel('When the room filled') + vcBars_(stampPairs, vcMax_(stampPairs)), AC_SPACE.BLOCK) : '',
      routePairs.length ? acRow(acLabel('How they got in') + vcBars_(routePairs, vcMax_(routePairs)), AC_SPACE.BLOCK) : '',
      djPairs.length ? acRow(acLabel('Who they came for') + vcBars_(djPairs, vcMax_(djPairs)), AC_SPACE.BLOCK) : '',
      folder ? acRow(acLabel('Every postcard from the night') +
        '<p style="' + P + '"><a href="' + acEsc(folder) + '" style="color:' + AC.INK + ';font-weight:700;">Open the Drive folder</a><br>' +
        '<span style="color:' + AC.MUTE + ';font-size:14px;">' + st.cards + ' postcard' + (st.cards === 1 ? '' : 's') + '. Anyone with this link can view it.</span></p>', AC_SPACE.BLOCK) : '',
      acPara('Sent an hour after the night closed. Every guest already had their own result at ' + acEsc(cfg.draw_time || 'the draw time') + '.')
    ]});
}

function vcSendNightReport(tabName) {
  var sh = typeof tabName === 'string' ? vcSs_().getSheetByName(tabName) : tabName;
  if (!sh) throw new Error('No tab called "' + tabName + '".');
  var cfg = vcReadParty_(sh), st = vcNightStats_(sh, cfg), folder = '';
  try { if (st.cards && /^\d{4}-\d{2}-\d{2}$/.test(String(cfg.edition_date || ''))) folder = vcDriveFolder_(sh.getName(), String(cfg.edition_date)).getUrl(); } catch (e) {}
  var to = vcTeamList_(cfg);
  vcSendMail_(to, 'VybeChek report: ' + cfg.party_name + ', ' + vcNiceDate_(cfg.edition_date), vcReportHtml_(cfg, st, folder));
  return { to: to, stats: st };
}

function vcSendReportNow(partyId) {
  var sh = vcTab_(partyId || 'south-social');
  if (!sh) throw new Error('No party with the party_id "' + (partyId || 'south-social') + '".');
  var r = vcSendNightReport(sh), s = r.stats;
  Logger.log(['Sent to: ' + r.to, '',
    s.entries + ' entries, ' + s.in_draw + ' in the draw, ' + s.won + ' winners, ' + s.cards + ' postcards, ' + s.shared + ' posted',
    s.missed.length ? s.missed.length + ' did not get a result email' : 'Everyone in the pool got their result email',
    s.test ? s.test + ' test entries were left out' : ''].filter(String).join('\n'));
  return r;
}

/* ═══ ONE CHECK BEFORE THE NIGHT ═════════════════════════════════
   vcPreflight() answers one question: would tonight work?

   It checks the things that are invisible until they fail, in the order
   they would bite, and ends with a verdict:

     the five-minute timer, without which nothing draws or emails
     the web app's address, to compare with the one on your site
     the sending path, and what it reports as its own ceiling
     Drive, where every postcard is saved
     the photo host's key
     the VybeChek sheet itself, and whether its columns are current
     every live party tab, with whatever it is still missing

   It sends nothing. The only thing it can write is a missing column
   heading, because reading a tab's headers adds any that are absent.
   Run it as often as you like. vcPreflight(true) also sends the three
   sample emails to you. */
function vcPreflight(alsoMail) {
  var L = [], bad = 0, warn = 0;
  var pass = function (m) { L.push('  OK    ' + m); };
  var fail = function (m) { L.push('  FAIL  ' + m); bad++; };
  var note = function (m) { L.push('  note  ' + m); warn++; };
  var head = function (m) { L.push('', m); };
  var props = PropertiesService.getScriptProperties();

  head('1. THE FIVE-MINUTE TIMER');
  try {
    var ticks = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'vcTick'; });
    if (!ticks.length) fail('vcTick is not installed. Nothing will draw and nothing will email. Run vcInstallMailTrigger.');
    else if (ticks.length > 1) note(ticks.length + ' vcTick timers are installed. One is enough; the extras do no harm.');
    else pass('vcTick is installed.');
  } catch (e) { fail('Could not read the triggers: ' + (e && e.message || e)); }

  head('2. THE WEB APP');
  try {
    var url = ScriptApp.getService().getUrl();
    if (url) { pass('This deployment answers at:'); L.push('        ' + url);
      L.push('        The page reads its address from js/afrocue.js. If that file holds a different one, the page is talking to an older deployment.'); }
    else fail('This project is not deployed as a web app, so the page has nothing to call.');
  } catch (e) { note('Could not read the deployment address: ' + (e && e.message || e)); }
  if (VC.TEST_OPEN) fail('VC.TEST_OPEN is true in the script. Every entry counts as live and subjects are tagged [TEST]. Set it to false and deploy.');
  else pass('TEST_OPEN is off.');

  head('3. SENDING');
  try {
    if (typeof acSend !== 'function') fail('acSend is missing from this project, so no email can go out at all.');
    else {
      var provider = (typeof acSendProvider_ === 'function') ? String(acSendProvider_() || '') : '';
      if (!provider) note('acSend is there, but it does not report which provider it uses.');
      else pass('Sending through: ' + provider);
      if (!provider || provider === 'gmail') {
        var left = MailApp.getRemainingDailyQuota();
        fail('SEND_PROVIDER is not set, so everything is going out through Gmail. That is 100 recipients a day on a consumer account and a night costs two per guest, so it runs dry at about fifty people. Set SEND_PROVIDER to zohomail in Script Properties.');
        L.push('        ' + left + ' Gmail recipient(s) left today.');
      } else if (provider === 'zohomail') {
        /* The provider name is only a label. A dead refresh token reads
           exactly like a healthy one until the first send fails, and on
           the night that is every send. So actually buy a token. */
        var miss = ['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REFRESH_TOKEN'].filter(function (k) { return !props.getProperty(k); });
        if (miss.length) fail('Zoho is selected but these are not set: ' + miss.join(', ') + '. Every email will fail.');
        else if (typeof acZohoToken_ !== 'function') note('Cannot test the Zoho login from here: acZohoToken_ is not in this project.');
        else {
          try { acZohoToken_(); pass('Zoho login works. A fresh access token was issued just now, and it is cached for 55 minutes, so volume does not cost extra logins.'); }
          catch (zerr) { fail('Zoho is selected but the login FAILED, so every email tonight would bounce back unsent: ' + (zerr && zerr.message || zerr)); }
        }
        if (!props.getProperty('ZOHO_ACCOUNT_ID')) note('ZOHO_ACCOUNT_ID is not saved yet. The first send looks it up and writes it down, which costs one extra call and nothing after that.');
        L.push('        Zoho is an hourly ceiling, 50 to 500 by reputation, not a daily one. A refused email is retried on the next tick for ' + VC_GIVEUP_HOURS + ' hours, and the morning report names anyone still missing.');
        /* The send log is the second biggest cost per email after the call
           to Zoho itself, and on a big night it is the one worth knowing
           about, because notified on the party tab already records what
           went out. */
        try {
          if (typeof SEND === 'object' && SEND.LOG_TAB && SEND.LOG_OK) {
            var lg = ss.getSheetByName(SEND.LOG_TAB) || SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SEND.LOG_TAB);
            var lrows = lg ? lg.getLastRow() : 0;
            L.push('        Every send also writes a row to the ' + SEND.LOG_TAB + ' tab (' + lrows + ' rows). On a night of several hundred, SEND.LOG_OK = false logs only failures and takes about a third off the time each email costs.');
          }
        } catch (lerr) {}
      }
    }
  } catch (e) { fail('Could not check sending: ' + (e && e.message || e)); }

  head('4. DRIVE AND THE PHOTO HOST');
  try { DriveApp.getRootFolder().getName(); pass('Drive is reachable, so postcards can be saved.'); }
  catch (e) { fail('Drive is not authorised for this script: ' + (e && e.message || e)); }
  if (!props.getProperty('IMGBB_KEY')) fail('IMGBB_KEY is not set, so guests\' photos cannot be uploaded.');
  else pass('IMGBB_KEY is set.');

  head('5. THE VYBECHEK SHEET');
  var ss = null;
  try {
    ss = vcSs_();
    pass('Opened "' + ss.getName() + '".');
    L.push('        ' + ss.getUrl());
    if (!props.getProperty(VC.PROP_SHEET)) note('No ' + VC.PROP_SHEET + ' property, so the built-in sheet id is being used. That is fine as long as it is the right sheet.');
  } catch (e) { fail('Could not open the VybeChek sheet: ' + (e && e.message || e)); }

  head('6. THE PARTY TABS');
  if (ss) {
    var reg = ss.getSheetByName(VC.REG_PARTIES);
    if (!reg || reg.getLastRow() < 2) fail('No parties are registered in ' + VC.REG_PARTIES + '.');
    else {
      reg.getRange(2, 1, reg.getLastRow() - 1, 7).getValues().forEach(function (r) {
        var tab = String(r[6]), sh = ss.getSheetByName(tab);
        if (!sh || String(r[5]).toLowerCase() === 'archived') return;
        L.push('');
        try {
          var cfg = vcReadParty_(sh), st = vcNightStatus_(sh, cfg);
          L.push('  ' + tab + ' (' + (cfg.edition_date || 'no date') + '): ' + st.text);
          L.push('        Next: ' + st.next);
          /* Read the heading row raw: vcHeaders_ would add the missing ones
             before we could see them. They are added on first use anyway, so
             this is worth knowing rather than worth stopping for. */
          var raw = sh.getRange(VC.ENTRY_ROW, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0]
                      .map(function (h) { return String(h).trim(); });
          var missing = VC.ENTRY_COLS.filter(function (c) { return raw.indexOf(c) === -1; });
          if (missing.length) note(tab + ': no column yet for ' + missing.join(', ') + '. They are added automatically the first time the tab is read, so nothing is lost.');
          /* The timer already has its own section above. */
          st.fixes.forEach(function (f) { if (!/five-minute timer/.test(f)) fail(tab + ': ' + f); });
          st.notes.forEach(function (f) { note(tab + ': ' + f); });
          /* What the page itself would receive. */
          try {
            var out = vcHandleConfig({ parameter: { party: cfg.party_id } });
            var got = JSON.parse(out.getContent ? out.getContent() : out.text);
            if (!got || !got.party_name) fail(tab + ': the page would get nothing usable back from vybechek_config.');
            else pass(tab + ': the page would get "' + got.party_name + '", state ' + got.state + (got.now_ms ? ', with the script clock' : ', WITHOUT the script clock, so stamps would use the phone'));
          } catch (ce) { fail(tab + ': vybechek_config threw, so the page would fall back to its own block. ' + (ce && ce.message || ce)); }
        } catch (e) { fail(tab + ': could not be read, ' + (e && e.message || e)); }
      });
    }
  }

  if (alsoMail === true) {
    head('7. THE SAMPLE EMAILS');
    try { vcSendSamples(); pass('Three samples sent to ' + VC_SAMPLES_TO + '.'); }
    catch (e) { fail('Samples did not send: ' + (e && e.message || e)); }
  }

  L.unshift('VYBECHEK PREFLIGHT  ' + Utilities.formatDate(new Date(), VC.TZ, 'EEE d MMM, h:mm a'));
  L.push('', bad ? '=== ' + bad + ' thing' + (bad === 1 ? '' : 's') + ' would break tonight. Fix the FAIL lines above.'
                : warn ? '=== Nothing is broken. ' + warn + ' note' + (warn === 1 ? '' : 's') + ' worth reading.'
                       : '=== Everything checks out.');
  Logger.log(L.join('\n'));
  /* The lines are what you read; the counts ride along for anything that
     calls this rather than reads it, such as vcTestAll. */
  L.fail = bad; L.warn = warn;
  return L;
}

/* ═══ THE NIGHT LOG ═══════════════════════════════════════════════
   One row per party night on the _Editions tab of the VybeChek sheet:
   what the night was set up as (date, venue, flyer, lineup, every prize
   and how it is claimed) and how it went (entries, postcards, shares,
   winners, the crowd's vybe, the DJ ranking, the postcards folder).

   It writes itself twice: at the draw, and again the morning after with
   the final numbers. So when you change a party's tab to the next
   night, the last one is already on record. A night keeps ONE row:
   the second write updates the first. Columns you add yourself (notes,
   takings, anything) are never touched.

     vcLogNights()            log every party's current night now. Run it
                              BEFORE you change a tab if that night has
                              not been through a draw with this code.
     vcLogNight('South Social')   the same, for one tab */
var VC_NIGHT_COLS_ = ['party_id', 'party', 'night', 'edition_name', 'venue', 'address', 'start_time', 'draw_time', 'flyer_url',
  'lineup', 'prizes', 'how_to_claim', 'prizes_shown', 'vybecheks', 'in_draw', 'postcards', 'tapped_share', 'shared_on',
  'winners', 'results_emailed', 'vybe_average', 'vybe_by_item', 'top_dj', 'dj_picks', 'postcards_folder', 'status', 'logged_at'];

function vcNightTab_() {
  var ss = vcSs_(), sh = ss.getSheetByName(VC.REG_EDITIONS);
  if (!sh) sh = ss.insertSheet(VC.REG_EDITIONS);
  var width = Math.max(sh.getLastColumn(), 1);
  var heads = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
  if (sh.getLastRow() <= 1) {
    /* Nothing logged yet: lay out the header in the order above. */
    heads = VC_NIGHT_COLS_.slice();
    sh.getRange(1, 1, 1, Math.max(width, heads.length)).clearContent();
    sh.getRange(1, 1, 1, heads.length).setValues([heads]);
  } else {
    /* Rows already there: keep them, add only the columns that are missing. */
    var add = VC_NIGHT_COLS_.filter(function (c) { return heads.indexOf(c) === -1; });
    if (add.length) {
      heads = heads.filter(String);
      sh.getRange(1, heads.length + 1, 1, add.length).setValues([add]);
      heads = heads.concat(add);
    }
  }
  try { vcStyleHeader_(sh, 1, heads.length); sh.setFrozenRows(1); } catch (e) {}
  return { sh: sh, heads: heads };
}

/* Everything about one night, read off the party's tab as it stands. */
function vcNightRecord_(sh, status) {
  var cfg = vcReadParty_(sh), headers = vcHeaders_(sh);
  var night = String(cfg.edition_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night)) return null;
  var col = {}; headers.forEach(function (h, i) { if (h) col[h] = i; });
  var get = function (r, n) { var v = col[n] === undefined ? '' : r[col[n]]; return v === null || v === undefined ? '' : v; };
  var str = function (v) { return String(v === null || v === undefined ? '' : v).trim(); };
  var t = { n: 0, inDraw: 0, cards: 0, shared: 0, won: 0, told: 0 }, apps = {}, djs = {}, items = {}, order = [], sum = 0, sn = 0;
  var last = sh.getLastRow();
  (last > VC.ENTRY_ROW ? sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues() : []).forEach(function (r) {
    var ed = get(r, 'edition_date'); if (ed instanceof Date) ed = Utilities.formatDate(ed, 'Africa/Lagos', 'yyyy-MM-dd');
    var st = str(get(r, 'draw_state')).toLowerCase();
    if (String(ed) !== night || !str(get(r, 'entry_id')) || st === 'test') return;
    t.n++;
    if (st === 'in' || st === 'won') t.inDraw++;
    if (st === 'won') t.won++;
    if (str(get(r, 'card_url'))) t.cards++;
    if (str(get(r, 'notified')).toLowerCase() === 'yes') t.told++;
    var sh0 = str(get(r, 'shared_on'));
    if (sh0) { t.shared++; sh0.split(/[,\s|]+/).forEach(function (a) { a = a.toLowerCase(); if (a) apps[a] = (apps[a] || 0) + 1; }); }
    var sc = parseFloat(get(r, 'vybe_score')); if (!isNaN(sc)) { sum += sc; sn++; }
    str(get(r, 'answers')).split('|').forEach(function (part) {
      var m = /^\s*(.+?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(part); if (!m) return;
      if (!items[m[1]]) { items[m[1]] = [0, 0]; order.push(m[1]); }
      items[m[1]][0] += parseFloat(m[2]); items[m[1]][1]++;
    });
    str(get(r, 'dj_picks')).split(',').forEach(function (d) { d = d.trim(); if (d) djs[d] = (djs[d] || 0) + 1; });
  });
  var ranked = function (o) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a] || (a < b ? -1 : 1); }); };
  var one = function (n) { return Math.round(n * 10) / 10; };
  var djOrder = ranked(djs), folder = '';
  try { if (t.cards) folder = vcDriveFolder_(sh.getName(), night).getUrl(); } catch (e) {}
  var prizes = cfg.prizes || [];
  return {
    party_id: str(cfg.party_id), party: str(cfg.party_name), night: night, edition_name: str(cfg.edition_name),
    venue: str(cfg.edition_venue || cfg.venue), address: str(cfg.edition_address || cfg.address),
    start_time: str(cfg.edition_time || cfg.start_time), draw_time: str(cfg.draw_time), flyer_url: str(cfg.flyer_url),
    lineup: (cfg.djs || []).join(', '),
    prizes: prizes.map(function (p) { return (p.count + ' ' + (p.count === 1 ? p.unit : p.name)).replace(/\.+$/, '') + (p.by ? ' (from ' + p.by + ')' : ''); }).join('; '),
    how_to_claim: prizes.filter(function (p) { return p.claim; }).map(function (p) { return p.unit.replace(/\.+$/, '') + ': ' + p.claim; })
                    .concat(cfg.claim_note ? ['everything else: ' + cfg.claim_note] : []).join('; '),
    prizes_shown: vcPrizesHidden_(cfg) ? 'no' : 'yes',
    vybecheks: t.n, in_draw: t.inDraw, postcards: t.cards, tapped_share: t.shared,
    shared_on: ranked(apps).map(function (a) { return a + ' ' + apps[a]; }).join(', '),
    winners: t.won, results_emailed: t.told,
    vybe_average: sn ? one(sum / sn) : '',
    vybe_by_item: order.map(function (k) { return k + ' ' + one(items[k][0] / items[k][1]); }).join(', '),
    top_dj: djOrder[0] || '', dj_picks: djOrder.map(function (d) { return d + ' ' + djs[d]; }).join(', '),
    postcards_folder: folder, status: status || 'logged',
    logged_at: Utilities.formatDate(new Date(), 'Africa/Lagos', 'yyyy-MM-dd HH:mm')
  };
}

/* Writes or updates the night's one row. Returns the row number, or 0 if there was nothing to log. */
function vcLogNight(tabName, status) {
  var sh = vcSs_().getSheetByName(String(tabName || ''));
  if (!sh) throw new Error('No tab "' + tabName + '"');
  var rec = vcNightRecord_(sh, status);
  if (!rec) { Logger.log(tabName + ': no party date is set, so there is no night to log.'); return 0; }
  var tab = vcNightTab_(), log = tab.sh, heads = tab.heads;
  var cId = heads.indexOf('party_id'), cNight = heads.indexOf('night'), row = 0, last = log.getLastRow();
  if (last > 1) {
    var have = log.getRange(2, 1, last - 1, heads.length).getValues();
    for (var i = 0; i < have.length; i++) {
      var n = have[i][cNight]; if (n instanceof Date) n = Utilities.formatDate(n, 'Africa/Lagos', 'yyyy-MM-dd');
      if (String(have[i][cId]).trim() === rec.party_id && String(n).trim() === rec.night) { row = i + 2; break; }
    }
  }
  if (!row) row = Math.max(last, 1) + 1;
  /* A row marked final is the settled record. A later, weaker write does not undo it. */
  var cSt = heads.indexOf('status');
  var was = cSt > -1 && row <= last ? String(log.getRange(row, cSt + 1).getValue() || '') : '';
  if (was === 'final' && rec.status !== 'final') rec.status = 'final';
  heads.forEach(function (h, c) {
    if (rec[h] === undefined) return;                       // a column of your own: left alone
    log.getRange(row, c + 1).setNumberFormat('@').setValue(vcSafe_(rec[h], 900));
  });
  Logger.log(rec.party + ', ' + rec.night + ': logged on ' + VC.REG_EDITIONS + ' row ' + row + ' (' + rec.vybecheks + ' vybecheks, ' + rec.winners + ' winners, ' + rec.status + ')');
  return row;
}

/* Every party's current night, now. */
function vcLogNights() {
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES), done = 0;
  if (!reg || reg.getLastRow() < 2) { Logger.log('No parties in ' + VC.REG_PARTIES); return 0; }
  reg.getRange(2, 1, reg.getLastRow() - 1, 7).getValues().forEach(function (t) {
    var tab = String(t[6]);
    if (!ss.getSheetByName(tab)) return;
    try { if (vcLogNight(tab)) done++; } catch (e) { Logger.log(tab + ': not logged, ' + (e && e.message || e)); }
  });
  Logger.log(done + ' night(s) logged on ' + VC.REG_EDITIONS + '.');
  return done;
}

/* Run once. Replaces any earlier timer with the single 5 minute clock. */
function vcInstallMailTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var h = t.getHandlerFunction();
    if (h === 'vcSendPendingEntryMails' || h === 'vcTick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('vcTick').timeBased().everyMinutes(5).create();
  Logger.log('Installed: vcTick runs every 5 minutes. It draws 10 minutes before the draw time and emails results at the draw time.');
}

/* ═══ THE DRAW ════════════════════════════════════════════════════
   drawVybeChek('South Social') after close. Only the current
   edition is considered. Winners are marked in the sheet. Sending is
   a separate step so nothing goes out by accident. */

/* ═══ WHICH PRIZE EACH WINNER GETS ════════════════════════════════
   The people are already shuffled. This decides which prize sits in
   each position, and it only ever matters when there are more prizes
   than people. When there are at least as many people as prizes every
   prize goes out whatever the rule, so all three agree.

     share   (the default) every prize line gives up the same share of
             itself. 30 power banks, 50 fans, 20 tickets, 100 totes and
             100 hats in front of 60 people sends out 6, 10, 4, 20 and
             20: a fifth of each. The stock runs down evenly, so it
             lasts the same number of nights across the board and the
             mix a guest sees is the mix the sponsor supplied.

     even    one from each line in turn. Equal chance at every prize,
             but the small lines empty first: the same night sends out
             12 of each, which is 60 per cent of the tickets and 12 per
             cent of the hats.

     order   what this did before. Straight down the PRIZES rows, top
             first. Right when the rows are deliberate tiers and you
             want the top one handed out first. Wrong when the rows are
             just stock: that same night would send out 30 power banks,
             30 fans and nothing else at all.

   To change it, type  prize_spread  in any spare label cell above the
   entries, with share, even or order in the cell to its right. */
function vcSlots_(cfg, heads) {
  var ps = (cfg.prizes || []).filter(function (p) { return p && p.name; });
  var total = ps.reduce(function (t, p) { return t + (p.count || 0); }, 0);
  var give = Math.min(heads, total);
  var rule = String(cfg.prize_spread || 'share').trim().toLowerCase();
  var slots = [], i, k, j;

  /* Enough prizes for everyone, or one prize line only: nothing to decide. */
  if (give >= total || ps.length < 2 || rule === 'order') {
    ps.forEach(function (p) { for (var q = 0; q < p.count; q++) slots.push(vcPrizeWonText_(p)); });
    return slots.slice(0, give);
  }

  if (rule === 'even') {
    var left = ps.map(function (p) { return p.count; });
    while (slots.length < give) {
      var any = false;
      for (j = 0; j < ps.length && slots.length < give; j++) {
        if (left[j] > 0) { left[j]--; slots.push(vcPrizeWonText_(ps[j])); any = true; }
      }
      if (!any) break;
    }
    return slots;
  }

  /* share. Each line's exact entitlement, then the leftover places go to
     the biggest fractions first, so the totals always add up to give. */
  var exact = ps.map(function (p) { return p.count * give / total; });
  var base = exact.map(Math.floor);
  var used = base.reduce(function (a, b) { return a + b; }, 0);
  var rem = exact.map(function (e, x) { return { i: x, r: e - base[x] }; })
                 .sort(function (a, b) { return (b.r - a.r) || (a.i - b.i); });
  for (k = 0; k < give - used && rem.length; k++) base[rem[k % rem.length].i]++;
  for (i = 0; i < ps.length; i++) for (k = 0; k < base[i]; k++) slots.push(vcPrizeWonText_(ps[i]));
  return slots;
}

function drawVybeChek(tabName, howMany) {
  var ss = vcSs_();
  var sh = ss.getSheetByName(tabName);
  if (!sh) throw new Error('No tab "' + tabName + '"');
  var cfg = vcReadParty_(sh);
  var n = howMany || cfg.reward_count || 5;

  var headers = vcHeaders_(sh);
  var cEd = headers.indexOf('edition_date'), cSt = headers.indexOf('draw_state');
  var cCard = headers.indexOf('card_url'), cCards = headers.indexOf('card_urls');
  var last = sh.getLastRow();
  if (last <= VC.ENTRY_ROW) return [];

  var data = sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues();
  var pool = [];
  data.forEach(function (r, i) {
    var ed = r[cEd];
    if (ed instanceof Date) ed = Utilities.formatDate(ed, 'Africa/Lagos', 'yyyy-MM-dd');
    /* Only people whose postcard was made are in the draw. An entry with
       no postcard never had anything to post. */
    var card = String((cCards > -1 ? r[cCards] : '') || (cCard > -1 ? r[cCard] : '') || '').trim();
    if (String(ed) === String(cfg.edition_date) && String(r[cSt]) === 'in' && card) pool.push({ row: VC.ENTRY_ROW + 1 + i, data: r });
  });

  for (var i = pool.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
  }
  var winners = pool.slice(0, n);
  var slots = vcSlots_(cfg, winners.length);
  var cPz = headers.indexOf('prize_won'), cId = headers.indexOf('entry_id');
  winners.forEach(function (w, k) { w.prize = slots[k] || ''; });
  /* Written in bulk. A cell at a time is three operations per winner here
     and two whole-column searches of _All on top, which at five hundred
     winners is thousands of round trips and a run that never finishes.
     Each column is read once, patched in memory and written once. */
  if (winners.length) {
    var lo = winners[0].row, hi = winners[0].row;
    winners.forEach(function (w) { if (w.row < lo) lo = w.row; if (w.row > hi) hi = w.row; });
    var span = hi - lo + 1;
    var stRng = sh.getRange(lo, cSt + 1, span, 1), stVals = stRng.getValues(), stBg = stRng.getBackgrounds();
    winners.forEach(function (w) { stVals[w.row - lo][0] = 'won'; stBg[w.row - lo][0] = '#dedc00'; });
    stRng.setValues(stVals); stRng.setBackgrounds(stBg);
    if (cPz > -1) {
      var pzRng = sh.getRange(lo, cPz + 1, span, 1), pzVals = pzRng.getValues();
      winners.forEach(function (w) { pzVals[w.row - lo][0] = w.prize; });
      pzRng.setValues(pzVals);
    }
    if (cId > -1) {
      vcAllSetMany_(winners.map(function (w) {
        return { id: String(w.data[cId] || ''), fields: { draw_state: 'won', prize_won: w.prize } };
      }).filter(function (r) { return r.id; }));
    }
  }

  Logger.log('%s winners for %s on %s', winners.length, tabName, cfg.edition_date);
  var out = winners.map(function (w) {
    return { id: cId > -1 ? String(w.data[cId] || '') : '', name: w.data[headers.indexOf('first_name')], email: w.data[headers.indexOf('email')], instagram: w.data[headers.indexOf('instagram')], prize: w.prize,
             shared: headers.indexOf('shared_on') > -1 ? String(w.data[headers.indexOf('shared_on')] || '') : '' };
  });
  /* The permanent record first, so it exists even if the email fails. */
  var nightFolder = '';
  try { if (/^\d{4}-\d{2}-\d{2}$/.test(String(cfg.edition_date || ''))) nightFolder = vcDriveFolder_(tabName, String(cfg.edition_date)).getUrl(); } catch (eF) {}
  try { Logger.log(vcSaveResults_(cfg, out, pool.length, nightFolder) + ' winner(s) written to ' + VC_RESULTS_TAB); }
  catch (eR) { Logger.log('Results were not saved to ' + VC_RESULTS_TAB + ': ' + eR.message + '. The winners are still marked on the party tab.'); }
  try { vcLogNight(tabName, 'drawn'); } catch (eL) { Logger.log('The night was not logged: ' + eL.message + '. The draw itself is done.'); }
  try { vcWinnersAlert_(cfg, out, pool.length, tabName); }
  catch (e) { Logger.log('Winner alert did not send: ' + e.message + '. The winners are still marked in the sheet.'); }
  return out;
}

/* ═══ WHO GETS THE TEAM'S COPY ════════════════════════════════════
   info@afrocue.xyz and afrocueonline@gmail.com always do (VC.WINNER_ALERT).
   To add someone for one party, type their address in that party's tab
   beside  team_emails  (E8). Several go in the same cell, separated by
   commas. This email carries winners' real names and email addresses,
   so only add people who should see them. */
function vcTeamList_(cfg) {
  var seen = {}, out = [];
  VC.WINNER_ALERT.concat(String((cfg && cfg.team_emails) || '').split(/[,;\s]+/)).forEach(function (a) {
    a = String(a || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a) || seen[a]) return;
    seen[a] = 1; out.push(a);
  });
  return out;
}

/* ═══ THE RESULTS, KEPT ON THE SHEET ═══════════════════════════════
   Every draw writes its winners to one tab, _Results, in the VybeChek
   sheet: one row per winner, newest night at the bottom. It is the
   permanent record of who won what, on which night, and how they claim
   it. The "collected" and "note" columns are yours to fill in at the
   claim desk; nothing overwrites them. A winner already on the tab for
   that night is not written twice. */
var VC_RESULTS_TAB = '_Results';
var VC_RESULTS_COLS_ = ['drawn_at', 'party', 'night', 'prize', 'first_name', 'email', 'instagram', 'tapped_share',
                        'how_to_claim', 'collected', 'note', 'entries_in_pool', 'postcards_folder', 'entry_id'];

function vcResultsTab_() {
  var ss = vcSs_(), sh = ss.getSheetByName(VC_RESULTS_TAB);
  if (!sh) {
    sh = ss.insertSheet(VC_RESULTS_TAB);
    sh.getRange(1, 1, 1, VC_RESULTS_COLS_.length).setValues([VC_RESULTS_COLS_]).setFontWeight('bold').setBackground('#111111').setFontColor('#dedc00');
    try { sh.setFrozenRows(1); } catch (e) {}
  }
  return sh;
}

function vcSaveResults_(cfg, winners, poolSize, folderUrl) {
  if (!winners || !winners.length) return 0;
  var sh = vcResultsTab_();
  var heads = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(function (h) { return String(h).trim(); });
  var have = {}, cId = heads.indexOf('entry_id'), cNight = heads.indexOf('night'), last = sh.getLastRow();
  if (last > 1 && cId > -1) sh.getRange(2, 1, last - 1, heads.length).getValues().forEach(function (r) {
    var n = r[cNight]; if (n instanceof Date) n = Utilities.formatDate(n, 'Africa/Lagos', 'yyyy-MM-dd');
    have[String(n) + '|' + String(r[cId])] = 1;
  });
  var now = Utilities.formatDate(new Date(), 'Africa/Lagos', 'yyyy-MM-dd HH:mm'), added = 0;
  winners.forEach(function (w) {
    if (w.id && have[String(cfg.edition_date) + '|' + w.id]) return;
    var rec = { drawn_at: now, party: cfg.party_name, night: String(cfg.edition_date || ''), prize: w.prize || '',
                first_name: w.name || '', email: w.email || '', instagram: String(w.instagram || '').replace(/^'/, ''),
                tapped_share: w.shared || '', how_to_claim: vcClaimFor_(cfg, w.prize), collected: '', note: '',
                entries_in_pool: poolSize, postcards_folder: folderUrl || '', entry_id: w.id || '' };
    sh.appendRow(heads.map(function (h) { return rec[h] === undefined ? '' : vcSafe_(rec[h], 400); }));
    added++;
  });
  return added;
}

/* The team's copy, with the real names, emails and handles. The public
   result emails hide these. */
function vcWinnersAlert_(cfg, winners, poolSize, tabName) {
  var P = 'margin:0 0 12px;font-family:' + AC.SANS + ';font-size:14.5px;line-height:1.55;color:' + AC.INK + ';';
  var n = 0;
  var line = function (w) {
    var h = String(w.instagram || '').replace(/^'/, '');
    return '<p style="' + P + '"><b>' + (++n) + '. ' + acEsc(w.name) + '</b><br>' +
      '<a href="mailto:' + acEsc(w.email) + '" style="color:' + AC.INK + ';">' + acEsc(w.email) + '</a>' +
      (h ? '<br>' + acEsc(h) : '') + (w.prize ? '<br>Won ' + acEsc(w.prize) : '') +
      (w.shared !== undefined ? '<br>' + (w.shared ? 'Tapped share: ' + acEsc(w.shared) : 'Did not tap a share button') : '') + '</p>';
  };
  /* One heading per prize, then its winners, then how that prize is claimed. */
  var head = function (label, count, p) {
    return '<p style="margin:18px 0 10px;padding-top:14px;border-top:1px solid #e3e0d8;font-family:' + AC.SANS + ';font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:' + AC.INK + ';">' +
      acEsc(label) + ' &nbsp;&middot;&nbsp; ' + count + (count === 1 ? ' winner' : ' winners') + '</p>' +
      (p && (p.claim || cfg.claim_note) ? '<p style="margin:0 0 12px;font-family:' + AC.SANS + ';font-size:14px;line-height:1.5;color:' + AC.MUTE + ';">To claim: ' + acEsc(p.claim || cfg.claim_note) + '</p>' : '');
  };
  var rows = winners.length ? vcByPrize_(cfg, winners, line, head)
    : '<p style="margin:0;font-family:' + AC.SANS + ';font-size:14.5px;color:' + AC.MUTE + ';">Nobody entered this edition.</p>';
  /* Every postcard made that night, in one Drive folder. */
  var folder = '';
  try { if (tabName && /^\d{4}-\d{2}-\d{2}$/.test(String(cfg.edition_date || ''))) folder = vcDriveFolder_(tabName, String(cfg.edition_date)).getUrl(); } catch (e) {}
  var given = (cfg.prizes || []).reduce(function (t, p) { return t + p.count; }, 0);
  var html = acShell({
    title: 'VybeChek winners', note: 'VybeChek™', list: false,
    preheader: winners.length + ' winners picked for ' + cfg.party_name + '.',
    why: 'Internal copy for the AfroCue team.',
    blocks: [
      acOpen({ date: vcNiceDate_(cfg.edition_date), headline: acEsc(winners.length + ' winners picked.'),
        lines: [acEsc(cfg.party_name) + ', ' + acEsc(cfg.reward_line) + '. ' + poolSize + ' entries were in the pool.' +
                (winners.length < given ? ' There were ' + given + ' prizes and only ' + winners.length + ' entries to give them to, so the last prizes were not given out.' : '')] }),
      acRow(acLabel('The winners, prize by prize') + rows, AC_SPACE.BLOCK),
      folder ? acRow(acLabel('Every postcard from the night') +
        '<p style="' + P + '"><a href="' + acEsc(folder) + '" style="color:' + AC.INK + ';font-weight:700;">Open the Drive folder</a><br>' +
        '<span style="color:' + AC.MUTE + ';font-size:14px;">Anyone with this link can view it.</span></p>', AC_SPACE.BLOCK) : '',
      acPara('Everyone who entered in time is emailed their result at ' + acEsc(cfg.draw_time || 'the draw time') + '. This copy is for you only. Only first names are collected, so that is what is shown. The same list is saved on the ' + VC_RESULTS_TAB + ' tab of the VybeChek sheet, with a column to tick as prizes are collected.')
    ]});
  vcSendMail_(vcTeamList_(cfg), 'VybeChek winners: ' + cfg.party_name + ', ' + vcNiceDate_(cfg.edition_date), html);
}

/* ═══ THE RESULT EMAIL ════════════════════════════════════════════
   Built with the AfroCue letter (acShell) and sent with acSend, so it
   looks like the rest of the mail, goes out through the same account,
   and lands in the Sends log under source "vybechek". It is
   transactional: no unsubscribe link, a reply invitation instead. */

function vcNiceDate_(v) {
  if (!v) return '';
  var d = v instanceof Date ? v : new Date(String(v).length === 10 ? String(v) + 'T12:00:00' : v);
  if (isNaN(d)) return String(v);
  return Utilities.formatDate(d, 'Africa/Lagos', 'EEEE d MMMM');
}

/* "Their page": the party's spot on afrocue.xyz/parties, found from the
   handle in the sheet (organizer_handle, @thechibyverse). With no handle
   it is the parties page itself. */
function vcPartyUrl_(cfg) {
  var h = String(cfg.organizer_handle || '').replace(/^'?@?/, '').replace(/\s/g, '').toLowerCase();
  return acUrl('/parties.html' + (h ? '#' + h : ''));
}

/* The two calls to action in every VybeChek email: the party's Instagram in the
   button at the top, AfroCue's Instagram in the link at the foot. */
var VC_AFROCUE_IG = 'https://www.instagram.com/afro.cue/';
function vcIgUrl_(handle) {
  var h = String(handle || '').replace(/^'?@?/, '').replace(/[^\w.]/g, '');
  return h ? 'https://www.instagram.com/' + h + '/' : '';
}
function vcCta_(cfg) {
  var party = String(cfg.party_name || ''), ig = vcIgUrl_(cfg.organizer_handle);
  if (!ig) return { label: party.length > 18 ? 'The party' : party, url: vcPartyUrl_(cfg) };
  return { label: party.length > 18 ? 'Visit them on IG' : 'Visit ' + party + ' on IG', url: ig };
}
function vcPageLink_(cfg) {
  /* No underline. On white text in dark mode the rule sits right under the
     letters and reads as a scratch across them. The weight and the arrow say
     it is a link without one. */
  return acPara('<a href="' + VC_AFROCUE_IG + '" style="color:' + AC.INK + ';font-weight:700;text-decoration:none;">Visit AfroCue on IG &rarr;</a>');
}

/* A quiet panel of label and value pairs, the way a ticket stub reads. */
function vcPanel_(rows) {
  var inner = rows.map(function (r, i) {
    return '<tr><td style="padding:' + (i ? '12px' : '0') + ' 0 0;font-family:' + AC.SANS + ';">' +
      '<p style="margin:0 0 3px;font-size:10px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:' + AC.FAINT + ';">' + acEsc(r[0]) + '</p>' +
      '<p style="margin:0;font-size:17px;font-weight:700;line-height:1.3;color:' + AC.INK + ';">' + acEsc(r[1]) + '</p></td></tr>';
  }).join('');
  return acRow(acT() + ' style="background:' + AC.SOFT + ';border:1px solid ' + AC.EDGE + ';border-radius:10px;"><tr>' +
    '<td style="padding:16px 18px;">' + acT() + '>' + inner + '</table></td></tr></table>', AC_SPACE.BLOCK);
}

function vcCardBlock_(cardUrl, party, caption) {
  var urls = String(cardUrl || '').split('|').filter(String);
  if (!urls.length) return '';
  var imgs = urls.map(function (u, i) {
    return '<tr><td align="center"' + (i ? ' style="padding-top:12px;"' : '') + '>' +
      '<img src="' + acEsc(u) + '" width="300" alt="Your card ' + (i + 1) + ' from ' + acEsc(party) + '" ' +
      'style="display:block;width:300px;max-width:100%;height:auto;border:0;border-radius:14px;"></td></tr>';
  }).join('');
  return acRow('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' + imgs +
    (caption ? '<tr><td align="center" style="padding-top:10px;font-family:' + AC.SANS + ';font-size:12px;color:' + AC.MUTE + ';">' + acEsc(caption) + '</td></tr>' : '') +
    '</table>', AC_SPACE.BLOCK);
}

/* "You have won a cocktail at South Social." A prize that already names the party
   ("a ticket to South Social 4 Dec.") is not followed by the party again. */
function vcWonLine_(prize, party) {
  var p = String(prize || '').replace(/\.+$/, '');
  var named = party && p.toLowerCase().indexOf(String(party).toLowerCase()) > -1;
  return 'You have won ' + acEsc(p) + (named ? '' : ' at ' + acEsc(party)) + '.';
}

/* The draw result. Winner or not this time. */
/* Both result subjects in one place, so every sender agrees.
   Everyone who did not win is asked to look; a winner is told outright. */
function vcResultSubject_(cfg, won) {
  return won ? 'You won at ' + cfg.party_name : 'See if you won at ' + cfg.party_name;
}

/* wl, when the caller passes it, says how many won and how many of them
   are named in the block: { total: 62, shown: 12 }. Left out, the list is
   taken to be the whole of it, which is how the sample mails call this. */
function vcMailHtml_(cfg, name, won, winners, prizeWon, wl, cardUrl_) {
  var party = cfg.party_name, prize = cfg.reward_line, at = cfg.draw_time || 'the end of the night';
  var total = wl && wl.total != null ? wl.total : null;
  var full = winners ? (total === null || (wl.shown || 0) >= total) : false;
  var rest = winners && total !== null ? total - (wl.shown || 0) : 0;
  /* "Your name is on that list" has to be true. It is only true when every
     winner is named, so a trimmed list or no list at all says the count. */
  var lines = won
    ? [full ? 'Your name is on that list.'
            : (total ? 'You are one of ' + total + ' winners tonight.' : 'You won.'),
       prizeWon ? vcWonLine_(prizeWon, party)
                : 'You have won ' + (cfg.reward_count === 1 ? 'the ' : 'one of the ') + acEsc(prize) + ' from ' + acEsc(party) + '.']
    : [full ? 'Your name is not on that list.'
            : (total ? 'You are not one of the ' + total + ' winners this time.' : 'Your name did not come out.'),
       'Do another VybeChek\u2122 at the next one' + (name ? ', ' + acEsc(name) : '') + '.'];
  /* Proof, not headline. Everyone opened this to find out about themselves,
     so the verdict goes first and the list sits under it as the receipt. The
     names are part-hidden and unreadable by design, so they are set quiet. */
  var winBlock = winners ? acRow(
      acLabel('The ' + party + ' draw, ' + at) +
      '<p style="margin:0 0 10px;font-family:' + AC.SANS + ';font-size:12px;font-weight:600;line-height:1.85;color:' + AC.MUTE + ';">' + winners + '</p>' +
      (rest > 0 ? '<p style="margin:0 0 10px;font-family:' + AC.SANS + ';font-size:17px;font-weight:700;line-height:1.5;color:' + AC.MUTE + ';">and ' + rest + ' more</p>' : '') +
      '<p style="margin:0;font-family:' + AC.SANS + ';font-size:12px;line-height:1.6;color:' + AC.FAINT + ';">Names are part-hidden on purpose.</p>',
      AC_SPACE.BLOCK) : '';
  /* Everyone won, so there is no list and nothing to prove with one. The
     night's size says it instead, above the verdict. */
  var countBlock = (!winners && total) ? acRow(
      acLabel('The ' + party + ' draw, ' + at) +
      '<p style="margin:0;font-family:' + AC.SANS + ';font-size:17px;font-weight:800;line-height:1.4;color:' + AC.INK + ';">' +
        total + (total === 1 ? ' person won tonight.' : ' people won tonight.') + '</p>',
      AC_SPACE.BLOCK) : '';
  /* The campaign: everyone who did not win gets the brand's sign-up
     offer, and everyone hears about the December giveaway. */
  var camp = vcCampaignFor_(cfg);
  var campBox = camp && !won ? vcCampaignBox_(camp) : '';
  var giveaway = camp && camp.giveaway_line ? acPara(acEsc(camp.giveaway_line)) : '';
  return acShell({
    title: vcResultSubject_(cfg, won), note: 'VybeChek\u2122', list: false,
    cta: vcCta_(cfg),
    preheader: won ? 'You won. Keep this email.' : 'The names are in. Your card is in here too.',
    why: 'You did a VybeChek\u2122 at ' + party + (cfg.edition_venue ? ', ' + cfg.edition_venue : '') + '.',
    blocks: [
      acOpen({ date: vcNiceDate_(cfg.edition_date), greet: name || 'Hi',
               headline: won ? 'You won.' : 'Not this time.', lines: lines }),
      won ? vcPanel_([['Your prize', prizeWon ? prizeWon.charAt(0).toUpperCase() + prizeWon.slice(1) : (cfg.reward_count === 1 ? 'The ' : 'One of the ') + prize],
                      ['To claim it', vcClaimFor_(cfg, prizeWon)]]) : '',
      winBlock,
      countBlock,
      cardUrl_ ? vcCardBlock_(cardUrl_, party, 'Your postcard from the night.') : '',
      won ? acPara('Tag ' + acEsc(vcTagLine_(cfg)) + ' when you post it.') : '',
      campBox,
      giveaway,
      vcPageLink_(cfg),
      acSignoff(won ? 'Congratulations' : 'See you out there')
    ]});
}

/* The most recent real postcard on a party's tab, for samples and tests.
   Empty when nobody has entered yet, and the email simply has no picture. */
function vcAnyCard_(cfg) {
  try {
    var sh = vcTab_(cfg && cfg.party_id ? cfg.party_id : 'south-social');
    if (!sh) return '';
    var headers = vcHeaders_(sh), c = headers.indexOf('card_url'), last = sh.getLastRow();
    if (c < 0 || last <= VC.ENTRY_ROW) return '';
    var col = sh.getRange(VC.ENTRY_ROW + 1, c + 1, last - VC.ENTRY_ROW, 1).getValues();
    for (var i = col.length - 1; i >= 0; i--) {
      var u = String(col[i][0] || '').trim().split('|')[0];
      if (u) return u;
    }
  } catch (e) {}
  return '';
}

/* The handles to tag, the same two the page asks for. */
function vcTagLine_(cfg) {
  var a = String(cfg.organizer_handle || '').trim(), b = '@afro.cue';
  if (a && a.charAt(0) !== '@') a = '@' + a;
  return a ? a + ' and ' + b : b;
}

/* Sent the moment someone enters. */
function vcEntryMailHtml_(cfg, name, cardUrl) {
  var party = cfg.party_name, drawAt = cfg.draw_time || 'the end of the night';
  var lines = [
    'Thank you for doing a VybeChek\u2122' + (name ? ', ' + acEsc(name) : '') + '.',
    'Your card is below. Treat it as your postcard from tonight.'
  ];
  return acShell({
    title: 'Welcome to ' + party, note: 'VybeChek\u2122', list: false,
    cta: vcCta_(cfg),
    preheader: 'You are in the draw. Here is your postcard from tonight.',
    why: 'You did a VybeChek\u2122 at ' + party + (cfg.edition_venue ? ', ' + cfg.edition_venue : '') + '.',
    blocks: [
      acOpen({ date: vcNiceDate_(cfg.edition_date), greet: name || 'Hi', headline: 'Welcome to ' + acEsc(party) + ' tonight.', lines: lines }),
      vcPanel_([['The draw', vcRewardShown_(cfg, true) + (cfg.campaign ? ', from ' + cfg.campaign.partner_name : '')], ['Picked at', drawAt], ['The result', 'In your inbox, win or lose']]),
      /* The campaign brand is named here, with no code: the code waits for the 1AM email. */
      cfg.campaign ? acPara('Tonight’s prizes come from ' + acEsc(cfg.campaign.partner_name) + ', VybeChek’s December partner.' +
        (cfg.campaign.adult_note ? ' ' + acEsc(cfg.campaign.adult_note) : '')) : '',
      vcCardBlock_(cardUrl, party, 'Your postcard from tonight.'),
      acPara('Now make it a story. Press and hold the card to save it, open Instagram, add it to your Story, and put the music on.'),
      acPara('Tag ' + acEsc(vcTagLine_(cfg)) + ' so we can repost you.'),
      vcPageLink_(cfg),
      acSignoff('Enjoy the night')
    ]});
}

/* For anyone who entered outside the draw: before the party goes live
   (early), after entries closed (late), or once it has ended (over). */
function vcOffMailHtml_(cfg, name, cardUrl, why) {
  var party = cfg.party_name, w = vcWindow_(cfg);
  var when = w.start_label || vcNiceDate_(cfg.edition_date);
  var head, lines, panelRows = null;
  if (why === 'early') {
    head = 'Not tonight.';
    lines = ['Thank you for taking a VybeChek\u2122' + (name ? ', ' + acEsc(name) : '') + '.',
      acEsc(party) + ' goes live on <b>' + acEsc(when) + '</b>. Come back then, do it again, and you are in the draw' + (vcPrizesHidden_(cfg) ? '' : ' for ' + acEsc(cfg.reward_line)) + '.'];
    panelRows = [['When', when], ['Where', [cfg.edition_venue, cfg.edition_address].filter(String).join(', ')], ['The draw', vcRewardShown_(cfg) + ', picked at ' + (cfg.draw_time || 'the end of the night')]];
  } else if (why === 'out') {
    head = 'Your card is ready.';
    lines = ['Thank you for doing a VybeChek\u2122 at ' + acEsc(party) + (name ? ', ' + acEsc(name) : '') + '.',
      'You chose to skip tonight\u2019s draw. Your card is below.'];
  } else if (why === 'late') {
    head = 'You just missed it.';
    lines = ['Thank you for doing a VybeChek\u2122 at ' + acEsc(party) + (name ? ', ' + acEsc(name) : '') + '.',
      'Entries closed at ' + acEsc(w.close_label || 'the cut-off') + ', so this one was not in the draw. Do it earlier next time and you are in.'];
  } else {
    head = 'That one is done.';
    lines = ['Thank you for the VybeChek\u2122' + (name ? ', ' + acEsc(name) : '') + '.',
      acEsc(party) + ' has ended and the draw is closed. Your card is below, and the party page has everything.'];
  }
  return acShell({
    title: head, note: 'VybeChek\u2122', list: false,
    cta: vcCta_(cfg),
    preheader: why === 'early' ? party + ' is not live yet. Here is when it is.' : 'Thank you for the VybeChek.',
    why: 'You did a VybeChek\u2122 at ' + party + '.',
    blocks: [
      acOpen({ date: vcNiceDate_(cfg.edition_date), greet: name || 'Hi', headline: head, lines: lines }),
      panelRows ? vcPanel_(panelRows) : '',
      vcCardBlock_(cardUrl, party, why === 'early' ? 'Your card, ready for the night.' : ''),
      vcPageLink_(cfg),
      acSignoff('See you out there')
    ]});
}

/* The morning after. */
function vcMorningMailHtml_(cfg, name, cardUrl) {
  var party = cfg.party_name;
  var lines = [
    'Thank you for coming out to ' + acEsc(party) + ', ' + (name ? acEsc(name) : 'and for doing a VybeChek\u2122') + '.',
    'Your card is below, in case it never made it to your story.'
  ];
  return acShell({
    title: 'Last night at ' + party, note: 'VybeChek\u2122', list: false,
    cta: vcCta_(cfg),
    preheader: 'Your card from ' + party + ', in case you missed posting it.',
    why: 'You did a VybeChek\u2122 at ' + party + (cfg.edition_venue ? ', ' + cfg.edition_venue : '') + '.',
    blocks: [
      acOpen({ greet: name || 'Hi', headline: 'Last night at ' + acEsc(party) + '.', lines: lines }),
      vcCardBlock_(cardUrl, party, ''),
      acPara('Still not posted? Save the card and put it on your story today.'),
      vcPageLink_(cfg),
      acSignoff('Until next time')
    ]});
}

function vcSendMail_(to, subject, html) {
  if (VC.TEST_OPEN) subject = '[TEST] ' + subject;
  var r = acSend(to, subject, html, acToText(html), { source: 'vybechek' });
  if (!r || !r.ok) throw new Error('VybeChek mail to ' + to + ' failed: ' + (r && r.error));
  return r;
}

/* How many winners are named in the result email before it becomes a
   count. Twelve keeps the verdict on the first phone screen. */
var VC_WIN_LIST_MAX = 12;

/* Pacing for the result emails.

   The clock is the governor, not the count. A run sends for as long as
   VC_RUN_MS allows and stops cleanly, so it goes as fast as the account
   actually goes instead of as fast as a number guessed in advance. Four
   minutes sits under both the five-minute gap between ticks and the six
   minutes at which Apps Script kills a run, so a run is never cut off
   between sending someone's email and writing down that it was sent,
   which is the one way a person could receive the same email twice.

   VC_SEND_PER_RUN is now only a safety valve, for a provider that wants
   a gentler drip. Type  send_per_run  on a tab with a number beside it to
   bring one party down. VC_GIVEUP_HOURS is how long an address must keep
   failing before it counts as a bad address rather than a capped one.

   Each run logs how long it took and the milliseconds a send cost, so the
   real throughput comes off your own account rather than an estimate. */
var VC_SEND_PER_RUN = 300;
var VC_RUN_MS = 4 * 60 * 1000;
/* The budget belongs to the whole execution, not to each thing in it. One
   tick serves every live party in turn and then sweeps the welcome mail, so
   a guard measured from the start of each piece lets three pieces take four
   minutes each and the run is killed at six. Set once at the top of the
   tick, read by everything under it. */
var VC_RUN_START_ = 0;
function vcRunMark_() { VC_RUN_START_ = Date.now(); return VC_RUN_START_; }
function vcRunLeft_() {
  if (!VC_RUN_START_) VC_RUN_START_ = Date.now();
  return VC_RUN_MS - (Date.now() - VC_RUN_START_);
}
var VC_GIVEUP_HOURS = 6;
/* How much longer than usual the morning report may wait for the result
   emails to finish going out before it sends anyway. */
var VC_REPORT_WAIT_MIN = 120;

function vcMask_(s) {
  s = String(s || '').trim();
  if (!s) return '';
  if (s.length <= 2) return s.charAt(0) + '*';
  return s.slice(0, 2) + new Array(Math.max(s.length - 2, 3) + 1).join('*');
}

/* The public winner list shows half of the first name and half of the
   email, never either in full: "Tobi / tobilagos@gmail.com" reads
   "To** / tobi*****@gmail.com". */
function vcHalf_(s) {
  s = String(s || '').trim();
  if (!s) return '';
  var keep = Math.max(1, Math.floor(s.length / 2));
  return s.slice(0, keep) + new Array(Math.max(s.length - keep, 2) + 1).join('*');
}
function vcHalfEmail_(e) {
  e = String(e || '').trim();
  var at = e.lastIndexOf('@');
  return at < 1 ? vcHalf_(e) : vcHalf_(e.slice(0, at)) + e.slice(at);
}

/* How many times a result email to one address has been refused tonight.
   Kept in script properties so a restart does not lose count, and only for
   this party and this date, so it never leaks into the next night. */
function vcTryKey_(cfg, to) {
  return 'vc_try_' + (cfg.party_id || '') + '_' + (cfg.edition_date || '') + '_' + String(to).toLowerCase();
}
function vcTryCount_(cfg, to) { return vcTryGet_(cfg, to).n; }
/* The record is  attempts|first attempt in ms, so giving up can be judged
   on how long it has been failing and not only on how many times. A run
   every five minutes reaches three attempts in a quarter of an hour, and
   an hourly sending cap needs an hour, so a count alone threw away people
   the cap would have let through on its own. */
function vcTryGet_(cfg, to) {
  try {
    var v = String(PropertiesService.getScriptProperties().getProperty(vcTryKey_(cfg, to)) || '');
    var p = v.split('|');
    return { n: parseInt(p[0], 10) || 0, first: parseInt(p[1], 10) || 0 };
  } catch (e) { return { n: 0, first: 0 }; }
}
function vcTrySet_(cfg, to, n, first) {
  try { PropertiesService.getScriptProperties().setProperty(vcTryKey_(cfg, to), String(n) + '|' + String(first || Date.now())); } catch (e) {}
}

function notifyVybeChek(tabName) {
  var sh = vcSs_().getSheetByName(tabName);
  if (!sh) throw new Error('No tab "' + tabName + '"');
  var cfg = vcReadParty_(sh);
  var headers = vcHeaders_(sh);
  var col = function (n) { return headers.indexOf(n); };
  var last = sh.getLastRow();
  if (last <= VC.ENTRY_ROW) return 0;

  var rows = sh.getRange(VC.ENTRY_ROW + 1, 1, last - VC.ENTRY_ROW, headers.length).getValues();
  var tonight = [];
  rows.forEach(function (r, i) {
    var ed = r[col('edition_date')];
    if (ed instanceof Date) ed = Utilities.formatDate(ed, 'Africa/Lagos', 'yyyy-MM-dd');
    if (String(ed) === String(cfg.edition_date)) tonight.push({ row: VC.ENTRY_ROW + 1 + i, r: r });
  });

  var wonRows = tonight.filter(function (e) { return String(e.r[col('draw_state')]) === 'won'; }).map(function (e) {
    var em = vcHalfEmail_(e.r[col('email')]);
    return { prize: col('prize_won') > -1 ? String(e.r[col('prize_won')] || '') : '',
             html: acEsc(vcHalf_(e.r[col('first_name')])) + (em ? ' &nbsp;/&nbsp; ' + acEsc(em) : '') };
  });
  /* The list of names is proof, for the people who did not win. When
     nobody lost there is nothing to prove, and on a big night the names
     are a wall to scroll past before your own result, so the block is
     trimmed and the rest become a count. */
  var lost = tonight.filter(function (e) { return String(e.r[col('draw_state')]) === 'in'; }).length;
  var shownRows = lost ? wonRows.slice(0, VC_WIN_LIST_MAX) : [];
  var winList = !shownRows.length ? ''
    : (vcPrizesHidden_(cfg) || (cfg.prizes || []).length < 2)
    ? shownRows.map(function (w) { return w.html; }).join('<br>')
    : vcByPrize_(cfg, shownRows, function (w) { return w.html + '<br>'; },
        function (label) { return '<span style="display:block;margin:10px 0 2px;font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:' + AC.MUTE + ';">' + acEsc(label) + '</span>'; });
  var winMeta = { total: wonRows.length, shown: shownRows.length };

  var sent = 0;
  var failed = 0;
  var held = 0;
  /* A run may last up to four minutes and the tick comes every five, and a
     trigger does not fire to the second. Without this, a slow run and the
     next tick can overlap, both read the same unsent rows, and both send
     them. The lock is taken for nothing: if another run holds it, this one
     steps aside and the next tick picks the queue up. */
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) { Logger.log('A send run is already going. This tick stands down.'); return 0; }
  try {
  /* The queue is paced. Sending five hundred in one go fails twice over:
     the provider throttles a burst it did not expect, and Apps Script kills
     a run at six minutes, which can cut between a send and the cell that
     records it and so send one person the same email twice. A ceiling per
     run and a clock guard mean every run finishes on its own terms, and the
     five-minute tick carries the rest. Type  send_per_run  on the tab with a
     number beside it to change the ceiling for one party. */
  var perRun = parseInt(cfg.send_per_run, 10) || VC_SEND_PER_RUN;
  var started = Date.now();
  if (!VC_RUN_START_) VC_RUN_START_ = started;
  var room = perRun;
  tonight.forEach(function (e) {
    var was = String(e.r[col('notified')]);
    if (was === 'yes' || was === 'failed') return;
    if (room <= 0 || vcRunLeft_() <= 0) { held++; return; }
    var stt = String(e.r[col('draw_state')]);
    if (stt !== 'in' && stt !== 'won') return;   // early, late and over entries were emailed when they entered
    var to = String(e.r[col('email')] || '').trim();
    if (!to) return;
    var won = String(e.r[col('draw_state')]) === 'won';
    var name = String(e.r[col('first_name')] || '').trim();
    /* Their own postcard rides along, so the result email carries the
       keepsake and not just the verdict. First card only: the email shows one. */
    var card = col('card_url') > -1 ? String(e.r[col('card_url')] || '').split('|')[0] : '';
    var html = vcMailHtml_(cfg, name, won, winList, won && col('prize_won') > -1 ? String(e.r[col('prize_won')] || '') : '', winMeta, card);
    /* The ceiling counts attempts, not deliveries. A refusal costs the
       provider as much as a send, and five hundred refusals in a row is
       the very burst the cap exists to stop, so a run that is being
       refused has to back off exactly like one that is succeeding. */
    room--;
    /* One person's failure must not stop the queue. A refusal is almost always
       the hourly sending cap, and the five-minute tick runs this again, skipping
       everyone already marked, so the rest drain as the hour frees up. An address
       that is simply wrong would otherwise block everybody behind it forever, so
       after three failed attempts it is marked and the report names it. */
    try {
      vcSendMail_(to, vcResultSubject_(cfg, won), html);
      sh.getRange(e.row, col('notified') + 1).setValue('yes');
      sent++;
    } catch (mailErr) {
      failed++;
      var rec = vcTryGet_(cfg, to), tries = rec.n + 1, first = rec.first || Date.now();
      vcTrySet_(cfg, to, tries, first);
      console.error('VybeChek result mail to ' + to + ' failed (attempt ' + tries + '): ' + (mailErr && mailErr.message || mailErr));
      /* Only an address that has been refused for hours is a bad address.
         Anything shorter is the sending cap, which frees itself. */
      if (tries >= 3 && Date.now() - first >= VC_GIVEUP_HOURS * 3600000) {
        sh.getRange(e.row, col('notified') + 1).setValue('failed');
        console.error('VybeChek giving up on ' + to + ' after ' + tries + ' attempts over ' + VC_GIVEUP_HOURS + ' hours; the morning report will name it.');
      }
    }
  });
  var took = Date.now() - started;
  Logger.log('%s emails sent for %s in %ss%s%s%s', sent, cfg.edition_date, (took / 1000).toFixed(1),
    sent ? ' (' + Math.round(took / sent) + 'ms each)' : '',
    failed ? ', ' + failed + ' refused and left for the next run' : '',
    held ? ', ' + held + ' still queued, next run takes them' : '');
  return sent;
  } finally { try { lock.releaseLock(); } catch (eL) {} }
}

/* ═══ TEST ════════════════════════════════════════════════════════
   vcTest()           sends a fake entry through the real doPost, the
                      same road the page uses, and says what happened
                      at each stop. The test row is deleted after.
   vcTest('south-social', true)   keeps the row so you can look at it.
   vcTestEmail('you@x.com')       sends you the winner and the loser
                      email, so you see them in a real inbox.
   Nothing here touches anyone else's entry. */

function vcTest(partyId, keepRow) {
  var L = function (s) { Logger.log(s); };
  partyId = partyId || 'south-social';
  try {
    var ss = vcSs_();
    L('1. Sheet opens: ' + ss.getName());
    var sh = vcTab_(partyId);
    L(sh ? '2. Party "' + partyId + '" found, tab: ' + sh.getName()
         : '2. FAIL: no party "' + partyId + '" in _Parties (column A) or its tab_name (column G) is wrong.');
    if (!sh) return;
    var cfg = vcReadParty_(sh);
    L('3. Reads the party: edition_date=' + cfg.edition_date + ', status=' + cfg.status + ', reward=' + cfg.reward_line + ', draw_time=' + cfg.draw_time);
    var w = vcWindow_(cfg);
    L('   The page state right now is "' + w.state + '". The test forces it to live.');

    VC_SKIP_WINDOW_ = true;
    var before = sh.getLastRow();
    var email = 'vctest+' + new Date().getTime() + '@example.com';
    var res = doPost({ postData: { type: 'text/plain', contents: JSON.stringify({
      source: 'vybechek', party_id: partyId, first_name: 'Test', email: email, instagram: '@vctest',
      entry_route: 'test', crew: '' }) } });
    VC_SKIP_WINDOW_ = false;
    var out = res.getContent();
    L('4. doPost replied: ' + out);
    var j; try { j = JSON.parse(out); } catch (x) { L('   FAIL: that is not JSON. doPost in Code.gs is not the version with the vybechek route, or the deployment is old.'); return; }
    if (!j.ok) { L('   FAIL: ' + (j.error || 'no error text. The reply is not from VybeChek.gs. Deploy a New version of the website script.')); return; }

    var after = sh.getLastRow();
    var mRow = vcLastMirrorRow_;
    L('4b. Copy in the website sheet VybeChek tab: ' + (mRow ? 'yes, row ' + mRow : 'NO. Check the log for "VybeChek mirror" and that SPREADSHEET_ID exists in Code.gs.'));
    if (mRow && !keepRow) { try { SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(VC_MIRROR_TAB).deleteRow(mRow); L('    Test copy deleted.'); } catch (x3) {} }
    L('5. Row added: ' + (after === before + 1 ? 'yes, row ' + after + ' on tab "' + sh.getName() + '"' : 'NO. last row went from ' + before + ' to ' + after));
    if (after === before + 1) {
      var headers = vcHeaders_(sh), row = sh.getRange(after, 1, 1, headers.length).getValues()[0];
      headers.forEach(function (h, i) { if (row[i] !== '') L('     ' + h + ' = ' + row[i]); });
      if (!keepRow) { sh.deleteRow(after); L('6. Test row deleted.'); } else { L('6. Test row kept.'); }
    }
    L('Entry path works end to end.');
  } catch (err) {
    L('FAIL: ' + (err && err.message || err));
  }
}

/* ═══ TEST THE NEW COLUMNS, IN BOTH SHEETS ════════════════════════
   vcTestColumns()         appends ONE test entry through the real route the page uses,
                           taps two share buttons for it, then reads back what landed in
                           the VybeChek sheet (the party tab) and in the website sheet
                           (the VybeChek tab). Read the log: every line should say ok.
                           Both rows are KEPT so you can look at them. The party row is
                           marked draw_state "test", so it is never drawn and never
                           emailed, and it stays off Users and _All entries.
   vcTestColumnsRemove()   deletes those test rows from both sheets. It only touches rows
                           whose email is vctest+<numbers>@example.com.
   vcTestColumns('amapiano-district') tests another party's tab. */
var VC_TEST_MAIL_ = /^vctest\+\d+@example\.com$/;
var VC_TEST_WANT_ = ['answers', 'vybe_score', 'dj_picks', 'card_style', 'shared_on'];

function vcTestColumns(partyId) {
  var L = function (s) { Logger.log(s); };
  partyId = partyId || 'south-social';
  var sh = vcTab_(partyId);
  if (!sh) { L('FAIL: no party "' + partyId + '" in _Parties.'); return; }
  var post = function (o) { return doPost({ postData: { type: 'text/plain', contents: JSON.stringify(o) } }).getContent(); };
  var email = 'vctest+' + new Date().getTime() + '@example.com', out, j;
  VC_SKIP_WINDOW_ = true; VC_TEST_ENTRY_ = true;
  try {
    out = post({ source: 'vybechek', party_id: partyId, first_name: 'Test', email: email, instagram: '@vctest',
      answers: 'Drink bar: 3 | Outfit: 8 | Social battery: 10 | The music: 8 | Dance floor: 8',
      vybe_score: '7.4', dj_picks: 'Titanium, SaltTheDJ', draw_optin: 'yes' });
  } finally { VC_SKIP_WINDOW_ = false; VC_TEST_ENTRY_ = false; }
  try { j = JSON.parse(out); } catch (x) { L('FAIL: the reply was not JSON. Deploy a New version of the website script, then run this again.'); return; }
  if (!j.ok || !j.entry_id) { L('FAIL: ' + (j.error || 'the entry was not accepted')); return; }
  L('1. Test entry accepted, id ' + j.entry_id);
  var s1 = post({ source: 'vybechek_photo', kind: 'share', party_id: partyId, entry_id: j.entry_id, platform: 'instagram', card_style: 'dark' });
  var s2 = post({ source: 'vybechek_photo', kind: 'share', party_id: partyId, entry_id: j.entry_id, platform: 'x', card_style: 'ticket' });
  L('2. Two share taps sent (instagram, then x): ' + s1 + ' ' + s2);

  var bad = 0, show = function (heads, vals) {
    VC_TEST_WANT_.forEach(function (k) {
      var c = heads.indexOf(k), v = c > -1 ? String(vals[c]) : '';
      if (c === -1 || v === '') bad++;
      L('     ' + (c === -1 ? 'NO COLUMN ' : v === '' ? 'EMPTY     ' : 'ok        ') + k + (c > -1 ? ' = ' + v : ''));
    });
  };
  var headers = vcHeaders_(sh), row = vcFindRow_(sh, headers, j.entry_id);
  if (row) {
    /* Out of the draw and out of the mail sweep, whatever happens next. */
    sh.getRange(row, headers.indexOf('draw_state') + 1).setValue('test');
    sh.getRange(row, headers.indexOf('entry_mail') + 1).setValue('yes');
    L('3. VYBECHEK SHEET, tab "' + sh.getName() + '", row ' + row + ':');
    show(headers, sh.getRange(row, 1, 1, headers.length).getValues()[0]);
  } else { bad++; L('3. VYBECHEK SHEET: FAIL, the row was not found on tab "' + sh.getName() + '".'); }

  try {
    var ms = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(VC_MIRROR_TAB);
    var mh = ms.getRange(1, 1, 1, ms.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
    var ids = ms.getRange(2, mh.indexOf('entry_id') + 1, Math.max(ms.getLastRow() - 1, 1), 1).getValues(), mr = 0;
    for (var i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]) === j.entry_id) { mr = i + 2; break; }
    if (mr) { L('4. WEBSITE SHEET, tab "' + VC_MIRROR_TAB + '", row ' + mr + ':'); show(mh, ms.getRange(mr, 1, 1, mh.length).getValues()[0]); }
    else { bad++; L('4. WEBSITE SHEET: FAIL, no row for this entry on tab "' + VC_MIRROR_TAB + '".'); }
  } catch (e) { bad++; L('4. WEBSITE SHEET: FAIL, ' + (e && e.message || e)); }

  L(bad ? 'RESULT: ' + bad + ' problem(s) above.' : 'RESULT: all good. The new columns fill in both sheets.');
  L('The two test rows are kept so you can see them. Run vcTestColumnsRemove() to delete them.');
}

function vcTestColumnsRemove() {
  var gone = [], sweep = function (sh, headRow, label) {
    if (!sh || sh.getLastRow() <= headRow) return;
    var heads = sh.getRange(headRow, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
    var c = heads.indexOf('email'); if (c === -1) return;
    var vals = sh.getRange(headRow + 1, c + 1, sh.getLastRow() - headRow, 1).getValues();
    for (var i = vals.length - 1; i >= 0; i--) {
      if (VC_TEST_MAIL_.test(String(vals[i][0]).trim())) { sh.deleteRow(headRow + 1 + i); gone.push(label + ' row ' + (headRow + 1 + i)); }
    }
  };
  var ss = vcSs_(), reg = ss.getSheetByName(VC.REG_PARTIES);
  if (reg && reg.getLastRow() > 1) reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var sh = ss.getSheetByName(String(t[0])); sweep(sh, VC.ENTRY_ROW, sh ? sh.getName() : '');
  });
  try { sweep(SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(VC_MIRROR_TAB), 1, 'website ' + VC_MIRROR_TAB); } catch (e) {}
  Logger.log(gone.length ? 'Deleted: ' + gone.join(', ') : 'No test rows found.');
  return gone;
}

/* ── vcMailLook(to) ───────────────────────────────────────────────
   Sends every VybeChek email to one address, in the order the night
   sends them, each with a real postcard from the tab if there is one.
   Subjects are prefixed so they group in the inbox and are easy to
   delete. Run it, then read all seven on your phone.

   vcMailLook()                               -> all nine to fxmionline@gmail.com
   vcMailLook('someone@gmail.com')            -> to someone else
   vcMailLook('', 'other-party')              -> another party's tab
*/
function vcMailLook(to, partyId) {
  /* Blank sends here. Written out rather than read from VC_SAMPLES_TO so
     this works whatever that constant happens to hold. */
  to = String(to || 'fxmionline@gmail.com').trim();
  var sh = vcTab_(partyId || 'south-social');
  if (!sh) throw new Error('No party with the party_id "' + (partyId || 'south-social') + '".');
  var cfg = vcReadParty_(sh);
  vcReward_(cfg);
  var card = vcAnyCard_(cfg);
  var winners = 'Fe**  /  fe***@gmail.com<br>Ad***  /  ad***@yahoo.com<br>Tu***  /  tu***@gmail.com';
  var first = (cfg.prizes || []).filter(function (p) { return p && p.name; })[0];
  var prize = first ? vcPrizeWonText_(first) : '';
  var n = 0, log = [], fail = 0;

  function go(label, subject, build) {
    n++;
    try {
      vcSendMail_(to, '[' + (n < 10 ? '0' : '') + n + '] ' + subject, build());
      log.push('  ' + n + '. ' + label + '  sent');
    } catch (e) {
      fail++;
      log.push('  ' + n + '. ' + label + '  FAILED: ' + (e && e.message || e));
    }
  }

  go('welcome, in the draw', 'Welcome to ' + cfg.party_name + ', Femi',
     function () { return vcEntryMailHtml_(cfg, 'Femi', card); });
  ['early', 'out', 'late', 'over'].forEach(function (why) {
    go('welcome, ' + why, 'Thanks for the VybeChek (' + why + ')',
       function () { return vcOffMailHtml_(cfg, 'Femi', card, why); });
  });
  go('result, won', vcResultSubject_(cfg, true),
     function () { return vcMailHtml_(cfg, 'Femi', true, winners, prize, null, card); });
  go('result, did not win', vcResultSubject_(cfg, false),
     function () { return vcMailHtml_(cfg, 'Femi', false, winners, '', null, card); });

  /* The two the team gets, pointed at this one address only. */
  var realList = vcTeamList_;
  try {
    vcTeamList_ = function () { return [to]; };
    n++;
    try {
      vcWinnersAlert_(cfg, [{ name: 'Femi', email: 'femi@gmail.com', instagram: '@fxmi', prize: prize, shared: 'instagram', card: card }],
                      44, sh.getName());
      log.push('  ' + n + '. winners alert  sent');
    } catch (e) { fail++; log.push('  ' + n + '. winners alert  FAILED: ' + (e && e.message || e)); }
    n++;
    try { vcSendNightReport(sh); log.push('  ' + n + '. morning report  sent'); }
    catch (e) { fail++; log.push('  ' + n + '. morning report  FAILED: ' + (e && e.message || e)); }
  } finally { vcTeamList_ = realList; }

  var head = fail ? fail + ' of ' + n + ' did not send.' : 'All ' + n + ' sent to ' + to + '.';
  var note = card ? 'A real postcard from the tab is in each one.'
                  : 'No entry has a card yet, so the emails have no picture. Do one VybeChek first, then run this again.';
  Logger.log([head, note, ''].concat(log).join('\n'));
  return { sent: n - fail, failed: fail, card: card || '(none yet)' };
}

function vcTestEmail(to) {
  if (!to) throw new Error("Give an address, eg vcTestEmail('you@gmail.com')");
  var ss = vcSs_(), sh = vcTab_('south-social');
  var cfg = sh ? vcReadParty_(sh) : { party_name: 'South Social', reward_name: 'gifts', reward_count: 1, edition_date: '2026-11-27', next_edition_date: '2026-12-04' };
  vcReward_(cfg);
  vcSendMail_(to, vcResultSubject_(cfg, true), vcMailHtml_(cfg, 'Tobi', true, 'To**<br>Am*', '', null, vcAnyCard_(cfg)));
  vcSendMail_(to, vcResultSubject_(cfg, false), vcMailHtml_(cfg, 'Tobi', false, 'To**<br>Am*', '', null, vcAnyCard_(cfg)));
  ['early', 'late', 'over'].forEach(function (why) {
    vcSendMail_(to, 'Off-hours (' + why + ') ' + cfg.party_name, vcOffMailHtml_(cfg, 'Tobi', '', why));
  });
  Logger.log('Five emails sent to ' + to + ': winner, loser, and the three off-hours ones (early, late, over). Check the Sends tab too.');
}

/* ═══ CHECK ═══════════════════════════════════════════════════════
   Run this after deploying. It reads the sheet, the party and the
   photo key, and says what is missing. It writes nothing. */

function vcCheck() {
  var L = function (s) { Logger.log(s); };
  if (VC.TEST_OPEN) L('*** TEST MODE IS ON. Entries open any day, any hour. Set TEST_OPEN to false in VybeChek.gs before launch. ***');
  try {
    var ss = vcSs_();
    L('Sheet: ' + ss.getUrl());
    try { var f = vcDriveFolder_('_check'); L('Drive folder OK: ' + f.getParents().next().getUrl()); f.setTrashed(true); } catch (de) { L('DRIVE NOT READY: ' + de.message + '  Run vcCheck again after approving the Drive permission.'); }
    var reg = ss.getSheetByName(VC.REG_PARTIES);
    L('Parties registered: ' + Math.max(reg.getLastRow() - 1, 0));
    var sh = vcTab_('south-social');
    if (!sh) { L('No tab for south-social. Check _Parties.'); return; }
    var cfg = vcReadParty_(sh);
    ['party_name', 'edition_date', 'edition_time', 'edition_venue', 'reward_name', 'reward_count', 'rewards_window', 'draw_time', 'flyer_url', 'logo_url'].forEach(function (k) {
      L((cfg[k] ? 'ok      ' : 'MISSING ') + k + ': ' + (cfg[k] || ''));
    });
    L('Reward reads as: ' + cfg.reward_line);
    if (/\/\/ibb\.co\//.test(cfg.flyer_url) || /\/\/ibb\.co\//.test(cfg.logo_url)) L('FIX     flyer_url or logo_url is an ibb.co page link. It must be the direct link, starting i.ibb.co/.');
    var w = vcWindow_(cfg);
    L('Right now the page is: ' + w.state + (w.note ? ' (' + w.note + ')' : '') + '. Live ' + (w.start_label || '-') + ', entries close ' + (w.close_label || '-') + ', draw ' + (w.draw_label || '-') + ', window ends ' + (w.end_label || '-') + '.');
    L('DJs: ' + cfg.djs.length + ', sponsors: ' + cfg.sponsors.length);
    L('Status: ' + cfg.status);
  } catch (err) { L('Problem: ' + err.message); }
  L(PropertiesService.getScriptProperties().getProperty('IMGBB_KEY')
    ? 'ok      IMGBB_KEY is set, photos will be stored.'
    : 'MISSING IMGBB_KEY, entries still work but photos will not be stored.');
}

/* ═══ USERS TAB ═══════════════════════════════════════════════════
   Each entry also goes on the Users tab in the website sheet, written
   with Code.gs's own column mapping so it lines up with every other
   signup. Type says VybeChek, Parties says which party. */
function vcUsersAdd_(rec, cfg) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var users = getOrCreateSheet(ss, USERS_SHEET_NAME);
  var u = {
    name: rec.first_name, email: rec.email, instagram: rec.instagram || '',
    type: 'VybeChek', parties: cfg.party_name || '',
    notes: 'VybeChek at ' + (cfg.party_name || '') + (cfg.edition_date ? ', ' + cfg.edition_date : '')
  };
  users.appendRow(headersFor(users, USERS_SHEET_NAME).map(function (h) { return mapField(h, u, 'vybechek'); }));
}

/* ═══ _ALL ENTRIES ═══════════════════════════════════════════════
   Every entry from every party, one row each, in the VybeChek sheet.
   Written as each entry comes in; the draw fills in prize_won. */
function vcAllTab_() {
  var ss = vcSs_(), sh = ss.getSheetByName(VC.REG_ALL);
  if (!sh) {
    sh = ss.insertSheet(VC.REG_ALL);
    sh.getRange(1, 1, 1, VC.ALL_COLS.length).setValues([VC.ALL_COLS]);
    vcStyleHeader_(sh, 1, VC.ALL_COLS.length);
    sh.setFrozenRows(1);
  }
  return sh;
}

function vcAllAppend_(rec, cfg) {
  var sh = vcAllTab_();
  var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var v = Object.assign({ party_id: cfg.party_id || '', party_name: cfg.party_name || '' }, rec);
  sh.appendRow(hdr.map(function (h) { return v[h] === undefined ? '' : v[h]; }));
}

/* The same job for a whole draw at once.

   vcAllSet_ reads the entire entry_id column of _All every time it is
   called, and the draw called it twice for every winner. Sixty winners is
   a hundred and twenty full reads of a tab that holds every entry ever
   taken: slow but survivable. Five hundred winners is a thousand of them,
   and the run dies long before it finishes. This reads the column once,
   remembers where each entry sits, and writes each column in one go.

   Takes [{ id: 'e1', fields: { draw_state: 'won', prize_won: 'a hat' } }]
   and returns how many cells it set. */
function vcAllSetMany_(rows) {
  try {
    if (!rows || !rows.length) return 0;
    var sh = vcSs_().getSheetByName(VC.REG_ALL);
    if (!sh || sh.getLastRow() < 2) return 0;
    var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
    var cId = hdr.indexOf('entry_id');
    if (cId < 0) return 0;
    var n = sh.getLastRow() - 1;
    var ids = sh.getRange(2, cId + 1, n, 1).getValues();
    /* Last one wins, which is how vcAllSet_ searched: from the bottom up. */
    var at = {};
    for (var i = n - 1; i >= 0; i--) { var k = String(ids[i][0] || ''); if (k && at[k] === undefined) at[k] = i; }

    var byField = {};
    rows.forEach(function (r) {
      var row = at[String(r.id)];
      if (row === undefined) return;
      Object.keys(r.fields || {}).forEach(function (f) {
        (byField[f] = byField[f] || []).push({ i: row, v: r.fields[f] });
      });
    });

    var done = 0;
    Object.keys(byField).forEach(function (f) {
      var c = hdr.indexOf(f);
      if (c < 0) return;
      var hits = byField[f], lo = hits[0].i, hi = hits[0].i;
      hits.forEach(function (h) { if (h.i < lo) lo = h.i; if (h.i > hi) hi = h.i; });
      var rng = sh.getRange(lo + 2, c + 1, hi - lo + 1, 1), cur = rng.getValues();
      hits.forEach(function (h) { cur[h.i - lo][0] = h.v; done++; });
      rng.setValues(cur);
    });
    return done;
  } catch (e) { console.error('VybeChek _All entries bulk update:', e); }
  return 0;
}

function vcAllSet_(entryId, field, value) {
  try {
    var sh = vcSs_().getSheetByName(VC.REG_ALL);
    if (!sh || sh.getLastRow() < 2) return;
    var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
    var cId = hdr.indexOf('entry_id') + 1, cF = hdr.indexOf(field) + 1;
    if (!cId || !cF) return;
    var ids = sh.getRange(2, cId, sh.getLastRow() - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) {
      if (String(ids[i][0]) === String(entryId)) { sh.getRange(i + 2, cF).setValue(value); return; }
    }
  } catch (e) { console.error('VybeChek _All entries update:', e); }
}

/* Run once (vcRebuildPartyTabs runs it for you). Makes the _All entries
   tab and fills it from every party tab. Entries already listed are
   skipped, so it is safe to run again. */
function vcSetupAllEntries() {
  var ss = vcSs_(), all = vcAllTab_(), reg = ss.getSheetByName(VC.REG_PARTIES);
  var hdr = all.getRange(1, 1, 1, all.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var cId = hdr.indexOf('entry_id');
  var have = {};
  if (all.getLastRow() > 1 && cId > -1) all.getRange(2, cId + 1, all.getLastRow() - 1, 1).getValues()
    .forEach(function (r) { if (r[0]) have[String(r[0])] = 1; });
  var add = [];
  if (reg && reg.getLastRow() > 1) reg.getRange(2, 7, reg.getLastRow() - 1, 1).getValues().forEach(function (t) {
    var sh = ss.getSheetByName(String(t[0] || '').trim());
    if (!sh || sh.getLastRow() <= VC.ENTRY_ROW) return;
    var cfg = vcReadParty_(sh), h = vcHeaders_(sh);
    sh.getRange(VC.ENTRY_ROW + 1, 1, sh.getLastRow() - VC.ENTRY_ROW, h.length).getValues().forEach(function (r) {
      var o = { party_id: cfg.party_id || '', party_name: cfg.party_name || '' };
      h.forEach(function (name, i) { if (name && o[name] === undefined) o[name] = r[i]; });
      if (!o.email || (o.entry_id && have[String(o.entry_id)])) return;
      add.push(hdr.map(function (name) { return o[name] === undefined ? '' : o[name]; }));
    });
  });
  if (add.length) all.getRange(all.getLastRow() + 1, 1, add.length, hdr.length).setValues(add);
  return '_All entries: ' + add.length + ' entries added.';
}

/* ═══ ROUTING ═════════════════════════════════════════════════════
   Two lines go into Code.gs, in the style the file already uses.

   In doGet, beside the other action lines:

     if (action === 'vybechek_config') return vcHandleConfig(e);

   In doPost, beside the party_alert and navigator lines:

     if (source === 'vybechek' || source === 'vybechek_photo') return vcHandlePost(data);

   Nothing else in Code.gs changes. */';

/* 👇 The Clayface guestlist runs on its OWN deployment, bound to its own
   spreadsheet, so it has its own URL. Keeping it separate means the
   guestlist cannot break the main site and a main-site redeploy cannot
   break the guestlist.

   Paste the /exec URL from the standalone Guestlist script here.
   Deploy > New deployment > Web app > Execute as: Me,
   Who has access: Anyone. glCheck() in that script prints the URL too. */
var AFROCUE_GUESTLIST_URL = 'https://script.google.com/macros/s/AKfycbw--OAhMb-KiIXLdctov7p6eFO2U8jVxnQc158fTbKQO7gf9tC2qPEGRhbjaMzLPonzyA/exec';

/* The content sheet's script (the Instagram pulls), read by the admin's
   Pulls screen. This is the /exec address of the "Content Sheet AFROCUE"
   deployment. Left empty, the Pulls screen says so and the rest of the
   admin still works. */
var AFROCUE_CONTENT_URL = 'https://script.google.com/macros/s/AKfycbypXe1SwtPJdfEXst-EBUWWGlyJUgzt8_v_7rUDw4HDMxrtjkCJvo3Tn_7r5RqyFNwx/exec';

// Expose it for pages that expect different names
window.AFROCUE_SCRIPT_URL    = AFROCUE_SCRIPT_URL;
window.AFROCUE_GUESTLIST_URL = AFROCUE_GUESTLIST_URL;
window.AFROCUE_CONTENT_URL   = AFROCUE_CONTENT_URL;
window.AFROCUE_CONFIG = {
  scriptUrl:    AFROCUE_SCRIPT_URL,
  guestlistUrl: AFROCUE_GUESTLIST_URL,
  contentUrl:   AFROCUE_CONTENT_URL
};

// Helper to get the URL from any page
function getAfroCueScriptUrl() {
  return AFROCUE_SCRIPT_URL;
}

// Same, for the guestlist deployment
function getAfroCueGuestlistUrl() {
  return AFROCUE_GUESTLIST_URL;
}

// Same, for the content sheet deployment (the admin's Pulls screen)
function getAfroCueContentUrl() {
  return AFROCUE_CONTENT_URL;
}

// Simple submit function (URL-encoded, no-cors)
function submitToGAS(data) {
  var body = 'payload=' + encodeURIComponent(JSON.stringify(data));
  return fetch(AFROCUE_SCRIPT_URL, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body
  });
}

// Fire signup event for GTM
function fireSignupEvent(data) {
  try {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: 'order_created_before_payment',
      source: data.source || 'unknown',
      email: data.email || '',
      phone: data.phone || '',
      name: data.name || '',
      instagram: data.instagram || ''
    });
  } catch (err) {
    console.warn('AfroCue: dataLayer push failed', err);
  }
}
