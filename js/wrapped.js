/* Motion Wrapped (/wrapped, wrapped.html): one player's first month on Motion as a 1200×675 PNG.
 *   MotionScout.wrapped.draw(data, { address }) → Promise<HTMLCanvasElement>; data: /api/wrapped?wallet= (api/wrapped.js)
 *   MotionScout.wrapped.story(data, { address }) → Promise<{ length, starts, draw(canvas, seconds), cues }>: the same month one number at a time,
 *     ending on the card. draw takes a frame (frameOf(width, height)) as well: the page plays it on the whole screen, and js/pnl-video.js records it as an MP4 (in the browser, nothing is uploaded)
 *   MotionScout.wrapped.promo() → the picture for the link preview and the announcement: no player, no numbers
 * No dollar amounts and no profit: the server doesn't send them. The address is off until the player turns it on. */
(function () {
  'use strict';
  var MS = (window.MotionScout = window.MotionScout || {});
  var RAR = ['common', 'rare', 'epic', 'legendary'], COL = ['#93A6C4', '#7AB8FF', '#C9A3FF', '#FFC857'];
  var PINK = '#FF3977', CYAN = '#7AFDFD', MUTED = '#93A6C4', LINK = 'motion-scout.vercel.app/wrapped', DATES = 'Nov 30 – Dec 30, 2026';
  function num(v) { return Math.round(v).toLocaleString('en-US'); }
  function many(n, one, more) { return num(n) + ' ' + (n === 1 ? one : more || one + 's'); }

  // the six numbers for the card, most telling first; ones the player has nothing for are left out
  function tiles(d) {
    var k = d.packs, L = d.lineups, b = L.best, m = d.market, p = d.prizes, out = [];
    if (b) out.push(['Best finish', '#' + num(b.place), 'of ' + num(b.of) + ' · tournament ' + b.no]);
    if (k) {
      var top = Math.max(1, Math.ceil(k.rank / k.of * 100));
      out.push(['Packs opened', num(k.n), many(k.cards, 'card') + (top <= 25 ? ' · top ' + top + '%' : ' pulled')]);
    }
    if (L.n) out.push(['Lineups entered', num(L.n), 'of ' + many(L.of, 'tournament')]);
    if (d.fav && d.fav.name) out.push(['Most drafted', d.fav.name, 'in ' + many(d.fav.n, 'lineup')]);
    if (p.n) out.push(['Prizes won', num(p.n), p.n === 1 ? 'paid tournament' : 'paid tournaments']);
    if (m.bought + m.sold) out.push(['Marketplace', many(m.bought + m.sold, 'card'), !m.sold ? 'all bought' : !m.bought ? 'all sold' : num(m.bought) + ' bought · ' + num(m.sold) + ' sold']);
    if (L.high && L.high.score) out.push(['Best lineup score', num(L.high.score), 'tournament ' + L.high.no]);
    if (k && (k.pulled[2] || k.pulled[3])) out.push(['Big pulls', num(k.pulled[2] + k.pulled[3]), [k.pulled[3] ? k.pulled[3] + ' legendary' : '', k.pulled[2] ? k.pulled[2] + ' epic' : ''].filter(Boolean).join(' · ')]);
    if (k && k.pulled[1]) out.push(['Rares pulled', num(k.pulled[1]), 'from packs']);
    if (k && k.tradeIns) out.push(['Trade-ins', num(k.tradeIns), k.tradeIns === 1 ? 'pack from old cards' : 'packs from old cards']);
    if (k) out.push(['First pack', new Date(k.first).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }), 'day ' + (Math.floor((Date.parse(k.first) - Date.parse(d.from)) / 864e5) + 1) + ' of Motion']);
    return out.slice(0, 6);
  }

  /* ---------- pictures ---------- */
  // a card's own picture, as js/packs.js finds it: small, from Vercel's image optimizer.
  // Elsewhere the original, which a canvas can use only when Motion's CDN sends its CORS header (not always): else the plain card
  function cardUrl(id, rarity, big) {
    var set = MS.CARD_IMAGES && MS.CARD_IMAGES[id], at = (rarity - 1) * 128;
    if (!set || set.length < at + 128) return null;
    var png = 'https://cdn.motion.game/cards/0x' + set.slice(at, at + 64) + '/' + set.slice(at + 64, at + 128) + '.png';
    return /(\.vercel\.app|^localhost)$/.test(location.hostname) ? '/_vercel/image?url=' + encodeURIComponent(png) + '&w=' + (big ? 640 : 384) + '&q=80' : png;
  }
  var loaded = {}; // address -> its picture: loaded once, so redrawing the card can't lose it. One that failed is asked again
  function image(src) {
    if (!src) return Promise.resolve(null);
    return loaded[src] = loaded[src] || load(src).then(function (img) { return img || load(src); }).then(function (img) { if (!img) delete loaded[src]; return img; });
  }
  function load(src) {
    return new Promise(function (ok) {
      var img = new Image(), t = setTimeout(function () { ok(null); }, 12000);
      img.crossOrigin = 'anonymous';
      img.onload = function () { clearTimeout(t); ok(img); };
      img.onerror = function () { clearTimeout(t); ok(null); };
      img.src = src;
    });
  }
  function glow(c, color, blur) { var m = c.getTransform(); c.shadowColor = color; c.shadowBlur = blur * Math.hypot(m.a, m.b); }
  // one Motion card, tilted; without its picture, a plain card with the name
  function playing(c, S, p, img, cx, cy, h, tilt) {
    var w = h * 5 / 7, col = COL[p.rarity - 1];
    c.save();
    c.translate(cx, cy); c.rotate(tilt * Math.PI / 180);
    glow(c, p.rarity === 1 ? 'rgba(0,0,0,0.55)' : col, p.rarity === 1 ? 26 : 38);
    S.round(c, -w / 2, -h / 2, w, h, h * 0.045); c.fillStyle = '#061631'; c.fill();
    c.shadowBlur = 0;
    if (img) { c.save(); c.clip(); c.imageSmoothingQuality = 'high'; c.drawImage(img, -w / 2, -h / 2, w, h); c.restore(); }
    else {
      c.lineWidth = 3; c.strokeStyle = col; c.stroke();
      c.textAlign = 'center'; c.fillStyle = '#FFFFFF'; S.fit(c, p.name.toUpperCase(), '400', 40, S.HEAD, w - 30); c.fillText(p.name.toUpperCase(), 0, 0);
      c.fillStyle = col; c.font = '700 20px ' + S.COND; c.fillText(RAR[p.rarity - 1].toUpperCase(), 0, 34);
    }
    c.restore();
  }
  // up to three cards, the first in front
  function fan(c, S, cards, imgs, cx, cy, h) {
    var spots = cards.length > 2 ? [[0, 0, 1, 0], [-96, 16, 0.84, -9], [96, 16, 0.84, 9]] : cards.length > 1 ? [[-52, 0, 0.96, -5], [80, 14, 0.84, 8]] : [[0, 0, 1, -3]];
    for (var i = Math.min(cards.length, spots.length) - 1; i >= 0; i--) playing(c, S, cards[i], imgs[i], cx + spots[i][0], cy + spots[i][1], h * spots[i][2], spots[i][3]);
  }
  function canvas() { var cv = document.createElement('canvas'); cv.width = MS.shareCard.W; cv.height = MS.shareCard.H; return cv; }
  function foot(c, S) {
    var y = MS.shareCard.H - 34;
    c.textAlign = 'left'; c.fillStyle = '#FFFFFF'; c.font = '400 22px ' + S.HEAD; c.fillText('MOTION SCOUT', 56, y);
    var w = c.measureText('MOTION SCOUT').width;
    c.fillStyle = CYAN; c.font = '700 19px ' + S.COND; S.spaced(c, 'GET YOURS: ' + LINK.toUpperCase(), 56 + w + 20, y - 1, 2);
  }

  // everything a picture of this player needs: the pictures of the cards, the numbers, the fonts
  var KIND = { bought: 'RAREST BUY', sold: 'RAREST SALE' };
  function bestOf(d) { return (KIND[d.bestFrom] || 'RAREST PULL') + ((d.best || []).length > 1 ? 'S' : ''); }
  function ready(d, opts) {
    var S = MS.shareCard.tools, pulls = d.best || [], fav = d.fav && d.fav.name ? { id: d.fav.id, name: d.fav.name, rarity: 1 } : null;
    // no cards pulled, bought or sold: the creator the player drafted most stands in
    var best = pulls.length ? pulls : fav ? [fav] : [];
    return Promise.all([Promise.all(best.map(function (p, i) { return image(cardUrl(p.id, p.rarity, !i)); })), fav && image(cardUrl(fav.id, 1)), S.fonts()]).then(function (got) {
      return { d: d, S: S, address: !!(opts && opts.address), best: best, imgs: got[0], fav: fav, favImg: got[1], alone: !pulls.length && !!fav, layers: {} };
    });
  }
  function draw(d, opts) { return ready(d, opts).then(function (k) { var cv = canvas(); card(cv.getContext('2d'), k); return cv; }); }

  /* ---------- the card ---------- */
  function card(c, k, bare) {
    var d = k.d, S = k.S, best = k.best, LW = 624;
    if (!bare) S.background(c);
    c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    c.fillStyle = CYAN; c.font = '700 22px ' + S.COND; S.spaced(c, 'MOTION WRAPPED · MONTH ONE', 56, 68, 5);
    c.fillStyle = MUTED; c.font = '500 20px ' + S.BODY;
    c.fillText((k.address ? d.wallet + ' · ' : '') + DATES, 56, 100);
    // the title
    var name = d.title[0].toUpperCase();
    c.fillStyle = PINK; glow(c, 'rgba(255,57,119,0.5)', 34);
    S.fit(c, name, '400', 104, S.HEAD, LW - 10); c.fillText(name, 53, 222); c.shadowBlur = 0;
    c.fillStyle = '#FFFFFF'; c.font = '500 25px ' + S.BODY; c.fillText(d.title[1], 56, 268);
    // the numbers, three in a row
    var list = tiles(d).filter(function (t) { return !k.alone || t[0] !== 'Most drafted'; }), gap = 14, per = 3, two = list.length > per, th = two ? 134 : 170, last = list.length % per || per;
    list.forEach(function (t, i) {
      var row = Math.floor(i / per), cols = row === Math.floor((list.length - 1) / per) ? last : per, tw = (LW - gap * (cols - 1)) / cols; // a short last row fills the width
      var x = 56 + (i % per) * (tw + gap), y = 306 + row * (th + gap), dy = (th - 134) / 2;
      S.round(c, x, y, tw, th, 16); c.fillStyle = 'rgba(11,33,71,0.78)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(122,253,253,0.2)'; c.stroke();
      c.textAlign = 'left'; c.fillStyle = MUTED; c.font = '700 17px ' + S.COND; S.spaced(c, t[0].toUpperCase(), x + 18, y + dy + 33, 2);
      c.fillStyle = '#FFFFFF'; S.fit(c, t[1], '400', 46, S.HEAD, tw - 34); c.fillText(t[1], x + 17, y + dy + 85);
      c.fillStyle = CYAN; S.fit(c, t[2], '600', 20, S.COND, tw - 34); c.fillText(t[2], x + 18, y + dy + 114);
    });
    if (best.length) {
      var p = best[0], cx = 926;
      fan(c, S, best, k.imgs, cx, 330, 356);
      c.textAlign = 'center'; c.fillStyle = MUTED; c.font = '700 17px ' + S.COND; S.spaced(c, k.alone ? 'MOST DRAFTED' : bestOf(d), cx, 562, 3);
      c.fillStyle = COL[p.rarity - 1]; var line = (p.name + ' · ' + (k.alone ? many(d.fav.n, 'lineup') : RAR[p.rarity - 1])).toUpperCase(); S.fit(c, line, '400', 28, S.HEAD, 390); c.fillText(line, cx, 597);
    } else [[1036, 356, 0.84, 9], [816, 356, 0.84, -9], [926, 330, 1, 0]].forEach(function (q) { back(c, S, q[0], q[1], 356 * q[2], q[3]); }); // no card of theirs to show: the backs
    foot(c, S);
  }

  /* ---------- the story ---------- */
  var ORDER = ['First pack', 'Packs opened', 'Trade-ins', 'Rares pulled', 'Big pulls', 'cards', 'Marketplace', 'Lineups entered', 'Most drafted', 'Best lineup score', 'Prizes won', 'Best finish'];
  var WIPE = 0.5, FLIP = 0.75, HOLD = 3.6; // seconds: a slide's stripe across the screen; from one card turning over to the next; the finished card at the end
  // What the story is drawn into. The slides are laid out on 1200 × 675, in the middle of a wider or higher screen; a phone held upright (tall) has a layout of its own, 675 wide.
  function frameOf(w, h) {
    var a = w / h, tall = a < 0.65;
    var W = tall ? 675 : a > 1200 / 675 ? 675 * a : 1200, H = W / a;
    return { W: W, H: H, tall: tall, x: tall ? 0 : (W - 1200) / 2, y: tall ? 0 : (H - 675) / 2, side: tall ? 28 : 56 };
  }
  function clamp(x) { return Math.max(0, Math.min(1, x)); }
  function ease(x) { return 1 - Math.pow(1 - clamp(x), 3); }
  function pop(x) { x = clamp(x); return x >= 1 ? 1 : 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2); } // a little past 1, then back
  function slides(k) {
    var by = {}, d = k.d;
    tiles(d).forEach(function (t) { by[t[0]] = t; });
    var out = [{ kind: 'intro', sec: 2.4 }];
    ORDER.forEach(function (n) {
      if (n === 'cards') { if (!k.alone && k.best.length) out.push({ kind: 'cards', sec: 1.9 + 0.8 * k.best.length }); return; }
      if (by[n]) out.push({ kind: 'stat', tile: by[n], sec: n === 'Most drafted' && k.fav ? 2.7 : 2.4, from: n === 'Best finish' ? d.lineups.best.of : 0 });
    });
    out.push({ kind: 'title', sec: 3 }, { kind: 'card', sec: HOLD });
    return out;
  }
  // the largest size at which a text fits, worked out once
  function sized(c, k, s, size, maxW) {
    var id = s.length + '|' + s + size + '|' + maxW, F = (k.sizes = k.sizes || {});
    if (!F[id]) { k.S.fit(c, s, '400', size, k.S.HEAD, maxW); F[id] = c.font; }
    c.font = F[id];
  }
  // a still picture (the background, the finished card), drawn once per canvas size
  function layer(c, k, F, name, paint) {
    var size = c.canvas.width + 'x' + c.canvas.height;
    if (k.size !== size) { k.size = size; k.layers = {}; }
    if (!k.layers[name]) {
      var cv = document.createElement('canvas'), x = cv.getContext('2d'); cv.width = c.canvas.width; cv.height = c.canvas.height;
      x.setTransform(cv.width / F.W, 0, 0, cv.height / F.H, 0, 0); paint(x); k.layers[name] = cv;
    }
    c.drawImage(k.layers[name], 0, 0, F.W, F.H);
  }
  // the share card's background (js/share-card.js) for any frame
  function backdrop(c, F) {
    var W = F.W, H = F.H, R = Math.max(W, H);
    c.fillStyle = '#020a18'; c.fillRect(0, 0, W, H);
    [[0.85 * W, -0.1 * R, 0.7 * R, '255,57,119', 0.34], [0.1 * W, H + 0.1 * R, 0.6 * R, '122,253,253', 0.18]].forEach(function (g) {
      var r = c.createRadialGradient(g[0], g[1], 0, g[0], g[1], g[2]);
      r.addColorStop(0, 'rgba(' + g[3] + ',' + g[4] + ')'); r.addColorStop(1, 'rgba(' + g[3] + ',0)'); c.fillStyle = r; c.fillRect(0, 0, W, H);
    });
    c.save(); c.globalAlpha = 0.9; c.translate(W - (F.tall ? 130 : 250), 0); c.transform(1, 0, -0.45, 1, 0, 0);
    c.fillStyle = PINK; c.fillRect(0, 0, 26, 92); c.fillStyle = CYAN; c.fillRect(42, 0, 8, 92); c.restore();
  }
  // the back of a card, before it turns over
  function back(c, S, cx, cy, h, tilt) {
    var w = h * 5 / 7;
    c.save(); c.translate(cx, cy); c.rotate(tilt * Math.PI / 180);
    glow(c, 'rgba(122,253,253,0.35)', 26); S.round(c, -w / 2, -h / 2, w, h, h * 0.045); c.fillStyle = '#0B2147'; c.fill(); c.shadowBlur = 0;
    c.save(); c.clip(); c.transform(1, 0, -0.45, 1, 0, 0);
    c.fillStyle = PINK; c.fillRect(-w * 0.16, -h, w * 0.2, h * 2); c.fillStyle = CYAN; c.fillRect(w * 0.1, -h, w * 0.06, h * 2); c.restore();
    S.round(c, -w / 2, -h / 2, w, h, h * 0.045); c.lineWidth = 3; c.strokeStyle = CYAN; c.stroke();
    c.restore();
  }
  // a card turning from its back to its front: x 0..1
  function turn(c, k, i, cx, cy, h, x) {
    var a = ease(x) * Math.PI, face = a > Math.PI / 2;
    c.save(); c.translate(cx, cy); c.scale(Math.max(0.02, Math.abs(Math.cos(a))), 1);
    if (face) playing(c, k.S, k.best[i], k.imgs[i], 0, 0, h, 0); else back(c, k.S, 0, 0, h, 0);
    c.restore();
  }
  function counted(value, from, x) { // '#1' counts down from the field, the rest up from 0; words stay as they are
    var m = /^(#?)([\d,]+)(.*)$/.exec(value);
    if (!m || /^[A-Z]/i.test(value)) return value;
    var n = +m[2].replace(/,/g, '');
    return m[1] + num(from + (n - from) * ease(x)) + m[3];
  }
  function slide(c, k, s, u, F) {
    var S = k.S, d = k.d, T = F.tall, M = F.H / 2, mid = T ? F.W / 2 : 600; // M: a tall frame's middle; mid: the centre line
    if (s.kind === 'card') {
      layer(c, k, F, 'card', function (x) {
        backdrop(x, F);
        if (T) { x.translate(F.side, M - 675 * (F.W - 2 * F.side) / 2400); x.scale((F.W - 2 * F.side) / 1200, (F.W - 2 * F.side) / 1200); S.round(x, 0, 0, 1200, 675, 26); x.clip(); card(x, k); }
        else { x.translate(F.x, F.y); card(x, k, true); }
      });
      return;
    }
    layer(c, k, F, 'back', function (x) { backdrop(x, F); });
    c.save(); c.translate(F.x, F.y);
    c.textBaseline = 'alphabetic'; c.textAlign = T ? 'center' : 'left'; c.globalAlpha = 1;
    if (s.kind === 'intro') {
      var bx = T ? mid : 894, by = T ? M - 235 : 340, bh = T ? 330 : 380, dx = T ? 100 : 116;
      [[dx, 24, 0.84, 9], [-dx, 24, 0.84, -9], [0, 0, 1, 0]].forEach(function (p, i) { var y = (1 - pop((u - 0.15 - i * 0.12) / 0.6)) * (T ? F.H - by : 460); back(c, S, bx + p[0], by + p[1] + y, bh * p[2], p[3]); });
      c.fillStyle = CYAN; c.globalAlpha = ease(u / 0.4); c.font = '700 26px ' + S.COND; S.spaced(c, 'MONTH ONE', T ? mid : 58, T ? M + 2 : 158, 7);
      ['MOTION', 'WRAPPED'].forEach(function (t, i) { var x = ease((u - 0.1 - i * 0.12) / 0.5); c.globalAlpha = x; c.fillStyle = PINK; glow(c, 'rgba(255,57,119,0.5)', 40); c.font = '400 ' + (T ? 172 : 150) + 'px ' + S.HEAD; c.fillText(t, (T ? mid : 50) - (1 - x) * 160, T ? M + 180 + i * 188 : 318 + i * 160); });
      c.shadowBlur = 0; c.globalAlpha = ease((u - 0.5) / 0.4); c.fillStyle = '#FFFFFF'; c.font = '500 28px ' + S.BODY; c.fillText((k.address ? d.wallet + ' · ' : '') + DATES, T ? mid : 58, T ? M + 430 : 546);
    } else if (s.kind === 'stat') {
      var t = s.tile, pic = t[0] === 'Most drafted' && k.fav, x0 = ease(u / 0.35), x1 = ease((u - 0.45) / 0.4), in0 = (1 - x0) * 60;
      if (pic) playing(c, S, k.fav, k.favImg, T ? mid : 940, (T ? M - 190 : 350) + (1 - pop((u - 0.1) / 0.55)) * (T ? F.H * 0.7 : 500), 440, 4);
      sized(c, k, t[1], T && pic ? 150 : 290, T ? 600 : pic ? 660 : 1080);
      var font = c.font, size = +/([\d.]+)px/.exec(font)[1], base = T ? (pic ? M + 110 + size * 0.88 : M + size * 0.4) : 474 - (290 - size) * 0.35; // a long name is smaller: its lines stay together
      c.globalAlpha = x0; c.fillStyle = PINK; glow(c, 'rgba(255,57,119,0.5)', 44); c.fillText(counted(t[1], s.from, (u - 0.1) / 0.8), T ? mid : 54, base); c.shadowBlur = 0;
      c.fillStyle = CYAN; c.font = '700 38px ' + S.COND; S.spaced(c, t[0].toUpperCase(), (T ? mid : 62) - in0, base - size * 0.88 - 22, 5);
      c.globalAlpha = x1; c.fillStyle = '#FFFFFF'; c.font = '600 46px ' + S.COND; c.fillText(t[2], T ? mid : 62, base + 86 + (1 - x1) * 24);
    } else if (s.kind === 'cards') {
      // where each card is: x, y, height, its name's line, the name's size and width
      var n = k.best.length, spots = T ? (n > 2 ? [[mid, M - 125, 440, M + 143, 38, 600], [180, M + 308, 250, M + 464, 24, 290], [495, M + 308, 250, M + 464, 24, 290]] : n > 1 ? [[mid, M - 145, 410, M + 106, 38, 600], [mid, M + 285, 280, M + 460, 28, 560]] : [[mid, M - 10, 560, M + 326, 42, 600]])
        : (n > 2 ? [[600, 336, 420, 604, 36, 420], [262, 336, 330, 548, 25, 310], [938, 336, 330, 548, 25, 310]] : n > 1 ? [[410, 336, 410, 604, 36, 420], [800, 336, 350, 548, 25, 310]] : [[600, 336, 420, 604, 36, 420]]);
      c.fillStyle = CYAN; c.textAlign = 'center'; c.globalAlpha = ease(u / 0.35); c.font = '700 ' + (T ? 36 : 30) + 'px ' + S.COND; S.spaced(c, bestOf(d), mid, T ? spots[0][1] - spots[0][2] / 2 - 46 : 92, 6);
      for (var i = n - 1; i >= 0; i--) {
        var p = k.best[i], q = spots[i], j = n - 1 - i, x = (u - 0.45 - j * FLIP) / 0.55, up = (1 - pop((u - j * 0.1) / 0.5)) * (T ? F.H * 0.8 : 520);
        c.globalAlpha = 1; turn(c, k, i, q[0], q[1] + up, q[2] * (1 + 0.05 * Math.sin(Math.PI * clamp(x))), x);
        c.globalAlpha = ease((x - 0.6) / 0.5); c.textAlign = 'center'; c.fillStyle = COL[p.rarity - 1];
        var name = (p.name + ' · ' + RAR[p.rarity - 1]).toUpperCase(); sized(c, k, name, q[4], q[5]); c.fillText(name, q[0], q[3]);
      }
    } else if (s.kind === 'title') {
      var ti = d.title[0].toUpperCase(), z = pop((u - 0.35) / 0.5), show = clamp((u - 0.35) / 0.18);
      sized(c, k, ti, 210, T ? 610 : 1060);
      var big = c.font, ts = T ? +/([\d.]+)px/.exec(big)[1] : 210, my = T ? M : 372;
      c.textAlign = 'center'; c.fillStyle = CYAN; c.globalAlpha = ease(u / 0.35); c.font = '700 34px ' + S.COND; S.spaced(c, 'TITLE UNLOCKED', mid, my - ts * 0.52 - 57, 8);
      c.save(); c.translate(mid, my); c.scale(1.5 - 0.5 * z, 1.5 - 0.5 * z); c.globalAlpha = show; c.font = big;
      c.fillStyle = PINK; glow(c, 'rgba(255,57,119,0.6)', 60); c.fillText(ti, 0, ts * 0.36); c.restore(); c.shadowBlur = 0;
      c.fillStyle = '#FFFFFF'; c.globalAlpha = ease((u - 0.8) / 0.4); S.fit(c, d.title[1], '500', 38, S.BODY, T ? 610 : 1060); c.fillText(d.title[1], mid, my + ts * 0.36 + 88);
    }
    c.restore(); c.globalAlpha = 1; c.textBaseline = 'alphabetic';
    if (s.kind !== 'intro') { c.textAlign = 'left'; c.fillStyle = 'rgba(255,255,255,0.85)'; c.font = '400 20px ' + S.HEAD; c.fillText('MOTION WRAPPED', F.side + 2, F.H - 30); c.textAlign = 'right'; c.fillStyle = MUTED; c.font = '700 18px ' + S.COND; S.spaced(c, LINK.toUpperCase(), F.W - F.side, F.H - 30, 2); }
    c.textAlign = 'left';
  }
  function story(d, opts) {
    return ready(d, opts).then(function (k) {
      var list = slides(k), at = 0, FILM = frameOf(MS.shareCard.W, MS.shareCard.H);
      list.forEach(function (s, i) { s.rate = [1.83, 1.28][i] || 1; s.sec /= s.rate; s.at = at; at += s.sec; }); // the first two go faster: a slow start feels stuck
      function paint(cv, t, frame) {
        var c = cv.getContext('2d'), i = 0, F = frame || FILM, W = F.W, H = F.H;
        while (i + 1 < list.length && list[i + 1].at <= t) i++;
        var s = list[i], u = t - s.at;
        c.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0); c.globalAlpha = 1; c.shadowBlur = 0;
        if (i && u < WIPE) { // the pink and cyan stripes sweep across and leave the next slide behind them
          var lean = 0.45 * H, x = -180 + (W + lean + 360) * (u / WIPE);
          slide(c, k, list[i - 1], list[i - 1].sec * list[i - 1].rate, F);
          c.save(); c.beginPath(); c.moveTo(-10, -10); c.lineTo(x, -10); c.lineTo(x - lean, H + 10); c.lineTo(-10, H + 10); c.closePath(); c.clip();
          slide(c, k, s, (u - 0.2) * s.rate, F); c.restore();
          c.save(); c.transform(1, 0, -0.45, 1, 0, 0); c.fillStyle = PINK; c.fillRect(x - 30, 0, 150, H); c.fillStyle = CYAN; c.fillRect(x + 142, 0, 34, H); c.restore();
        } else slide(c, k, s, (i ? u - 0.2 : u) * s.rate, F);
        // how far the story is, a bar a slide; the finished card is left clean
        c.globalAlpha = s.kind === 'card' ? 1 - clamp(u / WIPE) : 1;
        if (c.globalAlpha > 0) {
          var m = list.length - 1, gap = 8, x0 = F.side, bw = (W - 2 * x0 - gap * (m - 1)) / m;
          for (var b = 0; b < m; b++) { c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(x0 + b * (bw + gap), 24, bw, 5); c.fillStyle = '#FFFFFF'; c.fillRect(x0 + b * (bw + gap), 24, bw * clamp((t - list[b].at) / list[b].sec), 5); }
        }
        c.globalAlpha = 1;
      }
      // a chime a slide, a click for each number on the way up, the long one for the title
      var CH = [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]], cues = [];
      list.forEach(function (s, i) {
        var a = s.at + (i ? 0.3 : 0.15), ch = CH[i % 4], n = k.best.length;
        if (s.kind === 'cards') for (var j = 0; j < n; j++) cues.push({ t: s.at + 0.2 + (0.7 + j * FLIP) / s.rate, big: true, type: 'pack', chord: CH[(i + j) % 4] });
        else if (s.kind === 'title') cues.push({ t: s.at + 0.6, big: true, type: 'prize', chord: CH[2] });
        else if (s.kind !== 'card') cues.push({ t: a, big: true, type: 'pack', chord: ch });
        if (s.kind === 'stat' && /^#?\d/.test(s.tile[1])) for (var q = 1; q < 6; q++) cues.push({ t: a + q * 0.1 / s.rate, big: false });
      });
      return { length: at, starts: list.map(function (s) { return s.at; }), end: list[list.length - 1].at + WIPE + 0.9, draw: paint, cues: cues };
    });
  }

  function promo(cards) {
    var S = MS.shareCard.tools;
    return Promise.all([S.fonts(), Promise.all(cards.map(function (p) { return image(cardUrl(p.id, p.rarity)); }))]).then(function (got) {
      var cv = canvas(), c = cv.getContext('2d');
      S.background(c);
      c.textBaseline = 'alphabetic'; c.textAlign = 'left';
      c.fillStyle = CYAN; c.font = '700 24px ' + S.COND; S.spaced(c, 'ONE MONTH OF MOTION', 56, 150, 6);
      c.fillStyle = PINK; glow(c, 'rgba(255,57,119,0.5)', 40); c.font = '400 138px ' + S.HEAD;
      c.fillText('MOTION', 50, 298); c.fillText('WRAPPED', 50, 446); c.shadowBlur = 0;
      c.fillStyle = '#FFFFFF'; c.font = '500 28px ' + S.BODY;
      c.fillText('Your packs, pulls, lineups and best finish', 56, 508); c.fillText('from the first month, on one card.', 56, 546);
      fan(c, S, cards, got[1], 915, 330, 430);
      foot(c, S);
      return cv;
    });
  }
  MS.wrapped = { draw: draw, story: story, frameOf: frameOf, promo: promo, tiles: tiles };

  /* ---------- the page ---------- */
  var form = document.getElementById('wr-form');
  if (!form) return;
  var $ = function (id) { return document.getElementById(id); }, LS = 'motionScout.onchainWallet.v1'; // the same wallet the Onchain tab remembers
  var data = null, run = 0, cv = null, show = 0, film = null, making = 0; // show and making: the newest; older ones stop by themselves
  var CALM = window.matchMedia('(prefers-reduced-motion: reduce)').matches, POST = 'My first month on Motion, wrapped 🎁\n\nGet yours: https://' + LINK;
  function status(s, bad) { $('wr-status').textContent = s || ''; $('wr-status').className = 'wallet-status ' + (bad ? 'err-text' : 'muted'); }
  function say(s) { $('wr-say').textContent = s; }
  function opts() { return { address: $('wr-addr').checked }; }
  function phase(p) { // 'card', or 'film' once there's a video
    $('wr-out').setAttribute('data-phase', p);
    $('wr-copy').hidden = p === 'film'; $('wr-video').querySelector('span').textContent = p === 'film' ? 'Back to the picture' : 'Make a video';
  }
  function dropFilm() { making++; if (film) { var v = $('wr-pic').querySelector('video'); if (v) { v.pause(); v.removeAttribute('src'); v.load(); } URL.revokeObjectURL(film.url); film = null; } $('wr-video').disabled = false; }

  function finished() { // the finished card, with the buttons under it
    var me = ++show;
    dropFilm(); say('');
    return draw(data, opts()).then(function (c) {
      if (me !== show) return;
      cv = c; c.setAttribute('role', 'img');
      c.setAttribute('aria-label', 'Motion Wrapped: ' + data.title[0] + '. ' + tiles(data).map(function (t) { return t.join(' '); }).join('; ') + (data.best.length ? '. ' + bestOf(data) + ': ' + data.best[0].name + ', ' + RAR[data.best[0].rarity - 1] : ''));
      $('wr-pic').replaceChildren(c); phase('card');
    });
  }
  // The month, one number at a time, on the whole screen; a tap goes to the next one. The card waits on the page underneath.
  var full = $('wr-full'), close = null;
  function play() {
    if (close) close();
    return finished().then(function () { return CALM ? null : story(data, opts()); }).then(function (st) {
      if (!st) return;
      if (close) close();
      var c = full.querySelector('canvas'), F = null, t0 = null, last = null, now = 0, on = true, sharp = 1, slow = 0, back = document.activeElement;
      function fit() { // sharp, but at most 1920 on the long side (a phone 1600): more only makes it slower
        var w = full.clientWidth, h = full.clientHeight, z = Math.min(window.devicePixelRatio || 1, (w < h ? 1600 : 1920) / Math.max(w, h)) * sharp;
        c.width = Math.round(w * z); c.height = Math.round(h * z); F = frameOf(w, h);
      }
      function next() { var to = st.starts.filter(function (x) { return x > now + 0.05; })[0]; if (to == null) close(); else if (t0 != null) t0 -= (to - now) * 1000; }
      function key(e) { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') next(); else if (e.key === 'Tab') e.preventDefault(); } // Tab: the only button here already has the focus
      close = function () {
        on = false; close = null; full.hidden = true; c.width = c.height = 0;
        window.removeEventListener('resize', fit); document.removeEventListener('keydown', key); c.onclick = null;
        document.documentElement.style.overflow = '';
        $('wr-out').scrollIntoView({ behavior: 'instant', block: 'start' });
        if (back && back.focus) back.focus({ preventScroll: true });
      };
      document.documentElement.style.overflow = 'hidden'; full.hidden = false; fit();
      window.addEventListener('resize', fit); document.addEventListener('keydown', key); c.onclick = next; $('wr-skip').focus({ preventScroll: true });
      (function step(ts) {
        if (!on) return;
        if (ts != null) {
          if (t0 == null) t0 = ts; else if (ts - last > 500) t0 += ts - last; // the tab was hidden: go on from where it was
          else if ((slow = slow * 0.95 + (ts - last) * 0.05) > 34 && sharp > 0.5) { sharp *= 0.75; slow = 0; fit(); } // under 30 frames a second: fewer pixels
          last = ts; now = (ts - t0) / 1000;
        }
        if (now >= st.end) { close(); return; }
        st.draw(c, now, F);
        requestAnimationFrame(step);
      })();
    });
  }
  function ask(addr) {
    addr = String(addr || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) { status('That doesn’t look like a wallet address: it starts with 0x and has 42 characters.', true); return; }
    var me = ++run; $('wr-go').disabled = true; status('Wrapping up your month…');
    (MS.apiFetch || fetch)('/api/wrapped?wallet=' + addr.toLowerCase(), { cache: 'no-store' }).then(function (r) {
      if (r.status === 404) throw new Error('No Motion packs, trades or lineups for this wallet in the first month. Copy the address from your Motion profile and check it’s the right one.');
      if (!r.ok) throw new Error('The numbers are still being counted. Try again in a minute.');
      return r.json();
    }, function () { throw new Error('Couldn’t reach the server. Try again in a minute.'); }).then(function (j) {
      if (me !== run) return;
      data = j; try { localStorage.setItem(LS, addr); } catch (e) { /* fine */ }
      return play().then(function () {
        $('wr-out').hidden = false; status(j.final ? '' : 'Counted so far. The month closes on Dec 30 at 11:00 AM ET, so these numbers can still change.');
        if (!close) $('wr-out').scrollIntoView({ behavior: 'instant', block: 'start' });
      });
    }).catch(function (e) { if (me === run) status(e.message, true); }).then(function () { if (me === run) $('wr-go').disabled = false; });
  }

  /* ---------- the video: the same story as an MP4 ---------- */
  function loadRecorder() {
    if (MS.pnlVideo) return Promise.resolve();
    return new Promise(function (ok, no) {
      var me = document.querySelector('script[src*="js/wrapped.js"]'), s = document.createElement('script');
      s.src = me.getAttribute('src').replace('wrapped.js', 'pnl-video.js');
      s.onload = ok; s.onerror = function () { s.remove(); no(new Error('check your connection and try again')); };
      document.head.appendChild(s);
    });
  }
  function makeFilm() {
    var me = ++making, FPS = 30, alive = function () { return me === making; };
    $('wr-video').disabled = true; say('Putting your video together…');
    loadRecorder().then(function () { return story(data, opts()); }).then(function (st) {
      if (!alive()) return null;
      return MS.pnlVideo.film({ frames: Math.round(st.length * FPS), fps: FPS, cues: st.cues, draw: function (c, n) { st.draw(c, n / FPS); } },
        { alive: alive, progress: function (p) { if (alive()) say('Putting your video together… ' + Math.min(99, Math.round(p * 100)) + '%'); } });
    }).then(function (b) {
      if (!b || !alive()) return;
      var v = document.createElement('video');
      film = { blob: b, url: URL.createObjectURL(b) };
      v.src = film.url; v.controls = true; v.playsInline = true; v.loop = true; v.setAttribute('aria-label', 'Your Motion Wrapped video');
      $('wr-pic').replaceChildren(v); phase('film'); $('wr-video').disabled = false;
      say(b.silent ? 'Your video is ready. This browser couldn’t add the sound.' : 'Your video is ready.');
      var p = v.play(); if (p && p.catch) p.catch(function () { /* the player's own button starts it */ });
    }).catch(function (e) { if (alive()) { $('wr-video').disabled = false; say('Couldn’t make the video: ' + (e.message || e) + '.'); } });
  }

  function blob() { return film ? Promise.resolve(film.blob) : new Promise(function (ok, no) { cv.toBlob(function (b) { if (b) ok(b); else no(new Error('no picture')); }, 'image/png'); }); }
  function fileName() { return film ? 'motion-wrapped.mp4' : 'motion-wrapped.png'; }
  function save() { var name = fileName(); return blob().then(function (b) { var a = document.createElement('a'), u = URL.createObjectURL(b); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 60000); }); }
  function copy() { // the promise goes in unresolved: Safari only allows the copy inside the click itself
    if (!navigator.clipboard || !window.ClipboardItem) return Promise.reject(new Error('no clipboard'));
    return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob() })]);
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); ask($('wr-in').value); });
  $('wr-addr').addEventListener('change', finished);
  $('wr-skip').addEventListener('click', function () { if (close) close(); }); $('wr-again').addEventListener('click', play);
  $('wr-video').hidden = !(typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function');
  $('wr-video').addEventListener('click', function () { if (film) finished(); else makeFilm(); });
  $('wr-save').addEventListener('click', function () { save().then(function () { say('Saved.'); }, function () { say('Couldn’t save it. Hold or right-click the picture instead.'); }); });
  $('wr-copy').addEventListener('click', function () { copy().then(function () { say('Copied. Paste it into your post.'); }, function () { say('This browser can’t copy pictures. Use Download instead.'); }); });
  $('wr-x').addEventListener('click', function () { // X can't take a file from a link: the picture is copied and the video saved first (phones also get the Share button)
    if (film) save().then(function () { say('Your video is saved: add it to the post.'); });
    else copy().then(function () { say('Your card is copied: paste it into the post.'); }, function () { say('Download the card and add it to the post.'); });
    window.open('https://x.com/intent/post?text=' + encodeURIComponent(POST), '_blank', 'noopener');
  });
  // phones: the share sheet takes the picture or the video itself
  try { $('wr-share').hidden = !(navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })); } catch (e) { /* no share sheet */ }
  $('wr-share').addEventListener('click', function () {
    blob().then(function (b) { return navigator.share({ files: [new File([b], fileName(), { type: b.type })], text: POST }); }).catch(function (e) { if (e.name !== 'AbortError') say('Couldn’t open sharing. Use Download instead.'); });
  });
  try { var last = localStorage.getItem(LS); if (last && !$('wr-in').value) $('wr-in').value = last; } catch (e) { /* fine */ }
})();
