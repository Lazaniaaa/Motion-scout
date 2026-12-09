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
  var REFRESH = 60000;
  var RAR = ['common', 'rare', 'epic', 'legendary'];
  var RAR_COLOR = { common: '#93A6C4', rare: '#7AB8FF', epic: '#C9A3FF', legendary: '#FFC857' };

  var data = null, error = null, loading = false, loadedAt = 0;
  var lastSig = '', changed = false, floorBy = null; // floorBy: creator id -> { rarity -> cheapest listing }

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
    fetch(URL, { cache: 'no-store' }).then(function (r) {
      stale = r.headers.get('x-vercel-cache') === 'STALE'; // the CDN gave its old copy and is making a new one
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !Array.isArray(j.sales)) throw new Error('unexpected answer');
      if (data && j.asOf < data.asOf) { error = null; loadedAt = Date.now(); return; } // never step back to older prices
      var sig = j.sales.length + '|' + (j.sales[0] ? j.sales[0].t + j.sales[0].token : '') + '|' + JSON.stringify((j.floors || []).map(function (f) { return f.token + ':' + f.price + '/' + f.listed; }));
      changed = sig !== lastSig; lastSig = sig;
      data = j; error = null; loadedAt = Date.now();
    }).catch(function (e) { error = e.message || String(e); }).then(function () {
      loading = false;
      staleTries = stale ? staleTries + 1 : 0;
      if (stale && staleTries <= 3) setTimeout(function () { load(true); }, 5000); // fetch the new copy instead of waiting for the next refresh
      if (changed || prevErr !== error) { changed = false; floorBy = null; worthCache = {}; if (MS.onSales) MS.onSales(); if (MS.refreshDetail) MS.refreshDetail(); }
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
    var rs = RAR.filter(function (r) { return fl[r] || byR[r]; });
    if (!rs.length) return '<section class="dsec">' + title + '<p class="muted">None of this creator’s cards are listed or have sold yet.</p></section>';
    return '<section class="dsec">' + title + rs.map(function (r) {
      var f = fl[r], c = byR[r];
      return '<div class="sl-cre"><p class="sl-cre-h">' + rarTag(r) +
        (f ? ' floor <b>' + usd(f.price) + '</b> · ' + n(f.listed) + ' listed' + (f.official ? ' (cheapest by Motion Official)' : '') : partial('floors') ? ' no floor found' : ' not listed') +
        (c ? ' · <b>' + n(c.count) + '</b> sale' + (c.count === 1 ? '' : 's') + ', last <b>' + usd(c.last.price) + '</b> ' + esc(ago(c.last.t)) + (c.count > 1 ? ', range ' + usd(c.low) + '–' + usd(c.high) : '') : ' · no sales yet') +
        '</p>' + (c ? priceChart(c) : '') + '</div>';
    }).join('') + '<p class="muted ch-note">Floor = the cheapest listing right now. Charts show sale prices once a card has sold twice.' +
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

  MS.sales = {
    worth: worth, // { price, how: 'listing' | 'sale' | 'estimate' } for one card, now or at a past moment; null before the prices load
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
