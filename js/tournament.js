/* Leaderboard tab: the Global / Tournament / Lineups switch and the two tournament boards (data: /api/tournament).
 * The global board itself is drawn by js/app.js. ?board=tournament or ?board=lineups opens on that board.
 */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var URL = /\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/tournament' : 'https://motion-scout.vercel.app/api/tournament';
  var REFRESH = 60000, STEP = 50, LS = 'motionScout.board.v1';
  var BOARDS = [['global', 'Global'], ['tournament', 'Tournament'], ['lineups', 'Lineups']];
  var RAR = ['common', 'rare', 'epic', 'legendary'], RAR_COLOR = ['#93A6C4', '#7AB8FF', '#C9A3FF', '#FFC857'];
  var NETS = [['X', '#D6E0F0'], ['YT', '#FF6B6B'], ['IG', '#C9A3FF'], ['TT', '#7AFDFD']]; // the order of a creator's `by`
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

  var data = null, error = null, loading = false, loadedAt = 0, staleTries = 0, shown = STEP, open = {}, find = '';
  var asked = (location.search.match(/[?&]board=([a-z]+)/) || [])[1], board = 'global';
  try { board = localStorage.getItem(LS) || board; } catch (e) {}
  if (asked) board = asked;
  if (!BOARDS.some(function (b) { return b[0] === board; })) board = 'global';

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n(v) { return Math.round(v || 0).toLocaleString('en-US'); }
  function pts(v) { return v > 0 && v < 10 ? String(Math.round(v * 10) / 10) : n(v); }
  function shortWallet(w) { return w.slice(0, 6) + '…' + w.slice(-4); }
  function day(iso) { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function when(iso) { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function span(ms) {
    var d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : Math.max(1, m) + 'm';
  }
  function visible() { return document.body.getAttribute('data-tab') === 'leaderboard' && board !== 'global'; }
  function running() { return !!(data && data.tournament && Date.now() < Date.parse(data.tournament.endsAt)); }

  function load(force) {
    if (loading || (!force && data && Date.now() - loadedAt < REFRESH - 5000)) return;
    loading = true;
    var stale = false;
    fetch(URL, { cache: 'no-store' }).then(function (r) {
      stale = r.headers.get('x-vercel-cache') === 'STALE'; // the CDN gave its old copy and is making a new one
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !Array.isArray(j.creators) || !Array.isArray(j.lineups)) throw new Error('unexpected answer');
      // never step back to an older count of the same tournament
      if (!(data && data.tournament && j.tournament && data.tournament.id === j.tournament.id && (j.asOf || '') < (data.asOf || ''))) data = j;
      error = null; loadedAt = Date.now();
    }).catch(function (e) { error = e.message || String(e); }).then(function () {
      loading = false; draw();
      staleTries = stale ? staleTries + 1 : 0;
      if (stale && staleTries <= 3) setTimeout(function () { load(true); }, 4000); // fetch the new copy instead of waiting for the next refresh
    });
  }

  function drawSwitch() {
    var el = $('board-switch');
    if (!el) return;
    el.innerHTML = '<div class="seg" role="group" aria-label="Which leaderboard">' + BOARDS.map(function (b) {
      return '<button type="button" class="seg-btn' + (board === b[0] ? ' active' : '') + '" data-board="' + b[0] + '" aria-pressed="' + (board === b[0]) + '">' + b[1] + '</button>';
    }).join('') + '</div>';
    $('board-global').hidden = board !== 'global';
    $('ranking-sub').hidden = board !== 'global';
    $('board-tour').hidden = board === 'global';
  }

  function head(title, text) {
    var t = data.tournament, live = running();
    return '<div class="lk-bar"><div><span class="wk-tag">Tournament · ' + esc(day(t.startsAt)) + '–' + esc(day(t.endsAt)) + '</span>' +
      '<h3>' + title + (live ? ' <em class="wk-live">LIVE</em>' : '') + '</h3><p class="muted">' + text + '</p></div>' +
      '<p class="muted tb-when">' + (data.asOf ? 'Scores from ' + esc(when(data.asOf)) + ' your time<br>' : '') +
        (live ? 'Ends in ' + span(Date.parse(t.endsAt) - Date.now()) : 'Tournament over') + '</p></div>' +
      (error ? '<p class="lk-note">Couldn’t refresh just now, showing the last numbers.</p>' : '');
  }
  function face(id, size) {
    var src = MS.pfp ? MS.pfp(id) : '';
    return src ? '<img src="' + src + '" alt="" loading="lazy" width="' + size + '" height="' + size + '" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="lk-noav"></span>';
  }
  function nameOf(c) { var g = MS.creatorById ? MS.creatorById(c.id) : null; return c.name || (g && g.name) || 'Unknown creator'; }
  // where a creator's points come from: a bar split by network, and the numbers under it
  function netBar(c, best) {
    var by = c.by || [];
    return '<span class="tb-net"><span class="lk-track">' + NETS.map(function (x, i) { return by[i] > 0 && best > 0 ? '<i style="width:' + (by[i] / best * 100).toFixed(2) + '%;background:' + x[1] + '"></i>' : ''; }).join('') + '</span>' +
      '<small>' + (NETS.map(function (x, i) { return by[i] >= 0.5 ? '<span style="color:' + x[1] + '">' + x[0] + ' ' + n(by[i]) + '</span>' : ''; }).join('') || '<span class="muted">no points yet</span>') + '</small></span>';
  }

  /* ---------- creators by tournament points ---------- */
  // a network that has given points to almost nobody: Motion's early counts can miss one
  function thinNote(list) {
    var full = ['X', 'YouTube', 'Instagram', 'TikTok'], thin = full.map(function (name, i) { return { name: name, k: list.filter(function (c) { return c.by && c.by[i] > 0; }).length }; }).filter(function (x) { return x.k < 5; });
    return thin.map(function (x) { return '<p class="lk-note">In this update ' + (x.k ? 'only ' + x.k + ' creator' + (x.k === 1 ? ' has' : 's have') : 'no creator has') + ' points from ' + x.name + ', so the order may change a lot in the next ones.</p>'; }).join('');
  }
  function creatorsBoard() {
    var list = data.creators.filter(function (c) { return c.rank; }).sort(function (a, b) { return a.rank - b.rank; });
    var best = list.length ? list[0].score : 0, total = data.lineups.length;
    return '<div class="card-cut lk-table">' + head('Creators', 'Points from posts made during the tournament only, so everyone started at zero. The top creator always has 1,000. The bar shows which network the points come from.') + (running() ? thinNote(list) : '') +
      '<div class="tb-row tb-th"><span>#</span><span>Creator</span><span>Points</span><span title="Rank on Motion’s global leaderboard (last 7 days)">Global</span><span title="Share of lineups with this creator">Picked by</span></div>' +
      list.map(function (c) {
        var g = MS.creatorById ? MS.creatorById(c.id) : null;
        return '<button type="button" class="tb-row" data-tb-id="' + esc(c.id) + '"><span class="lk-tplace' + (c.rank <= 3 ? ' tb-top' : '') + '">' + c.rank + '</span>' +
          '<span class="lk-c-name">' + face(c.id, 32) + '<span><b>' + esc(nameOf(c)) + '</b>' + (g && g.stars ? '<span class="lk-stars">' + g.stars + '★</span>' : '') + '</span></span>' +
          '<span class="tb-pts"><b>' + pts(c.score) + '</b>' + netBar(c, best) + '</span>' +
          '<span class="tb-c" data-l="Global">' + (g ? '#' + g.position : '—') + '</span>' +
          '<span class="tb-c" data-l="Picked by">' + (total ? Math.round(c.picks / total * 100) + '%' : '—') + '</span></button>';
      }).join('') + '</div>';
  }

  /* ---------- lineups by Lineup Score ---------- */
  function prizeText(place) {
    var p = (data.prizes || []).filter(function (x) { return place >= x.from && place <= x.to; })[0];
    return p ? [p.usd ? '$' + n(p.usd) : '', p.blend ? n(p.blend) + ' BLEND' : ''].filter(Boolean).join(' + ') : '';
  }
  function lineupRow(l) {
    var isOpen = !!open[l.wallet], panel = 'tb-deck-' + l.wallet, prize = prizeText(l.place);
    var cards = l.cards.slice().sort(function (a, b) { return b[2] - a[2]; });
    return '<li class="lk-titem' + (isOpen ? ' is-open' : '') + '"><div class="lk-trow' + (l.rank <= 3 ? ' lk-podium' : '') + '">' +
      '<button type="button" class="pk-feed-tog" data-tb-deck="' + esc(l.wallet) + '" aria-expanded="' + isOpen + '" aria-controls="' + panel + '"><span class="sr-only">' + (isOpen ? 'Hide' : 'Show') + ' the deck in place ' + l.rank + '</span></button>' +
      '<span class="lk-tplace">#' + l.rank + '</span>' +
      '<span class="lk-twho" title="' + esc(l.wallet) + '">' + esc(shortWallet(l.wallet)) + '</span>' +
      '<span class="lk-tcards">' + cards.map(function (c) {
        var who = data.creators[c[0]];
        return '<span class="lk-tcard" style="--rc:' + (RAR_COLOR[c[1] - 1] || RAR_COLOR[0]) + '" title="' + esc(nameOf(who) + ' · ' + (RAR[c[1] - 1] || 'card') + ' · ' + pts(c[2]) + ' pts') + '">' + face(who.id, 30) + '</span>';
      }).join('') + '</span>' +
      '<span class="lk-tpts"><b>' + pts(l.score) + '</b><small>pts</small></span>' +
      '<span class="lk-tprize">' + (prize ? esc(prize) : '<span class="muted">no prize</span>') + '</span>' +
      '<span class="pk-feed-arrow" aria-hidden="true">▾</span></div>' +
      (isOpen && MS.packs && MS.packs.card ? '<div class="pk-feed-cards lk-tdeck" id="' + panel + '">' + cards.map(function (c) {
        var who = data.creators[c[0]];
        return MS.packs.card({ id: who.id, rarity: c[1] || 1, name: nameOf(who), live: { points: c[2], rank: who.rank } });
      }).join('') + '</div>' : '') + '</li>';
  }
  function lineupsList() {
    var q = find.trim().toLowerCase();
    var list = q ? data.lineups.filter(function (l) { return l.wallet.indexOf(q) >= 0; }) : data.lineups;
    return (list.length ? '<ol class="lk-tlist">' + list.slice(0, shown).map(lineupRow).join('') + '</ol>' : '<p class="empty">No lineup from this wallet in the tournament.</p>') +
      (list.length > shown ? '<button type="button" class="link-btn lk-tmore" data-tb-more="">Show ' + Math.min(STEP, list.length - shown) + ' more of ' + n(list.length) + '</button>' : '');
  }
  function lineupsBoard() {
    var paid = data.prizes && data.prizes.length ? data.prizes[data.prizes.length - 1].to : 0, cut = paid && data.lineups[paid - 1];
    return '<div class="card-cut lk-top">' + head(n(data.lineups.length) + ' lineups', 'Each creator’s tournament points × the card’s boost. ' +
        (cut ? 'Top ' + paid + ' get paid: right now that takes <b>' + pts(cut.score) + ' pts</b>. ' : '') + 'Click a lineup to see its deck.') +
      '<input type="search" class="tb-find" id="tb-find" placeholder="Find a wallet, 0x…" aria-label="Find a wallet" autocomplete="off" spellcheck="false" maxlength="42" value="' + esc(find) + '">' +
      '<div id="tb-list">' + lineupsList() + '</div></div>';
  }

  function draw() {
    if (!$('board-tour')) return;
    drawSwitch();
    if (!visible()) return;
    var el = $('board-tour'), typing = document.activeElement && document.activeElement.id === 'tb-find';
    if (typing && data && data.scored && $('tb-list')) { $('tb-list').innerHTML = lineupsList(); return; } // keep the field while it's in use
    if (!data) {
      el.innerHTML = error ? '<div class="err">Couldn’t load the tournament (' + esc(error) + '). <button type="button" class="link-btn" data-tb-retry="">Try again</button></div>' : '<div class="empty">Loading the tournament…</div>';
    } else if (!data.tournament) el.innerHTML = '<div class="empty">No tournament has started yet.</div>';
    else if (!data.scored) el.innerHTML = '<div class="card-cut lk-table">' + head('Waiting for the first scores', n(data.lineups.length) + ' lineups are in. Motion publishes the first scores about 4 hours after the start, and this page fills in by itself.') + '</div>';
    else el.innerHTML = board === 'lineups' ? lineupsBoard() : creatorsBoard();
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-board],[data-tb-id],[data-tb-deck],[data-tb-more],[data-tb-retry],[data-pk-id]');
    if (!t || !$('ranking-section') || !$('ranking-section').contains(t)) return;
    if (t.hasAttribute('data-board')) { MS.tournament.show(t.getAttribute('data-board')); var b = $('board-switch').querySelector('.active'); if (b) b.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-tb-more')) { shown += STEP; draw(); return; }
    if (t.hasAttribute('data-tb-retry')) { error = null; draw(); load(true); return; }
    if (t.hasAttribute('data-tb-deck')) {
      var w = t.getAttribute('data-tb-deck');
      open[w] = !open[w]; $('tb-list').innerHTML = lineupsList();
      var again = $('tb-list').querySelector('[data-tb-deck="' + w + '"]'); if (again) again.focus({ preventScroll: true }); // the list was redrawn
      return;
    }
    if (MS.openCreatorById) MS.openCreatorById(t.getAttribute('data-tb-id') || t.getAttribute('data-pk-id'));
  });
  document.addEventListener('input', function (e) {
    if (e.target.id !== 'tb-find') return;
    find = e.target.value; shown = STEP; $('tb-list').innerHTML = lineupsList();
  });
  function live() { if (!document.hidden && visible()) load(); }
  setInterval(live, REFRESH);
  document.addEventListener('visibilitychange', live);

  MS.tournament = {
    // opens a board (or, without a name, redraws the current one when the Leaderboard tab opens)
    show: function (name) {
      if (name && name !== board) { board = name; shown = STEP; try { localStorage.setItem(LS, board); } catch (e) {} }
      draw();
      if (visible()) load();
    },
    redraw: function () { if (data && visible()) draw(); } // global ranks and names arrived (js/app.js)
  };
})();
