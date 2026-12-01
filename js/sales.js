/* Sales tab, the Floor column of the leaderboard and the "Cards on the Marketplace" block on creator pages (data: /api/sales).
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
  var LS_VIEW = 'motionScout.sales.v1';
  var FEED_STEP = 30;

  var data = null, error = null, loading = false, loadedAt = 0, tick = null, feedShown = FEED_STEP;
  var lastSig = '', changed = false, floorBy = null; // floorBy: creator id -> { rarity -> cheapest listing }
  var view = { rarity: 'all' };
  try { var saved = JSON.parse(localStorage.getItem(LS_VIEW) || 'null'); if (saved && saved.rarity) view.rarity = saved.rarity; } catch (e) {}
  function saveView() { try { localStorage.setItem(LS_VIEW, JSON.stringify(view)); } catch (e) {} }

  var $ = function (id) { return document.getElementById(id); };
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
  function avatar(id) { return id && /^[0-9a-f-]{36}$/.test(id) ? 'https://leaderboard.motion.game/pfp/' + encodeURIComponent(id) + '.jpg' : ''; }
  function rarTag(r) { return r ? '<span class="sl-rar" style="color:' + RAR_COLOR[r] + '">' + r + '</span>' : '<span class="sl-rar muted">unknown</span>'; }

  /* ---------- data ---------- */
  function load(force) {
    if (loading || (!force && data && Date.now() - loadedAt < REFRESH - 5000)) return;
    loading = true;
    var prevErr = error;
    fetch(URL, { cache: 'no-store' }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !Array.isArray(j.sales)) throw new Error('unexpected answer');
      var sig = j.sales.length + '|' + (j.sales[0] ? j.sales[0].t + j.sales[0].token : '') + '|' + JSON.stringify((j.floors || []).map(function (f) { return f.token + ':' + f.price + '/' + f.listed; }));
      changed = sig !== lastSig; lastSig = sig;
      data = j; error = null; loadedAt = Date.now();
    }).catch(function (e) { error = e.message || String(e); }).then(function () {
      loading = false; render();
      if (changed || prevErr !== error) { changed = false; floorBy = null; if (MS.onSales) MS.onSales(); if (MS.refreshDetail) MS.refreshDetail(); }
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

  /* ---------- Sales tab ---------- */
  function filtered() {
    return data.sales.filter(function (s) { return view.rarity === 'all' || s.rarity === view.rarity; });
  }
  function head(list) {
    var vol = list.reduce(function (a, s) { return a + s.price * (s.qty || 1); }, 0);
    var count = list.reduce(function (a, s) { return a + (s.qty || 1); }, 0);
    var players = list.filter(function (s) { return !s.official; }).reduce(function (a, s) { return a + (s.qty || 1); }, 0);
    return '<div class="card-cut sl-head"><div class="wk-nums sl-nums">' +
      '<div><b>' + n(count) + '</b><small>card' + (count === 1 ? '' : 's') + ' sold</small></div>' +
      '<div><b>' + usd(vol) + '</b><small>spent on cards</small></div>' +
      '<div><b>' + (count ? usd(vol / count) : '—') + '</b><small>average price</small></div>' +
      '<div><b>' + n(players) + '</b><small>sold by players (the rest by Motion Official)</small></div>' +
    '</div></div>';
  }
  function seg() {
    return '<div class="seg lk-seg" role="group" aria-label="Rarity">' + ['all'].concat(RAR).map(function (r) {
      return '<button type="button" class="seg-btn' + (view.rarity === r ? ' active' : '') + '" data-sl-rar="' + r + '" aria-pressed="' + (view.rarity === r) + '">' + r + '</button>';
    }).join('') + '</div>';
  }
  function cardList(list) {
    var cs = cards(list).sort(function (a, b) { return Date.parse(b.last.t) - Date.parse(a.last.t); });
    if (!cs.length) return '';
    return '<div class="card-cut sl-block"><div class="lk-bar"><div><h3>Price history</h3><p class="muted">One entry per card (creator + rarity), newest sale first. Charts appear once a card has sold twice.</p></div></div>' +
      '<div class="sl-cards">' + cs.map(function (c) {
        var av = avatar(c.id), chart = priceChart(c, true);
        return '<article class="sl-card' + (chart ? '' : ' sl-nochart') + '">' +
          '<div class="sl-card-h" data-sl-id="' + esc(c.id || '') + '"' + (c.id ? ' tabindex="0" role="button"' : '') + '>' +
            (av ? '<img src="' + av + '" alt="" loading="lazy" width="36" height="36" data-f="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="lk-noav"></span>') +
            '<span class="sl-who"><b>' + esc(c.name || 'Unknown card') + '</b>' + (c.stars ? '<span class="lk-stars">' + c.stars + '★</span>' : '') + rarTag(c.rarity) + '</span>' +
            '<span class="sl-last"><b>' + usd(c.last.price) + '</b><small>last sale</small></span></div>' +
          '<p class="sl-meta muted">' + n(c.count) + ' sale' + (c.count === 1 ? '' : 's') + (c.count > 1 ? ' · ' + usd(c.low) + '–' + usd(c.high) : '') + ' · last ' + esc(ago(c.last.t)) + '</p>' +
          chart + '</article>';
      }).join('') + '</div></div>';
  }
  function feed(list) {
    var rows = list.slice(0, feedShown).map(function (s) {
      var av = avatar(s.id);
      return '<div class="sl-row" data-sl-id="' + esc(s.id || '') + '"' + (s.id ? ' tabindex="0" role="button"' : '') + '>' +
        '<span class="sl-when" title="' + esc(local(s.t)) + '">' + esc(ago(s.t)) + '</span>' +
        '<span class="sl-who">' + (av ? '<img src="' + av + '" alt="" loading="lazy" width="28" height="28" data-f="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="lk-noav"></span>') +
          '<b>' + esc(s.name || 'Unknown card') + '</b>' + (s.stars ? '<span class="lk-stars">' + s.stars + '★</span>' : '') + '</span>' +
        rarTag(s.rarity) +
        '<span class="sl-by">' + (s.official ? 'Motion Official' : 'Player') + (s.bid ? ' · bid' : '') + (s.qty > 1 ? ' · ×' + s.qty : '') + '</span>' +
        '<b class="sl-price">' + usd(s.price) + '</b></div>';
    }).join('');
    var more = list.length > feedShown ? '<button type="button" class="link-btn sl-more" data-sl-more="">Show ' + Math.min(FEED_STEP, list.length - feedShown) + ' more</button>' : '';
    return '<div class="card-cut sl-block"><div class="lk-bar"><div><h3>Latest sales</h3><p class="muted">Click a sale to open the creator’s page.</p></div></div>' +
      '<div class="sl-feed">' + rows + '</div>' + more + '</div>';
  }
  function foot() {
    return '<p class="lk-foot muted">From Motion’s Marketplace, checked every minute (last check ' + esc(ago(data.asOf)) + '). Prices are what the buyer paid; sellers get 3% less after Motion’s fee. ' +
      'Motion Official sells the cards from 15 Starter Packs it opened for the Marketplace launch, at prices set by Motion.</p>';
  }
  function render() {
    var box = $('sales');
    if (!box || document.body.getAttribute('data-tab') !== 'sales') return;
    if (!data) {
      box.innerHTML = error
        ? '<div class="err">Couldn’t read the Marketplace right now (' + esc(error) + '). <button type="button" class="link-btn" data-sl-retry="">Try again</button></div>'
        : '<div class="empty">Loading Marketplace sales…</div>';
      return;
    }
    var list = filtered();
    box.innerHTML = '<div class="sl-top">' + seg() + '</div>' +
      (error ? '<p class="lk-note">Couldn’t refresh just now, showing the last numbers.</p>' : '') +
      (list.length ? head(list) + cardList(list) + feed(list)
        : '<p class="lk-note">' + (data.sales.length ? 'No ' + esc(view.rarity) + ' cards sold yet.' : 'No cards sold on the Marketplace yet. New sales show up here within a minute or two.') + '</p>') +
      foot();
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
    if (!f) return '<b class="r-noprice">—</b><small>' + (data.floors ? 'not listed' : 'floor') + '</small>';
    return '<b title="Cheapest ' + esc(f.rarity || '') + ' listing on the Marketplace' + (f.official ? ' (Motion Official)' : '') + '">' + usd(f.price) + '</b>' +
      '<small style="color:' + (RAR_COLOR[f.rarity] || '') + '">' + esc(f.rarity || 'card') + '</small><small class="r-listed">' + n(f.listed) + ' listed</small>';
  }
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
        (f ? ' floor <b>' + usd(f.price) + '</b> · ' + n(f.listed) + ' listed' + (f.official ? ' (cheapest by Motion Official)' : '') : ' not listed') +
        (c ? ' · <b>' + n(c.count) + '</b> sale' + (c.count === 1 ? '' : 's') + ', last <b>' + usd(c.last.price) + '</b> ' + esc(ago(c.last.t)) + (c.count > 1 ? ', range ' + usd(c.low) + '–' + usd(c.high) : '') : ' · no sales yet') +
        '</p>' + (c ? priceChart(c) : '') + '</div>';
    }).join('') + '<p class="muted ch-note">Floor = the cheapest listing right now. Charts show sale prices once a card has sold twice.</p></section>';
  }

  /* ---------- events ---------- */
  function open(el) { var id = el.getAttribute('data-sl-id'); if (id && MS.openCreatorById) MS.openCreatorById(id); }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-sl-rar],[data-sl-retry],[data-sl-more],[data-sl-id]');
    if (!t || !$('sales') || !$('sales').contains(t)) return;
    if (t.hasAttribute('data-sl-rar')) { view.rarity = t.getAttribute('data-sl-rar'); feedShown = FEED_STEP; saveView(); render(); }
    else if (t.hasAttribute('data-sl-retry')) { error = null; render(); load(true); }
    else if (t.hasAttribute('data-sl-more')) { feedShown += FEED_STEP; render(); }
    else open(t);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !e.target.hasAttribute || !e.target.hasAttribute('data-sl-id')) return;
    if ($('sales') && $('sales').contains(e.target)) open(e.target);
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });

  MS.sales = {
    show: function () {
      render(); load();
      if (!tick) tick = setInterval(function () { if (data && document.body.getAttribute('data-tab') === 'sales') render(); }, 30000);
    },
    creatorSection: creatorSection,
    rowCell: rowCell,
    rowPrice: rowPrice
  };
  // the leaderboard shows each creator's floor, so the Marketplace loads on every page and refreshes each minute
  load();
  setInterval(function () { if (!document.hidden) load(); }, REFRESH);
})();
