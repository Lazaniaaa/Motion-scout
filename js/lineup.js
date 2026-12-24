/* Public helpers that use only official game rules (no Motion Scout formula):
 *   best(creators, cfg, boosts, opts)  best lineup under the star cap (and, optionally, a dollar budget
 *                                      and the tournament's rarity caps). Lineup Score = sum of pts × card boost
 *   spearman(a, b)                     rank correlation, to compare our order with the official leaderboard
 */
(function (root) {
  'use strict';
  var MS = (root.MotionScout = root.MotionScout || {});
  var RAR = ['common', 'rare', 'epic', 'legendary'];

  // Exactly `size` different creators, total stars <= cap, max sum of (points × boost).
  // boosts (optional): { creatorKey: boost } for the cards you own.
  // opts:
  //   onlyOwned (default true)  with cards given and no budget, use only creators you own
  //   rarity    { creatorKey: 'rare' } the rarity of each owned card (counts toward the rarity caps)
  //   caps      { rare: 3, epic: 2, legendary: 1 } the tournament's limits per rarity (optional)
  //   budget    dollars to spend: creators you don't own are bought at today's cheapest listing
  //             of a rarity (opts.floors(c) -> { rarity: { price, listed, official } }); owned cards cost 0
  //   ownedAll  { creatorKey: ['epic', 'common'] } every rarity you own, when known: any of them can be used
  //   value(c)  what a creator counts for in the search (default: c.points, today's Motion Score).
  //             The result's score stays on today's points; `valued` is the total the search used.
  // Without a budget, creators you don't own count with a Common 1× card, as before.
  // Uses real stars when known, otherwise predicted stars (flagged in the result).
  function best(creators, cfg, boosts, opts) {
    opts = opts || {};
    var size = cfg.lineup.size, cap = cfg.lineup.starCap, cb = cfg.cardBoosts || {};
    var owned = boosts && Object.keys(boosts).length ? boosts : null;
    var budget = typeof opts.budget === 'number' && opts.budget >= 0 ? opts.budget : null; // 0: nothing to spend, so only cards you own
    var onlyOwned = budget == null && !!owned && opts.onlyOwned !== false;
    var rOf = opts.rarity || {}, allOf = opts.ownedAll || {}, value = opts.value || function (c) { return c.points; };
    var caps = opts.caps || {};
    var lim = RAR.map(function (r, i) { return i === 0 || caps[r] == null ? size : Math.max(0, Math.min(size, caps[r])); });

    var allowed = function (r) { var i = r ? RAR.indexOf(r) : 0; return i <= 0 || lim[i] > 0; }; // a cap of 0: that rarity can't play at all
    var commonsOnly = lim[1] + lim[2] + lim[3] === 0;

    // what can go in the deck for each creator: one card per creator
    var groups = [], ownedCount = 0, listedCount = 0;
    creators.forEach(function (c) {
      var stars = c.stars != null ? c.stars : c.predictedStars;
      if (stars == null) return;
      var base = { c: c, stars: stars, predicted: c.stars == null };
      var mk = function (rarity, boost, cents, owns, listing) {
        return { c: c, stars: stars, predicted: base.predicted, rarity: rarity, ri: rarity ? RAR.indexOf(rarity) : -1,
          boost: boost, contribution: value(c) * boost, cost: cents / 100, cents: cents, owned: owns, listing: listing || null };
      };
      var o = [];
      var mine = !!(owned && owned[c.key] > 0);
      if (mine) {
        if (allowed(rOf[c.key])) o.push(mk(rOf[c.key] || null, owned[c.key], 0, true));
        (allOf[c.key] || []).forEach(function (r) { if (r !== rOf[c.key] && cb[r] > 0 && allowed(r)) o.push(mk(r, cb[r], 0, true)); });
        if (o.length) ownedCount++;
      }
      if (o.length) { /* yours */ }
      else if (onlyOwned) return;
      else if (budget == null) o.push(mk(null, 1, 0, false));
      if (budget > 0) { // also a rarer card of a creator you already own (a $0 budget buys nothing, however cheap)
        var f = opts.floors ? opts.floors(c) : null;
        if (f) RAR.forEach(function (r) {
          if (allowed(r) && f[r] && f[r].price > 0) o.push(mk(r, cb[r] || 1, Math.round(f[r].price * 100), false, f[r]));
        });
        // a pricier card that doesn't boost more is never worth it
        o = o.filter(function (a) { return !o.some(function (b) { return b !== a && b.cents <= a.cents && b.boost >= a.boost && b.ri <= a.ri && (b.cents < a.cents || b.boost > a.boost || b.ri < a.ri); }); });
        if (o.length) listedCount++;
      }
      if (o.length && stars <= cap) groups.push(o);
    });

    var nCreators = groups.length;
    if (nCreators < size) {
      return { error: budget != null
        ? 'Only ' + nCreators + ' creator' + (nCreators === 1 ? '' : 's') + ' can go in a deck right now (cards you own, plus creators with a card listed on the Marketplace' + (opts.floors ? '' : ', which is still loading') + '). A deck needs ' + size + '.'
        : owned && onlyOwned
        ? 'Your ' + (commonsOnly ? 'common ' : '') + 'cards cover ' + nCreators + ' creator' + (nCreators === 1 ? '' : 's') + ' in this data. ' + (commonsOnly ? 'This tournament takes common cards only. ' : '') + 'A lineup needs ' + size + ' different creators: add more with Edit cards, or turn off “Only creators I own”.'
        : 'Need at least ' + size + ' creators for a lineup.' };
    }

    var res = solve(groups, size, cap, lim, budget != null ? Math.round(budget * 100) : Infinity);
    if (!res) {
      if (budget != null) {
        var free = solve(groups, size, cap, lim, Infinity, true);
        return { error: free
          ? 'No ' + size + '-creator deck fits $' + fmt(budget) + ' and ' + cap + '★ with today’s listings. The cheapest one that fits the rules costs about $' + fmt(free.cents / 100) + '.'
          : 'No ' + size + '-creator deck fits ' + cap + '★ and the tournament’s rarity limits with today’s listings.' };
      }
      var cheapest = groups.map(function (g) { return g[0].stars; }).sort(function (a, b) { return a - b; }).slice(0, size)
        .reduce(function (a, b) { return a + b; }, 0);
      return { error: cheapest > cap
        ? 'No ' + size + '-creator deck fits under ' + cap + '★: the ' + size + ' lowest-star creators here already add up to ' + cheapest + '★. Raise the cap to at least ' + cheapest + '★.'
        : 'No ' + size + '-creator deck fits ' + cap + '★ and the tournament’s rarity limits with your cards.' };
    }
    res.picks.forEach(function (p) { p.contribution = p.c.points * p.boost; });
    var today = score(res.picks.map(function (p) { return { points: p.c.points, boost: p.boost }; }));
    var picks = res.picks.sort(function (a, b) { return b.contribution - a.contribution; });
    var count = [0, 0, 0, 0];
    picks.forEach(function (p) { if (p.ri >= 0) count[p.ri]++; });
    return {
      picks: picks, score: today, valued: res.score, stars: res.stars, cap: cap, usesCards: !!owned, budget: budget,
      cost: res.cents / 100, count: count, caps: lim,
      usesPredicted: picks.some(function (p) { return p.predicted; })
    };
  }
  // A deck's Lineup Score from its cards ({ points, boost }): Motion Score in tenths × boost in halves, summed as integers,
  // then rounded to tenths. api/locks.js adds a locked lineup up the same way, so a deck scores the same on every page.
  function score(cards) {
    var units = 0;
    cards.forEach(function (c) { units += Math.round(c.points * 10) * Math.round(c.boost * 2); });
    return Math.round(units / 2) / 10;
  }
  function fmt(v) { return v >= 100 || v === Math.round(v) ? Math.round(v).toLocaleString('en-US') : v.toFixed(2); }

  // Group knapsack over (cards picked, stars, rare/epic/legendary used). Each state keeps the cards it can
  // reach as a cost → best-score staircase, so a dollar budget doesn't need a dimension of its own.
  // cheapest: return the lowest-cost full deck instead of the best-scoring one.
  function solve(groups, size, cap, lim, maxCents, cheapest) {
    var dS = cap + 1, dR = lim[1] + 1, dE = lim[2] + 1, dL = lim[3] + 1;
    var idx = function (j, s, r, e, l) { return (((j * dS + s) * dR + r) * dE + e) * dL + l; };
    var cells = {}; // state index -> [{ cents, score, prev, o }] sorted by cents, score rising
    cells[idx(0, 0, 0, 0, 0)] = [{ cents: 0, score: 0, prev: null, o: null, j: 0, s: 0, r: 0, e: 0, l: 0 }];
    groups.forEach(function (opts) {
      var next = {};
      Object.keys(cells).forEach(function (k) { next[k] = cells[k]; });
      var copied = {};
      Object.keys(cells).forEach(function (k) {
        cells[k].forEach(function (en) {
          if (en.j >= size) return;
          opts.forEach(function (o) {
            var s = en.s + o.stars, r = en.r + (o.ri === 1), e = en.e + (o.ri === 2), l = en.l + (o.ri === 3);
            if (s > cap || r >= dR || e >= dE || l >= dL) return;
            var cents = en.cents + o.cents;
            if (cents > maxCents) return;
            var ni = idx(en.j + 1, s, r, e, l);
            if (!copied[ni]) { next[ni] = next[ni] ? next[ni].slice() : []; copied[ni] = 1; }
            add(next[ni], { cents: cents, score: en.score + o.contribution, prev: en, o: o, j: en.j + 1, s: s, r: r, e: e, l: l });
          });
        });
      });
      cells = next;
    });
    var top = null;
    Object.keys(cells).forEach(function (k) {
      cells[k].forEach(function (en) {
        if (en.j !== size) return;
        if (!top || (cheapest ? en.cents < top.cents || (en.cents === top.cents && en.score > top.score)
          : en.score > top.score + 1e-9 || (Math.abs(en.score - top.score) <= 1e-9 && en.cents < top.cents))) top = en;
      });
    });
    if (!top) return null;
    var picks = [];
    for (var p = top; p && p.o; p = p.prev) picks.push(p.o);
    return { picks: picks, score: top.score, stars: top.s, cents: top.cents };
  }
  // keep only entries no other entry beats on both price and score
  function add(front, en) {
    for (var i = 0; i < front.length; i++) {
      var f = front[i];
      if (f.cents <= en.cents && f.score >= en.score) return;
    }
    for (var k = front.length - 1; k >= 0; k--) {
      if (front[k].cents >= en.cents && front[k].score <= en.score) front.splice(k, 1);
    }
    var at = 0;
    while (at < front.length && front[at].cents < en.cents) at++;
    front.splice(at, 0, en);
  }

  function ranks(values) {
    var n = values.length;
    return values.map(function (v) {
      var below = 0, equal = 0;
      for (var i = 0; i < n; i++) { if (values[i] < v) below++; else if (values[i] === v) equal++; }
      return below + (equal - 1) / 2;
    });
  }

  // Spearman rank correlation (-1 … 1), ties averaged. Null when fewer than 3 pairs.
  function spearman(a, b) {
    var n = a.length;
    if (n < 3 || b.length !== n) return null;
    var ra = ranks(a), rb = ranks(b), ma = (n - 1) / 2, mb = (n - 1) / 2, cov = 0, va = 0, vb = 0;
    for (var i = 0; i < n; i++) {
      cov += (ra[i] - ma) * (rb[i] - mb);
      va += (ra[i] - ma) * (ra[i] - ma);
      vb += (rb[i] - mb) * (rb[i] - mb);
    }
    return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
  }

  MS.lineup = { best: best, score: score, spearman: spearman };
})(typeof window !== 'undefined' ? window : globalThis);
