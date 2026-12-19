/* Packs on the Insights tab: Starter Packs opened since launch, day by day, and the cards that came out of them, next to
 * the drop rates in Motion's docs (data: /api/packs, read from the Fluent blockchain by api/packs.js).
 */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var URL = /\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/packs' : 'https://motion-scout.vercel.app/api/packs';
  var CARD_URL = URL.replace(/packs$/, 'card'); // a card's official picture (api/card.js), for creators js/card-images.js doesn't have
  // A card's picture without a function call: its address on Motion's CDN (js/card-images.js, loaded once the page is idle)
  // through Vercel's image optimizer; elsewhere (local dev) the picture itself.
  function cardSrc(id, rarity) {
    var set = MS.CARD_IMAGES && MS.CARD_IMAGES[String(id).toLowerCase()], at = (rarity - 1) * 128;
    if (!set || set.length < at + 128) return cardFallback(id, rarity);
    var png = 'https://cdn.motion.game/cards/0x' + set.slice(at, at + 64) + '/' + set.slice(at + 64, at + 128) + '.png';
    return /\.vercel\.app$/.test(host) ? '/_vercel/image?url=' + encodeURIComponent(png) + '&w=384&q=80' : png;
  }
  function cardFallback(id, rarity) { return CARD_URL + '?id=' + encodeURIComponent(id) + '&r=' + rarity + '&w=384'; }
  // the picture didn't load: ask /api/card once (it reads the address afresh), then show the plain card
  function cardImgFailed(img) {
    var card = img.parentNode.parentNode, next = img.getAttribute('data-next'), pts = card.querySelector('.pk-card-pts i');
    img.removeAttribute('data-next');
    if (next && img.getAttribute('src') !== next) { img.src = next; if (pts) pts.style.backgroundImage = "url('" + next + "')"; return; }
    card.classList.add('pk-card-noart'); img.remove();
  }
  (function () {
    if (MS.CARD_IMAGES) return;
    var me = document.querySelector('script[src*="js/packs.js"]'), asked = false;
    function load() { if (asked) return; asked = true; var s = document.createElement('script'); s.src = me ? me.getAttribute('src').replace('packs.js', 'card-images.js') : 'js/card-images.js'; document.head.appendChild(s); }
    function idle() { if (window.requestIdleCallback) window.requestIdleCallback(load, { timeout: 3000 }); else setTimeout(load, 800); }
    if (document.readyState === 'complete') idle(); else window.addEventListener('load', idle);
  })();
  var REFRESH = 180e3; // the server's answer is cached for a minute; new packs pop up at most about that late
  var LS_SEEN = 'motionScout.packs.seen.v1', LS_SEEN2 = 'motionScout.packs.seen.v2', LS_OFF = 'motionScout.packs.popup.off.v1';
  var FRESH = 30 * 60e3; // on a return visit, only packs opened in the last 30 minutes pop up
  var RAR = ['common', 'rare', 'epic', 'legendary'];
  var RAR_COLOR = { common: '#93A6C4', rare: '#7AB8FF', epic: '#C9A3FF', legendary: '#FFC857' };
  // docs.motion.game, "Acquiring cards" → Drop Rates & Percent Chance
  var DOCS_URL = 'https://docs.motion.game/docs/get-cards/packs-and-opening-cards';
  var DOCS_RARITY = [75, 20, 4.5, 0.5];
  var DOCS_STARS = [16.25, 15, 13.75, 12.5, 12.5, 11.25, 10, 8.75]; // 1★ … 8★, approximate, for the first card of a pack
  var CARDS_PER_PACK = 7;
  var TOP = 10;
  var FEED = 8; // "Latest packs" rows on the page; "See all packs" opens every one since launch in its own window
  var POP_LIST = 12; // the popup looks at this many of the latest opens

  var data = null, error = null, loading = false, loadedAt = 0, timer = null, legAll = false, feedOpen = {}; // feedOpen: pack opens whose cards are shown, by id
  var scrollTo = location.hash === '#packs'; // old #packs links (the stats had their own tab for a day) land on Insights here
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n(v) { return Math.round(v || 0).toLocaleString('en-US'); }
  function usd(v) { return '$' + n(v); }
  function pct(a, b) { return b > 0 ? a / b * 100 : 0; }
  function fPct(p) { return p === 0 ? '0%' : p < 10 ? p.toFixed(2).replace(/0$/, '') + '%' : p.toFixed(1) + '%'; }
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function plural(k, one, many) { return k === 1 ? one : (many || one + 's'); }
  function dayLabel(date) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function shortDay(date) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function when(iso) { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' your time'; }

  /* ---------- data ---------- */
  var staleTries = 0, lastMark = null; // lastMark: the pack mark of the answer shown (see poll)
  function load(force, mark) {
    if (loading || (!force && data && Date.now() - loadedAt < REFRESH - 5000)) return;
    loading = true;
    var stale = false;
    var markOk = false;
    (window.MotionScout.apiFetch || fetch)(mark ? URL + '?m=' + encodeURIComponent(mark) : URL, { cache: 'no-store' }).then(function (r) {
      markOk = !!mark && !r.redirected; // a mark that's already passed sends us to the regular copy, which may be older
      stale = r.headers.get('x-vercel-cache') === 'STALE'; // the CDN gave its old copy and is making a new one
      return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; });
    }).then(function (j) {
      if (!j || !j.total || !Array.isArray(j.days) || !Array.isArray(j.creators)) throw new Error('unexpected answer');
      if (!data || !(j.block < data.block)) data = j; // never step back to an older count
      error = null; loadedAt = Date.now();
      if (markOk && !(/^\d+-/.test(mark) && j.block < parseInt(mark, 10))) lastMark = mark; // only once the answer has the event
    }).catch(function (e) { error = e.message || String(e); }).then(function () {
      loading = false; render(); if (data) popupCheck();
      staleTries = stale ? staleTries + 1 : 0;
      if (stale && staleTries <= 3) setTimeout(function () { load(true, mark); }, 5000); // fetch the new copy instead of waiting for the next refresh
      if (scrollTo && data && document.body.getAttribute('data-tab') === 'insights') { scrollTo = false; $('packs').scrollIntoView(); }
    });
  }

  // every UTC day from launch to now, with zeros for days without packs
  function allDays() {
    var by = {}, out = [];
    data.days.forEach(function (d) { by[d.date] = d; });
    var start = Date.parse(data.since.slice(0, 10) + 'T00:00:00Z'), end = Date.parse(data.asOf.slice(0, 10) + 'T00:00:00Z');
    for (var t = start; t <= end; t += 864e5) {
      var k = new Date(t).toISOString().slice(0, 10);
      out.push(by[k] || { date: k, packs: 0, paid: 0, promo: 0, usd: 0, free: 0, exchange: 0 });
    }
    if (out.length) { out[0].first = true; out[out.length - 1].today = true; }
    return out;
  }

  // Days in a row with more packs opened than the day before. Today counts once it has already passed yesterday
  // (it can only go up); until then the streak is the one that ended yesterday.
  function streak(days) {
    var i = days.length - 1, todayIn = i > 0 && days[i].packs > days[i - 1].packs;
    if (!todayIn) i--;
    var k = 0;
    while (i > 0 && days[i].packs > days[i - 1].packs) { k++; i--; }
    return { days: k, todayIn: todayIn };
  }

  // how far a count is from what the docs' rate predicts, in standard deviations (binomial)
  function zOf(obs, total, p) { var e = total * p, sd = Math.sqrt(total * p * (1 - p)); return sd > 0 ? (obs - e) / sd : 0; }
  function verdict(z, wide) {
    var lim = wide ? 3 : 2;
    if (z > lim) return '<span class="pk-v pk-v-up">More than the docs</span>';
    if (z < -lim) return '<span class="pk-v pk-v-down">Fewer than the docs</span>';
    return '<span class="pk-v">In line</span>';
  }

  /* ---------- drawing ---------- */
  function head(days, st) {
    var T = data.total, today = days[days.length - 1], yest = days.length > 1 ? days[days.length - 2] : null;
    // the title is about today and the tiles are totals, and both say so: "up 1 day" next to "443 opened" was confusing
    var title = n(today.packs) + ' ' + plural(today.packs, 'pack') + ' opened today', diff = yest ? today.packs - yest.packs : 0;
    var sub = !yest ? 'Launch day, so far.'
      : (diff > 0 ? 'Already ' + n(diff) + ' more than yesterday (' + n(yest.packs) + ')' : diff === 0 ? 'Same as yesterday' : 'Yesterday had ' + n(yest.packs)) + ', and today isn’t over: days run from 00:00 to 24:00 UTC.' +
        (st.days > 1 ? ' Packs have grown ' + st.days + ' days in a row' + (st.todayIn ? '' : ' up to yesterday') + '.' : '');
    var total = sum(data.rarity), off = 0;
    var rar = RAR.map(function (r, i) {
      if (Math.abs(zOf(data.rarity[i], total, DOCS_RARITY[i] / 100)) > 2) off++;
      return '<span style="color:' + RAR_COLOR[r] + '">' + r + '</span> ' + fPct(pct(data.rarity[i], total)) + ' <small>(docs ' + fPct(DOCS_RARITY[i]) + ')</small>';
    }).join(' · ');
    return '<div class="card-cut pk-sum">' +
      '<div class="pk-sum-top"><div><span class="wk-tag">Starter Packs</span>' +
        '<h3>' + esc(title) + '</h3>' +
        '<p class="muted">' + esc(sub) + '</p></div></div>' +
      chart(days) +
      '<h4 class="pk-sub">Total since launch, ' + esc(shortDay(data.since.slice(0, 10))) + '</h4>' +
      '<div class="pk-sum-nums">' +
        '<div><b>' + n(T.packs) + '</b><small>packs opened in total</small></div>' +
        '<div><b>' + usd(T.usd) + '</b><small>spent on ' + n(T.paidPacks) + ' paid packs</small></div>' +
        '<div><b>' + n(T.wallets) + '</b><small>players</small></div>' +
        '<div><b>' + n(data.legendary.length) + '</b><small>legendaries pulled</small></div>' +
      '</div>' +
      perPack(total) +
      '<p class="pk-rar-line"><b>' + (off ? 'Rarity differs from the docs' : 'Drops match Motion’s docs') + ':</b> ' + rar + '</p>' +
    '</div>';
  }

  // how many rares, epics and legendaries a pack holds on average (pulled so far, and by the docs' rates), as "1 pack in N" when under one
  function perPack(total) {
    var packs = total / CARDS_PER_PACK;
    if (!(packs > 0)) return '';
    var each = function (v) { return v >= 1 ? v.toFixed(2).replace(/0$/, '') : v.toFixed(2); };
    var often = function (v) { return v >= 1 ? 'more than one a pack' : v.toFixed(2) + ' a pack'; };
    var atLeast = function (i) { // packs with at least one card of rarity i: pulled (single packs, from the server) and by the docs' rate (cards roll on their own)
      var docs = 1 - Math.pow(1 - DOCS_RARITY[i] / 100, CARDS_PER_PACK), got = data.withRarity && data.singlePacks ? data.withRarity[i] / data.singlePacks : null;
      return (got == null ? '' : Math.round(got * 1000) / 10 + '% of packs had at least one · ') + 'docs: ' + Math.round(docs * 1000) / 10 + '%';
    };
    var plural = { rare: 'rares', epic: 'epics', legendary: 'legendaries' };
    return '<h4 class="pk-sub">Per pack, on average</h4><div class="pk-sum-nums pk-per">' + RAR.slice(1).map(function (r, k) {
      var i = k + 1, got = data.rarity[i] / packs, docs = CARDS_PER_PACK * DOCS_RARITY[i] / 100;
      return '<div><b style="color:' + RAR_COLOR[r] + '">' + each(got) + ' <span>' + plural[r] + '</span></b><small>' + often(got) + '. Docs: ' + each(docs) + '. ' + atLeast(i) + '.</small></div>';
    }).join('') + '</div><p class="muted pk-per-note">' + n(packs) + ' packs of ' + CARDS_PER_PACK + ' cards. An average, so one pack can hold two epics and the next none.</p>';
  }

  function kindsBlock() {
    var T = data.total;
    var kinds = [
      { label: '$100 packs', v: T.full, color: 'var(--cyan)', note: 'full price' },
      { label: 'Discounted', v: T.discount, color: '#7AB8FF', note: 'paid less than $100' },
      { label: 'Free promo', v: T.free, color: '#C9A3FF', note: 'claimed for free' },
      { label: 'Trade-ins', v: T.exchange, color: 'var(--warn)', note: '12 cards traded in for a pack' }
    ];
    var bars = kinds.map(function (k) {
      return '<div class="lk-rbar"><span class="lk-rname" style="color:' + k.color + '">' + esc(k.label) + '</span>' +
        '<span class="lk-track"><i style="width:' + pct(k.v, T.packs).toFixed(2) + '%;background:' + k.color + '"></i></span>' +
        '<span class="lk-rnum" title="' + esc(k.note) + '"><b>' + n(k.v) + '</b> ' + fPct(pct(k.v, T.packs)) + '</span></div>';
    }).join('');
    return '<div class="card-cut pk-block">' +
      '<div class="lk-bar"><div><h3>How packs were got</h3><p class="muted">' + n(T.packs) + ' packs, ' + n(T.cards) + ' cards (' + CARDS_PER_PACK + ' a pack), opened by ' + n(T.wallets) + ' players.</p></div></div>' +
      '<div class="lk-rbars">' + bars + '</div></div>';
  }

  function chart(days) {
    var max = Math.max.apply(null, days.map(function (d) { return d.packs; }).concat([1]));
    var cols = days.map(function (d, i) {
      var prev = i ? days[i - 1].packs : null, diff = prev == null ? null : d.packs - prev;
      var seg = function (v, cls, label) { return v ? '<i class="' + cls + '" style="height:' + (v / max * 100).toFixed(2) + '%" title="' + esc(label + ': ' + v) + '"></i>' : ''; };
      var promo = d.promo || 0;
      var tip = dayLabel(d.date) + ': ' + d.packs + ' packs (' + d.paid + ' paid, ' + usd(d.usd) + (promo ? ', ' + promo + ' of them discounted' : '') + '; ' + d.free + ' free; ' + d.exchange + ' trade-ins)';
      return '<div class="pk-col' + (d.today ? ' pk-today' : '') + '" title="' + esc(tip) + '">' +
        '<span class="sr-only">' + esc(tip + (diff == null ? '' : diff > 0 ? ', ' + diff + ' more than the day before' : diff < 0 ? ', ' + -diff + ' fewer than the day before' : ', the same as the day before')) + '</span>' +
        '<span class="pk-n" aria-hidden="true">' + n(d.packs) + '</span>' +
        (diff == null ? '<span class="pk-d" aria-hidden="true">&nbsp;</span>' : '<span aria-hidden="true" class="pk-d ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : '') + '">' + (diff > 0 ? '▲' : diff < 0 ? '▼' : '=') + (diff ? Math.abs(diff) : '') + '</span>') +
        '<span class="pk-bar" aria-hidden="true">' + seg(d.exchange, 'pk-ex', 'Trade-ins') + seg(d.free, 'pk-free', 'Free') + seg(promo, 'pk-promo', 'Discounted') + seg(d.paid - promo, 'pk-paid', 'Paid $100') + '</span>' +
        '<span class="pk-day" aria-hidden="true">' + esc(shortDay(d.date)) + (d.today ? '<small>so far</small>' : d.first ? '<small>from 16:00</small>' : '') + '</span>' +
      '</div>';
    }).join('');
    return '<div class="pk-perday">' +
      '<div class="lk-bar"><div><h4 class="pk-sub">Packs per day</h4><p class="muted">▲▼ is the change from the day before.</p></div>' +
        '<div class="pk-legend"><span><i class="pk-paid"></i>Paid $100</span><span><i class="pk-promo"></i>Discounted</span><span><i class="pk-free"></i>Free promo</span><span><i class="pk-ex"></i>Trade-ins</span></div></div>' +
      '<div class="pk-chart">' + cols + '</div></div>';
  }

  function oddsTable(title, intro, rows, total, wide) {
    var body = rows.map(function (r) {
      var share = pct(r.v, total), exp = total * r.p / 100, z = zOf(r.v, total, r.p / 100);
      return '<div class="pk-row" role="row">' +
        '<span class="pk-c pk-name" style="color:' + (r.color || 'var(--text)') + '">' + esc(r.label) + '</span>' +
        '<span class="pk-c" data-l="Pulled"><b>' + n(r.v) + '</b></span>' +
        '<span class="pk-c" data-l="Share">' + fPct(share) + '</span>' +
        '<span class="pk-c" data-l="Docs">' + fPct(r.p) + '</span>' +
        '<span class="pk-c" data-l="Expected">' + n(exp) + '</span>' +
        '<span class="pk-c pk-cmp" data-l="vs docs"><span class="pk-dual"><i class="pk-got" style="width:' + Math.min(100, share / rows.maxP * 100).toFixed(2) + '%"></i><i class="pk-want" style="left:' + Math.min(100, r.p / rows.maxP * 100).toFixed(2) + '%"></i></span>' + (wide === 'noVerdict' ? '' : verdict(z, wide)) + '</span>' +
      '</div>';
    }).join('');
    return '<div class="card-cut pk-block">' +
      '<div class="lk-bar"><div><h3>' + esc(title) + '</h3><p class="muted">' + intro + '</p></div></div>' +
      '<div class="pk-grid" role="table">' +
        '<div class="pk-row pk-th" role="row"><span class="pk-c"></span><span class="pk-c">Pulled</span><span class="pk-c">Share</span><span class="pk-c">Docs</span><span class="pk-c">Expected</span><span class="pk-c">vs docs</span></div>' +
        body + '</div></div>';
  }

  function rarityBlock() {
    var total = sum(data.rarity), rows = RAR.map(function (r, i) { return { label: r, v: data.rarity[i], p: DOCS_RARITY[i], color: RAR_COLOR[r] }; });
    rows.maxP = Math.max.apply(null, rows.map(function (r) { return Math.max(r.p, pct(r.v, total)); }));
    return oddsTable('Rarity vs the docs', 'Every card rolls its rarity on its own. The bar is the share pulled, the line is the docs’ rate. “In line” means the gap is within what luck alone often gives.', rows, total, false);
  }
  function starsBlock() {
    var total = sum(data.stars), rows = DOCS_STARS.map(function (p, i) { return { label: (i + 1) + '★', v: data.stars[i], p: p, color: 'var(--warn)' }; });
    rows.maxP = Math.max.apply(null, rows.map(function (r) { return Math.max(r.p, pct(r.v, total)); }));
    return oddsTable('Creator stars vs the docs', 'The docs give these rates as approximate, for the first card of a pack (a pack never repeats a creator). Cards are grouped by their creator’s stars today, which move with the leaderboard, and the later cards of a pack depend on the earlier ones, so this is a rough comparison, not a test of the odds.', rows, total, 'noVerdict');
  }

  function creatorsBlock() {
    var list = data.creators.filter(function (c) { return c.stars >= 1 && c.stars <= 8; }), pulledN = list.filter(function (c) { return c.n > 0; }).length;
    // a creator's expected share: their star group's docs rate, split evenly across the creators in that group
    var inTier = [0, 0, 0, 0, 0, 0, 0, 0];
    list.forEach(function (c) { inTier[c.stars - 1]++; });
    var cards = sum(data.stars);
    list.forEach(function (c) { c.exp = cards * DOCS_STARS[c.stars - 1] / 100 / inTier[c.stars - 1]; });
    var most = list.slice().sort(function (a, b) { return b.n - a.n || a.name.localeCompare(b.name); }).slice(0, TOP);
    var least = list.slice().sort(function (a, b) { return a.n - b.n || a.name.localeCompare(b.name); }).slice(0, TOP);
    var row = function (c) {
      var av = MS.pfp ? MS.pfp(c.id) : '';
      var mix = RAR.map(function (r, i) { return c.pulled[i] ? '<i style="color:' + RAR_COLOR[r] + '">' + r.charAt(0).toUpperCase() + ' ' + c.pulled[i] + '</i>' : ''; }).join('');
      return '<li><button type="button" class="wk-row" data-pk-id="' + esc(c.id) + '">' +
        (av ? '<img class="pk-av" src="' + av + '" alt="" loading="lazy" width="28" height="28" data-f="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" onerror="this.onerror=null;this.src=this.dataset.f">' : '') +
        '<span class="wk-who"><b>' + esc(c.name) + ' <span class="lk-stars">' + c.stars + '★</span></b><small class="lk-mix">' + mix + '</small></span>' +
        '<span class="pk-cnt"><b>' + n(c.n) + '</b><small>≈' + n(c.exp) + ' expected</small></span></button></li>';
    };
    // newest first; as long as the other two lists, with the rest behind a button
    var leg = data.legendary.slice().sort(function (a, b) { return a.at < b.at ? 1 : -1; }), shown = legAll ? leg : leg.slice(0, TOP);
    var legBox = '<div class="wk-box"><h4 style="color:' + RAR_COLOR.legendary + '">Legendaries pulled · ' + leg.length + '</h4>' +
      (leg.length ? '<ul class="wk-list">' + shown.map(function (l) {
        var av = MS.pfp ? MS.pfp(l.id) : '';
        return '<li><button type="button" class="wk-row" data-pk-id="' + esc(l.id) + '">' + (av ? '<img class="pk-av" src="' + av + '" alt="" loading="lazy" width="28" height="28" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '') +
          '<span class="wk-who"><b>' + esc(l.name) + '</b><small>' + esc(when(l.at)) + '</small></span></button></li>';
      }).join('') + '</ul>' +
      (leg.length > TOP ? '<button type="button" class="link-btn pk-legmore" data-pk-legs="">' + (legAll ? 'Show fewer' : 'Show all ' + leg.length) + '</button>' : '') : '<p class="muted">None yet.</p>') + '</div>';
    return '<div class="card-cut pk-block">' +
      '<div class="lk-bar"><div><h3>Creators</h3><p class="muted">' + (pulledN === list.length ? 'All ' + list.length + ' creators have' : pulledN + ' of ' + list.length + ' creators have') + ' come out of packs. “Expected” splits each star group’s docs rate evenly across its creators, so it’s a rough guide. Click a creator to open their page.</p></div></div>' +
      '<div class="pk-cgrid">' +
        '<div class="wk-box up"><h4>Pulled the most</h4><ul class="wk-list">' + most.map(row).join('') + '</ul></div>' +
        '<div class="wk-box down"><h4>Pulled the least</h4><ul class="wk-list">' + least.map(row).join('') + '</ul></div>' +
        legBox +
      '</div></div>';
  }

  // One card, big, laid out like the game's: the card's official picture (cardSrc above) with the
  // live numbers the game puts on it. Top right: the card's points (Motion Score × boost) next to the game's mark, cut from
  // the picture itself. On the band: the creator's stars. In the empty bottom panel: rank move, rank and socials read.
  // If the picture can't load, a plain card with the face. c: { id, rarity 1-4, name?, stars?, n? }
  var BOOST = [1, 1.5, 2, 2.5];
  // c.live: the card's points, rank and move in a tournament, shown instead of the global ones
  function bigCard(c) {
    var r = RAR[c.rarity - 1], live = MS.creatorById ? MS.creatorById(c.id) : null;
    var name = c.name || (live && live.name) || '', stars = live && live.stars || c.stars;
    var src = cardSrc(c.id, c.rarity);
    var pts = live && live.score != null ? Math.round(live.score * BOOST[c.rarity - 1]) : null;
    var move = live && live.delta != null ? (live.delta > 0 ? '▲' + live.delta : live.delta < 0 ? '▼' + -live.delta : '=') : '---';
    var place = live ? live.position : null;
    if (c.live) {
      pts = Math.round(c.live.points || 0); place = c.live.rank;
      move = c.live.delta == null ? '---' : c.live.delta > 0 ? '▲' + c.live.delta : c.live.delta < 0 ? '▼' + -c.live.delta : '=';
    }
    var socials = live && live.coverage != null ? Math.round(live.coverage * 4) + '/4' : '---';
    var face = MS.pfp ? MS.pfp(c.id) : '';
    var label = name + ', ' + r + ' card' + (pts != null ? ', ' + pts + ' points' : '') + (stars ? ', ' + stars + ' stars' : '') +
      (place ? ', rank ' + place : '') + (c.n > 1 ? ', ' + c.n + ' copies' : '');
    var stat = function (v, k, cls) { return '<span class="' + (cls || '') + '"><b>' + v + '</b><small>' + k + '</small></span>'; };
    return '<button type="button" class="pk-card pk-r-' + r + '" data-pk-id="' + esc(c.id) + '" aria-label="' + esc(label + '. Open the creator') + '">' +
      '<span class="pk-card-art"><img src="' + esc(src) + '" data-next="' + esc(cardFallback(c.id, c.rarity)) + '" alt="" loading="lazy" width="1000" height="1400" onerror="MotionScout.packs.cardImgFailed(this)"></span>' +
      '<span class="pk-card-plain" aria-hidden="true">' + (face ? '<img src="' + face + '" alt="" loading="lazy" width="96" height="96" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '') +
        '<i>' + esc(r) + '</i><b>' + esc(name) + '</b></span>' +
      (pts != null ? '<span class="pk-card-pts" aria-hidden="true"><i style="background-image:url(\'' + esc(src) + '\')"></i><b>' + pts + '</b></span>' : '') +
      (stars ? '<span class="pk-card-stars" aria-hidden="true">' + new Array(stars + 1).join('★') + '</span>' : '') +
      '<span class="pk-card-stats" aria-hidden="true">' +
        stat(move, 'Move', move.charAt(0) === '▲' ? 'up' : move.charAt(0) === '▼' ? 'down' : '') + stat(place || '---', 'Rank') + stat(socials, 'Socials') +
      '</span>' +
      (c.n > 1 ? '<span class="pk-card-n" aria-hidden="true">×' + c.n + '</span>' : '') +
    '</button>';
  }

  // the latest pack opens, newest first: how each was got and every card that came out
  function latestBlock() {
    var list = data.recent || [];
    if (!list.length) return '';
    var rows = list.slice(0, FEED).map(feedRow).join('');
    return '<div class="card-cut pk-block">' +
      '<div class="lk-bar"><div><h3>Latest packs</h3><p class="muted">The latest pack opens, newest first. A buy of several packs is one row. Ring colour is the card’s rarity. Click a row to see its cards, or a face to open the creator.</p></div></div>' +
      '<ul class="pk-feed">' + rows + '</ul>' +
      '<button type="button" class="btn btn-ghost mk-all" data-pk-all=""><span>See all pack opens since launch</span></button>' +
    '</div>';
  }
  // a wallet as a button: opens every pack it opened
  function wBtn(w) { return '<button type="button" class="pk-w" data-pk-w="' + esc(w) + '" title="Every pack this wallet opened">' + esc(w) + '</button>'; }

  // wallets by packs opened, each with its best pulls (all its epics and legendaries, at least 5 cards)
  var opAll = false;
  function openersBlock() {
    var list = opAll && allOpeners ? allOpeners : data.openers || [];
    if (!list.length) return '';
    var rows = list.map(function (op, i) {
      var mix = RAR.map(function (r, k) { return op.pulled[k] ? '<i style="color:' + RAR_COLOR[r] + '">' + r.charAt(0).toUpperCase() + ' ' + op.pulled[k] + '</i>' : ''; }).reverse().join('');
      var how = [op.paid ? op.paid + ' bought' : '', op.exchange ? op.exchange + ' trade-in' : '', op.free ? op.free + ' free' : ''].filter(Boolean).join(' · ');
      var chips = op.best.map(function (c) {
        var r = RAR[c.rarity - 1], src = MS.pfp ? MS.pfp(c.id) : '';
        var label = c.name + ', ' + r + (c.stars ? ', ' + c.stars + ' stars' : '') + (c.n > 1 ? ', ×' + c.n : '');
        return '<li><button type="button" class="pk-chip pk-r-' + r + '" data-pk-id="' + esc(c.id) + '" title="' + esc(label) + '" aria-label="' + esc(label) + '">' +
          (src ? '<img src="' + src + '" alt="" loading="lazy" width="30" height="30" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="pk-noimg"></span>') +
          (c.n > 1 ? '<em>×' + c.n + '</em>' : '') + '</button></li>';
      }).join('');
      return '<li class="pk-op"><span class="pk-op-n">' + (i + 1) + '</span>' +
        '<span class="pk-op-who">' + wBtn(op.w) + '<b>' + n(op.packs) + ' ' + plural(op.packs, 'pack') + '</b><small>' + esc(how) + '</small><small class="lk-mix">' + mix + '</small></span>' +
        '<ul class="pk-chips">' + chips + '</ul></li>';
    }).join('');
    var more = opAll ? 'Show the top 10' : allBusy && opWant ? 'Loading…' : 'Show the top 100';
    return '<div class="card-cut pk-block">' +
      '<div class="lk-bar"><div><h3>Top pack openers</h3><p class="muted">Wallets by packs opened since launch (bought, discounted, trade-in and free), with their best pulls: every epic and legendary, or their best 5 cards. Click a wallet to see every pack it opened, or a face to open the creator.</p></div></div>' +
      '<ol class="pk-ops">' + rows + '</ol>' +
      '<button type="button" class="link-btn pk-legmore" data-pk-ops="">' + more + '</button>' +
    '</div>';
  }

  function feedRow(o) {
      var cards = o.cards.slice().sort(function (a, b) { return b.rarity - a.rarity || (b.stars || 0) - (a.stars || 0); });
      var best = cards[0], bestR = best ? RAR[best.rarity - 1] : 'common';
      var how = o.kind === 'full' || o.kind === 'discount' ? (o.kind === 'discount' ? 'Discount · ' : 'Bought · ') + usd(o.paid) : o.kind === 'free' ? 'Free promo' : 'Trade-in';
      var chips = cards.map(function (c) {
        var r = RAR[c.rarity - 1], src = MS.pfp ? MS.pfp(c.id) : '';
        var label = c.name + ', ' + r + (c.stars ? ', ' + c.stars + ' stars' : '') + (c.n > 1 ? ', ×' + c.n : '');
        return '<li><button type="button" class="pk-chip pk-r-' + r + '" data-pk-id="' + esc(c.id) + '" title="' + esc(label) + '" aria-label="' + esc(label) + '">' +
          (src ? '<img src="' + src + '" alt="" loading="lazy" width="30" height="30" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="pk-noimg"></span>') +
          (c.n > 1 ? '<em>×' + c.n + '</em>' : '') + '</button></li>';
      }).join('');
      var open = !!feedOpen[o.id], panel = 'pk-open-' + o.id;
      return '<li class="pk-feed-item' + (open ? ' is-open' : '') + '"><div class="pk-feed-row pk-t-' + bestR + '">' +
        // the whole row opens the cards; the faces on it stay their own buttons, above this one
        '<button type="button" class="pk-feed-tog" data-pk-row="' + o.id + '" aria-expanded="' + open + '" aria-controls="' + panel + '">' +
          '<span class="sr-only">' + (open ? 'Hide' : 'Show') + ' the cards from this pack open</span></button>' +
        '<span class="pk-feed-when"><b>' + esc(ago(o.at)) + '</b><small>' + esc(how) + (o.packs > 1 ? ' · ' + o.packs + ' packs' : '') + '</small>' +
          (o.w ? wBtn(o.w) : '') + '</span>' +
        '<ul class="pk-chips">' + chips + '</ul>' +
        '<span class="pk-feed-best">' + (best && best.rarity > 1
          ? '<small style="color:' + RAR_COLOR[bestR] + '">' + bestR + '</small><b>' + esc(best.name) + '</b>'
          : '<small>all commons</small>') + '</span>' +
        '<span class="pk-feed-arrow" aria-hidden="true">▾</span></div>' +
        (open ? '<div class="pk-feed-cards" id="' + panel + '">' + cards.map(bigCard).join('') + '</div>' : '') +
      '</li>';
  }

  /* ---------- "See all packs": every open since launch, in its own window that scrolls ---------- */
  var ALL_URL = URL + '?all=1', allList = null, allOpeners = null, allAt = 0, allBusy = false, allErr = null, allR = 0; // allR: lowest rarity a pack must hold (0 = any)
  var allW = '', opWant = false; // allW: wallet search (start or end of the address); opWant: the top 100 was asked for
  // what was typed, as it can match a wallet shown as 0x561e…bfc7: a full address becomes that form
  function wQuery(q) {
    q = String(q || '').toLowerCase().replace(/\s/g, '').replace(/\.{2,}/g, '…');
    return /^0x[0-9a-f]{40}$/.test(q) ? q.slice(0, 6) + '…' + q.slice(-4) : q;
  }
  // "0xc3d3…d3a1" (as shown, or a part of each side) or one side only ("d3a1", "0xc3d3")
  function wMatch(w, q) {
    if (!q) return true;
    var i = q.indexOf('…'), j = w.indexOf('…');
    if (i < 0) return w.replace('…', ' ').indexOf(q) >= 0;
    var head = w.slice(0, j), tail = w.slice(j + 1), l = q.slice(0, i), r = q.slice(i + 1);
    return head.indexOf(l) === 0 && tail.slice(tail.length - r.length) === r;
  }
  var ALL_FILTERS = [[0, 'All'], [2, 'Rare+'], [3, 'Epic+'], [4, 'Legendary']];
  function allDlg() {
    var d = $('pk-dlg');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'pk-dlg'; d.className = 'modal modal-narrow mk-dlg pk-dlg'; d.setAttribute('aria-labelledby', 'pk-dlg-title');
      document.body.appendChild(d);
    }
    return d;
  }
  function best(o) { return o.cards.reduce(function (m, c) { return Math.max(m, c.rarity); }, 0); }
  function renderAllPacks(fresh) {
    var d = $('pk-dlg');
    if (!d || !d.open && !fresh) return;
    var top = fresh ? 0 : d.scrollTop, list = allList || [];
    var q = wQuery(allW), rows = list.filter(function (o) { return best(o) >= allR && wMatch(o.w || '', q); });
    var who = {}; rows.forEach(function (o) { who[o.w] = (who[o.w] || 0) + o.packs; });
    var nW = Object.keys(who).length;
    var tools = '<div class="seg mk-seg" role="group" aria-label="Packs with at least">' + ALL_FILTERS.map(function (f) {
      return '<button type="button" class="seg-btn' + (allR === f[0] ? ' active' : '') + '" data-pk-allr="' + f[0] + '" aria-pressed="' + (allR === f[0]) + '">' + f[1] + '</button>';
    }).join('') + '</div>' +
      '<input type="search" class="pk-wq" data-pk-wq="" value="' + esc(allW) + '" placeholder="Wallet: start or end, e.g. d3a1" aria-label="Filter by wallet (start or end of the address)" autocomplete="off" spellcheck="false">' +
      (allList ? '<span class="muted">' + n(rows.length) + ' pack open' + (rows.length === 1 ? '' : 's') +
        (q && nW === 1 ? ' · ' + n(who[Object.keys(who)[0]]) + ' packs' : q && nW > 1 ? ' · ' + nW + ' wallets' : '') + '</span>' : '');
    var body = !allList ? '<p class="muted">' + (allErr ? 'Couldn’t load the packs right now. <button type="button" class="link-btn" data-pk-allretry="">Try again</button>' : 'Loading every pack since launch…') + '</p>'
      : rows.length ? '<ul class="pk-feed">' + rows.map(feedRow).join('') + '</ul>'
      : q ? '<p class="muted">No pack opens from a wallet matching “' + esc(allW) + '”' + (allR ? ' with ' + (allR === 4 ? 'a legendary' : allR === 3 ? 'an epic or better' : 'a rare or better') : '') + '.</p>'
      : '<p class="muted">No pack opens with ' + (allR === 4 ? 'a legendary' : allR === 3 ? 'an epic or better' : 'a rare or better') + ' yet.</p>';
    var typing = document.activeElement && document.activeElement.hasAttribute && document.activeElement.hasAttribute('data-pk-wq') && d.contains(document.activeElement);
    var caret = typing ? document.activeElement.selectionStart : null;
    d.innerHTML = '<div class="modal-head mk-dlg-head"><h2 id="pk-dlg-title">All packs since launch</h2>' +
        '<button type="button" class="modal-x" data-close aria-label="Close">✕</button>' +
        '<div class="mk-dlg-tools">' + tools + '</div></div>' +
      '<div class="modal-body">' + body + '</div>';
    d.scrollTop = top;
    if (typing) { var inp = d.querySelector('[data-pk-wq]'); inp.focus({ preventScroll: true }); try { inp.setSelectionRange(caret, caret); } catch (e) {} }
  }
  function loadAllPacks() {
    if (allBusy || (allList && Date.now() - allAt < 120e3)) return;
    allBusy = true; allErr = null;
    (window.MotionScout.apiFetch || fetch)(ALL_URL, { cache: 'no-cache' }).then(function (r) { return r.json().then(function (j) { if (!r.ok || !j || !Array.isArray(j.recent)) throw new Error('HTTP ' + r.status); return j; }); })
      .then(function (j) { allList = j.recent; allOpeners = j.openers || null; allAt = Date.now(); })
      .catch(function (e) { allErr = e.message || String(e); })
      .then(function () {
        allBusy = false; renderAllPacks();
        if (opWant) { opWant = false; opAll = !!allOpeners; render(); }
      });
  }
  function openAllPacks() {
    var d = allDlg();
    renderAllPacks(true);
    if (!d.open) d.showModal();
    var x = d.querySelector('.modal-x'); if (x) x.focus();
    loadAllPacks();
  }

  function foot() {
    return '<p class="muted lk-foot">Read from the Fluent blockchain (Motion’s PackMinter contract) since launch on 30 Nov, 16:00 UTC; Motion’s tests before that aren’t counted. ' +
      'Updated ' + esc(when(data.asOf)) + ', usually updates within a minute or two of a new pack. Drop rates from <a href="' + DOCS_URL + '" target="_blank" rel="noopener">Motion’s docs</a>. ' +
      'Paid = bought with USDnr at $100, or less with a discount ($50, $75 and $90 so far). Trade-ins = 12 cards traded in for a new pack (those cards are burned).</p>';
  }

  /* ---------- is a pack worth it: past packs' cards at recent sale prices ---------- */
  // prices and pack opens come with the Onchain numbers (api/_onchain.js, "Pack value"): a table of card kinds with each
  // one's price after the 3% fee (its own median sale blended with its rarity's) and own sale count, per price window
  var VALUE_URL = URL + '?onchain=1&v=6', VALUE_REFRESH = 30 * 60e3; // v: a new answer shape skips copies the browser kept
  var PACK_PRICE = 100, BAD = 75, GOOD = 125; // bad: worth under $75 (lost over a quarter); good: over $125
  var VALUE_WINDOWS = [100, 250, 500, 0]; // 0: every pack since launch
  var TRADE_IN = 12; // any 12 cards trade in for a new pack
  var CARDS_PER_PACK = 7;
  var pv = { opens: null, prices: null, common: null, at: 0, loading: false, err: null }, pvN = 0, pvTrade = false, pvDays = 7; // pvN 0: every pack since launch (the default: the steadiest numbers)
  var PRICE_DAYS = [14, 7, 3]; // each card's price from its sales over this many days
  var PACK_FORMAT = 3; // the shape of packPrices / packCards / packDays this page reads (api/_onchain.js)
  // the latest n packs (newest first) as their cards (indexes into the price table); a buy of several packs gives each the buy's cards / packs
  function latestPacks(n) {
    var out = [];
    for (var i = 0; i < pv.opens.length && (!n || out.length < n); i++) {
      var o = pv.opens[i], q = o[0] || 1, cards = o.slice(1);
      for (var k = 0; k < q && (!n || out.length < n); k++) out.push({ q: q, cards: cards });
    }
    return out;
  }
  function sorted(v) { return v.slice().sort(function (a, b) { return a - b; }); }
  // the p-th quantile of sorted values, between neighbours (p 0.5: the median)
  function quantile(s, p) {
    if (!s.length) return null;
    var x = (s.length - 1) * p, i = Math.floor(x), j = Math.min(i + 1, s.length - 1);
    return s[i] + (s[j] - s[i]) * (x - i);
  }
  // Each pack's resale value, and the same for single-pack opens only (a buy of several packs is one open whose cards
  // can't be told apart: fine for the average, wrong for the spread). Trade-ins: a card that sells for less than 1/12 of an
  // average pack counts at that 1/12, since 12 of them get a new pack. That needs 12 such cards, so it changes only the
  // average (a long-run figure), never the split of one pack.
  function packValues(list, D) {
    var price = pv.prices.p[D], own = pv.prices.n[D];
    var at = function (l, f) { return l.map(function (pk) { return sum(pk.cards.map(function (c) { return Math.max(price[c], f); })) / pk.q; }); };
    var sell = at(list, 0), sellAvg = sell.length ? sum(sell) / sell.length : 0, floor = sellAvg / TRADE_IN, trade = at(list, floor);
    var single = at(list.filter(function (pk) { return pk.q === 1; }), 0);
    var cards = 0, by = [0, 0, 0], cheap = 0; // cards counted; by own sales: none, 1-2, 3+; under the trade-in value
    list.forEach(function (pk) { pk.cards.forEach(function (c) { var w = 1 / pk.q; cards += w; by[own[c] >= 3 ? 2 : own[c] >= 1 ? 1 : 0] += w; if (price[c] < floor) cheap += w; }); });
    return {
      sellAvg: sellAvg, tradeAvg: trade.length ? sum(trade) / trade.length : 0, floor: floor, single: sorted(single), packs: list.length,
      own: by.map(function (v) { return cards ? v / cards : 0; }), cheapPerPack: list.length ? cheap / list.length : 0
    };
  }
  // the answer's shape and content, so a broken or partial answer shows an error instead of wrong numbers
  function checkValues(j) {
    var P = j.packPrices, rows = j.packCards;
    if (!P || !Array.isArray(rows)) throw new Error('no pack prices in the answer');
    var len = null;
    PRICE_DAYS.forEach(function (D) {
      var p = P.p && P.p[D], k = P.n && P.n[D];
      if (!Array.isArray(p) || !Array.isArray(k) || p.length !== k.length || (len != null && p.length !== len)) throw new Error('the price table is incomplete');
      len = p.length;
      p.forEach(function (v) { if (!(typeof v === 'number' && isFinite(v) && v >= 0)) throw new Error('a price in the table is missing'); });
      k.forEach(function (v) { if (!(Number.isInteger(v) && v >= 0)) throw new Error('a sales count in the table is wrong'); });
    });
    rows.forEach(function (r) {
      if (!Array.isArray(r) || !Number.isInteger(r[0]) || r[0] < 1 || r.length !== 1 + CARDS_PER_PACK * r[0]) throw new Error('a pack open has the wrong number of cards');
      for (var i = 1; i < r.length; i++) if (!(Number.isInteger(r[i]) && r[i] >= 0 && r[i] < len)) throw new Error('a pack open points outside the price table');
    });
  }
  // without prices (the Marketplace feed down) the error shows only when there is no earlier copy to keep showing
  function loadValues() {
    if (pv.loading || (pv.opens && Date.now() - pv.at < VALUE_REFRESH)) return;
    pv.loading = true;
    (window.MotionScout.apiFetch || fetch)(VALUE_URL).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j) throw new Error(j && j.error || 'HTTP ' + r.status);
        if (j.packFormat !== PACK_FORMAT) { pv.stale = true; throw new Error('Motion Scout was updated: reload the page to see pack values'); }
        if (j.priced === false) throw new Error('the Marketplace’s sales aren’t loading, so there are no prices');
        checkValues(j);
        return j;
      });
    })
      .then(function (j) { pv.opens = j.packCards; pv.prices = j.packPrices; pv.days = j.packDays || null; pv.skipped = j.packSkipped || 0; pv.common = j.ev && j.ev.price ? j.ev.price[0] : null; pv.asOf = j.asOf || null; pv.at = Date.now(); pv.err = null; pv.stale = false; })
      .catch(function (e) { pv.err = e.message || String(e); })
      .then(function () { pv.loading = false; var el = $('pk-value'); if (el) el.innerHTML = valueBlock(); });
  }
  function valueBlock() {
    var intro = 'An estimate of what past packs’ 7 cards would resell for on the Marketplace, after the 3% fee. Each card is priced from its own median sale over the last ' + pvDays + ' days, blended with its rarity’s median: the fewer sales a card has, the more its rarity counts. Real sales can go for less, and some cards rarely sell. Every kind of pack counts: bought, discounted, free and trade-in.';
    var top = '<div class="lk-bar"><div><h3>Is a pack worth it?</h3><p class="muted">' + intro + '</p></div></div>';
    if (pv.stale) top += '<p class="pk-vwarn"><b>Motion Scout was updated.</b> Reload the page for the latest pack values.</p>';
    if (!pv.opens) return '<div class="card-cut pk-block">' + top + (pv.stale ? '' : pv.err ? '<p class="muted">Couldn’t work out pack values right now (' + esc(pv.err) + ').</p>' : '<p class="muted">Pricing every pack’s cards…</p>') + '</div>';
    // an earlier copy still showing after a failed refresh: say so, and how old it is
    if (pv.err && !pv.stale) top += '<p class="pk-vwarn"><b>Couldn’t refresh prices</b> (' + esc(pv.err) + ').' + (pv.asOf ? ' Showing data from ' + esc(new Date(pv.asOf).toISOString().slice(11, 16)) + ' UTC, ' + esc(new Date(pv.asOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })) + '.' : '') + '</p>';
    if (!pv.opens.length) return '<div class="card-cut pk-block">' + top + '<p class="muted">' + (pv.skipped ? n(pv.skipped) + ' pack ' + plural(pv.skipped, 'open') + ' so far, but none can be priced yet: not all of their cards could be placed.' : 'No pack opens to price yet.') + '</p></div>';
    var total = latestPacks(0).length, got = packValues(latestPacks(pvN), pvDays), S = got.single, N = S.length;
    var bad = S.filter(function (v) { return v < BAD; }).length, good = S.filter(function (v) { return v > GOOD; }).length, mid = N - bad - good;
    var paid = S.filter(function (v) { return v >= PACK_PRICE; }).length, med = quantile(S, 0.5);
    var money = function (v) { return v == null ? '—' : '$' + (Math.round(v * 100) / 100).toFixed(2).replace(/\.00$/, ''); };
    var seg = '<div class="seg pk-vseg" role="group" aria-label="Packs counted">' + VALUE_WINDOWS.map(function (w) {
      var off = w && total < w;
      return '<button type="button" class="seg-btn' + (pvN === w ? ' active' : '') + '" data-pk-vn="' + w + '"' + (off ? ' disabled' : '') + '>' + (w ? 'Last ' + w : 'All ' + n(total)) + '</button>';
    }).join('') + '</div>' +
      '<div class="seg pk-vseg" role="group" aria-label="Prices from">' + PRICE_DAYS.map(function (D) {
        return '<button type="button" class="seg-btn' + (pvDays === D ? ' active' : '') + '" data-pk-vd="' + D + '">Prices: ' + D + ' days</button>';
      }).join('') + '</div>' +
      '<div class="seg pk-vseg" role="group" aria-label="The average">' + [[0, 'Average: sell every card'], [1, 'Average: trade cheap cards in']].map(function (x) {
        return '<button type="button" class="seg-btn' + (+pvTrade === x[0] ? ' active' : '') + '" data-pk-vt="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div>';
    var tile = function (cls, k, v, sub) { return '<div class="dt' + (cls ? ' ' + cls : '') + '"><small>' + k + '</small><b>' + v + '</b><span>' + sub + '</span></div>'; };
    var share = function (k) { return N ? fPct(pct(k, N)) : '—'; }; // no single packs (only buys of several): no split to show
    var bar = [['pk-v-bad', bad, 'Bad'], ['pk-v-mid', mid, 'Average'], ['pk-v-good', good, 'Good']].filter(function (x) { return x[1]; }).map(function (x) {
      return '<i class="' + x[0] + '" style="flex:' + x[1] + '" title="' + x[2] + ': ' + share(x[1]) + ' (' + n(x[1]) + ' ' + plural(x[1], 'pack') + ')"></i>';
    }).join('');
    // how sure the rarity prices are: few sales, or a window widened past the one picked, is low confidence
    var rar = (pv.prices.rar && pv.prices.rar[pvDays]) || [];
    var rarNote = rar.length ? ' Rarity medians after the fee: ' + rar.map(function (x, i) {
      var low = x[1] < 5 || x[2] !== pvDays;
      return RAR[i] + ' ' + money(x[0]) + ' (' + n(x[1]) + ' ' + plural(x[1], 'sale') + ' ' + (x[2] ? 'in ' + x[2] + ' days' : 'since launch') + (low ? ', <b class="pk-vlow">low confidence</b>' : '') + ')';
    }).join(' · ') + '.' : '';
    var chart = '', L = MS.onchain && MS.onchain.lines, wi = VALUE_WINDOWS.indexOf(pvN), wd = function (d) { return d.w && d.w[pvDays] ? d.w[pvDays][wi] : null; };
    if (L && pv.days && pv.days.some(wd)) {
      var days = pv.days.map(function (d, i) { return { date: d.date, today: i === pv.days.length - 1, v: wd(d) }; });
      var AVG_C = '#7AFDFD', MED_C = '#FFC94D', TRADE_C = '#C9A3FF';
      var lines = [
        { label: 'Typical pack (median)', color: MED_C, get: function (d) { return d.v ? d.v[2] : null; } },
        { label: 'Average, selling every card', color: AVG_C, get: function (d) { return d.v ? d.v[0] : null; } },
        { label: 'Average, trading cheap cards in', color: TRADE_C, get: function (d) { return d.v ? d.v[1] : null; } }
      ];
      chart = '<h4 class="pk-sub pk-vch">Pack value, day by day</h4>' + MS.onchain.legend(lines) +
        L(days, lines, {
          label: 'What the packs were worth each day, at that day’s prices', dots: true, fmt: function (v) { return '$' + v; }, ref: { v: PACK_PRICE, label: 'Pack price $' + PACK_PRICE },
          tip: function (d) {
            if (!d.v) return MS.onchain.tipHead(d) + '<span>Not enough sales yet to price every rarity</span>';
            return MS.onchain.tipHead(d) + '<b>' + money(d.v[2]) + '</b><span>typical pack · bad ' + d.v[3] + '% · average ' + d.v[4] + '% · good ' + d.v[5] + '% (' + n(d.v[7]) + ' single packs)</span>' +
              '<b>' + money(d.v[0]) + '</b><span>average, selling every card</span><b>' + money(d.v[1]) + '</b><span>average, trading cheap cards in</span><span>' + n(d.v[6]) + ' packs counted</span>';
          }
        }) +
        '<p class="muted pk-vnote">Each day: ' + (pvN ? 'the latest ' + pvN : 'all the') + ' packs opened by the end of that day, at that day’s prices (sales over the ' + pvDays + ' days before). Hover or tap a day for the numbers.</p>';
    }
    var avgNow = pvTrade ? got.tradeAvg : got.sellAvg;
    var tradeNote = pvTrade
      ? ' The trading average counts every card under ' + money(got.floor) + ' at ' + money(got.floor) + ': any ' + TRADE_IN + ' cards trade in for a new pack, worth ' + money(got.floor * TRADE_IN) + ' on average. That needs ' + TRADE_IN + ' such cards, so it’s a long-run figure for someone who opens many packs; the typical pack and the split always use sale values.'
      : rar[0] && rar[0][0] != null ? ' A trade-in gives up 12 cards; 12 commons sell for about ' + money(12 * rar[0][0]) + ' after the fee.' : '';
    var needNote = got.cheapPerPack > 0 ? ' These packs give about ' + (Math.round(got.cheapPerPack * 10) / 10) + ' cards a pack worth under ' + money(got.floor) + ' (1/' + TRADE_IN + ' of an average pack), so collecting ' + TRADE_IN + ' of them takes about ' + n(Math.round(TRADE_IN / got.cheapPerPack)) + ' packs.' : '';
    var pc = function (v) { return Math.round(v * 100) + '%'; };
    var ownNote = ' Of these cards, ' + pc(got.own[2]) + ' are priced with 3 or more of their own sales in ' + pvDays + ' days, ' + pc(got.own[1]) + ' with 1–2 (blended with their rarity’s median) and ' + pc(got.own[0]) + ' by their rarity’s median alone.';
    var multi = got.packs > N ? ' Buys of several packs count in the average at the buy’s average; the typical pack, the split and the 1-in-10 figures use the ' + n(N) + ' single-pack opens only.' : '';
    var skipped = pv.skipped ? ' ' + n(pv.skipped) + ' ' + plural(pv.skipped, 'open') + ' left out: not all of their cards could be placed.' : '';
    return '<div class="card-cut pk-block">' + top + '<div class="pk-vsegs">' + seg + '</div>' +
      '<div class="dtiles pk-vtiles">' +
        tile('', 'Typical pack', N ? money(med) : '—', N ? 'the median of ' + n(N) + ' single packs · the pack costs $' + PACK_PRICE : 'needs single-pack opens; these were all buys of several packs') +
        tile('', pvTrade ? 'Average, trading in' : 'Average', money(avgNow), pvTrade ? 'cheap cards counted at their trade-in value · selling every card ' + money(got.sellAvg) : 'over ' + n(got.packs) + ' packs · a few big pulls lift it above the typical pack') +
        tile('pk-v-bad', 'Bad pack', share(bad), 'worth under $' + BAD + (N ? ' · ' + n(bad) + ' of ' + n(N) : ' · no single-pack opens here')) +
        tile('pk-v-mid', 'Average pack', share(mid), '$' + BAD + ' to $' + GOOD + (N ? ' · ' + n(mid) + ' of ' + n(N) : ' · no single-pack opens here')) +
        tile('pk-v-good', 'Good pack', share(good), 'worth over $' + GOOD + (N ? ' · ' + n(good) + ' of ' + n(N) : ' · no single-pack opens here')) +
      '</div>' +
      '<div class="pk-vbar" aria-hidden="true">' + bar + '</div>' +
      (N >= 20 ? '<p class="pk-vwarn"><b>Open just a few packs and yours can land far from these numbers.</b> Of these ' + n(N) + ' single packs, 1 in 10 was worth under about ' + money(quantile(S, 0.1)) + ' and 1 in 10 over about ' + money(quantile(S, 0.9)) + '.</p>'
        : N ? '<p class="pk-vwarn"><b>Only ' + n(N) + ' single ' + plural(N, 'pack') + ' here:</b> too few to say how far one pack can land from these numbers.</p>' : '') +
      '<p class="muted pk-vnote">' + (N ? share(paid) + ' of these single packs are worth the $' + PACK_PRICE + ' price or more; the best is worth ' + money(S[N - 1]) + '.' : '') +
        tradeNote + needNote + ownNote + rarNote + multi + skipped +
        ' Recent prices, not the prices on the day: a thin market moves them a lot. Not financial advice.</p>' + chart +
    '</div>';
  }

  // the pack values (?onchain=1) are the costliest answer on the server: ask for them only once their block is near the screen
  var pvSeen = false, pvObs = null;
  function watchValues() {
    var el = $('pk-value');
    if (!el) return;
    if (!('IntersectionObserver' in window)) { pvSeen = true; return loadValues(); }
    if (pvObs) pvObs.disconnect();
    pvObs = new IntersectionObserver(function (es) { pvSeen = es.some(function (e) { return e.isIntersecting; }); if (pvSeen) loadValues(); }, { rootMargin: '400px 0px' });
    pvObs.observe(el); // render() replaces the block, so it's watched again each time
  }

  function render() {
    var box = $('packs');
    if (!box || document.body.getAttribute('data-tab') !== 'insights') return;
    if (!data) {
      box.innerHTML = error
        ? '<div class="err">Couldn’t read the packs right now (' + esc(error) + '). <button type="button" class="link-btn" data-pk-retry="">Try again</button></div>'
        : '<div class="empty">Loading packs from the blockchain…</div>';
      return;
    }
    var days = allDays(), st = streak(days), ch = box.querySelector('.pk-chart'), fromEnd = ch ? ch.scrollWidth - ch.scrollLeft : null;
    box.innerHTML = head(days, st) + (error ? '<p class="lk-note">Couldn’t refresh just now, showing the last numbers.</p>' : '') +
      latestBlock() + openersBlock() + '<div id="pk-value">' + valueBlock() + '</div>' + kindsBlock() + rarityBlock() + starsBlock() + creatorsBlock() + foot();
    watchValues();
    ch = box.querySelector('.pk-chart'); // when the days don't fit, start at today; a redraw keeps the place
    ch.scrollLeft = fromEnd == null ? ch.scrollWidth : ch.scrollWidth - fromEnd;
  }

  /* ---------- "a pack was just opened" popup ---------- */
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  var KIND = { full: 'Bought for $', discount: 'Bought at a discount for $', free: 'Free promo pack', exchange: 'Got by trading in 12 cards' };
  var popTimer = null;
  function ago(iso) {
    var m = Math.round((Date.now() - Date.parse(iso)) / 6e4), u = function (k, w) { return k + ' ' + w + (k === 1 ? '' : 's') + ' ago'; };
    return m < 1 ? 'just now' : m < 60 ? u(m, 'minute') : m < 1440 ? u(Math.round(m / 60), 'hour') : u(Math.round(m / 1440), 'day');
  }
  // First visit: the latest pack, however old. After that: packs opened since the last one seen here
  // (on a return visit only if they're fresh, so nobody gets a popup about last night).
  function popupCheck() {
    var list = (data.recent || []).slice(0, POP_LIST); // the API now lists 40; older ones would all count as "new" here
    if (!list.length) return;
    // the ids already shown here. Ids are purchase order, and packs open in randomness order, so an older
    // purchase can open after a newer one: compare ids one by one, not "higher than the last seen".
    var latest = list[0], seenList = lsGet(LS_SEEN2), oldMax = lsGet(LS_SEEN); // v1 kept only the highest id
    var seen = seenList ? seenList.split(',').map(Number) : null;
    lsSet(LS_SEEN2, list.map(function (o) { return o.id; }).join(','));
    if (seen == null && oldMax == null) { popup(list.slice(0, 1), true); return; }
    var fresh = list.filter(function (o) { return seen ? seen.indexOf(o.id) < 0 : o.id > Number(oldMax); });
    if (!fresh.length || lsGet(LS_OFF) === '1') return;
    if (!popShown && Date.now() - Date.parse(latest.at) > FRESH) return;
    popup(fresh, false);
  }
  var popShown = false, popOpen = false;
  // A small tab slides in from the right: who's in the pack as a row of avatars. Click it to see the cards.
  function popup(opens, first) {
    var o = opens[0], packs = sum(opens.map(function (x) { return x.packs; }));
    var cards = o.cards.slice().sort(function (a, b) { return b.rarity - a.rarity || (b.stars || 0) - (a.stars || 0); });
    var show = cards.slice(0, CARDS_PER_PACK), rest = sum(cards.slice(CARDS_PER_PACK).map(function (c) { return c.n; }));
    var how = (o.kind === 'full' || o.kind === 'discount' ? KIND[o.kind] + n(o.paid) : KIND[o.kind]) + (o.packs > 1 ? ' · ' + o.packs + ' packs' : '');
    var title = packs > 1 ? packs + ' new packs were opened' : first ? 'The last pack was opened' : 'A new pack was opened';
    var nCards = sum(o.cards.map(function (c) { return c.n; }));
    var best = cards[0], bestR = best ? RAR[best.rarity - 1] : null;
    var avatar = function (c, size) {
      var src = MS.pfp ? MS.pfp(c.id) : '';
      return src ? '<img src="' + src + '" alt="" width="' + size + '" height="' + size + '" data-f="' + BLANK + '" onerror="this.onerror=null;this.src=this.dataset.f">' : '<span class="pk-noimg"></span>';
    };
    var el = $('pk-pop');
    if (!el) {
      el = document.createElement('div'); el.id = 'pk-pop'; el.hidden = true;
      el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    popOpen = false;
    el.className = el.className.replace(/\bpk-t-\w+/g, '').trim();
    el.classList.remove('is-open');
    if (bestR) el.classList.add('pk-t-' + bestR); // the whole tab takes the colour of the best pull
    el.innerHTML =
      '<div class="pk-pop-sum">' +
        '<button type="button" class="pk-pop-tog" data-pk-expand="" aria-expanded="false" aria-controls="pk-pop-body">' +
          (best ? '<span class="pk-pop-best pk-r-' + bestR + '">' + avatar(best, 56) + '<i>' + esc(bestR) + '</i></span>' : '') +
          '<span class="pk-pop-txt">' +
            '<span class="pk-pop-title">' + esc(title) + ' <em>' + esc(ago(o.at)) + '</em></span>' +
            (best && best.rarity > 1 ? '<span class="pk-pop-pull">Best pull: <b style="color:' + RAR_COLOR[bestR] + '">' + esc(best.name) + '</b>' + (best.stars ? ' ' + best.stars + '★' : '') + '</span>' : '<span class="pk-pop-pull">All commons this time</span>') +
            '<span class="pk-pop-cta">Click to see all ' + nCards + ' cards <em>▾</em></span>' +
          '</span>' +
        '</button>' +
        '<button type="button" class="pk-pop-x" data-pk-close="" aria-label="Close">✕</button>' +
      '</div>' +
      '<div class="pk-pop-body" id="pk-pop-body"><div class="pk-pop-inner">' +
        '<p class="pk-pop-how">' + esc(how) + '</p>' +
        '<ul class="pk-pop-cards">' + show.map(function (c) {
          var r = RAR[c.rarity - 1];
          return '<li><button type="button" data-pk-id="' + esc(c.id) + '" class="pk-pop-card pk-r-' + r + '">' + avatar(c, 24) +
            '<span><b>' + esc(c.name) + (c.n > 1 ? ' ×' + c.n : '') + '</b><small><i style="color:' + RAR_COLOR[r] + '">' + r + '</i>' + (c.stars ? ' · ' + c.stars + '★' : '') + '</small></span></button></li>';
        }).join('') + '</ul>' +
        (rest ? '<p class="pk-pop-rest muted">+' + rest + ' more card' + (rest === 1 ? '' : 's') + ' in this buy</p>' : '') +
        (opens.length > 1 ? '<p class="pk-pop-rest muted">Plus ' + (opens.length - 1) + ' more pack open' + (opens.length === 2 ? '' : 's') + ' just before it.</p>' : '') +
        '<div class="pk-pop-foot"><a href="#packs" data-pk-close="">All pack stats →</a>' +
          '<button type="button" class="link-btn" data-pk-off="">Don’t show packs</button></div>' +
      '</div></div>';
    el.hidden = false; popShown = true;
    el.classList.remove('is-in'); void el.offsetWidth; // restart the slide when a newer pack replaces it
    requestAnimationFrame(function () { el.classList.add('is-in'); });
    clearTimeout(popTimer);
    if (!first) popTimer = setTimeout(function () { if (!popOpen && !el.matches(':hover') && !el.contains(document.activeElement)) closePop(); }, 30000); // a live one leaves by itself unless opened
  }
  function togglePop() {
    var el = $('pk-pop'); if (!el) return;
    popOpen = !popOpen; el.classList.toggle('is-open', popOpen);
    var b = el.querySelector('[data-pk-expand]'); if (b) b.setAttribute('aria-expanded', String(popOpen));
    var cta = el.querySelector('.pk-pop-cta'); if (cta) cta.innerHTML = popOpen ? 'Hide the cards <em>▴</em>' : 'Click to see all ' + el.querySelectorAll('.pk-pop-card').length + ' cards <em>▾</em>';
    clearTimeout(popTimer);
  }
  function closePop() {
    var el = $('pk-pop'); clearTimeout(popTimer);
    if (!el || el.hidden) return;
    el.classList.remove('is-in');
    setTimeout(function () { if (!el.classList.contains('is-in')) el.hidden = true; }, 450); // after the slide out
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-pk-vn],[data-pk-vt],[data-pk-vd],[data-pk-id],[data-pk-retry],[data-pk-legs],[data-pk-row],[data-pk-close],[data-pk-off],[data-pk-expand],[data-pk-all],[data-pk-allr],[data-pk-allretry],[data-pk-w],[data-pk-ops]');
    var pop = $('pk-pop'), inPop = pop && pop.contains(t), dlg = $('pk-dlg'), inDlg = !!(t && dlg && dlg.contains(t));
    if (!t || !(inPop || inDlg || ($('packs') && $('packs').contains(t)))) return;
    if (t.hasAttribute('data-pk-vn') || t.hasAttribute('data-pk-vt') || t.hasAttribute('data-pk-vd')) {
      var vk = t.hasAttribute('data-pk-vn') ? 'data-pk-vn' : t.hasAttribute('data-pk-vt') ? 'data-pk-vt' : 'data-pk-vd';
      if (vk === 'data-pk-vn') pvN = +t.getAttribute(vk); else if (vk === 'data-pk-vd') pvDays = +t.getAttribute(vk); else pvTrade = t.getAttribute(vk) === '1';
      $('pk-value').innerHTML = valueBlock();
      var vb = document.querySelector('[' + vk + '="' + t.getAttribute(vk) + '"]'); if (vb) vb.focus({ preventScroll: true });
      return;
    }
    if (t.hasAttribute('data-pk-w')) { allW = t.getAttribute('data-pk-w'); allR = 0; if (inPop) closePop(); openAllPacks(); }
    else if (t.hasAttribute('data-pk-ops')) {
      if (opAll) { opAll = false; render(); var h = $('packs').querySelector('.pk-ops'); if (h) h.scrollIntoView({ block: 'nearest' }); }
      else if (allOpeners && Date.now() - allAt < 120e3) { opAll = true; render(); }
      else { opWant = true; render(); allAt = 0; loadAllPacks(); }
    }
    else if (t.hasAttribute('data-pk-all')) { allW = ''; openAllPacks(); }
    else if (t.hasAttribute('data-pk-allr')) { allR = +t.getAttribute('data-pk-allr'); renderAllPacks(); dlg.scrollTop = 0; var b = dlg.querySelector('[data-pk-allr="' + allR + '"]'); if (b) b.focus({ preventScroll: true }); }
    else if (t.hasAttribute('data-pk-allretry')) { allErr = null; renderAllPacks(); loadAllPacks(); }
    else if (inDlg && t.hasAttribute('data-pk-row')) {
      var did = t.getAttribute('data-pk-row');
      feedOpen[did] = !feedOpen[did]; renderAllPacks();
      var back = dlg.querySelector('[data-pk-row="' + did + '"]'); if (back) back.focus({ preventScroll: true });
    }
    else if (inDlg && t.hasAttribute('data-pk-id')) { dlg.close(); if (MS.openCreatorById) MS.openCreatorById(t.getAttribute('data-pk-id')); }
    else if (t.hasAttribute('data-pk-expand')) togglePop();
    else if (t.hasAttribute('data-pk-close')) closePop(); // the stats link still follows its #packs href
    else if (t.hasAttribute('data-pk-off')) { lsSet(LS_OFF, '1'); closePop(); }
    else if (t.hasAttribute('data-pk-legs')) { legAll = !legAll; render(); }
    else if (t.hasAttribute('data-pk-row')) {
      var rid = t.getAttribute('data-pk-row');
      feedOpen[rid] = !feedOpen[rid]; render();
      var again = document.querySelector('[data-pk-row="' + rid + '"]'); if (again) again.focus({ preventScroll: true }); // the list was redrawn
    }
    else if (t.hasAttribute('data-pk-retry')) { error = null; render(); load(true); }
    else if (MS.openCreatorById) { if (inPop) closePop(); MS.openCreatorById(t.getAttribute('data-pk-id')); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('pk-pop') && !$('pk-pop').hidden) closePop(); });
  document.addEventListener('input', function (e) {
    if (!e.target.hasAttribute || !e.target.hasAttribute('data-pk-wq')) return;
    allW = e.target.value; renderAllPacks(); var d = $('pk-dlg'); if (d) d.scrollTop = 0;
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
  // #packs links: Insights, scrolled to the pack stats
  window.addEventListener('hashchange', function () {
    if (location.hash !== '#packs') return;
    scrollTo = !data;
    setTimeout(function () { render(); if (data && $('packs')) $('packs').scrollIntoView(); }, 50); // after the app has switched tabs
  });
  // packs are checked on every tab (for the popup), once a minute while the page is in view: first the server's cheap
  // mark of the newest pack event, and the full answer only when that mark has changed (api/packs.js packMark)
  // the mark straight from the Fluent RPC (it allows browsers), worked out as api/packs.js packMark does, so the minute's
  // check costs Vercel nothing; the server's ?mark=1 is the fallback when the RPC can't be reached
  var RPC = 'https://rpc.fluent.xyz', MINTER = '0x21737CC301f32F404e6EbCcA4454Ac55cBBa484A', OPENED = '0x6f69e5db1913880510f8f044b905ced8087333faf75a125cdeee63bb9fea8598', SPAN = 1800;
  function rpc(method, params) {
    return fetch(RPC, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params }) })
      .then(function (r) { return r.json(); }).then(function (j) { if (!j || j.error || j.result == null) throw new Error('rpc'); return j.result; });
  }
  function chainMark() {
    return rpc('eth_blockNumber', []).then(function (h) {
      var head = parseInt(h, 16) - 5;
      return rpc('eth_getLogs', [{ address: MINTER, topics: [OPENED], fromBlock: '0x' + (head - SPAN).toString(16), toBlock: '0x' + head.toString(16) }]).then(function (logs) {
        var l = (logs || []).filter(function (x) { return !x.removed; }).pop();
        return l ? parseInt(l.blockNumber, 16) + '-' + parseInt(l.logIndex, 16) : 'q' + Math.floor(head / SPAN);
      });
    });
  }
  function serverMark() {
    return (window.MotionScout.apiFetch || fetch)(URL + '?mark=1', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { return j && typeof j.mark === 'string' ? j.mark : null; });
  }
  function poll() {
    chainMark().catch(serverMark).then(function (m) {
      if (!m) return load(); // couldn't tell: the regular few-minute refresh
      if (m === lastMark && data) { if (pvSeen && document.body.getAttribute('data-tab') === 'insights') loadValues(); return; } // the pack values keep their own 30-minute refresh
      if (loading) { setTimeout(poll, 3000); return; } // another load is under way: ask again once it's done
      load(true, m); // lastMark moves only once that answer is in (a busy load is tried again next minute)
    }).catch(function () { load(); });
  }
  setTimeout(poll, 2500);
  timer = setInterval(function () { if (!document.hidden) poll(); }, 60e3);

  MS.packs = {
    show: function () {
      render(); if (!data && !loading) poll(); // through the mark, so the first answer is the same copy the next minute's check keeps
      if (scrollTo && data) { scrollTo = false; $('packs').scrollIntoView(); }
    },
    // the docs' drop rates, for the pack-value line in Build a deck
    docs: { price: 100, cards: CARDS_PER_PACK, rarity: DOCS_RARITY, stars: DOCS_STARS },
    cardImgFailed: cardImgFailed,
    card: bigCard, // one card drawn like the game's (the Top 50 decks on Locks use it too)
    _test: { streak: streak, popup: function (k) { popup(k && typeof k === 'object' ? [k] : (data.recent || []).slice(0, k || 1), false); } }
  };
})();
