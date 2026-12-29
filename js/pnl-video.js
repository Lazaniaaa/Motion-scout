/* PnL replay: one wallet's profit or loss from its first card to now, as an MP4 made in the browser (nothing is uploaded).
 *   MotionScout.pnlVideo.history(wallet, ctx, result) → { pts, marks } the PnL over time
 *   MotionScout.pnlVideo.make(wallet, ctx, result, { amounts, address, alive(), progress(0..1) }) → Promise<Blob video/mp4>; blob.silent: this browser couldn't make the sound
 *   MotionScout.pnlVideo.film(scene, { alive(), progress(0..1) }) → the same for any scene (js/wrapped.js)
 *   MotionScout.pnlVideo.supported() → can this browser encode it (WebCodecs with H.264)
 * wallet and result: what js/pnl-card.js reads and returns. ctx: its ctx plus { sales, at, creator(id) → { name, avatar } }.
 * ctx.at: the moment the wallet was read at. The card's prices are the same pricer's (js/pnl-card.js) at that moment, so the line ends on its number.
 * Every step has a short chime (packs, trades, buys, sells; prizes a longer one), no music.
 * Loaded by js/onchain.js when someone asks for a video. The video ends on the PnL card, so both always show the same result.
 *
 * Past card values: MS.pnl.pricer (js/pnl-card.js) at each moment.
 */
(function () {
  'use strict';
  var MS = (window.MotionScout = window.MotionScout || {});
  var RAR = ['common', 'rare', 'epic', 'legendary'], RAR_COLOR = ['#93A6C4', '#7AB8FF', '#C9A3FF', '#FFC857'];
  var DAY = 864e5, MERGE = 20 * 6e4;
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }

  /* ---------- the history ---------- */
  // Packs, trades, prizes and other card moves in order; a trade-in's 12 burned cards belong to the pack they paid for.
  // The same kind within 20 minutes is one step ("Opened 3 packs").
  function steps(w) {
    var ev = [];
    ((w.packs && w.packs.opens) || []).forEach(function (o) {
      ev.push({ t: Date.parse(o.t), type: o.kind === 'exchange' ? 'trade' : 'pack', n: o.packs, cash: -o.paid, usd: o.paid, free: o.kind === 'free', cards: o.cards.map(function (c) { return { k: c[0] + ':' + (c[1] - 1), q: c[2] }; }) });
    });
    ((w.trades && w.trades.list) || []).forEach(function (x) {
      var buy = x.side === 'buy';
      ev.push({ t: Date.parse(x.t), type: buy ? 'buy' : 'sell', n: x.qty, cash: buy ? -x.price : x.got, usd: x.price, cards: [{ k: x.id + ':' + RAR.indexOf(x.rarity), q: buy ? x.qty : -x.qty, p: x.price / x.qty }] });
    });
    ((w.trades && w.trades.prizes) || []).forEach(function (p) { ev.push({ t: Date.parse(p.t), type: 'prize', n: 1, cash: p.usd, usd: p.usd, blend: p.blend, cards: [] }); });
    var swaps = ev.filter(function (e) { return e.type === 'trade'; }).sort(function (a, b) { return a.t - b.t; });
    ((w.trades && w.trades.moves) || []).forEach(function (m) { // in time order
      var t = Date.parse(m.t), cards = m.cards.map(function (c) { return { k: c[0] + ':' + (c[1] - 1), q: c[2] }; }), n = Math.abs(sum(cards.map(function (c) { return c.q; })));
      var into = m.kind === 'burn' && swaps.filter(function (e) { return !e.burned && e.t >= t; })[0];
      if (into) { into.burned = n >= 12 * into.n; into.cards = into.cards.concat(cards); } else ev.push({ t: t, type: m.kind, n: n, cash: 0, usd: 0, cards: cards });
    });
    ev = ev.filter(function (e) { return isFinite(e.t); }).sort(function (a, b) { return a.t - b.t || (a.type === 'sell') - (b.type === 'sell'); });
    var out = [];
    ev.forEach(function (e) {
      var l = out[out.length - 1];
      if (l && l.type === e.type && e.type !== 'prize' && !!l.free === !!e.free && e.t - l.from <= MERGE) { l.t = e.t; l.n += e.n; l.cash += e.cash; l.usd += e.usd; l.cards = l.cards.concat(e.cards); }
      else out.push({ t: e.t, from: e.t, type: e.type, n: e.n, cash: e.cash, usd: e.usd, blend: e.blend, free: e.free, cards: e.cards });
    });
    return out;
  }

  function history(w, ctx, r, now) {
    now = now || ctx.at || Date.now();
    var ev = steps(w), price = MS.pnl.pricer(ctx.sales || []), fee = ctx.fee == null ? 0.03 : ctx.fee;
    if (!ev.length) return null;
    var start = MS.pnl.startCards(w); // less than nothing of a card: part of the record is missing
    if (Object.keys(start).some(function (k) { return start[k] < 0 && RAR[+k.slice(k.lastIndexOf(':') + 1)]; })) throw new Error('some of this wallet’s history is missing right now, check it again in a minute');

    var bag = Object.assign({}, start), cash = 0, pts = [], marks = [], t0 = ev[0].t, gap = Math.max((now - t0) / 60, 36e5), last = t0;
    function value(t) { return sum(Object.keys(bag).map(function (k) { return bag[k] > 0 ? bag[k] * price(k, t) : 0; })) * (1 - fee); }
    function pnl(t) { return cash + value(t); }
    function quiet(to) { for (var t = last + gap; t < to - gap / 3; t += gap) pts.push({ t: t, v: pnl(t) }); last = to; } // prices move between steps too
    pts.push({ t: t0, v: pnl(t0) });
    ev.forEach(function (e, i) {
      if (i) { quiet(e.t); pts.push({ t: e.t, v: pnl(e.t) }); }
      cash += e.cash;
      e.cards.forEach(function (c) { bag[c.k] = (bag[c.k] || 0) + c.q; });
      pts.push({ t: e.t, v: pnl(e.t) });
      marks.push({ at: pts.length - 1, e: e, d: pts[pts.length - 1].v - pts[pts.length - 2].v, worth: sum(e.cards.map(function (c) { return Math.max(c.q, 0) * price(c.k, e.t); })) }); // worth: what came in
    });
    quiet(now);
    var end = Math.round(pnl(now) * 100) / 100;
    if (Math.abs(end - r.pnl) > 0.02) throw new Error('the prices didn’t add up, check the wallet again in a minute');
    pts.push({ t: Math.max(now, t0 + 1), v: r.pnl });
    return { pts: pts, marks: marks, bag: bag, end: r.pnl };
  }

  // The steps that get a caption: prizes, the first one, then the biggest; at most 8, so each can be read.
  function highlights(h) {
    var pick = h.marks.map(function (m, i) { return { m: m, w: m.e.type === 'prize' ? 1e7 + m.e.usd : !i ? 1e6 : m.e.type === 'pack' || m.e.type === 'trade' ? Math.abs(m.d) + m.worth / 2 : m.e.usd }; });
    pick.sort(function (a, b) { return b.w - a.w; });
    return pick.slice(0, 8).map(function (x) { return x.m; }).sort(function (a, b) { return a.at - b.at; });
  }

  // When each point is reached, in seconds: quiet time runs fast, a captioned step stops the clock to be read.
  var INTRO = 0.7, RUN = 4.5, STOP = 0.85, FADE = 0.5, OUTRO = 3.5;
  function timeline(h) {
    var big = {}, hi = highlights(h), span = h.pts[h.pts.length - 1].t - h.pts[0].t || 1, c = INTRO;
    hi.forEach(function (m) { big[m.at] = 1; });
    var at = h.pts.map(function (p, i) {
      if (i) c += (p.t - h.pts[i - 1].t) / span * RUN + (big[i] ? STOP : 0);
      return c;
    });
    return { at: at, hi: hi, big: big, end: c, total: c + 0.6 + FADE + OUTRO };
  }

  /* ---------- the picture ---------- */
  var GREEN = '#3DE08F', RED = '#FF5A78', MUTED = '#93A6C4', CYAN = '#7AFDFD';
  var L = 56, R = 1086, T = 268, B = 500;
  function ease(x) { x = Math.max(0, Math.min(1, x)); return 1 - Math.pow(1 - x, 3); }

  function caption(m, ctx, amounts) {
    var e = m.e, money = MS.pnl.money, best = null, many = function (w) { return e.n === 1 ? w : w + 's'; };
    e.cards.forEach(function (c) { if (c.q < 0 && e.type === 'trade') return; var r = +c.k.slice(c.k.lastIndexOf(':') + 1); if (!best || r > best.r || (r === best.r && (c.p || 0) > (best.p || 0))) best = { r: r, p: c.p, id: c.k.slice(0, c.k.lastIndexOf(':')) }; });
    var who = best && ctx.creator(best.id), name = who ? who.name : 'Unknown card';
    if (e.type === 'prize') return { icon: '🏆', title: 'Tournament prize', sub: e.blend ? '+ ' + Math.round(e.blend).toLocaleString('en-US') + ' BLEND' : 'paid out by Motion', value: amounts ? money(e.usd, true) : '', color: GREEN };
    var out = { face: who && who.avatar, ring: best ? RAR_COLOR[best.r] : CYAN, color: '#FFFFFF' };
    if (e.type === 'pack' || e.type === 'trade') {
      out.title = e.type === 'trade' ? 'Traded cards for ' + (e.n === 1 ? 'a pack' : e.n + ' packs') : 'Opened ' + (e.n === 1 ? (e.free ? 'a free pack' : 'a pack') : e.n + (e.free ? ' free' : '') + ' packs');
      out.sub = 'Best pull: ' + name + (best ? ' · ' + RAR[best.r] : '');
      out.value = amounts ? money(m.worth) + ' in cards' : '';
    } else {
      out.title = ({ buy: 'Bought ', sell: 'Sold ', in: 'Received ', out: 'Sent away ', burn: 'Traded in ' })[e.type] + (e.n === 1 ? 'a card' : e.n + ' ' + many('card'));
      out.sub = (e.n === 1 ? '' : 'Top: ') + name + (best && best.r >= 0 ? ' · ' + RAR[best.r] : '');
      out.value = amounts && e.usd ? money(e.usd) : '';
    }
    return out;
  }

  function loadFace(src) {
    return new Promise(function (ok) {
      if (!src) { ok(null); return; }
      var img = new Image(), t = setTimeout(function () { ok(null); }, 5000);
      img.crossOrigin = 'anonymous';
      img.onload = function () { clearTimeout(t); ok(img); };
      img.onerror = function () { clearTimeout(t); ok(null); };
      img.src = src + (src.indexOf('?') < 0 ? '?' : '&') + 'card=1'; // as in js/share-card.js: not the copy cached without CORS
    });
  }

  // Everything that doesn't depend on the moment, then a function that draws any moment on a canvas of any size.
  function scene(w, ctx, r, o) {
    var S = MS.shareCard.tools, W = MS.shareCard.W, H = MS.shareCard.H, HEAD = S.HEAD, COND = S.COND, BODY = S.BODY;
    var h = history(w, ctx, r), money = MS.pnl.money;
    if (!h) return Promise.reject(new Error('this wallet has no packs or trades yet'));
    var tl = timeline(h), pts = h.pts, caps = tl.hi.map(function (m) { var c = caption(m, ctx, o.amounts); c.at = tl.at[m.at] - STOP; return c; });
    var pct = !o.amounts && r.roi != null, hide = !o.amounts && r.roi == null;
    var show = function (v, sign, exact) { return pct ? (v < 0 ? '−' : sign ? '+' : '') + Math.round(Math.abs(v) / r.spent * 100).toLocaleString('en-US') + '%' : money(exact ? v : Math.round(v), sign); };
    // the chart's scale follows the line; worked out frame by frame beforehand, so any frame can be drawn on its own
    var FPS = 30, frames = Math.ceil(tl.total * FPS), scale = [], lo = 0, hi = 0, slo = null, shi = null, idx = 0;
    function where(s) {
      var i = 0; while (i < pts.length - 1 && tl.at[i + 1] <= s) i++;
      if (i >= pts.length - 1) return { i: pts.length - 1, t: pts[i].t, v: pts[i].v };
      var d = tl.at[i + 1] - tl.at[i], f = s <= tl.at[i] ? 0 : (s - tl.at[i]) / d;
      if (tl.big[i + 1]) { // travel first, then the step itself moves quickly and holds
        var run = Math.max(0, d - STOP), u = s - tl.at[i];
        f = u < run || d <= 0 ? 0 : ease((u - run) / 0.45);
        return { i: i, done: u >= run ? i + 1 : i, t: pts[i].t + (pts[i + 1].t - pts[i].t) * (run ? Math.min(1, u / run) : 1), v: pts[i].v + (pts[i + 1].v - pts[i].v) * f };
      }
      return { i: i, t: pts[i].t + (pts[i + 1].t - pts[i].t) * f, v: pts[i].v + (pts[i + 1].v - pts[i].v) * f };
    }
    for (var f = 0; f < frames; f++) {
      var p = where(f / FPS);
      while (idx <= p.i) { lo = Math.min(lo, pts[idx].v); hi = Math.max(hi, pts[idx].v); idx++; }
      lo = Math.min(lo, p.v); hi = Math.max(hi, p.v);
      var pad = Math.max(hi - lo, 20) * 0.12, a = lo - pad, b = hi + pad;
      slo = slo == null ? a : slo + (a - slo) * 0.18; shi = shi == null ? b : shi + (b - shi) * 0.18;
      scale.push([Math.min(slo, lo), Math.max(shi, hi)]);
    }
    var bg = document.createElement('canvas');

    return Promise.all([S.fonts(), MS.pnl.draw(r, { amounts: o.amounts, address: o.address }), Promise.all(caps.map(function (c) { return loadFace(c.face); }))]).then(function (got) {
      var card = got[1];
      caps.forEach(function (c, i) { c.img = got[2][i]; });

      function frame(cv, n) {
        var c = cv.getContext('2d'), k = cv.width / W, s = n / FPS, q = where(s), sc = scale[Math.min(n, frames - 1)];
        if (bg.width !== cv.width) { bg.width = cv.width; bg.height = cv.height; var b = bg.getContext('2d'); b.scale(k, k); S.background(b); }
        c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.drawImage(bg, 0, 0);
        c.setTransform(k, 0, 0, k, 0, 0); c.textBaseline = 'alphabetic'; c.textAlign = 'left';

        c.fillStyle = CYAN; c.font = '700 20px ' + COND; S.spaced(c, 'MOTION · PNL REPLAY', 56, 66, 5);
        c.fillStyle = MUTED; c.font = '500 20px ' + BODY;
        c.fillText((o.address ? r.wallet + ' · ' : '') + new Date(q.t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), 56, 98);

        // the number
        var up = q.v >= 0, col = Math.abs(q.v) < (q.i === pts.length - 1 ? 0.005 : 0.5) ? '#FFFFFF' : up ? GREEN : RED;
        c.fillStyle = hide ? '#FFFFFF' : col; c.shadowColor = up ? 'rgba(61,224,143,0.35)' : 'rgba(255,90,120,0.35)'; c.shadowBlur = 30 * k;
        var big = hide ? r.spent === 0 ? 'FREE PLAY' : 'PNL REPLAY' : show(q.v, true, q.i === pts.length - 1);
        S.fit(c, big, '400', 112, HEAD, 560); c.fillText(big, 53, 222); c.shadowBlur = 0;

        // the chart: the line so far always fills the width
        var tA = pts[0].t, tB = Math.max(q.t, tA + (pts[pts.length - 1].t - tA) * 0.04);
        var X = function (t) { return L + (t - tA) / (tB - tA) * (R - L); }, Y = function (v) { return B - (v - sc[0]) / (sc[1] - sc[0]) * (B - T); };
        var y0 = Y(0);
        c.strokeStyle = 'rgba(147,166,196,0.45)'; c.lineWidth = 1.5; c.setLineDash([6, 7]);
        c.beginPath(); c.moveTo(L, y0); c.lineTo(W - 56, y0); c.stroke(); c.setLineDash([]);
        if (!hide) { c.fillStyle = MUTED; c.font = '700 16px ' + COND; c.textAlign = 'right'; c.fillText(pct ? '0%' : '$0', W - 56, y0 - 7); c.textAlign = 'left'; }
        var path = function () { c.beginPath(); c.moveTo(X(pts[0].t), Y(pts[0].v)); for (var i = 1; i <= q.i; i++) c.lineTo(X(pts[i].t), Y(pts[i].v)); c.lineTo(X(q.t), Y(q.v)); };
        [[GREEN, '61,224,143', T - 40, y0], [RED, '255,90,120', y0, B + 40]].forEach(function (z) { // green above zero, red below
          if (z[3] <= z[2]) return;
          c.save(); c.beginPath(); c.rect(0, z[2], W, z[3] - z[2]); c.clip();
          path(); c.lineTo(X(q.t), y0); c.lineTo(X(pts[0].t), y0); c.closePath();
          var g = c.createLinearGradient(0, z[0] === GREEN ? T : B, 0, y0); g.addColorStop(0, 'rgba(' + z[1] + ',0.30)'); g.addColorStop(1, 'rgba(' + z[1] + ',0.03)');
          c.fillStyle = g; c.fill();
          path(); c.strokeStyle = z[0]; c.lineWidth = 4; c.lineJoin = 'round'; c.lineCap = 'round'; c.stroke();
          c.restore();
        });
        // every step so far: a dot; the line's end glows
        h.marks.forEach(function (m) {
          if (m.at > q.i) return;
          var pr = m.e.type === 'prize'; c.beginPath(); c.arc(X(pts[m.at].t), Y(pts[m.at].v), pr ? 7 : 4, 0, 7); c.fillStyle = pr ? '#FFC857' : '#FFFFFF'; c.fill();
        });
        c.beginPath(); c.arc(X(q.t), Y(q.v), 15 + 4 * Math.sin(s * 7), 0, 7); c.fillStyle = up ? 'rgba(61,224,143,0.25)' : 'rgba(255,90,120,0.25)'; c.fill();
        c.beginPath(); c.arc(X(q.t), Y(q.v), 8, 0, 7); c.fillStyle = '#FFFFFF'; c.fill();

        // the caption of the latest big step
        var cur = null; caps.forEach(function (x) { if (x.at <= s) cur = x; });
        if (cur) {
          var inn = ease((s - cur.at) / 0.3), bw = 470, bh = 104, bx = W - 56 - bw + (1 - inn) * 60, by = 118;
          c.globalAlpha = inn;
          S.round(c, bx, by, bw, bh, 18); c.fillStyle = 'rgba(11,33,71,0.92)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(122,253,253,0.28)'; c.stroke();
          var cx = bx + 54, cy = by + bh / 2;
          c.save(); c.beginPath(); c.arc(cx, cy, 34, 0, 7); c.fillStyle = '#061631'; c.fill();
          if (cur.img) { c.clip(); c.drawImage(cur.img, cx - 34, cy - 34, 68, 68); }
          else { c.textAlign = 'center'; c.fillStyle = '#FFFFFF'; c.font = '36px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif'; c.fillText(cur.icon || '🎴', cx, cy + 13); }
          c.restore();
          c.beginPath(); c.arc(cx, cy, 36, 0, 7); c.lineWidth = 3; c.strokeStyle = cur.ring || '#FFC857'; c.stroke();
          c.textAlign = 'right'; c.fillStyle = cur.color; c.font = '400 26px ' + HEAD;
          var vw = cur.value ? c.measureText(cur.value).width + 18 : 0;
          if (cur.value) c.fillText(cur.value, bx + bw - 20, by + 47);
          c.textAlign = 'left'; c.fillStyle = '#FFFFFF'; S.fit(c, cur.title, '700', 27, COND, bw - 126 - vw); c.fillText(cur.title, bx + 104, by + 46);
          c.fillStyle = MUTED; S.fit(c, cur.sub, '500', 20, BODY, bw - 126); c.fillText(cur.sub, bx + 104, by + 78);
          c.globalAlpha = 1;
        }

        // running totals
        var tot = { packs: 0, buy: 0, sell: 0, prize: 0 };
        h.marks.forEach(function (m) { if (m.at > (q.done || q.i)) return; if (m.e.type === 'pack' || m.e.type === 'trade') tot.packs += m.e.n; else if (m.e.type === 'prize') tot.prize += o.amounts ? m.e.usd : 1; else if (m.e.type === 'buy' || m.e.type === 'sell') tot[m.e.type] += m.e.n; });
        [['Packs opened', String(tot.packs)], ['Cards bought', String(tot.buy)], ['Cards sold', String(tot.sell)], ['Prizes', o.amounts ? money(tot.prize) : String(tot.prize)]].forEach(function (x, i) {
          var tx = 56 + i * 275;
          c.fillStyle = MUTED; c.font = '700 17px ' + COND; S.spaced(c, x[0].toUpperCase(), tx, 552, 2);
          c.fillStyle = '#FFFFFF'; c.font = '400 34px ' + HEAD; c.fillText(x[1], tx, 592);
        });
        S.footer(c, 'An estimate at each day’s sale prices. Not financial advice.');

        var fade = (s - (tl.end + 0.6)) / FADE;
        if (fade > 0) { c.globalAlpha = Math.min(1, fade); c.drawImage(card, 0, 0, W, H); c.globalAlpha = 1; }
      }
      return { frames: frames, fps: FPS, draw: frame, history: h, timeline: tl };
    });
  }

  /* ---------- the sound: a short chime on every step, nothing in between ---------- */
  var RATE = 48000, TEMPO = 112, CHORDS = [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]], LOSS = [[57, 60, 64], [50, 53, 57], [53, 57, 60], [52, 56, 59]];
  // when each sound plays: captioned steps always, the others at most every 90 ms and not on top of a captioned one
  function cues(h, tl) {
    var card = tl.end + 0.6, bar = card / Math.max(8, Math.round(card * TEMPO / 60)) * 4, big = {}, last = -1;
    tl.hi.forEach(function (m) { big[m.at] = 1; });
    var all = h.marks.map(function (m) { var b = !!big[m.at]; return { t: tl.at[m.at] - (b ? STOP : 0), type: m.e.type, big: b, loss: h.pts[m.at - 1].v < 0 }; }), bigs = all.filter(function (x) { return x.big; });
    return all.filter(function (x) {
      if (x.big) { x.chord = (x.loss ? LOSS : CHORDS)[((Math.floor((x.t - card) / bar) % 4) + 4) % 4]; return true; }
      if (x.t - last < 0.09 || bigs.some(function (b) { return Math.abs(b.t - x.t) < 0.09; })) return false;
      last = x.t; return true;
    });
  }
  function sound(list, total) {
    var c = new window.OfflineAudioContext(2, Math.ceil(total * RATE), RATE), out = c.createDynamicsCompressor(), wet = c.createGain(), rev = c.createConvolver(), seed = 7;
    function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; } // the same wallet always sounds the same
    function buffer(n, sec, shape) { var b = c.createBuffer(n, sec * RATE, RATE); for (var k = 0; k < n; k++) { var d = b.getChannelData(k); for (var i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * shape(i / d.length); } return b; }
    var hiss = buffer(1, 2, function () { return 1; });
    rev.buffer = buffer(2, 1.4, function (x) { return Math.pow(1 - x, 3.2); });
    out.threshold.value = -18; out.ratio.value = 4; out.attack.value = 0.004; out.release.value = 0.16; out.connect(c.destination);
    wet.gain.value = 0.22; wet.connect(rev); rev.connect(out);
    function voice(src, t, dur, vol, send, attack, pan) {
      var g = c.createGain(), s = c.createGain(), end = g;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(g); if (pan && c.createStereoPanner) { end = c.createStereoPanner(); end.pan.value = pan; g.connect(end); }
      s.gain.value = send; end.connect(out); end.connect(s); s.connect(wet);
    }
    function tone(t, midi, dur, vol, send, pan) { var o = c.createOscillator(); o.frequency.value = 440 * Math.pow(2, (midi - 69) / 12); voice(o, t, dur, vol, send, 0.004, pan); o.start(t); o.stop(t + dur + 0.02); }
    function spark(t, dur, vol, freq) { var n = c.createBufferSource(), f = c.createBiquadFilter(); n.buffer = hiss; n.loop = true; f.type = 'highpass'; f.frequency.value = freq; n.connect(f); voice(f, t, dur, vol, 0.6, 0.002, 0); n.start(t, rnd()); n.stop(t + dur + 0.04); }
    list.forEach(function (x) {
      if (!x.big) { tone(x.t, 96, 0.08, 0.05, 0.5, 0); return; }
      var win = x.type === 'prize';
      for (var i = 0; i < (win ? 6 : 3); i++) tone(x.t + i * 0.06, x.chord[i % 3] + 24 + 12 * Math.floor(i / 3), 0.6, win ? 0.2 : 0.15, 0.7, i % 2 ? 0.4 : -0.4);
      spark(x.t, win ? 0.9 : 0.3, win ? 0.2 : 0.11, win ? 4500 : 6000);
    });
    return c.startRendering().then(function (b) {
      var ch = [b.getChannelData(0), b.getChannelData(1)], top = 0;
      ch.forEach(function (d) { for (var i = 0; i < d.length; i++) top = Math.max(top, Math.abs(d[i])); });
      ch.forEach(function (d) { for (var i = 0; i < d.length; i++) d[i] *= 0.6 / (top || 1); });
      return b;
    });
  }
  // AAC frames for the MP4; null where the browser can't make them (the video is then silent)
  function aac(buf) {
    var cfg = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 2, bitrate: 160000 };
    if (typeof window.AudioEncoder !== 'function' || typeof window.AudioData !== 'function') return Promise.resolve(null);
    return window.AudioEncoder.isConfigSupported(cfg).then(function (s) {
      if (!s.supported) return null;
      var frames = [], asc = null, bad = null, enc = new window.AudioEncoder({ output: function (k, meta) { frames.push(bytes(k)); asc = asc || description(meta); }, error: function (e) { bad = e; } });
      enc.configure(cfg);
      for (var i = 0; i < buf.length; i += RATE / 10) {
        var n = Math.min(RATE / 10, buf.length - i), d = new Float32Array(n * 2);
        d.set(buf.getChannelData(0).subarray(i, i + n), 0); d.set(buf.getChannelData(1).subarray(i, i + n), n);
        var a = new window.AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / RATE * 1e6), data: d });
        try { enc.encode(a); } finally { a.close(); }
      }
      return enc.flush().then(function () { return bad || !asc || !frames.length ? null : { frames: frames, asc: asc }; }).finally(function () { shut(enc); });
    }).catch(function () { return null; });
  }
  function shut(enc) { if (enc.state !== 'closed') enc.close(); }
  function bytes(chunk) { var d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); return d; }
  function description(meta) { var x = meta && meta.decoderConfig && meta.decoderConfig.description; return !x ? null : x.buffer ? new Uint8Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength)) : new Uint8Array(x.slice(0)); }

  /* ---------- MP4: one H.264 track and, if there's sound, one AAC track; the index first, so it plays while loading ---------- */
  function mp4(chunks, avcC, w, h, fps, audio) {
    function u32(v) { return [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255]; }
    function u16(v) { return [v >>> 8 & 255, v & 255]; }
    function str(s) { return s.split('').map(function (x) { return x.charCodeAt(0); }); }
    function zero(n) { return new Array(n).fill(0); }
    function box(type) { var b = [].concat.apply([], Array.prototype.slice.call(arguments, 1)); return u32(b.length + 8).concat(str(type), b); }
    var N = chunks.length, TS = fps * 512, D = N * 512, MATRIX = [].concat(u32(0x10000), zero(12), u32(0x10000), zero(12), u32(0x40000000));
    var keys = []; chunks.forEach(function (c, i) { if (c.key) keys.push(i + 1); });
    var flat = function (a) { var out = []; a.forEach(function (v) { out.push(v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255); }); return out; };
    var ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
    var flatSize = function (a) { return sum(a.map(function (x) { return x.length; })); }, size = flatSize(chunks.map(function (c) { return c.data; })), heard = audio ? audio.frames : [];
    var DINF = box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1))));
    var moov = function (at) {
      var avc1 = box('avc1', zero(6), u16(1), zero(16), u16(w), u16(h), u32(0x480000), u32(0x480000), u32(0), u16(1), zero(32), u16(24), [255, 255], box('avcC', Array.from(avcC)));
      var stbl = box('stbl', box('stsd', u32(0), u32(1), avc1), box('stts', u32(0), u32(1), u32(N), u32(512)), box('stss', u32(0), u32(keys.length), flat(keys)),
        box('stsc', u32(0), u32(1), u32(1), u32(N), u32(1)), box('stsz', u32(0), u32(0), u32(N), flat(chunks.map(function (c) { return c.data.length; }))), box('stco', u32(0), u32(1), u32(at)));
      var minf = box('minf', box('vmhd', u32(1), zero(8)), DINF, stbl);
      var mdia = box('mdia', box('mdhd', u32(0), zero(8), u32(TS), u32(D), u16(0x55c4), u16(0)), box('hdlr', u32(0), u32(0), str('vide'), zero(12), str('VideoHandler'), [0]), minf);
      var trak = box('trak', box('tkhd', u32(7), zero(8), u32(1), u32(0), u32(D), zero(8), zero(8), MATRIX, u32(w * 65536), u32(h * 65536)), mdia);
      return box('moov', box('mvhd', u32(0), zero(8), u32(TS), u32(D), u32(0x10000), u16(0x100), zero(10), MATRIX, zero(24), u32(audio ? 3 : 2)), trak, audio ? soundTrak(at + size) : []);
    };
    var soundTrak = function (at) {
      var n = heard.length, dsi = [5, audio.asc.length].concat(Array.from(audio.asc)), dec = [4, 13 + dsi.length, 0x40, 0x15, 0, 0, 0].concat(u32(160000), u32(160000), dsi), es = [3, 3 + dec.length + 3, 0, 2, 0].concat(dec, [6, 1, 2]);
      var mp4a = box('mp4a', zero(6), u16(1), zero(8), u16(2), u16(16), zero(4), u32(RATE * 65536), box('esds', u32(0), es));
      var stbl = box('stbl', box('stsd', u32(0), u32(1), mp4a), box('stts', u32(0), u32(1), u32(n), u32(1024)), box('stsc', u32(0), u32(1), u32(1), u32(n), u32(1)), box('stsz', u32(0), u32(0), u32(n), flat(heard.map(function (x) { return x.length; }))), box('stco', u32(0), u32(1), u32(at)));
      return box('trak', box('tkhd', u32(7), zero(8), u32(2), u32(0), u32(D), zero(8), u16(0), u16(1), u16(0x100), u16(0), MATRIX, zero(8)), box('edts', box('elst', u32(0), u32(1), u32(D), u32(0), u32(0x10000))),
        box('mdia', box('mdhd', u32(0), zero(8), u32(RATE), u32(n * 1024), u16(0x55c4), u16(0)), box('hdlr', u32(0), u32(0), str('soun'), zero(12), str('SoundHandler'), [0]), box('minf', box('smhd', u32(0), u32(0)), DINF, stbl)));
    };
    var m = moov(ftyp.length + moov(0).length + 8);
    return new Blob([new Uint8Array(ftyp), new Uint8Array(m), new Uint8Array(u32(size + flatSize(heard) + 8).concat(str('mdat')))].concat(chunks.map(function (c) { return c.data; }), heard), { type: 'video/mp4' });
  }

  function supported() { return typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function'; }
  // the best H.264 setting this device can encode: 1080p, else 720p; small: 720p only
  function config(fps, small) {
    var tries = [[1920, 1080, 'avc1.640028'], [1920, 1080, 'avc1.4d0028'], [1920, 1080, 'avc1.42e028'], [1280, 720, 'avc1.64001f'], [1280, 720, 'avc1.4d001f'], [1280, 720, 'avc1.42e01f']];
    return tries.slice(small ? 3 : 0).reduce(function (p, x) {
      return p.then(function (ok) {
        if (ok) return ok;
        var cfg = { codec: x[2], width: x[0], height: x[1], bitrate: x[1] > 720 ? 5e6 : 3e6, framerate: fps, avc: { format: 'avc' } };
        return window.VideoEncoder.isConfigSupported(cfg).then(function (s) { return s.supported ? cfg : null; }, function () { return null; });
      });
    }, Promise.resolve(null));
  }
  function breathe() { return new Promise(function (ok) { var ch = new MessageChannel(); ch.port1.onmessage = function () { ch.port1.close(); ok(); }; ch.port2.postMessage(0); }); } // not setTimeout: a hidden tab slows that down

  function make(w, ctx, r, o) {
    if (!supported()) return Promise.reject(new Error('this browser can’t make videos; try a recent Chrome, Edge or Safari'));
    return scene(w, ctx, r, o).then(function (sc) { sc.cues = cues(sc.history, sc.timeline); return film(sc, o); });
  }
  // any scene as an MP4: { frames, fps, draw(canvas, frame number), cues: [{ t, big, type, chord }] }
  function film(sc, o) {
    var alive = o.alive || function () { return true; };
    return config(sc.fps).then(function (cfg) {
      if (!cfg) throw new Error('this browser can’t make MP4 videos; try a recent Chrome, Edge or Safari');
      return encode(sc, cfg, alive, o.progress).catch(function (e) { // a device can promise 1080p and then fail at it: once more in 720p
        if (cfg.height === 720 || !alive()) throw e;
        return config(sc.fps, true).then(function (less) { if (!less) throw e; return encode(sc, less, alive, o.progress); });
      });
    });
  }
  function encode(sc, cfg, alive, progress) {
    var cv = document.createElement('canvas'), chunks = [], avcC = null, broken = null, n = 0;
    cv.width = cfg.width; cv.height = cfg.height;
    var enc = new window.VideoEncoder({
      output: function (chunk, meta) {
        avcC = avcC || description(meta);
        if (chunks.length && chunk.timestamp <= chunks[chunks.length - 1].ts) broken = new Error('the frames came out of order');
        chunks.push({ data: bytes(chunk), key: chunk.type === 'key', ts: chunk.timestamp });
      },
      error: function (e) { broken = e; }
    });
    function next() {
      if (broken) throw broken;
      if (!alive()) return null;
      if (n >= sc.frames) return enc.flush().then(function () {
        if (broken) throw broken;
        if (!avcC || chunks.length !== sc.frames) throw new Error('the encoder left frames out');
        return sound(sc.cues, sc.frames / sc.fps).then(aac).catch(function () { return null; }).then(function (a) {
          var blob = mp4(chunks, avcC, cfg.width, cfg.height, sc.fps, a);
          blob.silent = !a;
          return blob;
        });
      });
      for (var i = 0; i < 3 && n < sc.frames && enc.encodeQueueSize < 8; i++, n++) {
        sc.draw(cv, n);
        var fr = new window.VideoFrame(cv, { timestamp: Math.round(n * 1e6 / sc.fps), duration: Math.round(1e6 / sc.fps) });
        try { enc.encode(fr, { keyFrame: n % (sc.fps * 2) === 0 }); } finally { fr.close(); }
      }
      if (progress) progress(n / sc.frames);
      return breathe().then(next);
    }
    return Promise.resolve().then(function () { enc.configure(cfg); return next(); }).finally(function () { shut(enc); cv.width = cv.height = 0; });
  }

  MS.pnlVideo = { make: make, film: film, scene: scene, history: history, supported: supported, _test: { steps: steps, highlights: highlights, timeline: timeline, mp4: mp4, cues: cues, sound: sound, aac: aac } };
})();
