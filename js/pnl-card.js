/* PnL card: one wallet's profit or loss on Motion, and a badge for how it plays, drawn as a 1200×675 PNG.
 *   MotionScout.pnl.compute({ packs, trades, cards }, { price(id, rarityIndex), avg: [4 prices], fee }) → the numbers and the badge
 *   MotionScout.pnl.draw(result, { address, amounts }) → Promise<HTMLCanvasElement>
 *   MotionScout.pnl.pricer(sales) → price(card, time): what a card was worth at any moment, from the Marketplace's sales
 * packs and trades: /api/packs?wallet= (api/packs.js, api/_onchain.js). cards: [{ id, rarity, n, price }], what the wallet holds.
 * The badge thresholds were set on 166 real wallets (15 Dec 2026), so that no single badge covers most active players.
 */
(function () {
  'use strict';
  var MS = (window.MotionScout = window.MotionScout || {});
  var RAR = ['common', 'rare', 'epic', 'legendary'];
  var ODDS = [0.75, 0.2, 0.045, 0.005]; // docs.motion.game drop rates, per card
  var DAY = 24;
  var MIN = [4, 8, 30, 100]; // sales below these aren't market prices (js/sales.js): mostly cards moved between a player's own wallets
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function cents(v) { return Math.round(v * 100) / 100 || 0; } // so that $5.52 − $5.52 is 0, not a hair above it

  /* What a card is worth at a moment, the rule api/_onchain.js uses too: its median sale over the 14 days before; else, from
   * rare up, its own last sale; else its rarity's median (3 days, then 7, then all sales so far). Before a rarity's first
   * sale (launch day for commons and rares, 1 to 3 December for the others) that first sale's price stands in.
   * price(key, t): dollars, 0 when unknown; price.info(key, t): { p, how: 'sales' | 'last' | 'rarity', n: own sales it stands on };
   * price.rarity(r, t): a rarity's median. key: creator id + ':' + rarity index. */
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  function pricer(sales) {
    var own = {}, rar = [[], [], [], []], memo = {};
    sales.forEach(function (s) {
      var r = RAR.indexOf(s.rarity), x = { t: Date.parse(s.t), p: s.price };
      if (r < 0 || !(s.price >= 1)) return; // under $1 is a transfer between a player's own wallets
      rar[r].push(x);
      if (s.id) (own[s.id + ':' + r] = own[s.id + ':' + r] || []).push(x);
    });
    function within(a, t, days) { return a.filter(function (x) { return x.t <= t && x.t >= t - days * 864e5; }).map(function (x) { return x.p; }); }
    function rarity(r, t) {
      var k = r + '@' + t;
      if (k in memo) return memo[k];
      var a = within(rar[r], t, 3);
      if (a.length < 3) a = within(rar[r], t, 7);
      if (a.length < 3) a = within(rar[r], t, 1e4);
      if (!a.length && rar[r].length) a = [rar[r].reduce(function (m, x) { return x.t < m.t ? x : m; }).p]; // before its first sale: that sale
      return (memo[k] = a.length ? median(a) : 0);
    }
    // whole cents, as the server's prices: the card and the replay then add up the same numbers
    function info(key, t) { var x = find(key, t); x.p = Math.round(x.p * 100) / 100; return x; }
    function find(key, t) {
      var r = +key.slice(key.lastIndexOf(':') + 1), a = own[key] ? within(own[key], t, 14) : [];
      if (!rar[r]) return { p: 0, how: 'rarity', n: 0 }; // an unknown card has no price
      if (a.length) return { p: median(a), how: 'sales', n: a.length };
      var old = r && own[key] ? own[key].reduce(function (m, x) { return x.t <= t && x.p >= MIN[r] && (!m || x.t > m.t) ? x : m; }, null) : null;
      return old ? { p: old.p, how: 'last', n: 1 } : { p: rarity(r, t), how: 'rarity', n: 0 };
    }
    function price(key, t) { return info(key, t).p; }
    price.info = info; price.rarity = rarity;
    return price;
  }

  // What the wallet had before its first recorded step: what it holds now, with every card that came or went undone.
  // Nothing, unless it had cards from before the launch block. { card key: count }; below 0: the record isn't complete.
  function startCards(w) {
    var out = {}, add = function (k, q) { out[k] = (out[k] || 0) + q; }, T = w.trades || {};
    w.cards.forEach(function (c) { add(c.id + ':' + RAR.indexOf(c.rarity), c.n); });
    ((w.packs && w.packs.opens) || []).forEach(function (o) { o.cards.forEach(function (c) { add(c[0] + ':' + (c[1] - 1), -c[2]); }); });
    (T.list || []).forEach(function (x) { add(x.id + ':' + RAR.indexOf(x.rarity), x.side === 'buy' ? -x.qty : x.qty); });
    (T.moves || []).forEach(function (m) { m.cards.forEach(function (c) { add(c[0] + ':' + (c[1] - 1), -c[2]); }); });
    return out;
  }

  // Every card that leaves (sold, burned in a trade-in, sent) is matched with the oldest one of its kind the wallet had,
  // which gives how long the sold ones were held. start: what it had before the first step, held since nobody knows when.
  function holding(packs, list, moves, start) {
    var ev = [], lots = {}, hours = [], got = 0, sold = 0;
    Object.keys(start || {}).forEach(function (k) { if (start[k] > 0) { got += start[k]; lots[k] = [{ t: null, q: start[k] }]; } });
    ((packs && packs.opens) || []).forEach(function (o) { o.cards.forEach(function (c) { ev.push({ t: Date.parse(o.t), k: c[0] + ':' + (c[1] - 1), q: c[2], add: true }); }); });
    list.forEach(function (x) { ev.push({ t: Date.parse(x.t), k: x.id + ':' + RAR.indexOf(x.rarity), q: x.qty, add: x.side === 'buy', sale: x.side === 'sell' }); });
    (moves || []).forEach(function (m) { m.cards.forEach(function (c) { ev.push({ t: Date.parse(m.t), k: c[0] + ':' + (c[1] - 1), q: Math.abs(c[2]), add: c[2] > 0 }); }); });
    ev.sort(function (a, b) { return a.t - b.t || (a.add ? -1 : 1) - (b.add ? -1 : 1); });
    ev.forEach(function (e) {
      if (e.add) { got += e.q; (lots[e.k] = lots[e.k] || []).push({ t: e.t, q: e.q }); return; }
      if (e.sale) sold += e.q;
      for (var q = e.q; q > 0; q--) {
        var l = lots[e.k] && lots[e.k][0];
        if (!l) return;
        if (e.sale && l.t != null) hours.push((e.t - l.t) / 36e5);
        if (--l.q <= 0) lots[e.k].shift();
      }
    });
    hours.sort(function (a, b) { return a - b; });
    return { got: got, sold: sold, hours: hours, first: ev.length ? ev[0].t : null };
  }

  function badge(r) {
    var pct = r.got ? Math.round(r.sold / r.got * 100) : 0, left = r.sold + ' of ' + r.got + ' cards sold', free = r.spent === 0;
    if (free && r.prizes > 0) return ['🎟️', 'Freeroller', 'Won prize money without spending a dollar.'];
    if (free && r.sold === 0 && !r.tradeIns && r.got <= 14) return ['👀', 'Just Looking', 'Free cards only, no trades yet.'];
    if (!free && r.cash > 0) return ['🧠', 'Smart Money', 'Already cashed out more than it spent.'];
    if (r.sold >= 3 && (pct >= 40 || r.fast >= 0.5 || r.after >= 1.25)) {
      return ['🧻', 'Paper Hands', pct >= 40 ? left + '.' : r.fast >= 0.5 ? 'Most sales came within a day of getting the card.' : 'Sold cards that go for ' + Math.round((r.after - 1) * 100) + '% more now.'];
    }
    if (r.packs >= 2 && r.luck >= 1.3) return ['🍀', 'Lucky One', 'Pulls worth ' + Math.round(r.luck * 100) + '% of an average pack.'];
    if (r.packs >= 10 && r.packShare >= 0.8) return ['🎰', 'Pack Addict', r.packs + ' packs opened, and probably not done.'];
    if (r.buys >= 5 && r.packShare <= 0.4) return ['🎯', 'Sniper', 'Most of the money went into single cards, not packs.'];
    if (pct <= 10) return ['💎', 'Diamond Hands', r.sold ? 'Only ' + left + '.' : 'Not a single card sold.'];
    return ['🔁', 'Trader', left + ', the rest still in play.'];
  }

  function compute(w, ctx) {
    var P = w.packs || { packs: 0, usd: 0, pulled: [0, 0, 0, 0], opens: [] }, T = w.trades, fee = ctx.fee == null ? 0.03 : ctx.fee, avg = ctx.avg || [0, 0, 0, 0];
    var h = holding(P, T.list || [], T.moves, startCards(w)), pz = T.prizes || [];
    function how(f) { return !ctx.info ? 0 : sum(w.cards.map(function (c) { return f(ctx.info(c.id, RAR.indexOf(c.rarity))) ? c.n : 0; })); }
    var value = sum(w.cards.map(function (c) { return c.n * (c.price || 0); }));
    var r = {
      wallet: w.wallet, packs: P.packs, tradeIns: P.exchange || 0, buys: T.buys, got: Math.max(h.got, h.sold), sold: h.sold, held: sum(w.cards.map(function (c) { return c.n; })),
      unpriced: sum(w.cards.filter(function (c) { return c.price == null; }).map(function (c) { return c.n; })), partial: !!T.partial,
      spent: cents(P.usd + T.bought), sales: cents(T.sold - T.fees), prizes: cents(sum(pz.map(function (p) { return p.usd; }))), blend: sum(pz.map(function (p) { return p.blend; })),
      value: cents(value * (1 - fee)), // what the cards would bring after the Marketplace fee
      single: how(function (x) { return x.how === 'sales' && x.n === 1; }), // cards priced by one sale in 14 days
      loose: how(function (x) { return x.how !== 'sales'; }) // no sale of their own in 14 days: priced by an older one or their rarity
    };
    r.cash = cents(r.sales + r.prizes - r.spent); // money in minus money out, no cards counted
    r.pnl = cents(r.cash + r.value);
    r.roi = r.spent >= 1 ? r.pnl / r.spent : null; // under a dollar a percentage says nothing
    r.packShare = r.spent > 0 ? P.usd / r.spent : 0;
    var mid = h.hours.length >> 1;
    r.hold = !h.hours.length ? null : h.hours.length % 2 ? h.hours[mid] : (h.hours[mid - 1] + h.hours[mid]) / 2;
    r.fast = h.hours.length ? h.hours.filter(function (x) { return x < DAY; }).length / h.hours.length : 0;
    // what the sold cards go for now, against what they were sold for
    var then = 0, now = 0;
    (T.list || []).forEach(function (x) { if (x.side !== 'sell') return; var i = RAR.indexOf(x.rarity), p = ctx.price(x.id, i); if (p > 0 && x.price / x.qty >= MIN[i]) { then += x.price; now += p * x.qty; } });
    r.after = then ? now / then : 0;
    var n = sum(P.pulled), exp = n * sum(ODDS.map(function (o, i) { return o * (avg[i] || 0); }));
    r.luck = exp ? sum(P.pulled.map(function (v, i) { return v * (avg[i] || 0); })) / exp : null;
    var b = badge(r);
    r.badge = { icon: b[0], name: b[1], why: b[2] };
    return r;
  }

  /* ---------- the picture ---------- */
  var GREEN = '#3DE08F', RED = '#FF5A78', MUTED = '#93A6C4', CYAN = '#7AFDFD';
  function money(v, sign) { var a = Math.abs(v), s = '$' + (a < 100 && a % 1 >= 0.005 ? a.toFixed(2) : Math.round(a).toLocaleString('en-US')); return (Math.round(a * 100) === 0 ? '' : v < 0 ? '−' : sign ? '+' : '') + s; }
  function percent(v) { return (v < 0 ? '−' : '+') + Math.round(Math.abs(v) * 100).toLocaleString('en-US') + '%'; }
  function span(h) { return h == null ? '—' : h < 1 ? '<1h' : h < 48 ? Math.round(h) + 'h' : Math.round(h / 24) + ' days'; }
  function headline(r, amounts) { return amounts ? (r.unpriced ? '≥ ' : '') + money(r.pnl, true) : r.roi != null ? percent(r.roi) : r.spent === 0 ? 'FREE PLAY' : r.pnl >= 0 ? 'IN PROFIT' : 'IN LOSS'; }

  function wrap(ctx, s, maxW) {
    var out = [], line = '';
    s.split(' ').forEach(function (w) { var t = line ? line + ' ' + w : w; if (line && ctx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t; });
    if (line) out.push(line);
    return out;
  }

  // how much of the value stands on little: 'Of 21 cards, 6 are priced from one sale, 3 from older sales or their rarity.'
  function shaky(r) {
    if (!r.single && !r.loose) return '';
    return 'Of ' + r.held + (r.held === 1 ? ' card, ' : ' cards, ') + [r.single ? r.single + ' priced from one sale' : '', r.loose ? r.loose + (r.single ? '' : ' priced') + ' from older sales or their rarity' : ''].filter(Boolean).join(', ') + '.';
  }

  function draw(r, opts) {
    var S = MS.shareCard.tools, W = MS.shareCard.W, H = MS.shareCard.H, HEAD = S.HEAD, COND = S.COND, BODY = S.BODY;
    var amounts = !opts || opts.amounts !== false, address = !opts || opts.address !== false;
    return S.fonts().then(function () {
      var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      var c = cv.getContext('2d');
      S.background(c);
      c.textBaseline = 'alphabetic'; c.textAlign = 'left';
      c.fillStyle = CYAN; c.font = '700 20px ' + COND; S.spaced(c, 'MOTION · PNL CARD', 56, 66, 5);
      c.fillStyle = MUTED; c.font = '500 20px ' + BODY;
      c.fillText((address ? r.wallet + ' · ' : '') + new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), 56, 98);

      // the result
      var up = r.pnl >= 0, col = !amounts && r.roi == null ? '#FFFFFF' : up ? GREEN : RED, big = headline(r, amounts);
      c.fillStyle = MUTED; c.font = '700 22px ' + COND; S.spaced(c, (r.held ? 'ESTIMATED ' : '') + (amounts || r.roi == null ? 'PROFIT / LOSS' : 'RETURN ON SPENDING'), 56, 176, 3); // with no cards left nothing is estimated
      c.fillStyle = col; c.shadowColor = up ? 'rgba(61,224,143,0.35)' : 'rgba(255,90,120,0.35)'; c.shadowBlur = 36;
      S.fit(c, big, '400', 148, HEAD, 620); c.fillText(big, 52, 324); c.shadowBlur = 0;
      c.fillStyle = '#FFFFFF'; c.font = '500 24px ' + BODY;
      c.fillText(r.spent === 0 ? 'Played for free: nothing spent on packs or cards' : r.roi == null ? 'Less than a dollar spent' : amounts ? percent(r.roi) + ' on ' + money(r.spent) + ' spent' : 'if every card sold at recent prices', 56, 374);
      // what's cash and what's only on paper
      var bits = amounts ? [['Cash so far', money(r.cash, true), r.cash < 0 ? RED : r.cash > 0 ? GREEN : '#FFFFFF'], ['Cards on paper', money(r.value, true), '#FFFFFF']] : [['Cash so far', r.cash > 0 ? 'in profit' : r.spent === 0 ? 'nothing spent' : 'not back yet', r.cash > 0 ? GREEN : '#FFFFFF']];
      var x = 56;
      bits.forEach(function (b) {
        c.fillStyle = MUTED; c.font = '700 18px ' + COND; S.spaced(c, b[0].toUpperCase(), x, 424, 2);
        c.fillStyle = b[2]; c.font = '400 34px ' + HEAD; c.fillText(b[1], x, 464);
        x += 250;
      });

      // the badge
      var bx = 724, by = 128, bw = 420, bh = 350;
      S.round(c, bx, by, bw, bh, 22);
      var g = c.createLinearGradient(bx, by, bx, by + bh); g.addColorStop(0, '#0B2147'); g.addColorStop(1, '#061631');
      c.fillStyle = g; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(122,253,253,0.28)'; c.stroke();
      c.textAlign = 'center'; c.fillStyle = '#FFFFFF';
      c.font = '112px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif'; c.fillText(r.badge.icon, bx + bw / 2, by + 144);
      S.fit(c, r.badge.name.toUpperCase(), '400', 54, HEAD, bw - 48); c.fillText(r.badge.name.toUpperCase(), bx + bw / 2, by + 226);
      c.fillStyle = MUTED; c.font = '500 21px ' + BODY;
      wrap(c, r.badge.why, bw - 64).slice(0, 2).forEach(function (l, i) { c.fillText(l, bx + bw / 2, by + 268 + i * 29); });

      // the row of numbers
      var luck = ['Pack luck', r.luck == null ? '—' : Math.round(r.luck * 100) + '%'];
      var row = amounts
        ? [['Spent', money(r.spent)], ['From sales', money(r.sales)], ['Prizes', money(r.prizes), r.blend ? '+ ' + Math.round(r.blend).toLocaleString('en-US') + ' BLEND' : ''], ['Cards held', String(r.held)], luck]
        : [['Packs opened', String(r.packs)], ['Cards held', String(r.held)], ['Cards sold', String(r.sold)], ['Typical hold', span(r.hold)], luck];
      var gap = 14, cw = (W - 112 - gap * 4) / 5, y = 500, ch = 100;
      row.forEach(function (b, i) {
        var tx = 56 + i * (cw + gap);
        S.round(c, tx, y, cw, ch, 14); c.fillStyle = 'rgba(11,33,71,0.75)'; c.fill();
        c.textAlign = 'left'; c.fillStyle = MUTED; c.font = '700 16px ' + COND; S.spaced(c, b[0].toUpperCase(), tx + 18, y + 30, 2);
        c.fillStyle = '#FFFFFF'; S.fit(c, b[1], '400', 34, HEAD, cw - 36); c.fillText(b[1], tx + 18, y + (b[2] ? 66 : 74));
        if (b[2]) { c.fillStyle = CYAN; c.font = '700 16px ' + COND; c.fillText(b[2], tx + 18, y + 88); }
      });
      S.footer(c, (shaky(r) ? shaky(r) + ' ' : 'An estimate at recent sale prices. ') + 'Not financial advice.');
      return cv;
    });
  }

  MS.pnl = { pricer: pricer, startCards: startCards, shaky: shaky, compute: compute, draw: draw, headline: headline, money: money, _test: { holding: holding, badge: badge } };
})();
