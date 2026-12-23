/* The Onchain tab: cards in existence, burns, holders, revenue, Marketplace volume and prices, day by day.
 * Data: /api/packs?onchain=1 (api/_onchain.js), read from the Fluent blockchain and Motion's Marketplace feed.
 * Charts are plain SVG drawn into MS.chartWrap (js/app.js), which adds the hover/tap tooltip.
 */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var URL = (/\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/packs' : 'https://motion-scout.vercel.app/api/packs') + '?onchain=1&v=6'; // the same URL as Insights' pack value (js/packs.js VALUE_URL): one cached answer for both
  var RETRY = 3 * 60e3, OLD = 90 * 60e3; // after a failed or old answer: asked again in 3 minutes; data older than 90 minutes is said to be old
  var REFRESH = 30 * 60e3; // the server keeps its answer for 30 minutes (a build costs over a second of CPU)
  var RAR = ['common', 'rare', 'epic', 'legendary'];
  var RAR_COLOR = ['#93A6C4', '#7AB8FF', '#C9A3FF', '#FFC857']; // the same as the Starter Packs section
  var CYAN = '#7AFDFD', PINK = '#FF3977', GOLD = '#FFC94D';

  var data = null, error = null, loading = false, loadedAt = 0;
  var slice = { lo: 10, hi: 25 };
  var capSort = 'cap', capAll = false; // creator market caps table
  var LS_WALLET = 'motionScout.onchainWallet.v1', wal = { addr: '', busy: false, error: null, res: null }, walTradesAll = false, walGen = 0; // walGen: the newest lookup; older replies are dropped // the wallet lookup
  var TRADES_SHOWN = 10;
  var DOCS_RARITY = [75, 20, 4.5, 0.5]; // docs.motion.game drop rates, per card
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} }
  wal.addr = lsGet(LS_WALLET) || ''; // the rank range picked under "Who holds the cards": wallets after the top lo, up to the top hi
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n(v) { return Math.round(v || 0).toLocaleString('en-US'); }
  function usd(v) { return '$' + n(v); }
  function usd2(v) { return '$' + (Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function kUsd(v) { return v >= 10000 ? '$' + (v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k' : usd(v); }
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function day(date) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function dayLong(date) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function narrow() { return window.innerWidth < 700; }
  function legend(items) { return '<div class="pk-legend">' + items.map(function (s) { return '<span><i style="background:' + s.color + '"></i>' + esc(s.label) + '</span>'; }).join('') + '</div>'; }
  function block(title, sub, body, side) {
    return '<div class="card-cut pk-block oc-block"><div class="lk-bar"><div><h3>' + title + '</h3>' + (sub ? '<p class="muted">' + sub + '</p>' : '') + '</div>' + (side || '') + '</div>' + body + '</div>';
  }
  function tile(label, value, sub) { return '<div class="dt"><small>' + label + '</small><b>' + value + '</b>' + (sub ? '<span>' + sub + '</span>' : '') + '</div>'; }

  /* ---------- charts ---------- */
  // y axis: 0 (or a negative floor) to a round top, about 4 lines
  function ticks(lo, hi) {
    var span = Math.max(hi - lo, 1e-9), raw = span / 5, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return s >= raw; })[0];
    var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out = [];
    for (var v = a; v <= b + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
    return out;
  }
  function frame(days, opts) {
    var small = !!opts.small, nar = narrow();
    var W = small ? 440 : nar ? 560 : 900, H = small ? 190 : nar ? 270 : 230, L = opts.left || 48, R = 10, T = 12, B = 28;
    var tk = ticks(opts.lo || 0, opts.hi), lo = tk[0], hi = tk[tk.length - 1];
    var Y = function (v) { return T + (hi - v) / (hi - lo || 1) * (H - T - B); };
    var bw = (W - L - R) / days.length;
    var X = function (i) { return L + i * bw + bw / 2; };
    var fmt = opts.fmt || n;
    var grid = tk.map(function (v) {
      return '<line class="ch-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"' + (v === 0 && lo < 0 ? ' style="stroke:rgba(147,166,196,.5)"' : '') + '/>' +
        '<text class="ch-ax" x="' + (L - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + esc(fmt(v)) + '</text>';
    }).join('');
    var every = Math.max(1, Math.ceil(days.length / (small ? 4 : nar ? 5 : 8)));
    var labels = days.map(function (d, i) {
      if ((days.length - 1 - i) % every) return '';
      var edge = X(i) + (nar || small ? 32 : 20) > W; // the last date would be cut off at the right edge
      return '<text class="ch-ax" x="' + (edge ? W - 2 : X(i).toFixed(1)) + '" y="' + (H - 8) + '" text-anchor="' + (edge ? 'end' : 'middle') + '">' + esc(day(d.date)) + '</text>';
    }).join('');
    return { W: W, H: H, L: L, R: R, T: T, B: B, Y: Y, X: X, bw: bw, lo: lo, hi: hi, axes: grid + labels };
  }
  // bars per day; series values above 0 stack up, below 0 stack down (minted vs burned)
  function bars(days, series, opts) {
    var vals = days.map(function (d) { return series.map(function (s) { return s.get(d) || 0; }); });
    var hi = Math.max.apply(null, vals.map(function (v) { return sum(v.filter(function (x) { return x > 0; })); }).concat([1]));
    var lo = Math.min.apply(null, vals.map(function (v) { return sum(v.filter(function (x) { return x < 0; })); }).concat([0]));
    var f = frame(days, { hi: hi, lo: lo, fmt: opts.fmt, small: opts.small, left: opts.left }), w = Math.max(2, f.bw * 0.68);
    var shapes = days.map(function (d, i) {
      var up = 0, down = 0, x = (f.X(i) - w / 2).toFixed(1), out = '';
      vals[i].forEach(function (v, k) {
        if (!v) return;
        var y0 = v > 0 ? f.Y(up) : f.Y(down), y1 = v > 0 ? f.Y(up + v) : f.Y(down + v);
        if (v > 0) up += v; else down += v;
        var top = Math.min(y0, y1), h = Math.max(1, Math.abs(y1 - y0) - (Math.abs(y1 - y0) > 3 ? 1.5 : 0)); // a thin gap between stacked parts
        out += '<rect x="' + x + '" y="' + (v > 0 ? top : top + (Math.abs(y1 - y0) - h)).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + series[k].color + '"' + (d.today ? ' fill-opacity="0.55"' : '') + '/>';
      });
      return out;
    }).join('');
    var tips = days.map(function (d, i) {
      var top = sum(vals[i].filter(function (x) { return x > 0; }));
      return [+f.X(i).toFixed(1), +f.Y(top).toFixed(1), opts.tip(d)];
    });
    return MS.chartWrap(tips, f.W, '<svg class="daily-chart oc-chart' + (opts.side ? ' ch-side' : '') + '" viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="' + esc(opts.label) + '">' + f.axes + shapes +
      '<rect class="ch-band" x="-100" y="' + f.T + '" width="' + f.bw.toFixed(1) + '" height="' + (f.H - f.T - f.B) + '"/></svg>');
  }
  // lines per day; a missing value (null) leaves a gap
  function lines(days, series, opts) {
    var all = [];
    days.forEach(function (d) { series.forEach(function (s) { var v = s.get(d); if (v != null) all.push(v); }); });
    if (!all.length) return '<p class="muted oc-none">' + esc(opts.none || 'No data yet.') + '</p>';
    var f = frame(days, { hi: Math.max.apply(null, all.concat([opts.min || 1, opts.ref ? opts.ref.v * 1.1 : 0])), lo: 0, fmt: opts.fmt, small: opts.small, left: opts.left });
    var ref = opts.ref ? '<line x1="' + f.L + '" x2="' + (f.W - f.R) + '" y1="' + f.Y(opts.ref.v).toFixed(1) + '" y2="' + f.Y(opts.ref.v).toFixed(1) + '" stroke="#FFC94D" stroke-width="1.5" stroke-dasharray="6 5"/>' +
      '<text class="ch-ax" x="' + (f.L + 6) + '" y="' + (f.Y(opts.ref.v) - 6).toFixed(1) + '" style="fill:#FFC94D">' + esc(opts.ref.label) + '</text>' : '';
    var paths = series.map(function (s) {
      var segs = [], cur = [], dots = '';
      days.forEach(function (d, i) {
        var v = s.get(d);
        if (v == null) { if (cur.length) segs.push(cur); cur = []; return; }
        cur.push(f.X(i).toFixed(1) + ',' + f.Y(v).toFixed(1));
        if (opts.dots) dots += '<circle cx="' + f.X(i).toFixed(1) + '" cy="' + f.Y(v).toFixed(1) + '" r="3.5" fill="' + s.color + '" stroke="#071427" stroke-width="2"/>';
      });
      if (cur.length) segs.push(cur);
      return segs.map(function (p) { return '<polyline fill="none" stroke="' + s.color + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="' + p.join(' ') + '"/>'; }).join('') + dots;
    }).join('');
    var tips = days.map(function (d, i) {
      var v = series.map(function (s) { return s.get(d); }).filter(function (x) { return x != null; });
      return [+f.X(i).toFixed(1), +f.Y(v.length ? Math.max.apply(null, v) : 0).toFixed(1), opts.tip(d)];
    });
    return MS.chartWrap(tips, f.W, '<svg class="rank-chart oc-chart" viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="' + esc(opts.label) + '">' + f.axes +
      '<line class="ch-cross" x1="0" x2="0" y1="' + f.T + '" y2="' + (f.H - f.B) + '"/>' + ref + paths + '</svg>');
  }

  /* ---------- sections ---------- */
  function tipHead(d) { return '<small>' + esc(dayLong(d.date)) + (d.today ? ' · so far' : '') + '</small>'; }
  function rarLines(arr) { return RAR.map(function (r, i) { return arr[i] ? n(arr[i]) + ' ' + r : ''; }).filter(Boolean).join(' · '); }

  function tiles(T, days) {
    var today = days[days.length - 1], net = sum(today.minted) - sum(today.burned), minted = sum(T.minted), burned = sum(T.burned);
    var mk = data.market || { ok: true }, part = mk.partial ? ' · the oldest sales didn’t load' : '';
    return '<div class="dtiles oc-tiles">' +
      tile('Cards in existence', n(T.supplyAll), (net >= 0 ? '+' : '−') + n(Math.abs(net)) + ' today · ' + n(minted) + ' minted since launch' + (T.early ? ', ' + n(T.early) + ' before it' : '')) +
      tile('Burned', n(burned), Math.round(burned / Math.max(minted, 1) * 100) + '% of all minted, in ' + n(T.exchange) + ' trade-ins') +
      tile('Holders', n(T.holders), T.perHolder + ' cards each on average') +
      (mk.ok ? tile('Revenue', kUsd(T.revenue), 'packs ' + kUsd(T.packUsd) + ' + fees ' + usd(T.fees) + part) : tile('Revenue', '—', 'packs ' + kUsd(T.packUsd) + ' · Marketplace fees unavailable right now')) +
      tile('Marketplace volume', mk.ok ? kUsd(T.volume) : '—', mk.ok ? n(T.sales) + ' sales' + part : 'Motion’s Marketplace didn’t answer just now') +
      tile('Spent per player', mk.ok ? usd(T.avgSpend) : '—', mk.ok ? 'average · median ' + usd(T.medianSpend) + ' · ' + n(T.payers) + ' who paid' : 'needs the Marketplace’s buys, unavailable right now') +
    '</div>';
  }

  function supplyBlock(days) {
    var series = RAR.map(function (r, i) { return { label: r, color: RAR_COLOR[i], get: function (d) { return d.supply[i]; } }; }).reverse();
    var chart = bars(days, series, {
      label: 'Cards in existence at the end of each day, by rarity',
      tip: function (d) { return tipHead(d) + '<b>' + n(sum(d.supply)) + '</b><span>' + esc(rarLines(d.supply)) + '</span>'; }
    });
    return block('Cards in existence', 'Cards minted from packs minus cards burned in trade-ins, at the end of each UTC day. Includes a few of Motion’s test cards from before launch.',
      chart, legend(RAR.map(function (r, i) { return { label: r, color: RAR_COLOR[i] }; })));
  }

  function mintBurnBlock(days, T) {
    var chart = bars(days, [
      { label: 'Minted', color: CYAN, get: function (d) { return sum(d.minted); } },
      { label: 'Burned', color: PINK, get: function (d) { return -sum(d.burned); } }
    ], {
      label: 'Cards minted and burned per day', fmt: function (v) { return n(Math.abs(v)); },
      tip: function (d) {
        var m = sum(d.minted), b = sum(d.burned), net = m - b;
        return tipHead(d) + '<b>' + (net >= 0 ? '+' : '−') + n(Math.abs(net)) + '</b><span>' + n(m) + ' minted · ' + n(b) + ' burned</span>' +
          (b ? '<span>burned: ' + esc(rarLines(d.burned)) + '</span>' : '');
      }
    });
    return block('Minted vs burned', 'Every pack mints 7 cards. A trade-in burns 12 cards for 1 pack, so busy trade-in days barely grow the supply. Burned so far: ' + esc(rarLines(T.burned)) + '.',
      chart, legend([{ label: 'Minted', color: CYAN }, { label: 'Burned', color: PINK }]));
  }

  function holdersBlock(days, T) {
    var per = lines(days, [{ label: 'Cards per holder', color: GOLD, get: function (d) { return d.holders ? Math.round(sum(d.supply) / d.holders * 10) / 10 : null; } }], {
      label: 'Cards per holder', dots: true, fmt: function (v) { return String(v); },
      tip: function (d) { return tipHead(d) + '<b>' + (d.holders ? (sum(d.supply) / d.holders).toFixed(1) : '—') + '</b><span>cards per holder · ' + n(d.holders) + ' holders</span>'; }
    });
    return block('Cards per holder', 'All cards in existence divided by the wallets that hold them (' + n(T.holders) + ' now), at the end of each day. Now ' + T.perHolder + '.', per);
  }

  /* ---------- who grows faster: cards, holders, new money ---------- */
  var GROW_SPANS = [[7, '7 days'], [14, '14 days'], [0, 'Since launch']], growSpan = 7;
  // cards vs holders in words; a multiplier only when both grew by at least 1%
  function growVerdict(gC, gH) {
    if (gC == null || gH == null) return '—';
    var flat = function (g) { return Math.abs(g) < 1; };
    if (flat(gC) && flat(gH)) return 'No real change';
    if (gC > 0 && gH > 0 && !flat(gC) && !flat(gH)) { var r = gC / gH; return r >= 1.15 ? 'Cards ' + r.toFixed(1) + '× faster' : r <= 1 / 1.15 ? 'Holders ' + (1 / r).toFixed(1) + '× faster' : 'About even'; }
    var word = function (g) { return flat(g) ? 'flat' : g > 0 ? 'grew' : 'fell'; };
    return 'Cards ' + word(gC) + ', holders ' + word(gH);
  }
  function growBlock(days) {
    var mk = data.market || { ok: true };
    var last = days[days.length - 1], L = days.length;
    // the period's days (today so far included) and the stocks at the end of the day before them; since launch, the stocks
    // start from the end of launch day, while the money counts launch day too
    var act = growSpan ? days.slice(-growSpan) : days, bi = growSpan ? Math.max(0, L - 1 - growSpan) : 0, base = days[bi], part = days.slice(bi);
    var cumPacks = 0, packIn = days.map(function (d) { cumPacks += d.packUsd || 0; return cumPacks; }); // new money in packs since launch, at each day's end
    var grow = function (a, b) { return a > 0 ? (b - a) / a * 100 : null; };
    var gC = grow(sum(base.supply), sum(last.supply)), gH = grow(base.holders, last.holders), gP = grow(packIn[bi], packIn[L - 1]);
    var fmtG = function (g) { return g == null ? '—' : (g >= 0 ? '+' : '−') + Math.abs(g).toFixed(Math.abs(g) < 10 ? 1 : 0) + '%'; };
    var packsUsd = sum(act.map(function (d) { return d.packUsd || 0; })), vol = sum(act.map(function (d) { return d.volume || 0; }));
    var payerUsd = sum(act.map(function (d) { return d.payerUsd || 0; })), payers = data.payersSpan ? data.payersSpan[growSpan] : null;
    var cardDays = sum(act.map(function (d) { return sum(d.supply); })), sold = sum(act.map(function (d) { return d.soldCards != null ? d.soldCards : d.sales || 0; }));
    var span = growSpan ? 'the last ' + growSpan + ' days, today so far included' : 'since launch';
    var seg = '<div class="seg" role="group" aria-label="Period">' + GROW_SPANS.map(function (x) {
      return '<button type="button" class="seg-btn' + (growSpan === x[0] ? ' active' : '') + '" data-oc-grow="' + x[0] + '"' + (x[0] && L - 1 < x[0] ? ' disabled title="Not that many days yet"' : '') + '>' + x[1] + '</button>';
    }).join('') + '</div>';
    var noMk = '<span class="muted">Marketplace data unavailable</span>';
    var tilesHtml = '<div class="dtiles oc-gtiles">' +
      tile('Cards in existence', fmtG(gC), n(sum(base.supply)) + ' → ' + n(sum(last.supply)) + ' since the end of ' + esc(dayLong(base.date))) +
      tile('Holders', fmtG(gH), n(base.holders) + ' → ' + n(last.holders) + ' wallets') +
      tile('Who grows faster', esc(growVerdict(gC, gH)), 'cards vs holders over the same days') +
      tile('New money in packs', kUsd(packsUsd), span + ' · all pack money ' + fmtG(gP) + ' since the end of ' + esc(dayLong(base.date))) +
      tile('Marketplace volume', mk.ok ? kUsd(vol) : '—', mk.ok ? span + ' · players trading cards, the same money can change hands again' : noMk) +
      tile('Spend per paying wallet', mk.ok && payers ? usd(payerUsd / payers) : '—', mk.ok ? (payers ? n(payers) + ' different wallets paid for packs or Marketplace buys, ' + span : 'no paying wallets') : noMk) +
      tile('Marketplace turnover', mk.ok && cardDays ? (sold / cardDays * 100).toFixed(2) + '%' : '—', mk.ok ? 'of the cards in existence sold a day, on average' : noMk) +
      '</div>';
    var COL_M = '#C9A3FF'; // not gold: the start line is gold
    var idx = lines(part, [
      { label: 'Cards in existence', color: CYAN, get: function (d) { var b = sum(base.supply); return b ? Math.round(sum(d.supply) / b * 1000) / 10 : null; } },
      { label: 'Holders', color: PINK, get: function (d) { return base.holders ? Math.round(d.holders / base.holders * 1000) / 10 : null; } },
      { label: 'Money put into packs', color: COL_M, get: function (d) { var i = days.indexOf(d); return packIn[bi] ? Math.round(packIn[i] / packIn[bi] * 1000) / 10 : null; } }
    ], {
      label: 'Cards, holders and money put into packs, indexed to 100 at the start', dots: true, fmt: function (v) { return String(v); },
      ref: { v: 100, label: 'Start = 100' },
      tip: function (d) { var i = days.indexOf(d); return tipHead(d) + '<b>' + n(sum(d.supply)) + ' cards · ' + n(d.holders) + ' holders</b><span>' + kUsd(packIn[i]) + ' put into packs since launch</span><span>vs the start: cards ' + fmtG(grow(sum(base.supply), sum(d.supply))) + ' · holders ' + fmtG(grow(base.holders, d.holders)) + ' · pack money ' + fmtG(grow(packIn[bi], packIn[i])) + '</span>'; }
    });
    var mini = function (title, color, get, fmtV, tipV) {
      return '<div class="oc-mini"><h4 class="pk-sub">' + title + '</h4>' + lines(act, [{ label: title, color: color, get: get }], {
        label: title + ' per day', small: true, dots: true, fmt: fmtV, left: 44,
        tip: function (d) { return tipHead(d) + tipV(d); }
      }) + '</div>';
    };
    var demand = !mk.ok ? '<p class="muted">' + noMk + '.</p>' : '<div class="oc-minis oc-minis2">' +
      mini('Money per card', CYAN, function (d) { var c = sum(d.supply); return c ? Math.round(((d.packUsd || 0) + (d.volume || 0)) / c * 100) / 100 : null; }, function (v) { return '$' + v; },
        function (d) { var c = sum(d.supply), m = (d.packUsd || 0) + (d.volume || 0); return '<b>' + (c ? usd2(m / c) : '—') + '</b><span>' + kUsd(d.packUsd || 0) + ' on packs + ' + kUsd(d.volume || 0) + ' on the Marketplace, over ' + n(c) + ' cards in existence</span>'; }) +
      mini('Spend per paying wallet', GOLD, function (d) { return d.payers ? Math.round((d.payerUsd || 0) / d.payers) : null; }, function (v) { return '$' + v; },
        function (d) { return '<b>' + (d.payers ? usd((d.payerUsd || 0) / d.payers) : '—') + '</b><span>' + kUsd(d.payerUsd || 0) + ' by ' + n(d.payers) + ' paying ' + (d.payers === 1 ? 'wallet' : 'wallets') + '</span>'; }) +
      '</div>';
    return block('Who grows faster', 'Cards in existence, the wallets holding them, and the new money players put into Starter Packs, all set to 100 at the start of the period. When the cards line runs ahead of the money line, each new card brought in less money than before.',
      tilesHtml + legend([{ label: 'Cards in existence', color: CYAN }, { label: 'Holders', color: PINK }, { label: 'Money put into packs', color: COL_M }]) + idx +
      '<h4 class="pk-sub oc-gsub">Demand, day by day</h4><p class="muted oc-gnote">Money per card: what players spent that day on packs and Marketplace buys, for each card in existence. Spend per paying wallet: what that day’s paying wallets (a pack bought or a Marketplace buy) spent each.</p>' + demand +
      '<p class="muted ch-note">Marketplace money isn’t new money: a card sold three times counts three times, and a seller can spend the same dollars again. A wallet isn’t always a player: some players use several. Free promo packs add cards with no money behind them. Trade-ins burn 12 cards for each 7-card pack, so cards in existence grow slower than cards minted. The Official seller’s wallet isn’t counted as a paying wallet. Days are UTC.</p>', seg);
  }

  function revenueBlock(days, T) {
    var chart = bars(days, [
      { label: 'Starter Packs', color: CYAN, get: function (d) { return d.packUsd; } },
      { label: 'Marketplace fees', color: PINK, get: function (d) { return d.fees; } }
    ], {
      label: 'Revenue per day', fmt: kUsd, left: 52,
      tip: function (d) { return tipHead(d) + '<b>' + usd(d.revenue) + '</b><span>packs ' + usd(d.packUsd) + ' (' + n(d.bought) + ' bought) · fees ' + usd2(d.fees) + '</span>'; }
    });
    return block('Revenue per day', 'What players paid Motion: Starter Packs ($100, less with a discount) and the 3% seller fee on every Marketplace sale. Free and trade-in packs bring nothing. Total ' + usd(T.revenue) + '.',
      chart, legend([{ label: 'Starter Packs', color: CYAN }, { label: 'Marketplace fees (3%)', color: PINK }]));
  }

  function volumeBlock(days, T, partial) {
    var chart = bars(days, [{ label: 'Volume', color: CYAN, get: function (d) { return d.volume; } }], {
      label: 'Marketplace volume per day', fmt: kUsd, left: 52,
      tip: function (d) { return tipHead(d) + '<b>' + usd(d.volume) + '</b><span>' + n(d.sales) + ' sale' + (d.sales === 1 ? '' : 's') + ' · ' + usd2(d.fees) + ' in fees</span>'; }
    });
    return block('Marketplace volume', 'Cards sold on Motion’s Marketplace each day, in dollars. ' + n(T.sales) + ' sales, ' + usd(T.volume) + ' in all.' + (partial ? ' The oldest sales didn’t load this time.' : ''), chart);
  }

  function priceBlock(days) {
    var minis = RAR.map(function (r, i) {
      var pts = days.filter(function (d) { return d.median[i] != null; }).length;
      var chart = pts < 2 ? '<p class="muted oc-none">' + (pts ? 'Only one day with sales so far.' : 'No sales yet.') + '</p>' : lines(days, [{ label: r, color: RAR_COLOR[i], get: function (d) { return d.median[i]; } }], {
        label: 'Median ' + r + ' sale price per day', small: true, dots: true, fmt: function (v) { return '$' + v; }, left: 44,
        tip: function (d) { return tipHead(d) + '<b>' + (d.median[i] == null ? '—' : usd2(d.median[i])) + '</b><span>median ' + r + ' sale</span>'; }
      });
      return '<div class="oc-mini"><h4 class="pk-sub" style="color:' + RAR_COLOR[i] + '">' + r + '</h4>' + chart + '</div>';
    }).join('');
    return block('Median sale price by rarity', 'The middle price of each day’s sales, one chart per rarity, each with its own scale. Sales under $1 are left out: they’re cards moved between a player’s own accounts.', '<div class="oc-minis">' + minis + '</div>');
  }

  function walletsBlock(days) {
    var chart = bars(days, [
      { label: 'New holders', color: PINK, get: function (d) { return d.newHolders; } },
      { label: 'Other active wallets', color: CYAN, get: function (d) { return Math.max(0, d.active - d.newHolders); } }
    ], {
      label: 'Active wallets and new holders per day',
      tip: function (d) { return tipHead(d) + '<b>' + n(d.active) + '</b><span>wallets that got or sent cards · ' + n(d.newHolders) + ' new</span>'; }
    });
    return block('Active wallets', 'Wallets that got or sent a card that day (pack opens, trade-ins, Marketplace sales, gifts). Pink: wallets that got their first card.', chart,
      legend([{ label: 'New holders', color: PINK }, { label: 'Other active wallets', color: CYAN }]));
  }

  function topBlock(top, wallets, T) {
    var rows = top.map(function (t) {
      return '<div class="oc-conc"><span class="oc-conc-k">Top ' + t.top + '</span><span class="oc-conc-bar"><i style="width:' + Math.min(100, t.share) + '%"></i></span><b>' + t.share + '%</b><span class="muted">' + n(t.cards) + ' cards</span></div>';
    }).join('');
    var list = wallets.map(function (w, i) {
      return '<li><span class="oc-rank">' + (i + 1) + '</span><span class="pk-w oc-w">' + esc(w.w) + '</span>' + (w.official ? '<em class="oc-tag">Motion Official</em>' : '') + '<b>' + n(w.n) + '</b></li>';
    }).join('');
    return block('Who holds the cards', 'The share of all ' + n(T.heldTotal) + ' cards held by the biggest wallets. Motion Official is the wallet Motion sells from on the Marketplace.',
      '<div class="oc-top"><div>' + rows + '<div id="oc-slice">' + sliceHtml() + '</div></div><div><h4 class="pk-sub">Biggest wallets</h4><ol class="oc-wallets">' + list + '</ol></div></div>');
  }

  /* ---------- market caps ---------- */
  var CAP_SORTS = [['cap', 'Market cap'], ['supply', 'Cards'], ['holders', 'Holders'], ['burned', 'Burned']];
  var NO_PRICES = 'Motion’s Marketplace didn’t answer just now, so there are no prices to work with. This fills in again within a few minutes.';
  function capBlock(days) {
    if (data.priced === false) return block('Market cap', '', '<p class="muted">' + NO_PRICES + '</p>');
    var list = (data.creators || []).slice(), total = data.capNow || 0;
    var key = function (c) { return capSort === 'cap' ? c.cap : capSort === 'supply' ? sum(c.supply) : capSort === 'holders' ? c.holders : sum(c.burned); };
    list.sort(function (a, b) { return key(b) - key(a) || b.cap - a.cap; });
    var shown = capAll ? list : list.slice(0, 15);
    var cell = function (c, i) {
      return '<td class="oc-num">' + (c.supply[i] ? '<b>' + n(c.supply[i]) + '</b>' : '<span class="muted">0</span>') + (c.price[i] != null && c.supply[i] ? '<small' + (c.src[i] === 'sales' ? ' title="Median of ' + (c.own ? c.own[i] + (c.own[i] === 1 ? ' sale' : ' sales') : 'this card’s sales') + ' over 14 days"' : ' class="muted" title="No sale of this card in 14 days: ' + (c.src[i] === 'last' ? 'its last sale before that' : 'the rarity’s median') + '"') + '>' + usd2(c.price[i]) + (c.src[i] === 'sales' ? '' : '*') + '</small>' : '') + '</td>';
    };
    var rows = shown.map(function (c, k) {
      var av = MS.pfp ? MS.pfp(c.id) : '', burned = sum(c.burned), made = sum(c.supply) + burned;
      return '<tr><td class="oc-rank">' + (k + 1) + '</td><td class="oc-who">' + (av ? '<img src="' + esc(av) + '" alt="" loading="lazy">' : '') + '<span><b>' + esc(c.name) + '</b><small>' + (c.stars ? c.stars + '★' : '') + (c.rank ? ' · #' + c.rank : '') + '</small></span></td>' +
        cell(c, 0) + cell(c, 1) + cell(c, 2) + cell(c, 3) +
        '<td class="oc-num">' + n(c.holders) + '</td><td class="oc-num">' + n(burned) + '<small class="muted">' + (made ? Math.round(burned / made * 100) : 0) + '%</small></td><td class="oc-num"><b>' + usd(c.cap) + '</b><small class="muted">' + (total ? (c.cap / total * 100).toFixed(1) : 0) + '%</small></td></tr>';
    }).join('');
    var seg = '<div class="seg" role="group" aria-label="Sort creators">' + CAP_SORTS.map(function (x) { return '<button type="button" class="seg-btn' + (capSort === x[0] ? ' active' : '') + '" data-oc-sort="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var chart = lines(days, [{ label: 'Market cap', color: CYAN, get: function (d) { return d.cap; } }], {
      label: 'Market cap by rarity: all cards in existence × their rarity’s median sale price, per day', dots: true, fmt: kUsd, left: 56,
      tip: function (d) { return tipHead(d) + '<b>' + (d.cap == null ? '—' : usd(d.cap)) + '</b><span>' + n(sum(d.supply)) + ' cards × rarity medians</span>'; }
    });
    var capNowRar = days[days.length - 1].cap;
    return block('Market cap', 'Every card in existence × what it sells for, two ways. By rarity (the chart): each card at its rarity’s median sale, day by day; now ' + (capNowRar == null ? '—' : usd(capNowRar)) + '. By creator (the table): each creator’s cards at their own median sale over 14 days (* = no sale in 14 days: its last sale before that for rares and up, else the rarity’s median); now ' + usd(total) + '. They differ because some creators’ cards sell well above or below their rarity’s median; the difference shows how much the estimate depends on the pricing method.', chart) +
      block('Creators by market cap', 'Cards in existence per rarity with the price used, holders (wallets with any of the creator’s cards), cards burned in trade-ins, and the market cap with its share of the total.',
        '<div class="oc-tablewrap"><table class="oc-caps"><thead><tr><th></th><th>Creator</th><th>Common</th><th>Rare</th><th>Epic</th><th>Legendary</th><th>Holders</th><th>Burned</th><th>Market cap</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        (list.length > 15 ? '<button type="button" class="btn oc-more" data-oc-capall><span>' + (capAll ? 'Show the top 15' : 'Show all ' + list.length) + '</span></button>' : ''), seg);
  }

  /* ---------- a wallet: what it holds, what it paid, what it got ---------- */
  /* The wallet's cards are priced at the moment its blocks were read to, from the Marketplace's sales and the wallet's own
   * trades (which the feed can lag behind). The tab's own prices can be half an hour older: a card bought in between at a new
   * price would show as a loss that isn't there. Without the sales list those older prices stand in and there's no result. */
  function walletPrices(r) {
    var sales = MS.sales && MS.sales.list && MS.sales.list(), have = {};
    if (!sales || !MS.pnl) return null;
    var key = function (id, rarity, t) { return id + rarity + String(t).slice(0, 19); };
    sales.forEach(function (s) { have[key(s.id, s.rarity, s.t)] = 1; });
    var mine = r.trades.list.filter(function (x) { return x.id && !have[key(x.id, x.rarity, x.t)]; }).map(function (x) { return { t: x.t, id: x.id, rarity: x.rarity, price: Math.round(x.price / x.qty * 100) / 100 }; });
    var all = sales.concat(mine);
    return { at: Date.parse(r.asOf), sales: all, price: MS.pnl.pricer(all) };
  }
  function cardInfo(id, i) { return wal.px.price.info(id + ':' + i, wal.px.at); }
  // a card's price; null when it isn't known
  function walletPrice(c) {
    var cr = null, i = RAR.indexOf(c.rarity), p;
    if (wal.px) p = Math.round(cardInfo(c.id, i).p * 100) / 100;
    else {
      (data.creators || []).some(function (x) { if (x.id === c.id) { cr = x; return true; } return false; });
      p = cr && cr.price && cr.price[i] != null ? cr.price[i] : data.ev && data.ev.price ? data.ev.price[i] : null;
    }
    return p > 0 ? p : null;
  }
  function rarityPrices() { return wal.px ? [0, 1, 2, 3].map(function (i) { return wal.px.price.rarity(i, wal.px.at); }) : data.ev.price; }
  function priceCards(r) { r.cards.forEach(function (c) { var cr = (data.creators || []).filter(function (x) { return x.id === c.id; })[0]; c.price = walletPrice(c); c.name = cr ? cr.name : 'Unknown creator'; }); }
  function walletBlock() {
    var r = wal.res, body = '';
    if (wal.busy) body = '<p class="muted">Reading the wallet…</p>';
    else if (wal.error) body = '<p class="err-text">' + esc(wal.error) + '</p>';
    else if (r && data.priced === false) body = '<p class="muted">' + NO_PRICES + '</p>';
    else if (r) {
      priceCards(r);
      var unpriced = sum(r.cards.filter(function (c) { return c.price == null; }).map(function (c) { return c.n; }));
      var held = sum(r.cards.map(function (c) { return c.n; })), value = sum(r.cards.map(function (c) { return c.n * (c.price || 0); }));
      var P = r.packs || { packs: 0, usd: 0, free: 0, exchange: 0, pulled: [0, 0, 0, 0] }, T = r.trades;
      var fee = data.ev && data.ev.fee != null ? data.ev.fee : 0.03, soldNet = T.sold - T.fees, spent = P.usd + T.bought;
      var won = T.prizes || [], wonUsd = sum(won.map(function (x) { return x.usd; })), wonBlend = sum(won.map(function (x) { return x.blend; })), pnl;
      pnl = 0;
      var byR = [0, 0, 0, 0]; r.cards.forEach(function (c) { byR[RAR.indexOf(c.rarity)] += c.n; });
      var pulledN = sum(P.pulled), price = rarityPrices();
      var sure = !unpriced && !T.partial && wal.px, res = sure ? MS.pnl.compute(r, pnlCtx()) : null;
      var got = sum(P.pulled.map(function (v, i) { return v * (price[i] || 0); })), exp = sum(DOCS_RARITY.map(function (p, i) { return pulledN * p / 100 * (price[i] || 0); }));
      if (res) pnl = res.pnl; // the tile, the card and the video: one number
      var luck = pulledN && exp ? Math.round(got / exp * 100) : null;
      var best = r.cards.filter(function (c) { return c.price != null; }).sort(function (a, b) { return b.price * b.n - a.price * a.n; }).slice(0, 6).map(function (c) {
        return '<li><span style="color:' + RAR_COLOR[RAR.indexOf(c.rarity)] + '">' + esc(c.name) + ' · ' + c.rarity + (c.n > 1 ? ' ×' + c.n : '') + '</span><b>' + usd2(c.price * c.n) + '</b></li>';
      }).join('');
      body = '<p class="muted oc-w-head">Wallet <span class="pk-w oc-w">' + esc(r.wallet) + '</span></p>' +
        '<div class="dtiles oc-wtiles">' +
          tile('Cards held', n(held), esc(rarLines(byR)) || 'none') +
          tile('Worth now', (unpriced ? 'at least ' : '') + usd(value), 'at recent sales (the card’s own, else its rarity’s median) · ' + usd(value * (1 - fee)) + ' after the ' + Math.round(fee * 100) + '% fee' + (unpriced ? ' · ' + n(unpriced) + ' card' + (unpriced === 1 ? '' : 's') + ' with no price yet, left out' : '') + (res && MS.pnl.shaky(res) ? ' · ' + MS.pnl.shaky(res) : '')) +
          tile('Spent', usd(spent), 'packs ' + usd(P.usd) + ' + bought ' + usd(T.bought)) +
          tile('Got from sales', usd(soldNet), n(T.soldCards == null ? T.sells : T.soldCards) + (T.soldCards === 1 ? ' card' : ' cards') + (T.soldCards !== T.sells && T.soldCards != null ? ' in ' + T.sells + ' sales' : '') + ' · after ' + usd2(T.fees) + ' in fees') +
          (won.length ? tile('Tournament prizes', usd(wonUsd), (wonBlend ? '+ ' + n(wonBlend) + ' BLEND, not counted in dollars · ' : '') + won.length + (won.length === 1 ? ' payout' : ' payouts')) : '') +
          tile('Profit / loss', !sure ? '—' : (pnl >= 0 ? '+' : '−') + usd(Math.abs(pnl)), T.partial ? 'some Marketplace trades couldn’t be read just now; try again in a minute' : unpriced ? 'needs a price for every card' : !sure ? 'the Marketplace’s sales haven’t loaded; check the wallet again in a minute' : 'an estimate: worth now after the fee + sales + prizes − spent') +
          tile('Pack luck', luck == null ? '—' : luck + '%', luck == null ? 'no packs opened' : n(pulledN) + ' cards from ' + n(P.packs) + (P.packs === 1 ? ' pack' : ' packs') + ' vs the docs’ odds') +
        '</div>' +
        (!sure ? '' : '<p class="oc-pnl"><button type="button" class="btn btn-pink" data-oc-pnl><span>Check my PnL</span></button> <span class="muted">A picture with the result and a badge for how this wallet plays, or a video of how it got there.</span></p>') +
        (best ? '<h4 class="pk-sub">Most valuable cards</h4><ol class="oc-wbest">' + best + '</ol>' : '') +
        tradesList(T.list || []) +
        '<p class="muted ch-note">Everything here is read from the Fluent blockchain: packs from the PackMinter, Marketplace trades from the exchange contract and the stablecoin paid in the same transaction, prizes from Motion’s payouts. Pack luck: what the pulled rarities are worth at today’s prices, against what the same number of cards is worth at the docs’ drop rates (100% = average). Not financial advice.</p>';
    }
    return block('Check a wallet', 'Paste a wallet address to see what its cards are worth, what it spent and got back, and how lucky its packs were. The address goes to Fluent’s public blockchain and to Motion Scout’s server for its packs and sales, and is remembered on this device only.',
      '<form class="wallet-form oc-wform" data-oc-wform><input type="text" id="oc-win" placeholder="0x… wallet address" autocomplete="off" spellcheck="false" value="' + esc(wal.addr) + '"><button type="submit" class="btn btn-pink"' + (wal.busy ? ' disabled' : '') + '><span>Check</span></button>' +
      (wal.addr ? '<button type="button" class="link-btn" data-oc-wclear>Forget</button>' : '') + '</form><div id="oc-wout">' + body + '</div>');
  }
  // js/pnl-video.js is only loaded when someone asks for a video
  var ME = document.currentScript, videoJs = null;
  function loadVideoJs() {
    if (MS.pnlVideo) return Promise.resolve();
    return (videoJs = videoJs || new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = ME ? ME.getAttribute('src').replace('onchain.js', 'pnl-video.js') : 'js/pnl-video.js';
      s.onload = function () { ok(); };
      s.onerror = function () { videoJs = null; no(new Error('it didn’t load, check your connection and try again')); };
      document.head.appendChild(s);
    }));
  }
  function pnlCtx() {
    return { price: function (id, i) { return walletPrice({ id: id, rarity: RAR[i] }); }, info: cardInfo, avg: rarityPrices(), fee: data.ev.fee, sales: wal.px.sales, at: wal.px.at };
  }
  function pnlCard() {
    var r = wal.res, C = MS.pnl;
    if (!r || !C || !MS.openShareCard) return;
    if (!wal.px) return;
    priceCards(r);
    var ctx = pnlCtx(), res = C.compute(r, ctx), names = {};
    (data.creators || []).forEach(function (c) { names[c.id] = c.name; });
    var T = r.trades, dated = (r.packs && r.packs.opens.length) || T.list.length || (T.prizes || []).length || (T.moves || []).length; // no dates, nothing to replay
    ctx.creator = function (id) { return { name: names[id] || 'Unknown creator', avatar: MS.pfp ? MS.pfp(id) : '' }; };
    MS.openShareCard({
      title: 'PnL card', file: 'motion-pnl.png', alt: function (o) { return 'PnL card: ' + C.headline(res, o.amounts) + ', ' + res.badge.name; },
      options: [{ key: 'amounts', label: 'Show dollar amounts' }, { key: 'address', label: 'Show the short wallet address' }],
      draw: function (o) { return C.draw(res, o); },
      video: dated && {
        label: 'Video', file: 'motion-pnl.mp4',
        make: function (o, alive, progress) {
          return loadVideoJs().then(function () {
            return MS.pnlVideo.make(r, ctx, res, { amounts: o.amounts, address: o.address, alive: alive, progress: progress });
          });
        }
      },
      tweet: function (o) { return 'My Motion PnL: ' + C.headline(res, o.amounts) + ' ' + res.badge.icon + ' ' + res.badge.name + '\n\nCheck yours: motion-scout.vercel.app/#pnl by @MotionScout'; },
      more: { label: 'Check another wallet', go: function () { openPnl(true); } }
    });
  }
  /* "Check my PnL" (the menu, the Onchain tab, #pnl links): the card straight away when this wallet was read in the last
   * 5 minutes; else a window that asks for the address, or reads the remembered one, and then shows the card.
   * other: ask for an address even when one is remembered. */
  var FRESH = 5 * 60e3, pnlRun = 0;
  function openPnl(other) {
    var dlg = $('pnl-dlg');
    if (!dlg || !dlg.showModal || dlg.open) return;
    load();
    if (!other && data && !wal.busy && wal.res && Date.now() - Date.parse(wal.res.asOf) < FRESH && !pnlProblem()) { pnlCard(); return; }
    dlg.innerHTML = '<div class="modal-head"><h2 id="pnl-title">Check my PnL</h2><button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>' +
      '<div class="modal-body"><p class="muted">Paste your Motion wallet address: you’ll get a card with your profit or loss, and a video of how it went.</p>' +
      '<form class="wallet-form" data-pnl-form><input type="text" id="pnl-in" placeholder="0x… wallet address" aria-label="Wallet address" autocomplete="off" spellcheck="false" value="' + esc(other ? '' : wal.addr) + '"><button type="submit" class="btn btn-pink" id="pnl-go"><span>Check</span></button></form>' +
      '<p class="wallet-status" id="pnl-status" aria-live="polite"></p>' +
      '<p class="muted ch-note">Only the address is needed: never a password, a key or a signature. It goes to Fluent’s public blockchain and to Motion Scout’s server, and is remembered on this device only.</p></div>';
    dlg.showModal();
    $('pnl-in').focus();
    if (!other && wal.addr) runPnl(wal.addr);
  }
  function runPnl(addr) {
    var run = ++pnlRun, dlg = $('pnl-dlg'), st = $('pnl-status'), go = $('pnl-go');
    go.disabled = true; st.className = 'wallet-status muted'; st.textContent = 'Collecting your packs and trades…';
    Promise.all([checkWallet(addr), dataLoaded()]).then(function () {
      if (run !== pnlRun || !dlg.open || !dlg.contains(st)) return; // closed or asked again meanwhile
      go.disabled = false;
      var why = pnlProblem();
      if (why) { st.className = 'wallet-status err-text'; st.textContent = why; return; }
      dlg.close(); pnlCard();
    });
  }
  // why there's no card for the wallet just read; '' when there is one
  function pnlProblem() {
    var r = wal.res;
    if (wal.error) return wal.error;
    if (!data) return 'The prices haven’t loaded. Try again in a minute.';
    if (!r) return 'Couldn’t read that wallet right now. Try again in a minute.';
    if (data.priced === false) return NO_PRICES;
    if (r.trades.partial) return 'Some Marketplace trades couldn’t be read just now. Try again in a minute.';
    if (!wal.px) return 'The Marketplace’s sales haven’t loaded. Try again in a minute.';
    if (!r.cards.length && !(r.packs && r.packs.packs) && !r.trades.list.length && !(r.trades.prizes || []).length) return 'No Motion cards, packs or trades in this wallet. Copy the address from your Motion profile and check it’s the right one.';
    priceCards(r);
    return r.cards.some(function (c) { return c.price == null; }) ? 'Some of these cards have no price yet, so there’s no result to show.' : '';
  }
  function dataLoaded() { // the tab's own numbers (creator names, the fee), up to 25 seconds
    return new Promise(function (ok) {
      var n = 0;
      load();
      (function look() { if (data || (error && !loading) || ++n > 125) ok(); else setTimeout(look, 200); })();
    });
  }
  function tradesList(list) {
    if (!list.length) return '<h4 class="pk-sub">Marketplace trades</h4><p class="muted">No Marketplace buys or sales yet.</p>';
    var shown = walTradesAll ? list : list.slice(0, TRADES_SHOWN);
    var when = function (iso) { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }); };
    var rows = shown.map(function (x) {
      var sell = x.side === 'sell', col = x.rarity ? RAR_COLOR[RAR.indexOf(x.rarity)] : 'inherit';
      return '<li class="oc-trade"><span class="oc-tag ' + (sell ? 'oc-sold' : 'oc-bought') + '">' + (sell ? 'Sold' : 'Bought') + '</span>' +
        '<span class="oc-tcard"><b style="color:' + col + '">' + esc(x.name) + '</b><small>' + esc(x.rarity || '') + (x.qty > 1 ? ' ×' + x.qty : '') + ' · ' + esc(when(x.t)) + '</small></span>' +
        '<span class="oc-tprice"><b>' + usd2(x.price) + '</b>' + (sell ? '<small>' + usd2(x.got) + ' after the fee</small>' : '') + '</span></li>';
    }).join('');
    return '<h4 class="pk-sub">Marketplace trades <small class="muted">' + n(list.length) + ', newest first</small></h4><ul class="oc-trades">' + rows + '</ul>' +
      (list.length > TRADES_SHOWN ? '<button type="button" class="link-btn" data-oc-tall>' + (walTradesAll ? 'Show the latest ' + TRADES_SHOWN : 'Show all ' + n(list.length)) + '</button>' : '');
  }
  function salesLoaded() { // up to 10 seconds for the Marketplace's sales, which the page loads on its own
    return new Promise(function (ok) {
      var n = 0;
      (function look() { if (!MS.sales || MS.sales.list() || ++n > 50) ok(); else setTimeout(look, 200); })();
      if (MS.sales && MS.sales.load) MS.sales.load();
    });
  }
  function checkWallet(addr) {
    addr = String(addr || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) { wal.error = 'That doesn’t look like a wallet address: it starts with 0x and has 42 characters.'; wal.res = null; redrawWallet(); return Promise.resolve(); }
    if (!MS.wallet) { wal.error = 'The wallet reader didn’t load. Reload the page and try again.'; redrawWallet(); return Promise.resolve(); }
    var gen = ++walGen;
    wal.addr = addr; lsSet(LS_WALLET, addr); wal.busy = true; wal.error = null; redrawWallet();
    var base = URL.split('?')[0];
    return (window.MotionScout.apiFetch || fetch)(base + '?wallet=' + addr.toLowerCase(), { cache: 'no-store' }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; }); }).then(function (j) {
      return MS.wallet.read(addr, j.block).then(function (cards) { return [cards, j]; }); // the cards at the block its trades were read to, so neither runs ahead
    }).then(function (got) { return salesLoaded().then(function () { return got; }); }).then(function (got) {
      var cards = got[0].map(function (c) { return { id: c.id, rarity: c.rarity, n: c.n }; }); // priced when drawn
      if (gen !== walGen) return;
      wal.res = Object.assign({ cards: cards }, got[1]);
      wal.px = walletPrices(wal.res);
    }).catch(function (e) { if (gen !== walGen) return; wal.error = 'Couldn’t read that wallet right now (' + (e.message || e) + '). Try again in a minute.'; wal.res = null; })
      .then(function () { if (gen !== walGen) return; wal.busy = false; redrawWallet(); });
  }
  function redrawWallet() { var el = $('oc-wallet'); if (el && data) el.innerHTML = walletBlock(); }

  // Any slice of the holders by rank: the wallets after the top lo up to the top hi, moved in steps of 5.
  function sliceHtml() {
    var h = data.holding || [], N = h.length, all = sum(h);
    if (N < 6 || !all) return '';
    slice.hi = Math.min(Math.max(slice.hi, 5), N); slice.lo = Math.min(Math.max(slice.lo, 0), slice.hi - 5);
    var lo = slice.lo, hi = slice.hi, above = sum(h.slice(0, lo)), cards = sum(h.slice(lo, hi)), k = hi - lo;
    var pc = function (v) { return Math.round(v / all * 1000) / 10; };
    var step = function (which, dir, can, label) { return '<button type="button" class="oc-step" data-oc-r="' + which + dir + '"' + (can ? '' : ' disabled') + ' aria-label="' + label + '">' + (dir === '-' ? '−' : '+') + '</button>'; };
    var hiDown = hi === N && N % 5 ? N - N % 5 : hi - 5;
    return '<div class="oc-slice"><h4 class="pk-sub">Pick a range</h4>' +
      '<div class="oc-slice-ctl">' +
        '<span>From top</span><span class="oc-stepper">' + step('lo', '-', lo > 0, 'Start 5 ranks higher') + '<b>' + lo + '</b>' + step('lo', '+', lo + 5 <= hi - 5, 'Start 5 ranks lower') + '</span>' +
        '<span>to top</span><span class="oc-stepper">' + step('hi', '-', hiDown >= lo + 5, 'End 5 ranks higher') + '<b>' + hi + '</b>' + step('hi', '+', hi < N, 'End 5 ranks lower') + '</span>' +
      '</div>' +
      '<div class="oc-slice-bar" aria-hidden="true"><i class="oc-s-above" style="width:' + (above / all * 100).toFixed(2) + '%"></i><i class="oc-s-in" style="width:' + (cards / all * 100).toFixed(2) + '%"></i></div>' +
      '<p class="oc-slice-sum">Ranks <b>' + (lo + 1) + '–' + hi + '</b>: ' + k + ' wallets (' + pc(k / N * all) + '% of holders) hold <b>' + n(cards) + '</b> cards, <b>' + pc(cards) + '%</b> of all, ' + n(cards / k) + ' each on average.' +
        (lo ? ' The top ' + lo + ' above them hold ' + pc(above) + '%.' : '') + '</p></div>';
  }

  /* ---------- page ---------- */
  function render() {
    var el = $('onchain');
    if (!el) return;
    if (!data) { el.innerHTML = '<div class="empty">' + (error ? 'Couldn’t read the blockchain right now. <button type="button" class="link-btn" data-oc-retry>Try again</button>' : 'Reading the blockchain…') + '</div>'; return; }
    var days = data.days.slice(), T = data.total, today = new Date().toISOString().slice(0, 10);
    days.forEach(function (d) { d.today = d.date === today; });
    // a refresh redraws the wallet form: keep what's being typed in it, and the cursor
    var inp = $('oc-win'), draft = inp ? { v: inp.value, focus: document.activeElement === inp, a: inp.selectionStart, b: inp.selectionEnd } : null;
    var age = Date.now() - Date.parse(data.asOf), old = age > OLD ? '<p class="oc-old" role="status">These numbers are ' + Math.round(age / 36e5) + (Math.round(age / 36e5) === 1 ? ' hour' : ' hours') + ' old: newer ones haven’t arrived yet.</p>' : '';
    el.innerHTML = old + tiles(T, days) + '<div id="oc-wallet">' + walletBlock() + '</div>' + capBlock(days) + supplyBlock(days) + mintBurnBlock(days, T) + '<div id="oc-grow">' + growBlock(days) + '</div>' + holdersBlock(days, T) + (data.market && !data.market.ok ? block('Revenue and Marketplace volume', '', '<p class="muted">Motion’s Marketplace didn’t answer just now, so its sales, fees and volume are missing; Starter Pack money is in the tiles above. This fills in again within a few minutes.</p>') : revenueBlock(days, T) + volumeBlock(days, T, data.partial || (data.market && data.market.partial))) +
      priceBlock(days) + walletsBlock(days) + topBlock(data.top, data.topWallets, T) +
      '<p class="muted ch-note">From the Fluent blockchain and Motion’s Marketplace, as of ' + esc(new Date(data.asOf).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })) +
      ' your time; updated every 30 minutes. Days are UTC. Pull rates are under Insights → Starter Packs.</p>';
    var inp2 = $('oc-win');
    if (draft && inp2 && draft.v !== inp2.value) inp2.value = draft.v;
    if (draft && draft.focus && inp2) { inp2.focus(); try { inp2.setSelectionRange(draft.a, draft.b); } catch (e) { /* fine */ } }
  }
  function load(force) {
    if (loading || (!force && data && Date.now() - loadedAt < REFRESH)) return;
    loading = true;
    (window.MotionScout.apiFetch || fetch)(URL, { cache: 'no-store' }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !j.total || !Array.isArray(j.days) || !j.days.length) throw new Error('unexpected answer');
      error = null;
      if (data && j.block < data.block) { loadedAt = Date.now() - REFRESH + RETRY; return; } // a fallback's older copy: keep ours, ask again soon
      data = j; loadedAt = Date.parse(j.asOf) < Date.now() - OLD ? Date.now() - REFRESH + RETRY : Date.now();
    }).catch(function (e) { error = e.message || String(e); loadedAt = Date.now() - REFRESH + RETRY; }).then(function () {
      loading = false;
      if (document.body.getAttribute('data-tab') === 'onchain') render();
    });
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-oc-grow],[data-oc-retry],[data-oc-r],[data-oc-sort],[data-oc-capall],[data-oc-wclear],[data-oc-tall],[data-oc-pnl]');
    if (!t) return;
    if (t.hasAttribute('data-oc-grow')) { growSpan = +t.getAttribute('data-oc-grow'); $('oc-grow').innerHTML = growBlock(data.days); var gb = document.querySelector('[data-oc-grow="' + growSpan + '"]'); if (gb) gb.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-oc-pnl')) { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); openPnl(); return; }
    if (t.hasAttribute('data-oc-retry')) { error = null; render(); load(true); return; }
    if (t.hasAttribute('data-oc-sort') || t.hasAttribute('data-oc-capall')) {
      if (t.hasAttribute('data-oc-sort')) capSort = t.getAttribute('data-oc-sort'); else capAll = !capAll;
      var y = window.scrollY; render(); window.scrollTo(0, y); return;
    }
    if (t.hasAttribute('data-oc-tall')) { walTradesAll = !walTradesAll; redrawWallet(); var tb = document.querySelector('[data-oc-tall]'); if (tb) tb.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-oc-wclear')) { walGen++; wal = { addr: '', busy: false, error: null, res: null }; lsSet(LS_WALLET, ''); redrawWallet(); return; }
    var N = (data && data.holding || []).length, r = t.getAttribute('data-oc-r');
    if (r === 'lo-') slice.lo -= 5; else if (r === 'lo+') slice.lo += 5;
    else if (r === 'hi-') slice.hi = slice.hi === N && N % 5 ? N - N % 5 : slice.hi - 5; else if (r === 'hi+') slice.hi = Math.min(N, slice.hi + 5);
    $('oc-slice').innerHTML = sliceHtml();
    var again = $('oc-slice').querySelector('[data-oc-r="' + r + '"]:not([disabled])'); if (again) again.focus(); // keep the keyboard on the same button
  });
  setInterval(function () {
    var a = document.activeElement;
    if (document.hidden || document.body.getAttribute('data-tab') !== 'onchain' || (a && a.closest && a.closest('[data-oc-wform]'))) return;
    load(); // does nothing until the 30 minutes are up
  }, 60e3);
  document.addEventListener('submit', function (e) {
    if (e.target.closest && e.target.closest('[data-pnl-form]')) { e.preventDefault(); runPnl($('pnl-in').value); return; }
    if (!e.target.closest || !e.target.closest('[data-oc-wform]')) return;
    e.preventDefault();
    checkWallet($('oc-win').value);
  });
  var wasNarrow = narrow();
  window.addEventListener('resize', function () { if (narrow() !== wasNarrow) { wasNarrow = narrow(); if (data && document.body.getAttribute('data-tab') === 'onchain') render(); } });

  MS.onchain = { pnl: function () { openPnl(); }, show: function () { render(); load(); }, lines: lines, bars: bars, legend: legend, tipHead: tipHead }; // the chart helpers: Insights' pack charts too
})();
