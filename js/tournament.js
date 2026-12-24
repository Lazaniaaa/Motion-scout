/* Leaderboard tab: the Global / Tournament / Lineups switch and the two tournament boards (data: /api/tournament).
 * Place changes and the top 10 chart come from the updates saved so far (/api/data?mode=tournament); without them the boards still work.
 * The global board itself is drawn by js/app.js. ?board=tournament or ?board=lineups opens on that board.
 */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var URL = /\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/tournament' : 'https://motion-scout.vercel.app/api/tournament';
  var HISTORY = URL.replace('/api/tournament', '/api/data?mode=tournament'), PRELOCK = URL.replace('/api/tournament', '/api/prelock?t=');
  var PAST = URL + '?past=1', old = null, oldAt = 0, oldBusy = false; // every finished tournament's places, oldest first
  var latest = null, want = null, views = {}, viewBusy = {}, viewAt = {}, pres = {}; // latest: the newest tournament; want: another one picked in the switch (null = the newest); `data` is the one on screen
  var REFRESH = 120000, STEP = 50, LS = 'motionScout.board.v1';
  var BOARDS = [['global', 'Global'], ['tournament', 'Tournament'], ['lineups', 'Lineups']];
  var RAR = ['common', 'rare', 'epic', 'legendary'], RAR_COLOR = ['#93A6C4', '#7AB8FF', '#C9A3FF', '#FFC857'];
  var NETS = [['X', '#D6E0F0'], ['YT', '#FF6B6B'], ['IG', '#C9A3FF'], ['TT', '#7AFDFD']]; // the order of a creator's `by`
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

  var cfind = ''; // the creator search on the Creators board
  var pre = null, preFor = '', preAt = 0, preAsked = ''; // the listings saved just before this tournament's lock (/api/prelock)
  var hists = {}, histFor = {}, histAt = 0, histBusy = false; // by tournament (first 10 characters of its id): the saved updates, and the scores they were asked for
  var SORTS = [['place', 'Place'], ['cheap', 'Cheapest'], ['value', 'Points per $'], ['dear', 'Most expensive']], sortBy = 'place', paidOnly = true; // paidOnly: the cost sorts start with the prize places only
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
  function running() { return !!(data && data.tournament && Date.now() >= Date.parse(data.tournament.startsAt) && Date.now() < Date.parse(data.tournament.endsAt)); }

  function load(force) {
    if (loading || (!force && latest && Date.now() - loadedAt < REFRESH - 5000)) return;
    loading = true;
    var stale = false;
    (window.MotionScout.apiFetch || fetch)(URL, { cache: 'no-store' }).then(function (r) {
      stale = r.headers.get('x-vercel-cache') === 'STALE'; // the CDN gave its old copy and is making a new one
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      ready(j);
      // never step back to an older count of the same tournament
      if (!(latest && latest.tournament && j.tournament && latest.tournament.id === j.tournament.id && (j.asOf || '') < (latest.asOf || ''))) latest = j;
      loadedAt = Date.now();
      if (want && latest.tournament && want === latest.tournament.id) want = null;
      if (!want) { data = latest; error = null; }
    }).catch(function (e) { if (!want) error = e.message || String(e); }).then(function () {
      loading = false; draw(); loadHistory(); loadPrelock(); loadPast();
      if (MS.refreshDetail) MS.refreshDetail(); // an open creator page shows their tournament place
      staleTries = stale ? staleTries + 1 : 0;
      if (stale && staleTries <= 3) setTimeout(function () { load(true); }, 4000); // fetch the new copy instead of waiting for the next refresh
    });
  }
  function ready(j) {
      if (!j || !Array.isArray(j.creators) || !Array.isArray(j.lineups)) throw new Error('unexpected answer');
      if (!j.lineups.length && Array.isArray(j.locked) && j.locked.length) { // locked decks before Motion's first count: no points yet
        j.decksOnly = true;
        j.lineups = j.locked.map(function (l, i) { return { wallet: l.wallet, rank: null, place: null, score: null, now: l.now, order: i + 1, cards: l.cards.map(function (c) { return [c[0], c[1], null]; }) }; });
      }
      return j;
  }
  // the tournaments that run in the same days as the newest one: their scores move too
  function twinIds() { return ((latest && latest.tournament && latest.tournament.also) || []).map(function (t) { return t.id; }); }
  // another tournament's boards: once final each is read once, a running one again every 2 minutes
  function loadView(id, force) {
    var had = views[id];
    if (viewBusy[id] || (had && had.scored && had.tournament.finalizedAt) || (!force && Date.now() - (viewAt[id] || 0) < (had ? REFRESH - 5000 : 30000))) return;
    viewBusy[id] = true; viewAt[id] = Date.now();
    (window.MotionScout.apiFetch || fetch)(URL + '?t=' + id, { cache: 'no-store' }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; }); }).then(function (j) {
      ready(j);
      if (!j.tournament || j.tournament.id !== id) throw new Error('unexpected answer');
      if (!views[id] || (j.asOf || '') >= (views[id].asOf || '')) views[id] = j; // never step back to an older count
      if (want === id) { data = views[id]; error = null; }
    }).catch(function (e) { if (want === id) error = e.message || String(e); }).then(function () {
      viewBusy[id] = false;
      if (want === id) { draw(); loadPrelock(); loadHistory(); }
      if (MS.refreshDetail && twinIds().indexOf(id) >= 0) MS.refreshDetail(); // an open creator page shows this tournament too
    });
  }
  function pickTour(id) {
    want = latest && latest.tournament && latest.tournament.id === id ? null : id;
    data = want ? views[want] || null : latest;
    error = null; shown = STEP; open = {};
    draw();
    if (want) loadView(want, !data);
    if (data) { loadPrelock(); loadHistory(); }
    if (!want) load();
  }
  // the newest tournament first with those that run beside it, then every finished one
  function tourList() {
    var t = latest && latest.tournament, out = (t ? [t].concat(t.also || []) : []).map(function (x) { return { id: x.id, no: x.no, kind: x.kind, from: x.startsAt, to: x.endsAt }; });
    return out.concat((old || []).filter(function (x) { return !out.some(function (y) { return y.id === x.id; }); }).reverse());
  }
  // creator pages always speak of the newest tournament, whichever one the boards show
  function on(board, fn) { var d = data; data = board; try { return fn(); } finally { data = d; } }
  function onLatest(fn) { return on(latest, fn); }


  function loadPrelock() {
    var id = data && data.tournament && data.tournament.id;
    if (id && id !== preAsked) { pre = pres[id] || null; preFor = pres[id] ? id : null; preAt = 0; preAsked = id; } // another tournament: the last one's prices and stars don't apply
    if (!id || preFor === id || Date.now() - preAt < 300000) return;
    preAt = Date.now();
    (window.MotionScout.apiFetch || fetch)(PRELOCK + id, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && j.tournament === id && id === preAsked) { pre = j.at || j.starsAt ? j : null; preFor = id; if (pre) pres[id] = pre; if (visible()) draw(); }
    }).catch(function () { /* asked again in 5 minutes */ });
  }
  // asked again when Motion publishes new scores, and every 5 minutes while the update before them is missing
  function loadHistory() {
    if ((want && twinIds().indexOf(want) < 0) || !data || !data.scored) return;
    var id = data.tournament.id.slice(0, 10), asked = data.asOf;
    if (histBusy || (histFor[id] === asked && (before() || Date.now() - histAt < 290000)) || Date.now() - histAt < 50000) return;
    histBusy = true; histAt = Date.now();
    (window.MotionScout.apiFetch || fetch)(HISTORY, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json().then(function (j) {
      if (!j || !Array.isArray(j.updates)) throw new Error('unexpected answer');
      // an old CDN copy can miss the latest updates: keep what we have and ask again on the next refresh
      [j].concat(j.also || []).forEach(function (h) { // also: those that run in the same days
        if (h && h.tournament && Array.isArray(h.updates) && (!hists[h.tournament] || h.updates.length >= hists[h.tournament].updates.length)) hists[h.tournament] = h;
      });
      if (r.headers.get('x-vercel-cache') !== 'STALE') histFor[id] = asked;
      draw(); if (MS.refreshDetail) MS.refreshDetail();
    }); }).catch(function () { histFor[id] = asked; }).then(function () { histBusy = false; });
  }
  // every finished tournament: asked again each hour, after a failure in 5 minutes
  function loadPast() {
    if (oldBusy || Date.now() - oldAt < (old ? 36e5 : 3e5)) return;
    oldBusy = true; oldAt = Date.now();
    (window.MotionScout.apiFetch || fetch)(PAST, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      if (!j || !Array.isArray(j.tournaments)) throw new Error('unexpected answer');
      if (old && j.tournaments.length < old.length) return; // an older copy
      old = j.tournaments;
      draw();
      if (MS.refreshDetail) MS.refreshDetail();
    }).catch(function () { /* the boards work without it */ }).then(function () { oldBusy = false; });
  }
  // the finished tournaments before the one on the board, newest first
  function earlier() { return (old || []).filter(function (t) { return data && data.tournament && Date.parse(t.from) < Date.parse(data.tournament.startsAt); }).reverse(); }
  function dates(t) { var a = day(t.from), b = day(t.to); return a + '–' + (a.split(' ')[0] === b.split(' ')[0] ? b.split(' ')[1] : b); }
  function numbered(t) { return (t.no ? t.no + ' (' + dates(t) + ')' : dates(t)) + (t.kind ? ' · ' + t.kind : ''); } // 2 (Dec 14–18), 5 (Dec 28–Jan 1) · Commons
  function over() { return Date.now() >= Date.parse(data.tournament.endsAt); }
  // the saved updates of this tournament from before the scores on screen
  function past() { var h = data && data.tournament && hists[data.tournament.id.slice(0, 10)]; return h ? h.updates.filter(function (u) { return u.asOf < data.asOf; }) : []; }
  function before() { var p = past(); return p.length ? p[p.length - 1] : null; }
  // places by score. Creators: a tie skips places (1, 1, 3). Lineups (dense): Motion counts a tie as one place (1, 1, 2)
  function placesOf(scores, dense) {
    var out = {}, place = 0, last = null;
    Object.keys(scores).sort(function (a, b) { return scores[b] - scores[a]; }).forEach(function (k, i) {
      if (scores[k] !== last) { place = dense ? place + 1 : i + 1; last = scores[k]; }
      out[k] = place;
    });
    return out;
  }
  function move(was, now) {
    if (!was || !now) return '<span class="tb-move muted">—</span>';
    var d = was - now;
    return d ? '<span class="tb-move ' + (d > 0 ? 'pos' : 'neg') + '">' + (d > 0 ? '▲' : '▼') + Math.abs(d) + '<span class="sr-only"> since the last update, was #' + was + '</span></span>' : '<span class="tb-move muted" title="Same place as before">=</span>';
  }

  function drawSwitch() {
    var el = $('board-switch');
    if (!el) return;
    var tours = board === 'global' ? [] : tourList(), on = want || (latest && latest.tournament && latest.tournament.id);
    var tourName = function (t) { var now = Date.now(); return esc(numbered(t)) + (now >= Date.parse(t.from) && now < Date.parse(t.to) ? ' · live' : ''); };
    var html = '<div class="seg" role="group" aria-label="Which leaderboard">' + BOARDS.map(function (b) {
      return '<button type="button" class="seg-btn' + (board === b[0] ? ' active' : '') + '" data-board="' + b[0] + '" aria-pressed="' + (board === b[0]) + '">' + b[1] + '</button>';
    }).join('') + '</div>' + (tours.length > 1 ? '<div class="tb-tours"><span class="muted" id="tb-tours-l">Tournament</span>' + (tours.length > 3 ? '<select id="tb-tour" aria-labelledby="tb-tours-l">' + tours.map(function (t) { return '<option value="' + esc(t.id) + '"' + (t.id === on ? ' selected' : '') + '>' + tourName(t) + '</option>'; }).join('') + '</select>' // a list once there are too many for buttons
      : '<div class="seg" role="group" aria-labelledby="tb-tours-l">' + tours.map(function (t) {
      return '<button type="button" class="seg-btn' + (t.id === on ? ' active' : '') + '" data-tour="' + esc(t.id) + '" aria-pressed="' + (t.id === on) + '">' + tourName(t) + '</button>';
    }).join('') + '</div>') + '</div>' : '');
    if (el._html !== html) {
      var inList = document.activeElement && document.activeElement.id === 'tb-tour';
      el.innerHTML = html; el._html = html;
      if (inList && $('tb-tour')) $('tb-tour').focus({ preventScroll: true });
    }
    $('board-global').hidden = board !== 'global';
    $('ranking-sub').hidden = board !== 'global';
    $('board-tour').hidden = board === 'global';
  }

  function head(title, text) {
    var t = data.tournament, live = running();
    return '<div class="lk-bar"><div><span class="wk-tag">Tournament ' + (t.no || '') + (t.kind ? ' · ' + esc(t.kind) : '') + ' · ' + esc(dates({ from: t.startsAt, to: t.endsAt })) + '</span>' +
      '<h3>' + title + (live ? ' <em class="wk-live">LIVE</em>' : '') + '</h3><p class="muted">' + text + '</p></div>' +
      '<p class="muted tb-when">' + (data.asOf ? 'Scores from ' + esc(when(data.asOf)) + ' your time<br>' : '') +
        (live ? 'Ends in ' + span(Date.parse(t.endsAt) - Date.now()) : Date.now() < Date.parse(t.startsAt) ? 'Starts in ' + span(Date.parse(t.startsAt) - Date.now()) : 'Tournament over') + '</p></div>' +
      (error ? '<p class="lk-note">Couldn’t refresh just now, showing the last numbers.</p>' : '');
  }
  function face(id, size) {
    var src = MS.pfp ? MS.pfp(id) : '';
    return src ? '<img src="' + src + '" alt="" loading="lazy" width="' + size + '" height="' + size + '" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="lk-noav"></span>';
  }
  function nameOf(c) { var g = MS.creatorById ? MS.creatorById(c.id) : null; return c.name || (g && g.name) || 'Unknown creator'; }
  // where a creator's points come from: a bar split by network, and the numbers under it
  function netBar(c, best) {
    // since 11 Dec 2026 Motion's public tournament list gives only the total, not the split by network
    if (!c.by) return '<span class="tb-net"><span class="lk-track">' + (c.score > 0 && best > 0 ? '<i style="width:' + (c.score / best * 100).toFixed(2) + '%;background:var(--cyan)"></i>' : '') + '</span></span>';
    var by = c.by;
    return '<span class="tb-net"><span class="lk-track">' + NETS.map(function (x, i) { return by[i] > 0 && best > 0 ? '<i style="width:' + (by[i] / best * 100).toFixed(2) + '%;background:' + x[1] + '"></i>' : ''; }).join('') + '</span>' +
      '<small>' + (NETS.map(function (x, i) { return by[i] >= 0.5 ? '<span style="color:' + x[1] + '">' + x[0] + ' ' + n(by[i]) + '</span>' : ''; }).join('') || '<span class="muted">no points yet</span>') + '</small></span>';
  }

  /* ---------- the top 10, update by update ---------- */
  function raceChart(list) {
    var ups = past(), TOP = 10;
    if (!ups.length || !MS.chartWrap) return '';
    var cols = ups.map(function (u) { return { t: u.asOf, at: placesOf(u.creators) }; }), now = {};
    list.forEach(function (c) { now[c.id.slice(0, 8)] = c.rank; });
    cols.push({ t: data.asOf, at: now });
    var narrow = window.innerWidth < 700, W = narrow ? 560 : 1100, H = narrow ? 430 : 360, L = narrow ? 50 : 44, R = narrow ? 190 : 190, T = 20, B = 34;
    var t0 = Date.parse(cols[0].t), t1 = Date.parse(data.asOf);
    var X = function (t) { return +(L + (Date.parse(t) - t0) / (t1 - t0) * (W - L - R)).toFixed(1); };
    var Y = function (p) { return +(T + (Math.min(p, TOP + 1) - 1) / TOP * (H - T - B)).toFixed(1); }; // everyone lower sits on the bottom line
    var top = list.filter(function (c) { return c.rank <= TOP; }).slice(0, TOP), grid = '';
    for (var p = 1; p <= TOP + 1; p++) grid += '<line class="ch-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(p) + '" y2="' + Y(p) + '"/><text class="ch-ax" x="' + (L - 10) + '" y="' + (Y(p) + 5) + '" text-anchor="end">' + (p > TOP ? TOP + 1 + '+' : p) + '</text>';
    var lines = top.map(function (c) {
      var k = c.id.slice(0, 8), seen = cols.filter(function (u) { return u.at[k]; });
      return '<g class="tb-line' + (c.rank <= 3 ? ' tb-lead' : '') + '"><path class="ch-line" d="' + seen.map(function (u, i) { return (i && Math.min(u.at[k], seen[i - 1].at[k]) <= TOP ? 'L' : 'M') + X(u.t) + ' ' + Y(u.at[k]); }).join(' ') + '"/>' +
        seen.filter(function (u) { return u.at[k] <= TOP; }).map(function (u) { return '<circle class="ch-dot" cx="' + X(u.t) + '" cy="' + Y(u.at[k]) + '" r="4"/>'; }).join('') +
        '<text x="' + (W - R + 14) + '" y="' + (Y(c.rank) + 5) + '">' + esc(nameOf(c)) + '</text></g>';
    }).join('');
    var names = {};
    list.forEach(function (c) { names[c.id.slice(0, 8)] = nameOf(c); });
    var tips = cols.map(function (u) {
      var first = Object.keys(u.at).filter(function (k) { return u.at[k] <= TOP; }).sort(function (a, b) { return u.at[a] - u.at[b]; }).slice(0, TOP);
      return [X(u.t), T, '<small>' + esc(when(u.t)) + '</small>' + first.map(function (k) { return '<span>' + u.at[k] + ' · ' + esc(names[k] || '?') + '</span>'; }).join('')];
    });
    return '<div class="tb-race"><h4>How the top 10 got here</h4>' + MS.chartWrap(tips, W,
      '<svg class="rank-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Places of the current top 10 creators over ' + cols.length + ' score updates">' + grid +
      '<line class="ch-cross" x1="0" x2="0" y1="' + T + '" y2="' + (H - B) + '"/>' + lines +
      '<text class="ch-ax" x="' + L + '" y="' + (H - 8) + '">' + esc(when(cols[0].t)) + '</text><text class="ch-ax" x="' + (W - R) + '" y="' + (H - 8) + '" text-anchor="end">' + esc(when(data.asOf)) + '</text></svg>') + '</div>';
  }

  /* ---------- creators by tournament points ---------- */
  // a network that has given points to almost nobody: Motion's early counts can miss one
  function thinNote(list) {
    var full = ['X', 'YouTube', 'Instagram', 'TikTok'], thin = full.map(function (name, i) { return { name: name, k: list.filter(function (c) { return c.by && c.by[i] > 0; }).length }; }).filter(function (x) { return x.k < 5; });
    return thin.map(function (x) { return '<p class="lk-note">In this update ' + (x.k ? 'only ' + x.k + ' creator' + (x.k === 1 ? ' has' : 's have') : 'no creator has') + ' points from ' + x.name + ', so the order may change a lot in the next ones.</p>'; }).join('');
  }
  function creatorsBoard() {
    var list = data.creators.filter(function (c) { return c.rank; }).sort(function (a, b) { return a.rank - b.rank; });
    var best = list.length ? list[0].score : 0, total = data.lineups.length, prev = before(), was = prev ? placesOf(prev.creators) : {};
    var split = list.some(function (c) { return c.by; });
    return '<div class="card-cut lk-table">' + head('Creators', 'Points from posts made during the tournament only, so everyone started at zero. The top creator always has 1,000.' + (split ? ' The bar shows which network the points come from.' : '')) + (running() && split ? thinNote(list) : '') + raceChart(list) +
      bestDeck(list) +
      '<div class="cs" data-cs="tour"><input type="text" class="cs-input" id="tb-cfind" placeholder="Find a creator: name or @handle" aria-label="Find a creator by name or X handle" autocomplete="off" spellcheck="false" maxlength="40" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="tb-cfind-list" value="' + esc(cfind) + '"><ul class="cs-list" id="tb-cfind-list" role="listbox" aria-label="Matching creators" hidden></ul></div>' +
      (pre && pre.stars ? '<p class="muted tb-since"><b>Stars before lock</b>: each creator’s stars on ' + esc(when(pre.starsAt)) + ', before lineups locked, so the stars decks were built with. A small “now” under them shows their stars today, if they have changed since.</p>' : '') + postedNote(list) +
      '<div class="tb-row tb-th' + (earlier().length ? ' tb-has-past' : '') + '"><span>#</span><span>Creator</span><span>Points</span><span title="' + esc(pre && pre.stars ? 'Stars on ' + when(pre.starsAt) + ', before lineups locked; “now” when they have changed since' : 'Stars now') + '">' + (pre && pre.stars ? 'Stars before lock' : 'Stars') + '</span><span title="Rank on Motion’s global leaderboard (last 7 days)">Global</span><span title="Share of lineups with this creator">Picked by</span>' + (earlier().length ? '<span title="Places in earlier tournaments, newest first">Past places</span>' : '') + '</div>' +
      '<div id="tb-crows">' + creatorRows(list, best, total, prev, was) + '</div></div>';
  }
  // what each creator posted during the tournament, under their name: our own daily count on X and YouTube (js/app.js)
  function posted(c) {
    var t = data.tournament, p = t && MS.postsBetween ? MS.postsBetween(c.id, t.startsAt, t.endsAt) : null;
    if (!p) return null;
    ['x', 'yt'].forEach(function (k) { if (p[k] && !p[k].all) p[k] = null; }); // its first days are older than what we keep
    return p.x || p.yt ? p : null;
  }
  function postedLine(c) {
    var p = posted(c);
    if (!p) return '';
    var one = function (s, name, what) { return s ? '<span' + (s.posts ? '' : ' class="tb-none"') + ' title="' + esc(n(s.posts) + ' ' + what + (s.posts === 1 ? '' : 's') + ' in ' + s.days + ' day' + (s.days === 1 ? '' : 's') + ', ' + n(s.views) + ' views') + '">' + name + ' ' + n(s.posts) + '</span>' : ''; };
    return '<small class="tb-posted">Posted: ' + [one(p.x, 'X', 'post'), one(p.yt, 'YouTube', 'video')].filter(Boolean).join(' · ') + '</small>';
  }
  function postedNote(list) {
    var to = '', yt = false;
    list.forEach(function (c) { var p = posted(c); if (!p) return; ['x', 'yt'].forEach(function (k) { if (p[k] && p[k].to > to) to = p[k].to; }); if (p.yt) yt = true; });
    if (!to) return '';
    return '<p class="muted tb-since"><b>Posted</b>: posts on X' + (yt ? ' and videos on YouTube' : '') + ' on the tournament’s days (UTC), up to ' + esc(new Date(to + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })) +
      '. It’s our own count, made once a day, not Motion’s, and Instagram and TikTok aren’t in it.</p>';
  }
  function pastCell(c, gone) { // the last 3, the rest on the creator's page
    if (!gone.length) return '';
    var k = c.id.slice(0, 8);
    return '<span class="tb-c tb-past" data-l="Past" title="' + esc(gone.map(function (t) { var p = t.places[k]; return 'Tournament ' + numbered(t) + ': ' + (p ? '#' + p[0] : 'didn’t take part'); }).join(', ')) + '">' +
      gone.slice(0, 3).map(function (t) { var p = t.places[k]; return p ? '<b>#' + p[0] + '</b>' : '<b class="muted">—</b>'; }).join(' ') + '</span>';
  }
  function creatorRows(list, best, total, prev, was) {
    if (cfind) {
      var hit = {}, q = cfind.toLowerCase().replace(/^@+/, '');
      (MS.creatorSearch ? MS.creatorSearch.ids(cfind) : []).forEach(function (id) { hit[id] = 1; });
      list = list.filter(function (c) { return hit[c.id] || nameOf(c).toLowerCase().indexOf(q) >= 0; });
      if (!list.length) return '<p class="empty">No creator matches “' + esc(cfind) + '”.</p>';
    }
    var gone = earlier();
    return list.map(function (c) {
        var g = MS.creatorById ? MS.creatorById(c.id) : null;
        return '<button type="button" class="tb-row' + (gone.length ? ' tb-has-past' : '') + '" data-tb-id="' + esc(c.id) + '"><span class="lk-tplace' + (c.rank <= 3 ? ' tb-top' : '') + '">' + c.rank + (prev ? move(was[c.id.slice(0, 8)], c.rank) : '') + '</span>' +
          '<span class="lk-c-name">' + face(c.id, 32) + '<span><b>' + esc(nameOf(c)) + '</b>' + postedLine(c) + '</span></span>' +
          '<span class="tb-pts"><b>' + pts(c.score) + '</b>' + netBar(c, best) + '</span>' +
          '<span class="tb-c tb-stars" data-l="Stars">' + starsCell(c, g) + '</span>' +
          '<span class="tb-c" data-l="Global">' + (g ? '#' + g.position : '—') + '</span>' +
          '<span class="tb-c" data-l="Picked by">' + (total ? Math.round(c.picks / total * 100) + '%' : '—') + '</span>' + pastCell(c, gone) + '</button>';
      }).join('');
  }

  function creatorsUpdate() { // redraw only the rows of the Creators board
    var list = data.creators.filter(function (c) { return c.rank; }).sort(function (a, b) { return a.rank - b.rank; });
    var prev = before();
    $('tb-crows').innerHTML = creatorRows(list, list.length ? list[0].score : 0, data.lineups.length, prev, prev ? placesOf(prev.creators) : {});
    return true;
  }
  MS.creatorSearch = MS.creatorSearch || { on: {} }; // filled in by js/app.js, which loads later
  MS.creatorSearch.on.tour = {
    rank: function (c) { var x = data && data.creators.filter(function (t) { return t.id === c.id; })[0]; return x && x.rank ? '#' + x.rank : '—'; }, // their place in the tournament
    query: function (q) { cfind = q.trim(); if (data && data.scored && $('tb-crows')) creatorsUpdate(); } };

  /* ---------- stars before the lock, and the best deck they allowed ---------- */
  var BOOST = { common: 1, rare: 1.5, epic: 2, legendary: 2.5 }; // docs.motion.game
  function starsThen(c) { return pre && pre.stars ? pre.stars[c.id.slice(0, 8)] || null : null; }
  function starsCell(c, g) {
    var then = starsThen(c), now = g && g.stars;
    if (!then) return now ? now + '★' : '—';
    return then + '★' + (now && now !== then ? '<small>now ' + now + '★</small>' : '');
  }
  // the five creators with the most points whose stars before the lock fit the cap, each card at `slots` boosts (best first)
  function bestFive(list, cap, slots) {
    var items = list.filter(function (c) { return starsThen(c) && c.score > 0; }).sort(function (a, b) { return b.score - a.score; });
    var dp = [[{ v: 0, k: [] }]]; // dp[n][stars] = best { v, k } with n creators using exactly that many stars
    items.forEach(function (c) {
      var s = starsThen(c);
      for (var n = Math.min(4, dp.length - 1); n >= 0; n--) {
        (dp[n] || []).forEach(function (x, used) {
          if (!x || used + s > cap) return;
          var row = dp[n + 1] = dp[n + 1] || [], v = x.v + c.score * slots[n]; // creators come best first, so the n-th pick gets the n-th boost
          if (!row[used + s] || row[used + s].v < v) row[used + s] = { v: v, k: x.k.concat([c]) };
        });
      }
    });
    var top = null;
    (dp[5] || []).forEach(function (x) { if (x && (!top || x.v > top.v)) top = x; });
    return top;
  }
  function bestDeck(list) {
    if (!pre || !pre.stars || !data.scored) return '';
    var k = (data.tournament && data.tournament.constraints) || {}, cap = k.starCap || 32, slots = [];
    [['legendary', k.legendaryCardCap], ['epic', k.epicCardCap], ['rare', k.rareCardCap]].forEach(function (r) { for (var i = 0; i < (r[1] == null ? 5 : r[1]); i++) slots.push(BOOST[r[0]]); });
    while (slots.length < 5) slots.push(1);
    slots = slots.slice(0, 5);
    var rarest = bestFive(list, cap, slots), plain = bestFive(list, cap, [1, 1, 1, 1, 1]);
    if (!rarest || !plain) return '';
    var name = { 2.5: 'legendary', 2: 'epic', 1.5: 'rare', 1: 'common' };
    var deck = function (label, d, boosts) {
      return '<div class="tb-best-row"><span class="tb-best-what">' + label + '</span><span class="tb-best-cards">' + d.k.map(function (c, i) {
        return '<span class="tb-best-card" title="' + esc(nameOf(c) + ' · ' + starsThen(c) + '★ then · ' + pts(c.score) + ' pts' + (boosts ? ' × ' + boosts[i] + ' (' + name[boosts[i]] + ')' : '')) + '">' + face(c.id, 30) +
          '<span><b>' + esc(nameOf(c)) + '</b><small>' + starsThen(c) + '★' + (boosts ? ' · ' + name[boosts[i]] : '') + '</small></span></span>';
      }).join('') + '</span><span class="tb-best-pts"><b>' + pts(d.v) + '</b><small>pts</small></span></div>';
    };
    var lead = data.lineups[0];
    return '<div class="tb-best"><h4>Best possible deck <span class="muted">· in hindsight</span></h4>' +
      (slots[0] > 1 ? deck('Rarest cards allowed', rarest, slots) : '') + deck('All commons', plain, null) + // a commons tournament has just the one
      '<p class="muted tb-since">The five creators with the most points' + (over() ? '' : ' so far') + ' whose stars on ' + esc(when(pre.starsAt)) + (pre.locksAt ? ', ' + Math.round((Date.parse(pre.locksAt) - Date.parse(pre.starsAt)) / 36e5) + ' hours before lineups locked,' : '') + ' fit the ' + cap + '★ cap' +
      (lead && lead.score ? '. The #1 lineup has ' + pts(lead.score) + ' pts' : '') + '.' + (over() ? '' : ' It changes with every update until the tournament ends.') + '</p></div>';
  }

  /* ---------- lineups by Lineup Score ---------- */
  function prizeText(place) {
    var p = (data.prizes || []).filter(function (x) { return place >= x.from && place <= x.to; })[0];
    return p ? [p.usd ? '$' + n(p.usd) : '', p.blend ? n(p.blend) + ' BLEND' : ''].filter(Boolean).join(' + ') : '';
  }
  /* ---------- what each deck cost: just before the lock, and today ---------- */
  // every card at MS.sales.worth: its cheapest listing then, else its last sale up to then, else an estimate (≈)
  function priceDeck(l, then) {
    var total = 0, guessed = 0;
    for (var i = 0; i < l.cards.length; i++) {
      var c = l.cards[i], who = data.creators[c[0]], g = MS.creatorById ? MS.creatorById(who.id) : null;
      var w = MS.sales.worth(who.id, RAR[c[1] - 1] || 'common', g && g.stars, then);
      if (!w) return null;
      total += w.price; if (w.how === 'estimate') guessed++;
    }
    return { usd: total, guessed: guessed };
  }
  function deckCost(l) {
    if (!MS.sales || !MS.sales.ready || !MS.sales.ready()) return null;
    var now = priceDeck(l, null), then = pre && pre.at ? priceDeck(l, pre) : null, base = pre && pre.at ? then : now;
    return now || then ? { now: now, then: then, base: base } : null; // base: what the sorts use, the same moment for every deck (null: sorted last)
  }
  function money(c) { return (c.guessed ? '≈' : '') + '$' + n(c.usd); }
  function costCell(l) {
    var c = l.cost;
    if (!c) return '';
    return '<span class="tb-cost" title="' + esc('Cheapest listing of each card, else its last sale' + (c.base && c.base.guessed ? '; ≈ = some cards had neither, so their price is estimated' : '')) + '">' +
      (c.then ? '<span><small>' + esc(shortDay(pre.locksAt)) + '</small> <b>' + money(c.then) + '</b></span>' : '') + (c.now ? '<span><small>now</small> <b>' + money(c.now) + '</b></span>' : '') +
      (sortBy === 'value' && c.base && c.base.usd > 0 ? '<i>' + n(l.score / c.base.usd) + ' pts/$</i>' : '') + '</span>';
  }
  function shortDay(iso) { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }

  function lineupRow(l, was) {
    var key = l.wallet.slice(0, 10), isOpen = !!open[key], panel = esc('tb-deck-' + key), // full addresses stay out of the page
       prize = prizeText(l.place);
    var cards = l.cards.slice().sort(function (a, b) { return b[2] - a[2]; });
    var at = l.rank || l.order;
    return '<li class="lk-titem' + (isOpen ? ' is-open' : '') + '"><div class="lk-trow' + (l.rank && l.rank <= 3 ? ' lk-podium' : '') + '">' +
      '<button type="button" class="pk-feed-tog" data-tb-deck="' + esc(key) + '" aria-expanded="' + isOpen + '" aria-controls="' + panel + '"><span class="sr-only">' + (isOpen ? 'Hide' : 'Show') + ' the deck in place ' + at + '</span></button>' +
      '<span class="lk-tplace">' + (l.rank ? '#' : '') + at + (was ? move(was[l.wallet.slice(0, 10)], l.rank) : '') + '</span>' +
      '<span class="lk-twho">' + esc(shortWallet(l.wallet)) + '</span>' +
      '<span class="lk-tcards">' + cards.map(function (c) {
        var who = data.creators[c[0]];
        return '<span class="lk-tcard" style="--rc:' + (RAR_COLOR[c[1] - 1] || RAR_COLOR[0]) + '" title="' + esc(nameOf(who) + ' · ' + (RAR[c[1] - 1] || 'card') + (c[2] == null ? '' : ' · ' + pts(c[2]) + ' pts')) + '">' + face(who.id, 30) + '</span>';
      }).join('') + '</span>' +
      (l.score == null ? '<span class="lk-tpts" title="What this deck would score on today’s Motion Scores, not tournament points"><b>' + pts(l.now) + '</b><small>today</small>' + costCell(l) + '</span><span class="lk-tprize"></span>'
        : '<span class="lk-tpts"><b>' + pts(l.score) + '</b><small>pts</small>' + costCell(l) + '</span>' +
      '<span class="lk-tprize">' + (prize ? esc(prize) : '<span class="muted">no prize</span>') + '</span>') +
      '<span class="pk-feed-arrow" aria-hidden="true">▾</span></div>' +
      (isOpen && MS.packs && MS.packs.card ? '<div class="pk-feed-cards lk-tdeck" id="' + panel + '">' + cards.map(function (c) {
        var who = data.creators[c[0]];
        return MS.packs.card({ id: who.id, rarity: c[1] || 1, name: nameOf(who), live: c[2] == null ? null : { points: c[2], rank: who.rank } });
      }).join('') + '</div>' : '') + '</li>';
  }
  function lineupsList() {
    var q = find.trim().toLowerCase(), prev = before(), was = prev && Object.keys(prev.lineups || {}).length ? placesOf(prev.lineups, true) : null;
    var list = q ? data.lineups.filter(function (l) { return l.wallet.indexOf(q) >= 0; }) : data.lineups;
    data.lineups.forEach(function (l) { l.cost = deckCost(l); });
    if (data.decksOnly && sortBy === 'value') sortBy = 'place';
    if (sortBy !== 'place') {
      if (!data.lineups.some(function (l) { return l.cost; })) return '<p class="empty">Loading Marketplace prices…</p>';
      // a deck without a price yet goes last, whatever the order
      var usdOf = function (l) { return l.cost && l.cost.base && l.cost.base.usd != null ? l.cost.base.usd : null; };
      var key = { cheap: function (l) { var u = usdOf(l); return u == null ? Infinity : u; }, dear: function (l) { var u = usdOf(l); return u == null ? Infinity : -u; }, value: function (l) { var u = usdOf(l); return u == null ? Infinity : u > 0 ? -l.score / u : 0; } }[sortBy];
      var paid = data.prizes && data.prizes.length ? data.prizes[data.prizes.length - 1].to : 0;
      if (paidOnly && paid && data.scored) list = list.filter(function (l) { return l.place <= paid; });
      list = list.slice().sort(function (a, b) { var ka = key(a), kb = key(b); return (ka === kb ? 0 : ka < kb ? -1 : 1) || a.place - b.place; });
    }
    return (was ? '<p class="muted tb-since">▲▼ places since ' + esc(when(prev.asOf)) + '</p>' : '') + (list.length ? '<ol class="lk-tlist">' + list.slice(0, shown).map(function (l) { return lineupRow(l, was); }).join('') + '</ol>' : '<p class="empty">No lineup from this wallet in the tournament.</p>') +
      (list.length > shown ? '<button type="button" class="link-btn lk-tmore" data-tb-more="">Show ' + Math.min(STEP, list.length - shown) + ' more of ' + n(list.length) + '</button>' : '');
  }
  function lineupsBoard() {
    var paid = data.prizes && data.prizes.length ? data.prizes[data.prizes.length - 1].to : 0, cut = data.scored && paid && data.lineups[paid - 1];
    var sorts = data.decksOnly ? SORTS.filter(function (s) { return s[0] !== 'value'; }) : SORTS;
    return '<div class="card-cut lk-top">' + head(n(data.lineups.length) + ' lineups', data.decksOnly ? 'Every deck locked for this tournament, read from the blockchain. Motion hasn’t posted tournament points yet, so the order is by what each deck would score on today’s Motion Scores (Global board), not a ranking. Click a lineup to see its deck.' : 'Each creator’s tournament points × the card’s boost. ' +
        (cut ? 'Top ' + paid + ' ' + (over() ? 'got paid: that took' : 'get paid: right now that takes') + ' <b>' + pts(cut.score) + ' pts</b>. ' : '') + 'Click a lineup to see its deck.') +
      '<div class="tb-tools"><div class="seg" role="group" aria-label="Sort lineups">' + sorts.map(function (s) { return '<button type="button" class="seg-btn' + (sortBy === s[0] ? ' active' : '') + '" data-tb-sort="' + s[0] + '" aria-pressed="' + (sortBy === s[0]) + '">' + s[1] + '</button>'; }).join('') + '</div>' +
      '<input type="search" class="tb-find" id="tb-find" placeholder="Find a wallet, 0x…" aria-label="Find a wallet" autocomplete="off" spellcheck="false" maxlength="42" value="' + esc(find) + '">' +
      (sortBy !== 'place' && data.scored && data.prizes && data.prizes.length ? '<label class="only-mine"><input type="checkbox" id="tb-paid"' + (paidOnly ? ' checked' : '') + '> Prize places only</label>' : '') + '</div>' +
      (sortBy !== 'place' ? '<p class="muted tb-since">' + (pre && pre.at ? 'What each deck cost to buy just before lineups locked (Marketplace listings saved ' + esc(when(pre.at)) + '), and what it costs now. Sorted by the price before the lock. ' : 'What each deck costs to buy now. ') + 'Each card at its cheapest listing; a card nobody listed counts at its last sale. ≈ means some cards had neither, so their price is estimated from similar cards (same rarity, creators with about as many stars). Cards from packs or offers cost their owners less. Not advice to buy.</p>' : '') +
      '<div id="tb-list">' + lineupsList() + '</div></div>';
  }

  function draw() {
    if (!$('board-tour')) return;
    drawSwitch();
    if (!visible()) return;
    var el = $('board-tour'), typing = document.activeElement && document.activeElement.id === 'tb-find';
    if (document.activeElement && document.activeElement.id === 'tb-cfind' && data && data.scored && $('tb-crows')) { var ul = creatorsUpdate(); if (ul) return; } // keep the search box while it's in use
    if (typing && data && (data.scored || data.decksOnly) && $('tb-list')) { $('tb-list').innerHTML = lineupsList(); return; } // keep the field while it's in use
    if (!data) {
      el.innerHTML = error ? '<div class="err">Couldn’t load the tournament (' + esc(error) + '). <button type="button" class="link-btn" data-tb-retry="">Try again</button></div>' : '<div class="empty">Loading the tournament…</div>';
    } else if (!data.tournament) el.innerHTML = '<div class="empty">No tournament has started yet.</div>';
    else if (!data.scored && !(data.decksOnly && board === 'lineups')) el.innerHTML = '<div class="card-cut lk-table">' + head('Waiting for the first scores', n(data.lineups.length) + ' lineups are in. Motion publishes the first scores some hours after the start (about 12 hours last time), and this page fills in by itself.' +
      (data.decksOnly ? ' Every locked deck is on the <b>Lineups</b> board already.' : '')) + '</div>';
    else el.innerHTML = board === 'lineups' ? lineupsBoard() : creatorsBoard();
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-board],[data-tour],[data-tb-id],[data-tb-deck],[data-tb-more],[data-tb-retry],[data-tb-sort],[data-pk-id]');
    if (!t || !$('ranking-section') || !$('ranking-section').contains(t)) return;
    if (t.hasAttribute('data-board')) { MS.tournament.show(t.getAttribute('data-board')); var b = $('board-switch').querySelector('.active'); if (b) b.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-tour')) { pickTour(t.getAttribute('data-tour')); var p = $('board-switch').querySelector('[data-tour].active'); if (p) p.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-tb-more')) { shown += STEP; draw(); return; }
    if (t.hasAttribute('data-tb-sort')) { sortBy = t.getAttribute('data-tb-sort'); shown = STEP; draw(); var s = document.querySelector('[data-tb-sort="' + sortBy + '"]'); if (s) s.focus({ preventScroll: true }); waitPrices(); return; }
    if (t.hasAttribute('data-tb-retry')) { error = null; draw(); if (want) loadView(want, true); else load(true); return; }
    if (t.hasAttribute('data-tb-deck')) {
      var w = t.getAttribute('data-tb-deck');
      open[w] = !open[w]; $('tb-list').innerHTML = lineupsList();
      var again = $('tb-list').querySelector('[data-tb-deck="' + w + '"]'); if (again) again.focus({ preventScroll: true }); // the list was redrawn
      return;
    }
    if (MS.openCreatorById) MS.openCreatorById(t.getAttribute('data-tb-id') || t.getAttribute('data-pk-id'));
  });
  document.addEventListener('change', function (e) { if (e.target.id === 'tb-tour') pickTour(e.target.value); });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'tb-paid') { paidOnly = e.target.checked; shown = STEP; $('tb-list').innerHTML = lineupsList(); return; }
    if (e.target.id !== 'tb-find') return;
    find = e.target.value; shown = STEP; $('tb-list').innerHTML = lineupsList();
  });
  function waitPrices() { // the sorted list fills in once the Marketplace prices arrive
    if (sortBy === 'place' || !visible() || board !== 'lineups') return;
    if (MS.sales && MS.sales.ready && MS.sales.ready()) { if ($('tb-list') && $('tb-list').querySelector('.empty')) $('tb-list').innerHTML = lineupsList(); return; }
    setTimeout(waitPrices, 1500);
  }
  function live() { if (!document.hidden && visible()) { load(); if (want) loadView(want); } }
  setInterval(live, REFRESH);
  var small = window.innerWidth < 700;
  window.addEventListener('resize', function () { if (window.innerWidth < 700 !== small) { small = !small; if (data) draw(); } }); // the chart has a phone size
  document.addEventListener('visibilitychange', live);

  MS.tournament = {
    // opens a board (or, without a name, redraws the current one when the Leaderboard tab opens)
    show: function (name) {
      if (name && name !== board) { board = name; shown = STEP; try { localStorage.setItem(LS, board); } catch (e) {} }
      draw();
      if (visible()) load();
    },
    redraw: function () { if (data && visible()) draw(); }, // global ranks and names arrived (js/app.js)
    // every tournament one creator was in, newest first: { no, dates, from, to, of, place, score, live }, for their page (js/app.js)
    history: function (id) { return onLatest(function () {
      var k = id.slice(0, 8), out = [];
      [latest].concat(twinIds().map(function (x) { return views[x]; })).forEach(function (b) {
        var t = b && b.tournament;
        if (!t || !b.scored || (old || []).some(function (x) { return x.id === t.id; })) return;
        var c = b.creators.filter(function (x) { return x.id === id; })[0];
        if (c && c.rank) out.push({ no: t.no, kind: t.kind, dates: dates({ from: t.startsAt, to: t.endsAt }), from: t.startsAt, to: t.endsAt, of: b.creators.filter(function (x) { return x.rank; }).length, place: c.rank, score: c.score, live: on(b, running) });
      });
      (old || []).slice().reverse().forEach(function (t) { var p = t.places[k]; if (p) out.push({ no: t.no, kind: t.kind, dates: dates(t), from: t.from, to: t.to, of: t.of, place: p[0], score: p[1], live: false }); });
      return out;
    }); },
    // one creator in the running tournament, for their page (js/app.js); null until the board loads (asking loads it)
    creator: function (id) {
      if (!latest) { if (!error) load(); return null; }
      return on(latest, function () { return placeIn(id); });
    },
    // the same for the tournaments that run beside it (asking loads them)
    twins: function (id) {
      return twinIds().map(function (t) { loadView(t); return views[t] ? on(views[t], function () { return placeIn(id); }) : null; }).filter(Boolean);
    },
    pick: pickTour
  };
  // one creator in the tournament `data` holds
  function placeIn(id) {
      if (!data.tournament || !data.scored) return null;
      var ranked = data.creators.filter(function (c) { return c.rank; }), c = data.creators.filter(function (x) { return x.id === id; })[0];
      var k = id.slice(0, 8), path = past().map(function (u) { return placesOf(u.creators)[k] || null; });
      if (c && c.rank) path.push(c.rank);
      path = path.filter(function (p, i) { return p && p !== path[i - 1]; });
      var prev = before(), was = prev ? placesOf(prev.creators)[k] || null : null;
      return {
        no: data.tournament.no, kind: data.tournament.kind, dates: dates({ from: data.tournament.startsAt, to: data.tournament.endsAt }), from: data.tournament.startsAt, to: data.tournament.endsAt, asOf: data.asOf, live: running(), of: ranked.length,
        place: c ? c.rank : null, score: c ? c.score : null, was: was, path: path,
        by: c && c.by ? NETS.map(function (x, i) { return { net: x[0], color: x[1], pts: c.by[i] || 0 }; }) : null,
        picked: c && data.lineups.length ? c.picks / data.lineups.length : 0
      };
  }
})();
