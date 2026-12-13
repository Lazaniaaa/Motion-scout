/* The Onchain tab: cards in existence, burns, holders, revenue, Marketplace volume and prices, day by day.
 * Data: /api/packs?onchain=1 (api/_onchain.js), read from the Fluent blockchain and Motion's Marketplace feed.
 * Charts are plain SVG drawn into MS.chartWrap (js/app.js), which adds the hover/tap tooltip.
 */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var URL = (/\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/packs' : 'https://motion-scout.vercel.app/api/packs') + '?onchain=1';
  var REFRESH = 10 * 60e3; // the server keeps its answer for 10 minutes
  var RAR = ['common', 'rare', 'epic', 'legendary'];
  var RAR_COLOR = ['#93A6C4', '#7AB8FF', '#C9A3FF', '#FFC857']; // the same as the Starter Packs section
  var CYAN = '#7AFDFD', PINK = '#FF3977', GOLD = '#FFC94D';

  var data = null, error = null, loading = false, loadedAt = 0;
  var slice = { lo: 10, hi: 25 };
  var capSort = 'cap', capAll = false; // creator market caps table
  var LS_WALLET = 'motionScout.onchainWallet.v1', wal = { addr: '', busy: false, error: null, res: null }; // the wallet lookup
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
      return '<text class="ch-ax" x="' + X(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(day(d.date)) + '</text>';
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
    return MS.chartWrap(tips, f.W, '<svg class="daily-chart oc-chart" viewBox="0 0 ' + f.W + ' ' + f.H + '" role="img" aria-label="' + esc(opts.label) + '">' + f.axes + shapes +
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
    return '<div class="dtiles oc-tiles">' +
      tile('Cards in existence', n(T.supplyAll), (net >= 0 ? '+' : '−') + n(Math.abs(net)) + ' today · ' + n(minted) + ' minted') +
      tile('Burned', n(burned), Math.round(burned / Math.max(minted, 1) * 100) + '% of all minted, in ' + n(T.exchange) + ' trade-ins') +
      tile('Holders', n(T.holders), T.perHolder + ' cards each on average') +
      tile('Revenue', kUsd(T.revenue), 'packs ' + kUsd(T.packUsd) + ' + fees ' + usd(T.fees)) +
      tile('Marketplace volume', kUsd(T.volume), n(T.sales) + ' sales') +
      tile('Spent per player', usd(T.avgSpend), 'average · median ' + usd(T.medianSpend) + ' · ' + n(T.payers) + ' who paid') +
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
    var last = days[days.length - 1], sNow = sum(last.supply) || 1, hNow = last.holders || 1;
    var growth = lines(days, [
      { label: 'Cards', color: CYAN, get: function (d) { return Math.round(sum(d.supply) / sNow * 1000) / 10; } },
      { label: 'Holders', color: PINK, get: function (d) { return Math.round(d.holders / hNow * 1000) / 10; } }
    ], {
      label: 'Cards and holders as a share of today’s count', min: 100, fmt: function (v) { return v + '%'; },
      tip: function (d) { return tipHead(d) + '<b>' + n(sum(d.supply)) + ' cards</b><span>' + n(d.holders) + ' holders · ' + Math.round(sum(d.supply) / sNow * 100) + '% and ' + Math.round(d.holders / hNow * 100) + '% of today’s</span>'; }
    });
    var per = lines(days, [{ label: 'Cards per holder', color: GOLD, get: function (d) { return d.holders ? Math.round(sum(d.supply) / d.holders * 10) / 10 : null; } }], {
      label: 'Cards per holder', dots: true, fmt: function (v) { return String(v); },
      tip: function (d) { return tipHead(d) + '<b>' + (d.holders ? (sum(d.supply) / d.holders).toFixed(1) : '—') + '</b><span>cards per holder · ' + n(d.holders) + ' holders</span>'; }
    });
    return block('Supply vs holders', 'Both lines as a share of today’s count, so they can be compared: when the cards line climbs faster than the holders line, the same people hold more cards each. Holders: ' + n(T.holders) + ' wallets with at least one card.',
      growth, legend([{ label: 'Cards', color: CYAN }, { label: 'Holders', color: PINK }])) +
      block('Cards per holder', 'All cards in existence divided by the wallets that hold them, at the end of each day. Now ' + T.perHolder + '.', per);
  }

  function revenueBlock(days, T) {
    var chart = bars(days, [
      { label: 'Starter Packs', color: CYAN, get: function (d) { return d.packUsd; } },
      { label: 'Marketplace fees', color: PINK, get: function (d) { return d.fees; } }
    ], {
      label: 'Revenue per day', fmt: kUsd, left: 52,
      tip: function (d) { return tipHead(d) + '<b>' + usd(d.revenue) + '</b><span>packs ' + usd(d.packUsd) + ' (' + n(d.bought) + ' bought) · fees ' + usd2(d.fees) + '</span>'; }
    });
    return block('Revenue per day', 'What players paid Motion: Starter Packs ($100, or $50 in a promo) and the 3% seller fee on every Marketplace sale. Free and trade-in packs bring nothing. Total ' + usd(T.revenue) + '.',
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

  /* ---------- is a pack worth it ---------- */
  function evBlock(days) {
    var E = data.ev, price = E.price, fee = 1 - E.fee;
    if (price.some(function (v) { return v == null; })) return '';
    var gross = sum(E.perPack.map(function (c, r) { return c * price[r]; })), net = gross * fee, trade = E.tradeIn * price[0] * fee;
    var rows = RAR.map(function (r, i) {
      return '<tr><td style="color:' + RAR_COLOR[i] + '">' + r + '</td><td>' + E.perPack[i].toFixed(E.perPack[i] < 0.1 ? 3 : 2) + '</td><td>' + usd2(price[i]) + '</td><td><b>' + usd2(E.perPack[i] * price[i]) + '</b></td></tr>';
    }).join('');
    var chart = lines(days, [{ label: 'Pack value', color: CYAN, get: function (d) { return d.ev == null ? null : Math.round(d.ev * fee * 100) / 100; } }], {
      label: 'What a pack’s cards would sell for, per day', dots: true, fmt: function (v) { return '$' + v; }, ref: { v: E.packPrice, label: 'Pack price $' + E.packPrice },
      tip: function (d) { return tipHead(d) + '<b>' + (d.ev == null ? '—' : usd2(d.ev * fee)) + '</b><span>' + (d.price.every(function (v) { return v != null; }) ? RAR.map(function (r, i) { return r + ' ' + usd2(d.price[i]); }).join(' · ') : 'not enough sales yet') + '</span>'; }
    });
    var verdict = net >= E.packPrice ? 'above' : 'below';
    return block('Is a pack worth it?',
      'What the 7 cards of an average pack would sell for on the Marketplace today, after the 3% fee: the real share of each rarity pulled so far × that rarity’s median sale price over the last days. Not financial advice: prices are medians of a thin market and move a lot.',
      '<div class="oc-ev">' +
        '<div class="oc-ev-nums">' +
          '<div class="dt"><small>A pack’s cards sell for</small><b>' + usd2(net) + '</b><span>' + verdict + ' the $' + E.packPrice + ' price · ' + usd2(gross) + ' before the fee</span></div>' +
          '<div class="dt"><small>' + E.tradeIn + ' commons sell for</small><b>' + usd2(trade) + '</b><span>what a trade-in gives up for one pack worth ' + usd2(net) + '</span></div>' +
        '</div>' +
        '<table class="oc-ev-t"><thead><tr><th>Rarity</th><th>Per pack</th><th>Median sale</th><th>Value</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '</div>' + chart);
  }

  /* ---------- market caps ---------- */
  var CAP_SORTS = [['cap', 'Market cap'], ['supply', 'Cards'], ['holders', 'Holders'], ['burned', 'Burned']];
  function capBlock(days) {
    var list = (data.creators || []).slice(), total = data.capNow || 0;
    var key = function (c) { return capSort === 'cap' ? c.cap : capSort === 'supply' ? sum(c.supply) : capSort === 'holders' ? c.holders : sum(c.burned); };
    list.sort(function (a, b) { return key(b) - key(a) || b.cap - a.cap; });
    var shown = capAll ? list : list.slice(0, 15);
    var cell = function (c, i) {
      return '<td class="oc-num">' + (c.supply[i] ? '<b>' + n(c.supply[i]) + '</b>' : '<span class="muted">0</span>') + (c.price[i] != null && c.supply[i] ? '<small' + (c.src[i] === 'rarity' ? ' class="muted" title="No sale of this card in 14 days: the rarity’s median"' : ' title="Median sale of this card over 14 days"') + '>' + usd2(c.price[i]) + (c.src[i] === 'rarity' ? '*' : '') + '</small>' : '') + '</td>';
    };
    var rows = shown.map(function (c, k) {
      var av = MS.pfp ? MS.pfp(c.id) : '', burned = sum(c.burned), made = sum(c.supply) + burned;
      return '<tr><td class="oc-rank">' + (k + 1) + '</td><td class="oc-who">' + (av ? '<img src="' + esc(av) + '" alt="" loading="lazy">' : '') + '<span><b>' + esc(c.name) + '</b><small>' + (c.stars ? c.stars + '★' : '') + (c.rank ? ' · #' + c.rank : '') + '</small></span></td>' +
        cell(c, 0) + cell(c, 1) + cell(c, 2) + cell(c, 3) +
        '<td class="oc-num">' + n(c.holders) + '</td><td class="oc-num">' + n(burned) + '<small class="muted">' + (made ? Math.round(burned / made * 100) : 0) + '%</small></td><td class="oc-num"><b>' + usd(c.cap) + '</b><small class="muted">' + (total ? (c.cap / total * 100).toFixed(1) : 0) + '%</small></td></tr>';
    }).join('');
    var seg = '<div class="seg" role="group" aria-label="Sort creators">' + CAP_SORTS.map(function (x) { return '<button type="button" class="seg-btn' + (capSort === x[0] ? ' active' : '') + '" data-oc-sort="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var chart = lines(days, [{ label: 'Market cap', color: CYAN, get: function (d) { return d.cap; } }], {
      label: 'All cards in existence × their rarity’s median sale price, per day', dots: true, fmt: kUsd, left: 56,
      tip: function (d) { return tipHead(d) + '<b>' + (d.cap == null ? '—' : usd(d.cap)) + '</b><span>' + n(sum(d.supply)) + ' cards × rarity medians</span>'; }
    });
    return block('Market cap', 'Every card in existence × what it sells for. The chart uses each rarity’s median sale, day by day. The table prices each creator’s cards by their own median sale over 14 days (* = no sale in 14 days, so the rarity’s median). Total now: ' + usd(total) + '.', chart) +
      block('Creators by market cap', 'Cards in existence per rarity with the price used, holders (wallets with any of the creator’s cards), cards burned in trade-ins, and the market cap with its share of the total.',
        '<div class="oc-tablewrap"><table class="oc-caps"><thead><tr><th></th><th>Creator</th><th>Common</th><th>Rare</th><th>Epic</th><th>Legendary</th><th>Holders</th><th>Burned</th><th>Market cap</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        (list.length > 15 ? '<button type="button" class="btn oc-more" data-oc-capall><span>' + (capAll ? 'Show the top 15' : 'Show all ' + list.length) + '</span></button>' : ''), seg);
  }

  /* ---------- a wallet: what it holds, what it paid, what it got ---------- */
  function walletBlock() {
    var r = wal.res, body = '';
    if (wal.busy) body = '<p class="muted">Reading the wallet…</p>';
    else if (wal.error) body = '<p class="err-text">' + esc(wal.error) + '</p>';
    else if (r) {
      var held = sum(r.cards.map(function (c) { return c.n; })), value = sum(r.cards.map(function (c) { return c.n * c.price; }));
      var P = r.packs || { packs: 0, usd: 0, free: 0, exchange: 0, pulled: [0, 0, 0, 0] }, T = r.trades;
      var soldNet = T.sold - T.fees, spent = P.usd + T.bought, pnl = value + soldNet - spent;
      var byR = [0, 0, 0, 0]; r.cards.forEach(function (c) { byR[RAR.indexOf(c.rarity)] += c.n; });
      var pulledN = sum(P.pulled), price = data.ev.price;
      var got = sum(P.pulled.map(function (v, i) { return v * (price[i] || 0); })), exp = sum(DOCS_RARITY.map(function (p, i) { return pulledN * p / 100 * (price[i] || 0); }));
      var luck = pulledN && exp ? Math.round(got / exp * 100) : null;
      var best = r.cards.slice().sort(function (a, b) { return b.price * b.n - a.price * a.n; }).slice(0, 6).map(function (c) {
        return '<li><span style="color:' + RAR_COLOR[RAR.indexOf(c.rarity)] + '">' + esc(c.name) + ' · ' + c.rarity + (c.n > 1 ? ' ×' + c.n : '') + '</span><b>' + usd2(c.price * c.n) + '</b></li>';
      }).join('');
      body = '<p class="muted oc-w-head">Wallet <span class="pk-w oc-w">' + esc(r.wallet) + '</span></p>' +
        '<div class="dtiles oc-wtiles">' +
          tile('Cards held', n(held), esc(rarLines(byR)) || 'none') +
          tile('Worth now', usd(value), 'at each card’s recent median sale') +
          tile('Spent', usd(spent), 'packs ' + usd(P.usd) + ' + bought ' + usd(T.bought)) +
          tile('Got from sales', usd(soldNet), T.sells + ' sold · after ' + usd2(T.fees) + ' in fees') +
          tile('Profit / loss', (pnl >= 0 ? '+' : '−') + usd(Math.abs(pnl)), 'worth now + sales − spent') +
          tile('Pack luck', luck == null ? '—' : luck + '%', luck == null ? 'no packs opened' : n(pulledN) + ' cards from ' + n(P.packs) + (P.packs === 1 ? ' pack' : ' packs') + ' vs the docs’ odds') +
        '</div>' +
        (best ? '<h4 class="pk-sub">Most valuable cards</h4><ol class="oc-wbest">' + best + '</ol>' : '') +
        '<p class="muted ch-note">Pack luck: what the pulled rarities are worth at today’s prices, against what the same number of cards is worth at the docs’ drop rates (100% = average). Cards bought or sold outside the Marketplace, and Marketplace trades before Nov 30, aren’t counted. Not financial advice.</p>';
    }
    return block('Check a wallet', 'Paste a wallet address to see what its cards are worth, what it spent and got back, and how lucky its packs were. The address goes to Fluent’s public blockchain and to Motion Scout’s server for its packs and sales, and is remembered on this device only.',
      '<form class="wallet-form oc-wform" data-oc-wform><input type="text" id="oc-win" placeholder="0x… wallet address" autocomplete="off" spellcheck="false" value="' + esc(wal.addr) + '"><button type="submit" class="btn btn-pink"' + (wal.busy ? ' disabled' : '') + '><span>Check</span></button>' +
      (wal.addr ? '<button type="button" class="link-btn" data-oc-wclear>Forget</button>' : '') + '</form><div id="oc-wout">' + body + '</div>');
  }
  function checkWallet(addr) {
    addr = String(addr || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) { wal.error = 'That doesn’t look like a wallet address: it starts with 0x and has 42 characters.'; wal.res = null; redrawWallet(); return; }
    if (!MS.wallet) { wal.error = 'The wallet reader didn’t load. Reload the page and try again.'; redrawWallet(); return; }
    wal.addr = addr; lsSet(LS_WALLET, addr); wal.busy = true; wal.error = null; redrawWallet();
    var base = URL.replace('?onchain=1', '');
    Promise.all([MS.wallet.read(addr), fetch(base + '?wallet=' + addr.toLowerCase(), { cache: 'no-store' }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; }); })]).then(function (got) {
      var byId = {}; (data.creators || []).forEach(function (c) { byId[c.id] = c; });
      var cards = got[0].map(function (c) {
        var cr = byId[c.id], i = RAR.indexOf(c.rarity);
        return { id: c.id, name: cr ? cr.name : 'Unknown creator', rarity: c.rarity, n: c.n, price: (cr && cr.price[i] != null ? cr.price[i] : data.ev.price[i]) || 0 };
      });
      wal.res = Object.assign({ cards: cards }, got[1]);
    }).catch(function (e) { wal.error = 'Couldn’t read that wallet right now (' + (e.message || e) + '). Try again in a minute.'; wal.res = null; })
      .then(function () { wal.busy = false; redrawWallet(); });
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
    el.innerHTML = tiles(T, days) + '<div id="oc-wallet">' + walletBlock() + '</div>' + evBlock(days) + capBlock(days) + supplyBlock(days) + mintBurnBlock(days, T) + holdersBlock(days, T) + revenueBlock(days, T) + volumeBlock(days, T, data.partial) +
      priceBlock(days) + walletsBlock(days) + topBlock(data.top, data.topWallets, T) +
      '<p class="muted ch-note">From the Fluent blockchain and Motion’s Marketplace, as of ' + esc(new Date(data.asOf).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })) +
      ' your time; updated every 10 minutes. Days are UTC. Pull rates are under Insights → Starter Packs.</p>';
  }
  function load(force) {
    if (loading || (!force && data && Date.now() - loadedAt < REFRESH)) return;
    loading = true;
    fetch(URL, { cache: 'no-store' }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !j.total || !Array.isArray(j.days) || !j.days.length) throw new Error('unexpected answer');
      data = j; error = null; loadedAt = Date.now();
    }).catch(function (e) { error = e.message || String(e); }).then(function () {
      loading = false;
      if (document.body.getAttribute('data-tab') === 'onchain') render();
    });
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-oc-retry],[data-oc-r],[data-oc-sort],[data-oc-capall],[data-oc-wclear]');
    if (!t) return;
    if (t.hasAttribute('data-oc-retry')) { error = null; render(); load(true); return; }
    if (t.hasAttribute('data-oc-sort') || t.hasAttribute('data-oc-capall')) {
      if (t.hasAttribute('data-oc-sort')) capSort = t.getAttribute('data-oc-sort'); else capAll = !capAll;
      var y = window.scrollY; render(); window.scrollTo(0, y); return;
    }
    if (t.hasAttribute('data-oc-wclear')) { wal = { addr: '', busy: false, error: null, res: null }; lsSet(LS_WALLET, ''); redrawWallet(); return; }
    var N = (data && data.holding || []).length, r = t.getAttribute('data-oc-r');
    if (r === 'lo-') slice.lo -= 5; else if (r === 'lo+') slice.lo += 5;
    else if (r === 'hi-') slice.hi = slice.hi === N && N % 5 ? N - N % 5 : slice.hi - 5; else if (r === 'hi+') slice.hi = Math.min(N, slice.hi + 5);
    $('oc-slice').innerHTML = sliceHtml();
    var again = $('oc-slice').querySelector('[data-oc-r="' + r + '"]:not([disabled])'); if (again) again.focus(); // keep the keyboard on the same button
  });
  document.addEventListener('submit', function (e) {
    if (!e.target.closest || !e.target.closest('[data-oc-wform]')) return;
    e.preventDefault();
    checkWallet($('oc-win').value);
  });
  var wasNarrow = narrow();
  window.addEventListener('resize', function () { if (narrow() !== wasNarrow) { wasNarrow = narrow(); if (data && document.body.getAttribute('data-tab') === 'onchain') render(); } });

  MS.onchain = { show: function () { render(); load(); } };
})();
