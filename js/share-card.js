/* Share card: a deck drawn as a 1200×675 PNG (X's 16:9 image size) with the site's link on it.
 *   MotionScout.shareCard.draw(deck) → Promise<HTMLCanvasElement>
 *   deck: { title, sub, picks: [{ name, handle, avatar, position, stars, predicted, rarity, boost }], totals: [[label, value], ...] }
 * Profile pictures come from Motion's leaderboard, which allows cross-origin use; initials are drawn if one fails. */
(function () {
  'use strict';
  var MS = (window.MotionScout = window.MotionScout || {});
  var W = 1200, H = 675;
  var RARITY = { common: '#93A6C4', rare: '#7AB8FF', epic: '#C9A3FF', legendary: '#FFC857' };
  var HEAD = 'Anton, Impact, sans-serif', COND = '"Barlow Condensed", "Arial Narrow", sans-serif', BODY = 'Barlow, system-ui, sans-serif';

  function loadImg(src) {
    return new Promise(function (resolve) {
      if (!src) { resolve(null); return; }
      var img = new Image();
      img.crossOrigin = 'anonymous';
      var t = setTimeout(function () { resolve(null); }, 6000);
      img.onload = function () { clearTimeout(t); resolve(img); };
      img.onerror = function () { clearTimeout(t); resolve(null); };
      // a separate URL from the page's <img>, so a copy cached without CORS headers isn't reused
      img.src = src + (src.indexOf('?') < 0 ? '?' : '&') + 'card=1';
    });
  }
  function spaced(ctx, s, x, y, spacing) {
    if ('letterSpacing' in ctx) { ctx.letterSpacing = spacing + 'px'; }
    ctx.fillText(s, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  // Shrinks the font until the text fits the width.
  function fit(ctx, s, weight, size, family, maxW) {
    do { ctx.font = weight + ' ' + size + 'px ' + family; size -= 1; } while (ctx.measureText(s).width > maxW && size > 10);
  }
  function round(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function background(ctx) {
    ctx.fillStyle = '#020a18'; ctx.fillRect(0, 0, W, H);
    var g = ctx.createRadialGradient(W * 0.85, -H * 0.15, 0, W * 0.85, -H * 0.15, W * 0.7);
    g.addColorStop(0, 'rgba(255,57,119,0.34)'); g.addColorStop(1, 'rgba(255,57,119,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var g2 = ctx.createRadialGradient(W * 0.1, H * 1.2, 0, W * 0.1, H * 1.2, W * 0.6);
    g2.addColorStop(0, 'rgba(122,253,253,0.18)'); g2.addColorStop(1, 'rgba(122,253,253,0)');
    ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
    // the site's slanted pink and cyan stripes
    ctx.save(); ctx.globalAlpha = 0.9;
    ctx.translate(W - 250, 0); ctx.transform(1, 0, -0.45, 1, 0, 0);
    ctx.fillStyle = '#FF3977'; ctx.fillRect(0, 0, 26, 92);
    ctx.fillStyle = '#7AFDFD'; ctx.fillRect(42, 0, 8, 92);
    ctx.restore();
  }

  function card(ctx, p, img, x, y, w, h) {
    var col = RARITY[p.rarity] || '#7AFDFD';
    ctx.save();
    round(ctx, x, y, w, h, 18);
    var bg = ctx.createLinearGradient(x, y, x, y + h);
    bg.addColorStop(0, '#0B2147'); bg.addColorStop(1, '#061631');
    ctx.fillStyle = bg; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(122,253,253,0.22)'; ctx.stroke();
    ctx.clip();
    ctx.fillStyle = col; ctx.fillRect(x, y, w, 6);
    ctx.restore();

    // rank badge
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#FF3977'; ctx.font = '400 30px ' + HEAD;
    ctx.fillText('#' + p.position, x + 16, y + 46);

    // avatar
    var cx = x + w / 2, cy = y + 128, r = 62;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath();
    ctx.fillStyle = '#0B2147'; ctx.fill();
    ctx.clip();
    if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
    else {
      var ini = String(p.name || p.handle || '?').split(/\s+/).map(function (s) { return s.charAt(0); }).join('').slice(0, 2).toUpperCase();
      ctx.fillStyle = '#93A6C4'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '400 46px ' + HEAD;
      ctx.fillText(ini, cx, cy + 2);
    }
    ctx.restore();
    ctx.beginPath(); ctx.arc(cx, cy, r + 3, 0, Math.PI * 2); ctx.lineWidth = 3; ctx.strokeStyle = col; ctx.stroke();

    // name and handle
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#FFFFFF';
    fit(ctx, String(p.name).toUpperCase(), '400', 30, HEAD, w - 24);
    ctx.fillText(String(p.name).toUpperCase(), cx, y + 238);
    ctx.fillStyle = '#93A6C4';
    fit(ctx, '@' + p.handle, '600', 19, COND, w - 24);
    ctx.fillText('@' + p.handle, cx, y + 264);

    // stars and card
    ctx.fillStyle = '#FFFFFF'; ctx.font = '400 44px ' + HEAD;
    ctx.fillText((p.predicted ? '≈' : '') + p.stars + '★', cx, y + h - 42);
    ctx.fillStyle = col; ctx.font = '700 17px ' + COND;
    spaced(ctx, p.rarity ? (p.rarity.toUpperCase() + ' · ' + p.boost + '×') : 'STARS', cx, y + h - 16, 2);
  }

  function loadFonts() {
    return document.fonts && document.fonts.load
      ? Promise.all([document.fonts.load('400 40px Anton'), document.fonts.load('700 20px "Barlow Condensed"'), document.fonts.load('600 20px "Barlow Condensed"'), document.fonts.load('400 20px Barlow'), document.fonts.load('500 20px Barlow')]).catch(function () {})
      : Promise.resolve();
  }
  function footer(ctx, note) {
    ctx.textAlign = 'left'; ctx.fillStyle = '#93A6C4'; ctx.font = '500 19px ' + BODY;
    ctx.fillText('Built with', 56, H - 34);
    var bw = ctx.measureText('Built with ').width;
    ctx.fillStyle = '#FFFFFF'; ctx.font = '400 22px ' + HEAD; ctx.fillText('MOTION SCOUT', 56 + bw, H - 34);
    var mw = ctx.measureText('MOTION SCOUT').width;
    ctx.fillStyle = '#7AFDFD'; ctx.font = '700 19px ' + COND; spaced(ctx, '  MOTION-SCOUT.VERCEL.APP', 56 + bw + mw, H - 35, 3);
    ctx.textAlign = 'right'; ctx.fillStyle = '#FF3977'; ctx.font = '700 20px ' + COND; spaced(ctx, '#MOGATHON', W - 56, H - 35, 3);
    if (note) { ctx.fillStyle = 'rgba(147,166,196,0.75)'; ctx.font = '400 15px ' + BODY; ctx.fillText(note, W - 56, H - 12); }
  }

  function draw(deck) {
    return Promise.all([loadFonts(), Promise.all(deck.picks.map(function (p) { return loadImg(p.avatar); }))]).then(function (res) {
      var imgs = res[1], cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      var ctx = cv.getContext('2d');
      background(ctx);

      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#7AFDFD'; ctx.font = '700 20px ' + COND;
      spaced(ctx, 'MOTION · ' + (deck.kicker || 'MOGATHON').toUpperCase(), 56, 66, 5);
      ctx.fillStyle = '#FF3977'; ctx.shadowColor = 'rgba(255,57,119,0.5)'; ctx.shadowBlur = 30;
      var totals = (deck.totals || []).slice(0, 3), step = totals.length > 2 ? 175 : 210; // 3 with a budget: value, stars, cost
      fit(ctx, deck.title.toUpperCase(), '400', 68, HEAD, totals.length > 2 ? 540 : 640);
      ctx.fillText(deck.title.toUpperCase(), 54, 138);
      ctx.shadowBlur = 0;
      if (deck.sub) { ctx.fillStyle = '#93A6C4'; ctx.font = '500 22px ' + BODY; ctx.fillText(deck.sub, 56, 174); }

      // totals, right-aligned under the stripes
      ctx.textAlign = 'right';
      totals.forEach(function (t, i) {
        var tx = W - 56 - i * step;
        ctx.fillStyle = '#93A6C4'; ctx.font = '700 17px ' + COND; spaced(ctx, t[0].toUpperCase(), tx, 128, 2);
        ctx.fillStyle = '#FFFFFF'; fit(ctx, String(t[1]), '400', 44, HEAD, step - 25); ctx.fillText(t[1], tx, 176);
      });

      var n = deck.picks.length, gap = 18, cw = Math.min(204, (W - 112 - gap * (n - 1)) / n), ch = 372;
      var x0 = (W - (cw * n + gap * (n - 1))) / 2, y0 = 212;
      deck.picks.forEach(function (p, i) { card(ctx, p, imgs[i], x0 + i * (cw + gap), y0, cw, ch); });

      footer(ctx);
      if (deck.note) { ctx.fillStyle = 'rgba(147,166,196,0.75)'; ctx.font = '400 15px ' + BODY; ctx.fillText(deck.note, W - 56, y0 + ch + 30); }
      return cv;
    });
  }

  // tools: js/pnl-card.js draws with the same background, fonts and footer
  MS.shareCard = { draw: draw, W: W, H: H, tools: { HEAD: HEAD, COND: COND, BODY: BODY, fonts: loadFonts, background: background, footer: footer, fit: fit, spaced: spaced, round: round } };
})();
