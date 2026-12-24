/* The Floor column of the leaderboard and the "Cards on the Marketplace" block on creator pages (data: /api/sales).
 * api/sales.js reads Motion's Marketplace feed and names each card; this file only draws it.
 * A card (creator + rarity) gets a price chart once it has sold at least twice; one sale shows
 * just that price, no sales shows no chart.
 */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var URL = /\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/sales' : 'https://motion-scout.vercel.app/api/sales';
  var REFRESH = 180000; // the server keeps its answer 3 minutes
  var RAR = ['common', 'rare', 'epic', 'legendary'];
  var RAR_COLOR = { common: '#93A6C4', rare: '#7AB8FF', epic: '#C9A3FF', legendary: '#FFC857' };

  var data = null, error = null, loading = false, loadedAt = 0;
  var lastSig = '', changed = false, floorBy = null, bidBy = null; // floorBy: creator id -> { rarity -> cheapest listing }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function usd(v) { v = +v || 0; return '$' + (v >= 100 || v === Math.round(v) ? Math.round(v).toLocaleString('en-US') : v.toFixed(2)); }
  function n(v) { return Math.round(v || 0).toLocaleString('en-US'); }
  function ago(iso) {
    var m = Math.round((Date.now() - Date.parse(iso)) / 6e4);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    var h = Math.floor(m / 60);
    if (h < 24) return h + 'h ' + (m % 60) + 'm ago';
    var d = Math.floor(h / 24);
    return d + ' day' + (d === 1 ? '' : 's') + ' ago';
  }
  function local(iso) { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function shortDay(iso) { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function rarTag(r) { return r ? '<span class="sl-rar" style="color:' + RAR_COLOR[r] + '">' + r + '</span>' : '<span class="sl-rar muted">unknown</span>'; }

  /* ---------- data ---------- */
  var staleTries = 0;
  function load(force) {
    if (loading || (!force && data && Date.now() - loadedAt < REFRESH - 5000)) return;
    loading = true;
    var prevErr = error;
    var stale = false;
    (window.MotionScout.apiFetch || fetch)(URL, { cache: 'no-store' }).then(function (r) {
      stale = r.headers.get('x-vercel-cache') === 'STALE'; // the CDN gave its old copy and is making a new one
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !Array.isArray(j.sales)) throw new Error('unexpected answer');
      if (data && j.asOf < data.asOf) { error = null; loadedAt = Date.now(); return; } // never step back to older prices
      var sig = j.sales.length + '|' + (j.sales[0] ? j.sales[0].t + j.sales[0].token : '') + '|' + JSON.stringify((j.floors || []).map(function (f) { return f.token + ':' + f.price + '/' + f.listed; })) + '|' + JSON.stringify(j.bids || []);
      changed = sig !== lastSig; lastSig = sig;
      data = j; error = null; loadedAt = Date.now();
    }).catch(function (e) { error = e.message || String(e); }).then(function () {
      loading = false;
      staleTries = stale ? staleTries + 1 : 0;
      if (stale && staleTries <= 3) setTimeout(function () { load(true); }, 5000); // fetch the new copy instead of waiting for the next refresh
      if (changed || prevErr !== error) { changed = false; floorBy = bidBy = null; worthCache = {}; renderMarket(); if (MS.onSales) MS.onSales(); if (MS.refreshDetail) MS.refreshDetail(); }
    });
  }

  // one entry per card (creator + rarity), its sales oldest → newest
  function cards(list) {
    var by = {};
    list.forEach(function (s) {
      var k = (s.id || s.token) + '|' + (s.rarity || '?');
      (by[k] = by[k] || { key: k, id: s.id, name: s.name, stars: s.stars, rarity: s.rarity, sales: [] }).sales.push(s);
    });
    return Object.keys(by).map(function (k) {
      var c = by[k];
      c.sales.sort(function (a, b) { return Date.parse(a.t) - Date.parse(b.t); });
      var p = c.sales.map(function (s) { return s.price; });
      c.last = c.sales[c.sales.length - 1]; c.low = Math.min.apply(null, p); c.high = Math.max.apply(null, p);
      c.count = c.sales.reduce(function (a, s) { return a + (s.qty || 1); }, 0);
      c.volume = c.sales.reduce(function (a, s) { return a + s.price * (s.qty || 1); }, 0);
      return c;
    });
  }

  /* ---------- chart: the price of one card over time ---------- */
  function priceChart(c, compact) {
    var pts = c.sales;
    if (pts.length < 2 || !MS.chartWrap) return '';
    var narrow = window.innerWidth < 700, W = compact ? 320 : narrow ? 560 : 900, H = compact ? 150 : narrow ? 240 : 200;
    var L = compact ? 46 : 52, R = 14, T = 16, B = 30, color = RAR_COLOR[c.rarity] || '#7AFDFD';
    var t0 = Date.parse(pts[0].t), t1 = Date.parse(pts[pts.length - 1].t), span = Math.max(1, t1 - t0);
    var lo = Math.min.apply(null, pts.map(function (s) { return s.price; })), hi = Math.max.apply(null, pts.map(function (s) { return s.price; }));
    var pad = Math.max(1, (hi - lo) * 0.15 || hi * 0.15); lo = Math.max(0, lo - pad); hi = hi + pad;
    var X = function (t) { return L + (Date.parse(t) - t0) / span * (W - L - R); };
    var Y = function (p) { return T + (1 - (p - lo) / (hi - lo)) * (H - T - B); };
    var grid = [hi, (lo + hi) / 2, lo].map(function (p) {
      return '<line class="ch-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(p).toFixed(1) + '" y2="' + Y(p).toFixed(1) + '"/>' +
        '<text class="ch-ax" x="' + (L - 8) + '" y="' + (Y(p) + 4).toFixed(1) + '" text-anchor="end">' + esc(usd(p)) + '</text>';
    }).join('');
    var xl = [pts[0], pts[pts.length - 1]].map(function (s, i) {
      return '<text class="ch-ax" x="' + X(s.t).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="' + (i ? 'end' : 'start') + '">' + esc(compact ? new Date(s.t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : shortDay(s.t)) + '</text>';
    }).join('');
    var line = pts.map(function (s, i) { return (i ? 'L' : 'M') + X(s.t).toFixed(1) + ' ' + Y(s.price).toFixed(1); }).join(' ');
    var dots = pts.map(function (s) { return '<circle class="ch-dot" style="stroke:' + color + '" cx="' + X(s.t).toFixed(1) + '" cy="' + Y(s.price).toFixed(1) + '" r="4"/>'; }).join('');
    var tips = pts.map(function (s) {
      return [+X(s.t).toFixed(1), +Y(s.price).toFixed(1), '<small>' + esc(local(s.t)) + '</small><b>' + esc(usd(s.price)) + '</b><span>' + (s.official ? 'sold by Motion Official' : 'sold by a player') + (s.bid ? ' · accepted bid' : '') + '</span>'];
    });
    return MS.chartWrap(tips, W, '<svg class="rank-chart price-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc((c.name || 'Card') + ' ' + (c.rarity || '')) + ' sale prices, from ' + esc(usd(pts[0].price)) + ' to ' + esc(usd(c.last.price)) + '">' +
      grid + '<path class="ch-line" style="stroke:' + color + '" d="' + line + '"/>' + dots + xl +
      '<line class="ch-cross" x1="0" x2="0" y1="' + T + '" y2="' + (H - B) + '"/><circle class="ch-hot" style="fill:' + color + '" r="7" cx="-20" cy="-20"/></svg>');
  }

  /* ---------- floors: the cheapest active listing ---------- */
  // the highest bid on a creator's card of one rarity, from $2 up (api/sales.js); null when there's none
  function topBid(id, rarity) {
    if (!data || !data.bids || !id) return null;
    if (!bidBy) { bidBy = {}; data.bids.forEach(function (b) { var k = b.id + '|' + b.rarity; if (!(bidBy[k] >= b.price)) bidBy[k] = b.price; }); }
    return bidBy[id + '|' + rarity] || null;
  }
  function floorsOf(id) {
    if (!data || !data.floors) return null;
    if (!floorBy) {
      floorBy = {};
      data.floors.forEach(function (f) {
        if (!f.id) return;
        var m = floorBy[f.id] = floorBy[f.id] || {}, r = f.rarity || '?', cur = m[r];
        if (!cur) m[r] = { rarity: f.rarity, price: f.price, listed: f.listed, official: f.official };
        else { cur.listed += f.listed; if (f.price < cur.price) { cur.price = f.price; cur.official = f.official; } } // card versions of one rarity count together
      });
    }
    return floorBy[id] || {};
  }
  function cheapest(id) {
    var m = floorsOf(id);
    if (!m) return null;
    var best = null;
    Object.keys(m).forEach(function (r) { if (!best || m[r].price < best.price) best = m[r]; });
    return best;
  }
  // leaderboard cell: the creator's cheapest card on sale right now
  function rowCell(id) {
    if (!data) return '<b class="r-noprice">' + (error ? '—' : '…') + '</b><small>floor</small>';
    var f = cheapest(id);
    if (!f) return '<b class="r-noprice">—</b><small>' + (data.floors && !partial('floors') ? 'not listed' : 'floor') + '</small>';
    return '<b title="Cheapest ' + esc(f.rarity || '') + ' listing on the Marketplace' + (f.official ? ' (Motion Official)' : '') + '">' + usd(f.price) + '</b>' +
      '<small style="color:' + (RAR_COLOR[f.rarity] || '') + '">' + esc(f.rarity || 'card') + '</small><small class="r-listed">' + n(f.listed) + ' listed</small>';
  }
  // the server read only part of a long list (see api/sales.js): don't call a gap "not listed"
  function partial(k) { return !!(data && data.partial && data.partial[k]); }
  function rowPrice(id) { var f = cheapest(id); return f ? f.price : null; }

  /* ---------- creator page block ---------- */
  function creatorSection(id) {
    var title = '<h3>Cards on the Marketplace</h3>';
    if (!data) {
      if (!error && !loading) load();
      return '<section class="dsec">' + title + '<p class="muted">' + (error ? 'The Marketplace is unavailable right now.' : 'Loading the Marketplace…') + '</p></section>';
    }
    var fl = floorsOf(id) || {};
    var byR = {};
    cards(data.sales.filter(function (s) { return s.id === id; })).forEach(function (c) { byR[c.rarity || '?'] = c; });
    var rs = RAR.filter(function (r) { return fl[r] || byR[r] || topBid(id, r); });
    if (!rs.length) return '<section class="dsec">' + title + '<p class="muted">None of this creator’s cards are listed or have sold yet.</p></section>';
    return '<section class="dsec">' + title + rs.map(function (r) {
      var f = fl[r], c = byR[r], bid = topBid(id, r);
      return '<div class="sl-cre"><p class="sl-cre-h">' + rarTag(r) +
        (f ? ' floor <b>' + usd(f.price) + '</b> · ' + n(f.listed) + ' listed' + (f.official ? ' (cheapest by Motion Official)' : '') : partial('floors') ? ' no floor found' : ' not listed') +
        (bid ? ' · top bid <b>' + usd(bid) + '</b>' : '') +
        (c ? ' · <b>' + n(c.count) + '</b> sale' + (c.count === 1 ? '' : 's') + ', last <b>' + usd(c.last.price) + '</b> ' + esc(ago(c.last.t)) + (c.count > 1 ? ', range ' + usd(c.low) + '–' + usd(c.high) : '') : ' · no sales yet') +
        '</p>' + (c ? priceChart(c) : '') + '</div>';
    }).join('') + '<p class="muted ch-note">Floor = the cheapest listing right now, top bid = the highest offer (bids under $2 are left out). Charts show sale prices once a card has sold twice.' +
      (partial('sales') ? ' Only the latest ' + n(data.sales.length) + ' sales on the Marketplace are counted.' : '') + '</p></section>';
  }

  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });

  /* What one card cost at a moment, for pricing whole decks (js/tournament.js). In order:
   *   listing   its cheapest listing then (now: the live one; before: the saved listings passed in)
   *   sale      not listed: its last sale up to then
   *   estimate  neither: the median sale up to then of cards of that rarity whose creators have about as many stars
   *             (1-3, 4-6, 7-8); with under 3 such sales, every sale of that rarity scaled by how that star group's
   *             commons sell; a legendary nobody has bought yet counts as 3 epics
   * Sales under MIN don't count: near-zero "sales" are mostly cards moved between a player's own wallets. */
  var MIN = { common: 4, rare: 8, epic: 30, legendary: 100 }, LEG_X_EPIC = 3;
  var worthCache = {};
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length ? (a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) : null; }
  function group(stars) { return stars >= 7 ? 2 : stars >= 4 ? 1 : 0; }
  function worthTables(until) { // the sales up to a moment ('' = all of them)
    if (worthCache[until]) return worthCache[until];
    var last = {}, byGroup = {}, byRar = {}, stars = {};
    (data.sales || []).forEach(function (s) { // newest first
      if (s.id && s.stars && !stars[s.id]) stars[s.id] = s.stars; // the creator's latest stars, for when the leaderboard hasn't loaded
      if (!s.id || !s.rarity || !(s.price >= MIN[s.rarity]) || (until && s.t > until)) return;
      var k = s.id + '|' + s.rarity;
      if (!last[k]) last[k] = s;
      if (s.stars) { var g = s.rarity + group(s.stars); (byGroup[g] = byGroup[g] || []).push(s.price); }
      (byRar[s.rarity] = byRar[s.rarity] || []).push(s.price);
    });
    return (worthCache[until] = { last: last, byGroup: byGroup, byRar: byRar, stars: stars });
  }
  function estimate(t, rarity, stars) {
    var g = group(stars), own = t.byGroup[rarity + g] || [], all = t.byRar[rarity] || [];
    if (own.length >= 3) return median(own);
    if (!all.length) { var e = rarity === 'legendary' ? estimate(t, 'epic', stars) : null; return e == null ? null : e * LEG_X_EPIC; }
    var commons = t.byGroup['common' + g] || [], allCommons = t.byRar.common || [];
    return median(all) * (commons.length >= 3 && allCommons.length ? median(commons) / median(allCommons) : 1);
  }
  // then: { at: ISO time, floors: { "<id>|<rarity>": price } } for a past moment; leave out for now
  function worth(id, rarity, stars, then) {
    if (!data) return null;
    var k = id + '|' + rarity, t = worthTables(then ? then.at : '');
    var listed = then ? then.floors[k] : (floorsOf(id)[rarity] || {}).price;
    if (listed > 0) return { price: listed, how: 'listing' };
    if (t.last[k]) return { price: t.last[k].price, how: 'sale', at: t.last[k].t };
    var e = estimate(t, rarity, stars || worthTables('').stars[id]);
    return e == null ? null : { price: e, how: 'estimate' };
  }

  /* ---------- Insights: the whole Marketplace (latest sales, cheapest listings) ---------- */
  // a sale shows its buyer's wallet as start…end; full addresses and sellers never reach the page (api/sales.js)
  var BOOST = { common: 1, rare: 1.5, epic: 2, legendary: 2.5 }, STEP = 10;
  var mk = { r: 'all', sort: 'price' };
  function who(id) { return MS.creatorById ? MS.creatorById(id) : null; }
  function face(id) {
    var src = id && MS.pfp ? MS.pfp(id) : '';
    return src ? '<img src="' + src + '" alt="" loading="lazy" width="32" height="32" onerror="this.style.visibility=\'hidden\'">' : '<span class="mk-noimg"></span>';
  }
  function mkRow(id, name, rarity, stars, right, extra) {
    var tag = (rarity || 'card') + (stars ? ' · ' + stars + '★' : '');
    return '<li><button type="button" class="mk-row mk-t-' + esc(rarity || 'x') + '" data-mk-id="' + esc(id || '') + '">' + face(id) +
      '<span class="mk-name"><b>' + esc(name || 'Unknown card') + '</b><small style="color:' + (RAR_COLOR[rarity] || '') + '">' + esc(tag) + '</small>' + (extra || '') + '</span>' +
      '<span class="mk-price">' + right + '</span></button></li>';
  }
  function marketSales() {
    return data.sales.filter(function (s) { return s.price >= (MIN[s.rarity] || 0) && (mk.r === 'all' || s.rarity === mk.r); })
      .sort(function (a, b) { return Date.parse(b.t) - Date.parse(a.t); });
  }
  function marketListings() {
    var by = {};
    data.floors.forEach(function (f) {
      if (mk.r !== 'all' && f.rarity !== mk.r) return;
      var k = (f.id || f.token) + '|' + f.rarity, cur = by[k];
      if (!cur) by[k] = { id: f.id, name: f.name, rarity: f.rarity, stars: f.stars, price: f.price, listed: f.listed, official: f.official, since: f.since };
      else { cur.listed += f.listed; if (f.price < cur.price) { cur.price = f.price; cur.official = f.official; cur.since = f.since; } }
    });
    return Object.keys(by).map(function (k) {
      var l = by[k], c = who(l.id);
      if (c && c.stars != null) l.stars = c.stars;
      l.pts = c && c.score ? c.score * (BOOST[l.rarity] || 1) : null; // the card's points at this week's Motion Score
      l.ppd = l.pts && l.price > 0 ? l.pts / l.price : null;
      l.pps = l.pts && l.stars > 0 ? l.pts / l.stars : null; // points for each star of the deck's star cap
      return l;
    }).sort(function (a, b) {
      return mk.sort === 'value' ? (b.ppd || 0) - (a.ppd || 0) || a.price - b.price
        : mk.sort === 'star' ? (b.pps || 0) - (a.pps || 0) || a.price - b.price
        : a.price - b.price || (b.ppd || 0) - (a.ppd || 0);
    });
  }
  function saleRow(s) {
    var c = who(s.id);
    return mkRow(s.id, s.name || (c && c.name), s.rarity, s.stars,
      '<b>' + usd(s.price) + (s.qty > 1 ? ' <i>×' + s.qty + '</i>' : '') + '</b><small>' + esc(ago(s.t)) + '</small>',
      (s.official || s.bid ? '<em class="mk-tag">' + (s.official ? 'Motion Official' : 'accepted bid') + '</em>' : '') +
        (s.w ? '<span class="mk-buyer">bought by <i>' + esc(s.w) + '</i></span>' : ''));
  }
  function listRow(l) {
    var bid = topBid(l.id, l.rarity);
    return mkRow(l.id, l.name, l.rarity, l.stars,
      '<b>' + usd(l.price) + '</b><small><span>' + n(l.listed) + ' listed' + (l.pts ? ' · ' + n(Math.round(l.pts)) + ' pts' : '') + '</span>' +
        (l.ppd || l.pps ? '<span><i class="mk-sep"> · </i>' + [l.ppd ? Math.round(l.ppd) + ' pts/$' : '', l.pps ? Math.round(l.pps) + ' pts/★' : ''].filter(Boolean).join(' · ') + '</span>' : '') + '</small>',
      (l.official ? '<em class="mk-tag">Motion Official</em>' : '') + (data.bids ? '<span class="mk-buyer">' + (bid ? 'top bid <b class="mk-bid">' + usd(bid) + '</b>' : 'no bids') + '</span>' : ''));
  }
  function rarBtns() {
    return '<div class="seg mk-seg" role="group" aria-label="Rarity">' + ['all'].concat(RAR).map(function (r) {
      return '<button type="button" class="seg-btn' + (mk.r === r ? ' active' : '') + '" data-mk-r="' + r + '" aria-pressed="' + (mk.r === r) + '">' + (r === 'all' ? 'All' : r) + '</button>';
    }).join('') + '</div>';
  }
  function sortBtns() {
    return '<div class="seg mk-sort" role="group" aria-label="Sort listings">' + [['price', 'Cheapest'], ['value', 'Points per $'], ['star', 'Points per ★']].map(function (s) {
      return '<button type="button" class="seg-btn' + (mk.sort === s[0] ? ' active' : '') + '" data-mk-sort="' + s[0] + '" aria-pressed="' + (mk.sort === s[0]) + '">' + s[1] + '</button>';
    }).join('') + '</div>';
  }
  function allBtn(key, total) {
    return total > STEP ? '<button type="button" class="btn btn-ghost mk-all" data-mk-all="' + key + '"><span>See all ' + n(total) + (key === 'sales' ? ' sales' : ' listings') + '</span></button>' : '';
  }
  function renderMarket() {
    renderAll();
    var box = document.getElementById('mkt');
    if (!box || document.body.getAttribute('data-tab') !== 'insights') return;
    if (!data || !data.floors) {
      if (!error && !loading) load();
      box.innerHTML = '<div class="ins-card card-cut"><div class="ins-head"><div><h3>Marketplace</h3></div></div><p class="muted">' + (error ? 'The Marketplace is unavailable right now.' : 'Loading the Marketplace…') + '</p></div>';
      return;
    }
    var sales = marketSales(), list = marketListings();
    var day = Date.now() - 864e5, s24 = sales.filter(function (s) { return Date.parse(s.t) > day; });
    var vol = s24.reduce(function (a, s) { return a + s.price * (s.qty || 1); }, 0);
    var nListed = list.reduce(function (a, l) { return a + l.listed; }, 0);
    var mood = mk.r === 'all' ? '' : ' ' + mk.r;
    box.innerHTML = '<div class="ins-card card-cut mk">' +
      '<div class="ins-head"><div><h3>Marketplace</h3><p class="muted">Every' + mood + ' sale and the cheapest' + mood + ' listings on Motion’s Marketplace, refreshed every few minutes. Sales show the buyer’s wallet. Click a card to open the creator.</p></div>' +
        rarBtns() + '</div>' +
      '<div class="mk-stats"><span><b>' + n(s24.length) + '</b> sale' + (s24.length === 1 ? '' : 's') + ' in 24h</span><span><b>' + usd(vol) + '</b> traded in 24h</span><span><b>' + n(nListed) + '</b> card' + (nListed === 1 ? '' : 's') + ' listed</span></div>' +
      '<div class="mk-cols">' +
        '<div class="mk-col"><div class="mk-col-h"><h4>Latest sales</h4></div>' + (sales.length ? '<ul class="mk-list">' + sales.slice(0, STEP).map(saleRow).join('') + '</ul>' + allBtn('sales', sales.length) : '<p class="muted">No' + mood + ' sales yet.</p>') + '</div>' +
        '<div class="mk-col"><div class="mk-col-h"><h4>Cheapest listings</h4>' + sortBtns() + '</div>' +
          (list.length ? '<ul class="mk-list">' + list.slice(0, STEP).map(listRow).join('') + '</ul>' + allBtn('list', list.length) : '<p class="muted">Nothing' + mood + ' is listed right now.</p>') + '</div>' +
      '</div>' +
      '<p class="muted mk-foot">One row per card (creator + rarity): its cheapest listing, how many are on sale and the highest bid (bids under $2 are left out). Pts = the creator’s Motion Score × the rarity boost (1, 1.5, 2, 2.5); points per $ = pts for each dollar of the price; points per ★ = pts for each star the card takes from a deck’s star cap; past points don’t promise future ones. ' +
        'Sales under $4 (common), $8 (rare), $30 (epic) or $100 (legendary) are left out: they’re mostly cards moved between a player’s own wallets.' +
        (partial('sales') ? ' Only the latest ' + n(data.sales.length) + ' sales are read.' : '') + ' Not financial advice.</p>' +
    '</div>';
  }

  // "See all": the whole list in its own window that scrolls; the block on the page stays short
  var allOf = null; // 'sales' | 'list' while the window is open
  function dlgEl() {
    var d = document.getElementById('mkt-dlg');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'mkt-dlg'; d.className = 'modal modal-narrow mk-dlg'; d.setAttribute('aria-labelledby', 'mkt-dlg-title');
      d.addEventListener('close', function () { allOf = null; });
      document.body.appendChild(d);
    }
    return d;
  }
  function renderAll(fresh) {
    var d = document.getElementById('mkt-dlg');
    if (!allOf || !d || !data || !data.floors) return;
    var top = fresh ? 0 : d.scrollTop; // the window itself scrolls (its head stays on top)
    var rows = allOf === 'sales' ? marketSales() : marketListings(), mood = mk.r === 'all' ? '' : ' ' + mk.r;
    d.innerHTML = '<div class="modal-head mk-dlg-head"><h2 id="mkt-dlg-title">' + (allOf === 'sales' ? 'All' + mood + ' sales' : 'All' + mood + ' listings') + '</h2>' +
        '<button type="button" class="modal-x" data-close aria-label="Close">✕</button>' +
        '<div class="mk-dlg-tools">' + rarBtns() + (allOf === 'list' ? sortBtns() : '') + '<span class="muted">' + n(rows.length) + (allOf === 'sales' ? ' sale' : ' card') + (rows.length === 1 ? '' : 's') + '</span></div></div>' +
      '<div class="modal-body">' + (rows.length ? '<ul class="mk-list">' + rows.map(allOf === 'sales' ? saleRow : listRow).join('') + '</ul>'
        : '<p class="muted">' + (allOf === 'sales' ? 'No' + mood + ' sales yet.' : 'Nothing' + mood + ' is listed right now.') + '</p>') + '</div>';
    d.scrollTop = top;
  }
  function openAll(key) {
    var d = dlgEl();
    allOf = key;
    renderAll(true);
    if (!d.open) d.showModal();
    var x = d.querySelector('.modal-x'); if (x) x.focus();
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-mk-id],[data-mk-r],[data-mk-sort],[data-mk-all]');
    var box = document.getElementById('mkt'), d = document.getElementById('mkt-dlg');
    var inDlg = !!(t && d && d.contains(t));
    if (!t || !(inDlg || (box && box.contains(t)))) return;
    if (t.hasAttribute('data-mk-id')) { if (inDlg) d.close(); if (MS.openCreatorById) MS.openCreatorById(t.getAttribute('data-mk-id')); return; }
    if (t.hasAttribute('data-mk-all')) { openAll(t.getAttribute('data-mk-all')); return; }
    var sel = t.hasAttribute('data-mk-r') ? '[data-mk-r="' + (mk.r = t.getAttribute('data-mk-r')) + '"]' : '[data-mk-sort="' + (mk.sort = t.getAttribute('data-mk-sort')) + '"]';
    renderMarket();
    if (inDlg) d.scrollTop = 0;
    var again = (inDlg ? d : box).querySelector(sel); if (again) again.focus({ preventScroll: true }); // the list was redrawn
  });

  MS.sales = {
    showMarket: renderMarket, // the Marketplace block on Insights
    worth: worth, // { price, how: 'listing' | 'sale' | 'estimate' } for one card, now or at a past moment; null before the prices load
    list: function () { return data && !(data.partial && data.partial.sales) ? data.sales : null; }, // every sale, newest first (null: not loaded, or not all of them)
    load: load,
    ready: function () { return !!(data && data.floors); },
    failed: function () { return !!error && !(data && data.floors); },
    floors: function (id) { return floorsOf(id); }, // { rarity: { price, listed, official } } for one creator
    creatorSection: creatorSection,
    rowCell: rowCell,
    rowPrice: rowPrice
  };
  // the leaderboard shows each creator's floor, so the Marketplace loads on every page and refreshes each minute
  load();
  setInterval(function () { if (!document.hidden) load(); }, REFRESH);
})();
