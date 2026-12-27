/* Locks tab: how many copies of each card are locked in tournament lineups, and who holds the cards (data: /api/locks).
 * The numbers come from the Fluent blockchain through api/locks.js; this file only draws them.
 */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var URL = /\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/locks' : 'https://motion-scout.vercel.app/api/locks';
  var REFRESH = 300000; // the server keeps its answer 5 minutes
  var RAR = ['common', 'rare', 'epic', 'legendary'];
  var RAR_COLOR = { common: '#93A6C4', rare: '#7AB8FF', epic: '#C9A3FF', legendary: '#FFC857' };
  var LS_VIEW = 'motionScout.locks.v1';

  var data = null, error = null, loading = false, loadedAt = 0, tick = null, staleTries = 0;
  var view = { rarity: 'all', sort: 'pct', dir: -1, mode: 'creators', hsort: 'cards', hdir: -1 };
  try { var saved = JSON.parse(localStorage.getItem(LS_VIEW) || 'null'); if (saved && saved.sort) Object.keys(saved).forEach(function (k) { view[k] = saved[k]; }); } catch (e) {}
  var HOLDER_STEP = 50, holdersShown = HOLDER_STEP;
  function saveView() { try { localStorage.setItem(LS_VIEW, JSON.stringify(view)); } catch (e) {} }

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n(v) { return Math.round(v || 0).toLocaleString('en-US'); }
  function pct(a, b) { return b > 0 ? a / b * 100 : 0; }
  function fPct(p) { return p >= 10 || p === 0 ? Math.round(p) + '%' : p.toFixed(1) + '%'; }
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function span(ms) { // 3d 4h · 4h 12m · 12m
    ms = Math.max(0, ms);
    var d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : Math.max(1, m) + 'm';
  }
  function when(iso) {
    var d = new Date(iso);
    return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' your time';
  }
  function day(iso) { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }

  /* ---------- data ---------- */
  function load(force) {
    if (loading || (!force && data && Date.now() - loadedAt < REFRESH - 5000)) return;
    loading = true;
    var stale = false;
    (window.MotionScout.apiFetch || fetch)(URL, { cache: 'no-store' }).then(function (r) {
      stale = r.headers.get('x-vercel-cache') === 'STALE'; // the CDN gave its old copy and is making a new one
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !Array.isArray(j.creators) || !Array.isArray(j.tournaments)) throw new Error('unexpected answer');
      if (!data || !(j.block < data.block)) data = j; // never step back to an older count
      error = null; loadedAt = Date.now();
    }).catch(function (e) { error = e.message || String(e); }).then(function () {
      loading = false; render(); if (MS.onLocks) MS.onLocks();
      staleTries = stale ? staleTries + 1 : 0;
      if (stale && staleTries <= 3) setTimeout(function () { load(true); }, 5000); // fetch the new copy instead of waiting for the next refresh
    });
  }

  function commons(t) { var c = t.constraints || {}; return c.rareCardCap === 0 && c.epicCardCap === 0 && c.legendaryCardCap === 0; }
  // the tournaments that haven't ended, the next one first; of two that start together the one for all cards comes first
  function coming() {
    var now = Date.now();
    return data.tournaments.filter(function (t) { return t.label && Date.parse(t.endsAt) > now; })
      .sort(function (a, b) { return Date.parse(a.startsAt) - Date.parse(b.startsAt) || commons(a) - commons(b) || (a.id < b.id ? -1 : 1); });
  }
  function next() { var list = data.tournaments.filter(function (t) { return t.label; }); return coming()[0] || list[list.length - 1] || null; }
  // the tournament to show, here and in the deck builder: the one picked in the switch while it lasts, else the next one, else the latest
  function current() { return coming().filter(function (t) { return t.id === view.tour; })[0] || next(); }
  // "Dec 21–25", and what sets it apart when another one has the same dates: "Dec 28–Jan 1 · Commons 20★"
  function nameIn(t, list) {
    var twin = list.some(function (x) { return x !== t && x.startsAt === t.startsAt; }), sameDays = list.every(function (x) { return x.startsAt === t.startsAt; });
    return [sameDays ? '' : dates(t), twin || !dates(t) ? (commons(t) ? 'Commons' : 'All cards') + (t.constraints && t.constraints.starCap ? ' ' + t.constraints.starCap + '★' : '') : ''].filter(Boolean).join(' · ');
  }
  function dates(t) { var a = day(t.startsAt), b = day(t.endsAt); return a + '–' + (a.split(' ')[0] === b.split(' ')[0] ? b.split(' ')[1] : b); }
  // the switch between tournaments, for this page and the deck builder (js/app.js); empty while there's only one
  function switchHtml() {
    var list = data ? coming() : [], on = list.length > 1 ? current() : null;
    return on ? '<div class="tb-tours lk-tours"><span class="muted">Tournament</span><div class="seg" role="group" aria-label="Tournament">' + list.map(function (t) {
      return '<button type="button" class="seg-btn' + (t === on ? ' active' : '') + '" data-lk-tour="' + esc(t.id) + '" aria-pressed="' + (t === on) + '">' + esc(nameIn(t, list)) + '</button>';
    }).join('') + '</div></div>' : '';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-lk-tour]');
    if (!b) return;
    var box = b.closest('#locks,#lineup');
    view.tour = b.getAttribute('data-lk-tour'); topAll = false; saveView(); render();
    if (MS.onLocks) MS.onLocks();
    var again = box && box.querySelector('[data-lk-tour].active'); if (again) again.focus({ preventScroll: true }); // the switch was redrawn
  });
  function phase(t) {
    var now = Date.now();
    if (now < Date.parse(t.opensAt)) return { key: 'soon', text: 'Lineups open in ' + span(Date.parse(t.opensAt) - now), sub: 'Opens ' + when(t.opensAt) + '. Nobody can submit before that.' };
    if (now < Date.parse(t.locksAt)) return { key: 'open', text: 'Lineups open · lock in ' + span(Date.parse(t.locksAt) - now), sub: 'Players can still change their lineup until ' + when(t.locksAt) + '. Numbers move until then.' };
    if (now < Date.parse(t.endsAt)) return { key: 'running', text: 'Lineups locked · ends in ' + span(Date.parse(t.endsAt) - now), sub: 'Final lineups. Cards stay locked until the tournament is finalized.' };
    return { key: 'done', text: 'Tournament over', sub: 'Cards unlock once the tournament is finalized.' };
  }

  // average Lineup Score (sum of Motion Score × card boost): Motion's real points once the tournament runs,
  // before that what the lineups in would score on today's Motion Scores
  function pointsTile(t) {
    var live = t.livePoints, est = t.deckPoints, r = function (v) { return n(Math.round(v)); };
    if (live) return '<div title="From Motion’s tournament leaderboard: ' + live.n + ' lineups scored so far">' +
      '<b>' + r(live.avg) + '</b><small>average points per lineup so far (median ' + r(live.median) + ', best ' + r(live.best) + ')</small></div>';
    if (est) return '<div title="Lineup Score = each creator’s Motion Score × the card’s boost (1× common, 1.5× rare, 2× epic, 2.5× legendary), added up. Today’s scores, not the tournament’s.">' +
      '<b>≈' + r(est.avg) + '</b><small>average points per lineup at today’s Motion Scores (best ≈' + r(est.best) + '). The real ones start ' + esc(day(t.startsAt)) + '.</small></div>';
    return '';
  }

  /* ---------- drawing ---------- */
  function head(t) {
    var ph = phase(t), c = t.constraints || {}, totalSupply = sum(data.supply), totalLocked = sum(data.locked);
    // the tournament's rules, as the contract enforces them when a lineup is submitted
    var caps = [c.rareCardCap != null ? 'max ' + c.rareCardCap + ' rare' : null, c.epicCardCap != null ? 'max ' + c.epicCardCap + ' epic' : null,
      c.legendaryCardCap != null ? 'max ' + c.legendaryCardCap + ' legendary' : null].filter(Boolean);
    var rules = [
      t.lineupSize + ' cards' + (t.uniqueCreators !== false ? ', ' + t.lineupSize + ' different creators' : ''),
      c.starCap ? 'Up to ' + c.starCap + ' stars in total' : null,
      c.rareCardCap === 0 && c.epicCardCap === 0 && c.legendaryCardCap === 0 ? 'Common cards only' : caps.length ? 'Cards: ' + caps.join(', ') + ' (any number of commons)' : null,
      (t.maxLineupsPerOwner === 1 ? 'One lineup per player' : t.maxLineupsPerOwner ? 'Up to ' + t.maxLineupsPerOwner + ' lineups per player' : null),
      t.entryFee === '0' ? 'Free to enter' : null
    ].filter(Boolean);
    var bars = RAR.map(function (r, i) {
      var s = data.supply[i], l = data.locked[i], p = pct(l, s);
      return '<div class="lk-rbar"><span class="lk-rname" style="color:' + RAR_COLOR[r] + '">' + r + '</span>' +
        '<span class="lk-track"><i style="width:' + Math.min(100, p).toFixed(2) + '%;background:' + RAR_COLOR[r] + '"></i></span>' +
        '<span class="lk-rnum"><b>' + fPct(p) + '</b> ' + n(l) + ' of ' + n(s) + '</span></div>';
    }).join('');
    return '<div class="card-cut lk-head">' +
      '<div class="wk-head"><div><span class="wk-tag">' + (commons(t) ? 'Commons tournament' : 'Tournament') + ' · ' + esc(dates(t)) + '</span>' +
        '<h3>' + esc(ph.text) + (ph.key === 'open' ? '<em class="wk-live">LIVE</em>' : '') + '</h3>' +
        '<p class="muted">' + esc(ph.sub) + '</p></div>' +
        '<div class="lk-rules"><span>Rules</span><ul>' + rules.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul></div></div>' +
      '<div class="wk-nums lk-nums">' +
        '<div><b>' + n(t.lineups) + '</b><small>lineups in (' + n(t.owners) + ' player' + (t.owners === 1 ? '' : 's') + ')</small></div>' +
        '<div><b>' + n(totalLocked) + '</b><small>cards locked of ' + n(totalSupply) + ' that exist' + (data.burned && data.burned.cards ? ' (' + n(data.burned.cards) + ' burned since launch)' : '') + (coming().length > 1 ? ', all tournaments together' : '') + '</small></div>' +
        '<div><b>' + fPct(pct(totalLocked, totalSupply)) + '</b><small>of all cards locked</small></div>' +
        '<div><b>' + (t.avgStars != null ? t.avgStars : '—') + '</b><small>average stars per lineup' + (c.starCap ? ' (cap ' + c.starCap + ')' : '') + '</small></div>' +
        pointsTile(t) +
      '</div>' +
      '<div class="lk-rbars">' + bars + '</div>' +
    '</div>';
  }

  // how many wallets hold cards and how many cards each one holds
  function holdersBlock() {
    var h = data.holders;
    if (!h) return '';
    var max = Math.max.apply(null, h.groups.map(function (g) { return g.wallets; }).concat([1]));
    var bars = h.groups.map(function (g) {
      return '<div class="lk-rbar lk-hbar"><span class="lk-rname">' + esc(g.label) + ' cards</span>' +
        '<span class="lk-track"><i style="width:' + (g.wallets / max * 100).toFixed(2) + '%"></i></span>' +
        '<span class="lk-rnum"><b>' + n(g.wallets) + '</b> ' + fPct(pct(g.wallets, h.players)) + '</span></div>';
    }).join('');
    return '<div class="card-cut lk-holders">' +
      '<div class="lk-hhead"><div><b>' + n(h.count) + '</b><small>holders: ' + n(h.players) + ' players' + (h.count > h.players ? ' + Motion Official' : '') + '</small></div>' +
        '<p class="muted">How many cards each player holds. 7 = one Starter Pack.</p></div>' +
      '<div class="lk-rbars">' + bars + '</div></div>';
  }

  function raritySeg() {
    return '<div class="seg lk-seg" role="group" aria-label="Rarity">' + ['all'].concat(RAR).map(function (r) {
      return '<button type="button" class="seg-btn' + (view.rarity === r ? ' active' : '') + '" data-lk-rar="' + r + '" aria-pressed="' + (view.rarity === r) + '">' + r + '</button>';
    }).join('') + '</div>';
  }
  function allLineups() { return sum(data.tournaments.map(function (t) { return t.lineups || 0; })); }
  function rowsFor() {
    // picks: this tournament's own lineups; an answer without them counts every active lineup, so divide by all of those
    var ri = RAR.indexOf(view.rarity), t = current(), own = t && t.picks, lineups = own ? t.lineups : allLineups();
    var froze = (t && t.stars) || {};
    return data.creators.map(function (c) {
      var s = ri < 0 ? sum(c.supply) : c.supply[ri], l = ri < 0 ? sum(c.locked) : c.locked[ri];
      return { c: c, supply: s, locked: l, free: Math.max(0, s - l), pct: pct(l, s), picks: pct(own ? own[c.id.slice(0, 8)] || 0 : c.picks, lineups), of: lineups, stars: froze[c.id.slice(0, 8)] || c.stars };
    }).filter(function (r) { return r.supply > 0 || r.locked > 0; });
  }
  var COLS = [
    { key: 'name', label: 'Creator' },
    { key: 'supply', label: 'Exist', title: 'Copies that exist now (burned ones not counted)' },
    { key: 'locked', label: 'Locked', title: 'Copies inside lineups right now' },
    { key: 'pct', label: '% locked', title: 'Locked ÷ exist' },
    { key: 'free', label: 'Free', title: 'Copies that can still be sold or used' },
    { key: 'picks', label: 'Picked by', title: 'Share of lineups that include this creator (any rarity)' }
  ];
  function table() {
    if (view.mode === 'holders' && data.holders) return holderTable(raritySeg());
    var rows = rowsFor(), k = view.sort, d = view.dir;
    rows.sort(function (a, b) {
      var x = k === 'name' ? String(a.c.name || '').localeCompare(String(b.c.name || '')) : (a[k] - b[k]);
      return x * d || (b.supply - a.supply) || String(a.c.name || '').localeCompare(String(b.c.name || ''));
    });
    var seg = raritySeg();
    var headRow = '<div class="lk-row lk-th" role="row">' + COLS.map(function (col) {
      var on = view.sort === col.key;
      return '<button type="button" role="columnheader" class="lk-c lk-c-' + col.key + (on ? ' on' : '') + '" data-lk-sort="' + col.key + '"' +
        (col.title ? ' title="' + esc(col.title) + '"' : '') + ' aria-sort="' + (on ? (view.dir < 0 ? 'descending' : 'ascending') : 'none') + '">' +
        esc(col.label) + (on ? (view.dir < 0 ? ' ↓' : ' ↑') : '') + '</button>';
    }).join('') + '</div>';
    var body = rows.map(function (r) {
      var c = r.c, av = MS.pfp ? MS.pfp(c.id) : '';
      var stars = r.stars ? '<span class="lk-stars"' + (c.stars && r.stars !== c.stars ? ' title="Frozen for this tournament. Now ' + c.stars + '★"' : '') + '>' + r.stars + '★</span>' : '';
      var mix = view.rarity === 'all' ? RAR.map(function (rr, i) {
        return c.supply[i] ? '<i style="color:' + RAR_COLOR[rr] + '" title="' + rr + ': ' + c.locked[i] + ' locked of ' + c.supply[i] + '">' + rr.charAt(0).toUpperCase() + ' ' + c.locked[i] + '/' + c.supply[i] + '</i>' : '';
      }).join('') : '';
      return '<div class="lk-row" role="row" data-lk-id="' + esc(c.id) + '" tabindex="0">' +
        '<span class="lk-c lk-c-name">' + (av ? '<img src="' + av + '" alt="" loading="lazy" width="32" height="32" data-f="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="lk-noav"></span>') +
          '<span><b>' + esc(c.name || 'Unknown creator') + '</b>' + stars + (mix ? '<small class="lk-mix">' + mix + '</small>' : '') + '</span></span>' +
        '<span class="lk-c lk-c-supply" data-l="Exist">' + n(r.supply) + '</span>' +
        '<span class="lk-c lk-c-locked" data-l="Locked">' + n(r.locked) + '</span>' +
        '<span class="lk-c lk-c-pct" data-l="% locked"><span class="lk-track"><i style="width:' + Math.min(100, r.pct).toFixed(2) + '%"></i></span><b>' + fPct(r.pct) + '</b></span>' +
        '<span class="lk-c lk-c-free" data-l="Free">' + n(r.free) + '</span>' +
        '<span class="lk-c lk-c-picks" data-l="Picked by">' + (r.of ? fPct(r.picks) : '—') + '</span>' +
      '</div>';
    }).join('');
    return '<div class="card-cut lk-table">' +
      '<div class="lk-bar"><div>' + modeSeg() + '<p class="muted">Click a column to sort, a creator to open their page.' +
        (coming().length > 1 ? ' Locked counts the lineups of every tournament, Picked by only the one chosen above.' : '') + '</p></div>' + seg + '</div>' +
      '<div class="lk-grid" role="table" aria-label="Cards locked per creator">' + headRow + (body || '<p class="empty">No cards of this rarity exist yet.</p>') + '</div>' +
    '</div>';
  }

  function holderRows() {
    var ri = RAR.indexOf(view.rarity);
    return data.holders.list.map(function (h, i) {
      var cards = ri < 0 ? h.cards : h.byRarity[ri], locked = ri < 0 ? sum(h.locked) : h.locked[ri];
      return { h: h, rank: i + 1, cards: cards, locked: locked, free: Math.max(0, cards - locked), pct: pct(locked, cards), creators: h.creators, wallet: h.wallet };
    }).filter(function (r) { return r.cards > 0; });
  }
  var HCOLS = [
    { key: 'wallet', label: 'Holder' },
    { key: 'cards', label: 'Cards', title: 'Cards in this wallet' },
    { key: 'locked', label: 'Locked', title: 'Cards in its current lineups' },
    { key: 'pct', label: '% locked', title: 'Locked ÷ cards' },
    { key: 'free', label: 'Free', title: 'Cards it can still sell or use' },
    { key: 'creators', label: 'Creators', title: 'Different creators among its cards (all rarities)' }
  ];
  function shortWallet(w) { return w.slice(0, 6) + '…' + w.slice(-4); }
  function holderTable(seg) {
    var rows = holderRows(), k = view.hsort, d = view.hdir;
    rows.sort(function (a, b) { return (k === 'wallet' ? a.wallet.localeCompare(b.wallet) : a[k] - b[k]) * d || b.cards - a.cards || a.rank - b.rank; });
    var headRow = '<div class="lk-row lk-th" role="row">' + HCOLS.map(function (col) {
      var on = view.hsort === col.key;
      return '<button type="button" role="columnheader" class="lk-c lk-c-' + col.key + (on ? ' on' : '') + '" data-lk-hsort="' + col.key + '"' +
        (col.title ? ' title="' + esc(col.title) + '"' : '') + ' aria-sort="' + (on ? (view.hdir < 0 ? 'descending' : 'ascending') : 'none') + '">' +
        esc(col.label) + (on ? (view.hdir < 0 ? ' ↓' : ' ↑') : '') + '</button>';
    }).join('') + '</div>';
    var body = rows.slice(0, holdersShown).map(function (r) {
      var h = r.h, mix = view.rarity === 'all' ? RAR.map(function (rr, i) {
        return h.byRarity[i] ? '<i style="color:' + RAR_COLOR[rr] + '" title="' + rr + ': ' + h.byRarity[i] + '">' + rr.charAt(0).toUpperCase() + ' ' + h.byRarity[i] + '</i>' : '';
      }).join('') : '';
      return '<div class="lk-row lk-hrow" role="row">' +
        '<span class="lk-c lk-c-name"><span class="lk-hrank">#' + r.rank + '</span><span><b>' + (h.official ? 'Motion Official' : esc(shortWallet(h.wallet))) + '</b>' +
          (h.official ? '<small class="lk-mix">sells the launch packs’ cards on the Marketplace</small>' : '') + (mix ? '<small class="lk-mix">' + mix + '</small>' : '') + '</span></span>' +
        '<span class="lk-c lk-c-supply" data-l="Cards">' + n(r.cards) + '</span>' +
        '<span class="lk-c lk-c-locked" data-l="Locked">' + n(r.locked) + '</span>' +
        '<span class="lk-c lk-c-pct" data-l="% locked"><span class="lk-track"><i style="width:' + Math.min(100, r.pct).toFixed(2) + '%"></i></span><b>' + fPct(r.pct) + '</b></span>' +
        '<span class="lk-c lk-c-free" data-l="Free">' + n(r.free) + '</span>' +
        '<span class="lk-c lk-c-picks" data-l="Creators">' + n(r.creators) + '</span>' +
      '</div>';
    }).join('');
    var more = rows.length > holdersShown ? '<button type="button" class="link-btn lk-more" data-lk-more="">Show ' + Math.min(HOLDER_STEP, rows.length - holdersShown) + ' more of ' + n(rows.length) + '</button>' : '';
    return '<div class="card-cut lk-table">' +
      '<div class="lk-bar"><div>' + modeSeg() + '<p class="muted">Wallets ranked by cards held. Rank is by all cards; the rarity buttons filter the numbers.</p></div>' + seg + '</div>' +
      '<div class="lk-grid" role="table" aria-label="Card holders">' + headRow + (body || '<p class="empty">Nobody holds a card of this rarity yet.</p>') + '</div>' + more +
    '</div>';
  }
  function modeSeg() {
    if (!data.holders) return '<h3>By creator</h3>';
    return '<div class="seg lk-mode" role="group" aria-label="Show">' + [['creators', 'By creator'], ['holders', 'By holder']].map(function (m) {
      return '<button type="button" class="seg-btn' + (view.mode === m[0] ? ' active' : '') + '" data-lk-mode="' + m[0] + '" aria-pressed="' + (view.mode === m[0]) + '">' + m[1] + '</button>';
    }).join('') + '</div>';
  }

  /* ---------- top 50 lineups and prizes ---------- */
  var topAll = false, TOP_SHORT = 10, topOpen = {}; // topOpen: lineups whose deck is shown, by wallet and cards
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  // what a place in the tournament wins, from Motion's prize table (null past the last paid place)
  function prizeAt(prizes, place) {
    return (prizes || []).filter(function (p) { return place >= p.from && place <= p.to; })[0] || null;
  }
  function prizeText(p) {
    if (!p) return '';
    return [p.usd ? '$' + n(p.usd) : '', p.blend ? n(p.blend) + ' BLEND' : ''].filter(Boolean).join(' + ');
  }
  // the score each prize step takes right now: top 3, top 10 and every place where the prize drops.
  // To finish in the top K a new deck has to reach today's K-th lineup (a tie shares the place); with fewer than K lineups any score does.
  function tenths(v) { return Math.round(v * 10); } // scores compared in whole tenths, so float noise can't split a tie
  function tiersOf(t, points) {
    var ends = {};
    (t.prizes || []).forEach(function (p, i, all) {
      var next = all[i + 1];
      if (!next || prizeText(next) !== prizeText(p)) ends[p.to] = 1; // last place before the prize drops
    });
    [3, 10].forEach(function (k) { if (prizeAt(t.prizes, k)) ends[k] = 1; });
    return Object.keys(ends).map(Number).sort(function (a, b) { return a - b; }).map(function (k) {
      var floor = t.points.length >= k ? t.points[k - 1] : 0;
      var reached = tenths(points) >= tenths(floor);
      return { top: k, floor: floor, prize: prizeText(prizeAt(t.prizes, k)), reached: reached, short: reached ? 0 : Math.max(1, Math.ceil(floor - points)) }; // a tie shares the place (as standing() and Motion count it)
    });
  }
  // The score to beat for each prize step, on its own block: lowest step first. Once Motion's tournament scores
  // are in, the steps use those instead of today's Motion Scores.
  function prizeBlock(t) {
    if (!t.prizes || !t.prizes.length || !t.points) return '';
    var live = t.livePoints && t.livePoints.top && t.livePoints.top.length ? t.livePoints.top : null, ph = phase(t).key;
    var steps = tiersOf(live ? { prizes: t.prizes, points: live } : t, 0).reverse();
    var note = live ? (ph === 'done' ? 'From Motion’s tournament leaderboard.' : 'From Motion’s tournament leaderboard so far. It keeps rising until the tournament ends.')
      : 'Estimated from the ' + n(t.lineups) + ' lineups in, at today’s Motion Scores. ' +
        (ph === 'running' ? 'Motion’s real tournament scores aren’t in yet.' : ph === 'done' ? '' : 'More lineups will come in and the tournament counts its own scores from ' + day(t.startsAt) + ', so expect these to move.');
    return '<div class="card-cut lk-block lk-top lk-prizes">' +
      '<div class="lk-bar"><div><h3>Score to win a prize</h3><p class="muted">' + esc(note) + '</p></div>' +
        (ph === 'open' || ph === 'soon' ? '<a class="status-refresh" href="#build">Check your deck →</a>' : '') + '</div>' +
      '<ol class="lk-steps">' + steps.map(function (x) {
        return '<li' + (x.top <= 3 ? ' class="lk-step-top"' : '') + '><span class="lk-splace">' + (x.top <= 3 ? '#' : 'Top ') + x.top + '</span>' +
          '<b>' + (x.floor > 0 ? n(x.floor) : 'Any') + '</b><small>' + (x.floor > 0 ? 'pts to reach' : 'score is enough') + '</small>' +
          '<span class="lk-sprize">' + esc(x.prize) + '</span></li>';
      }).join('') + '</ol></div>';
  }
  function topBlock(t) {
    if (!t.top || !t.top.length) return '';
    // once Motion scores the lineups, the estimate would only contradict the real order
    if (t.livePoints) return '<div class="card-cut lk-block lk-top"><div class="lk-bar"><div><h3>Lineup leaderboard</h3><p class="muted">Every lineup with its real tournament score, deck and prize.</p></div>' +
      '<button type="button" class="status-refresh" data-lk-live="">See all lineups →</button></div></div>';
    var names = {};
    (data.creators || []).forEach(function (c) { names[c.id] = c; });
    var paid = t.prizes && t.prizes.length ? t.prizes[t.prizes.length - 1].to : 0;
    var place = 0; // a tie shares the place (and its prize), as standing() counts it
    var rows = t.top.slice(0, topAll ? 50 : TOP_SHORT).map(function (d, i, all) {
      if (!i || tenths(d.points) !== tenths(all[i - 1].points)) place = i + 1;
      var prize = prizeAt(t.prizes, place);
      var cards = d.cards.map(function (c) {
        var who = names[c.id] || {}, src = MS.pfp ? MS.pfp(c.id) : '', tip = (who.name || 'Unknown creator') + ' · ' + c.rarity + (c.stars ? ' · ' + c.stars + '★' : '');
        return '<span class="lk-tcard" style="--rc:' + RAR_COLOR[c.rarity] + '" title="' + esc(tip) + '">' +
          (src ? '<img src="' + src + '" alt="' + esc(tip) + '" loading="lazy" width="30" height="30" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="lk-noav"></span>') + '</span>';
      }).join('');
      var key = d.wallet.slice(0, 10) + '|' + // full addresses stay out of the page
         d.cards.map(function (c) { return c.id + c.rarity; }).join(','), open = !!topOpen[key], panel = 'lk-deck-' + i;
      // the deck itself, card by card, drawn like the game's cards (js/packs.js)
      var deck = open && MS.packs && MS.packs.card ? '<div class="pk-feed-cards lk-tdeck" id="' + panel + '">' + d.cards.map(function (c) {
        return MS.packs.card({ id: c.id, rarity: RAR.indexOf(c.rarity) + 1, stars: c.stars, name: (names[c.id] || {}).name });
      }).join('') + '</div>' : '';
      return '<li class="lk-titem' + (open ? ' is-open' : '') + '"><div class="lk-trow' + (place <= 3 ? ' lk-podium' : '') + '">' +
        '<button type="button" class="pk-feed-tog" data-lk-deck="' + esc(key) + '" aria-expanded="' + open + '" aria-controls="' + panel + '">' +
          '<span class="sr-only">' + (open ? 'Hide' : 'Show') + ' the deck in place ' + place + '</span></button>' +
        '<span class="lk-tplace">#' + place + '</span>' +
        '<span class="lk-twho">' + esc(shortWallet(d.wallet)) + '</span>' +
        '<span class="lk-tcards">' + cards + '</span>' +
        '<span class="lk-tpts"><b>' + n(d.points) + '</b><small>pts</small></span>' +
        '<span class="lk-tprize">' + (prize ? esc(prizeText(prize)) : '<span class="muted">no prize</span>') + '</span>' +
        '<span class="pk-feed-arrow" aria-hidden="true">▾</span></div>' + deck + '</li>';
    }).join('');
    var few = paid && t.lineups <= paid ? ' With ' + n(t.lineups) + ' lineups in so far, every one of them is inside the top ' + paid + '.' : '';
    return '<div class="card-cut lk-block lk-top">' +
      '<div class="lk-bar"><div><h3>Top ' + Math.min(50, t.top.length) + ' lineups</h3>' +
        '<p class="muted">Ranked by points at today’s Motion Scores: each creator’s score × the card’s boost (1× common, 1.5× rare, 2× epic, 2.5× legendary). ' +
        'Click a lineup to see its deck. The tournament itself scores ' + esc(day(t.startsAt)) + '–' + esc(day(t.endsAt)) + ', so the real order will differ.' +
        (paid ? ' Prizes are Motion’s table for this tournament: the top ' + paid + ' get paid.' : '') + few + '</p></div></div>' +
      '<ol class="lk-tlist">' + rows + '</ol>' +
      (t.top.length > TOP_SHORT ? '<button type="button" class="link-btn lk-tmore" data-lk-top="">' + (topAll ? 'Show the top ' + TOP_SHORT : 'Show all ' + Math.min(50, t.top.length)) + '</button>' : '') +
    '</div>';
  }

  function foot() {
    var ago = Math.round((Date.now() - Date.parse(data.asOf)) / 6e4);
    return '<p class="lk-foot muted">Read straight from the Fluent blockchain (block ' + n(data.block) + ', ' + (ago < 1 ? 'just now' : ago + ' min ago') + '), refreshed every 2 minutes. ' +
      'Only each player’s current lineup counts: when someone changes their lineup, the old one stops counting. ' +
      '“Exist” is every copy there is right now: minted cards minus burned ones, including cards still waiting to be listed.' +
      (data.burned && data.burned.cards ? ' Since launch ' + n(data.burned.cards) + ' card' + (data.burned.cards === 1 ? ' has' : 's have') + ' been burned, mostly traded in 12 at a time for a new Starter Pack.' : '') + '</p>';
  }

  function render() {
    var box = $('locks');
    if (!box || document.body.getAttribute('data-tab') !== 'locks') return;
    if (!data) {
      box.innerHTML = error
        ? '<div class="err">Couldn’t read the locks right now (' + esc(error) + '). <button type="button" class="link-btn" data-lk-retry="">Try again</button></div>'
        : '<div class="empty">Loading locks from the blockchain…</div>';
      return;
    }
    var t = current();
    var st = box.querySelector('.lk-grid'), scroll = st ? st.scrollLeft : 0;
    box.innerHTML = switchHtml() + (t ? head(t) : '<div class="empty">Motion hasn’t announced a tournament yet.</div>') +
      (t && phase(t).key === 'soon' && !t.lineups ? '<p class="lk-note">Nothing is locked yet. Once lineups open on ' + esc(when(t.opensAt)) + ', this page fills in by itself.</p>' : '') +
      (error ? '<p class="lk-note">Couldn’t refresh just now, showing the last numbers.</p>' : '') +
      (t ? prizeBlock(t) + topBlock(t) : '') + holdersBlock() + table() + foot();
    st = box.querySelector('.lk-grid'); if (st) st.scrollLeft = scroll;
  }

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-lk-rar],[data-lk-sort],[data-lk-hsort],[data-lk-mode],[data-lk-more],[data-lk-retry],[data-lk-id],[data-lk-top],[data-lk-live],[data-lk-deck],[data-pk-id]');
    if (!t || !$('locks') || !$('locks').contains(t)) return;
    if (t.hasAttribute('data-lk-live')) { if (MS.tournament) { MS.tournament.pick(current().id); MS.tournament.show('lineups'); } location.hash = '#leaderboard'; return; }
    if (t.hasAttribute('data-lk-top')) { topAll = !topAll; render(); return; }
    if (t.hasAttribute('data-pk-id')) { if (MS.openCreatorById) MS.openCreatorById(t.getAttribute('data-pk-id')); return; } // a card in an open deck
    if (t.hasAttribute('data-lk-deck')) {
      var dk = t.getAttribute('data-lk-deck'), idx = [].indexOf.call($('locks').querySelectorAll('[data-lk-deck]'), t);
      topOpen[dk] = !topOpen[dk]; render();
      var again = $('locks').querySelectorAll('[data-lk-deck]')[idx]; if (again) again.focus({ preventScroll: true }); // the list was redrawn
      return;
    }
    if (t.hasAttribute('data-lk-rar')) { view.rarity = t.getAttribute('data-lk-rar'); saveView(); render(); }
    else if (t.hasAttribute('data-lk-mode')) { view.mode = t.getAttribute('data-lk-mode'); holdersShown = HOLDER_STEP; saveView(); render(); }
    else if (t.hasAttribute('data-lk-more')) { holdersShown += HOLDER_STEP; render(); }
    else if (t.hasAttribute('data-lk-hsort')) {
      var hk = t.getAttribute('data-lk-hsort');
      if (view.hsort === hk) view.hdir = -view.hdir; else { view.hsort = hk; view.hdir = hk === 'wallet' ? 1 : -1; }
      saveView(); render();
      var hb = $('locks').querySelector('[data-lk-hsort="' + hk + '"]'); if (hb) hb.focus();
    }
    else if (t.hasAttribute('data-lk-sort')) {
      var k = t.getAttribute('data-lk-sort');
      if (view.sort === k) view.dir = -view.dir; else { view.sort = k; view.dir = k === 'name' ? 1 : -1; }
      saveView(); render();
      var b = $('locks').querySelector('[data-lk-sort="' + k + '"]'); if (b) b.focus();
    }
    else if (t.hasAttribute('data-lk-retry')) { error = null; render(); load(true); }
    else if (t.hasAttribute('data-lk-id') && MS.openCreatorById) MS.openCreatorById(t.getAttribute('data-lk-id'));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !e.target.hasAttribute || !e.target.hasAttribute('data-lk-id')) return;
    if (MS.openCreatorById) MS.openCreatorById(e.target.getAttribute('data-lk-id'));
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && (data || document.body.getAttribute('data-tab') === 'locks')) load();
  });
  // the lineup count also shows in the deck builder and the floating clock, so once loaded it refreshes on every tab
  setInterval(function () { if (!document.hidden && (data || document.body.getAttribute('data-tab') === 'locks')) load(); }, REFRESH);

  MS.locks = {
    load: function () { load(); },
    // the next tournament's deck rules, from Motion's tournament API; null until loaded
    standing: function (points) {
      var t = data && current();
      if (!t || !t.points || !t.points.length || !(points >= 0)) return null;
      var me = tenths(points), place = 1 + t.points.filter(function (p) { return tenths(p) > me; }).length, prize = prizeAt(t.prizes, place);
      // points still needed to pass the lineup just above (null in first place)
      var short = place > 1 ? Math.max(1, Math.ceil(t.points[place - 2] - points)) : null;
      return { place: place, of: t.points.length + 1, prize: prize, short: short, nextPrize: place > 1 ? prizeText(prizeAt(t.prizes, place - 1)) : '', prizeText: prizeText(prize), paid: t.prizes && t.prizes.length ? t.prizes[t.prizes.length - 1].to : 0, startsAt: t.startsAt,
        tiers: tiersOf(t, points) };
    },
    // the coming tournament's dates and lineup count, for the floating clock (js/countdown.js); null until loaded.
    // Whichever one the switch shows; those with the same days count as one, tours says how many
    when: function () {
      var t = data && next();
      if (!t || !t.locksAt) return null;
      var same = coming().filter(function (x) { return x.startsAt === t.startsAt && x.locksAt === t.locksAt; });
      return { id: t.id, opensAt: t.opensAt, locksAt: t.locksAt, startsAt: t.startsAt, endsAt: t.endsAt, tours: Math.max(1, same.length), lineups: same.length ? sum(same.map(function (x) { return x.lineups || 0; })) : t.lineups };
    },
    switchHtml: switchHtml,
    // the nearest tournament with frozen stars, whichever one the switch shows: for the leaderboard and creator pages
    frozen: function () {
      var t = data && coming().filter(function (x) { return x.stars; })[0];
      return t ? { id: t.id, startsAt: t.startsAt, starsAt: t.starsAt, stars: t.stars } : null;
    },
    rules: function () {
      if (!data) return null;
      var t = current(), c = t && t.constraints;
      if (!c || !(c.starCap > 0)) return null;
      return { id: t.id, commons: commons(t), label: t.label, opensAt: t.opensAt, locksAt: t.locksAt, startsAt: t.startsAt, endsAt: t.endsAt, size: t.lineupSize || 5, starCap: c.starCap,
        // the stars Motion froze for it: { first 8 of creator id: stars }, null if it has none (yet) or they couldn't be read
        freezeStars: !!t.freezeStars, starsAt: t.starsAt || null, stars: t.stars || null,
        caps: { rare: c.rareCardCap, epic: c.epicCardCap, legendary: c.legendaryCardCap } };
    },
    show: function () {
      render(); load();
      if (!tick) tick = setInterval(function () { if (data && document.body.getAttribute('data-tab') === 'locks') render(); }, 30000);
    }
  };
})();
