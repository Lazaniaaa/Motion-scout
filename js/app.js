/* Motion Scout — UI (public).
 * The page is built on Motion's official leaderboard (ranks only). Creator stats from X and
 * YouTube come from the server (js/api.js → Apps Script) and are shown as context: they don't
 * change the order. The deck builder values creators by Motion Score (from the game), or by rank as a fallback.
 * The earlier version with Motion Scout's own score estimate is kept in archive/.
 */
(function () {
  'use strict';
  var MS = window.MotionScout, API = MS.api, LU = MS.lineup;
  var LS_SET = 'motionScout.settings.v1', LS_CARDS = 'motionScout.cards.v1', LS_LINEUP = 'motionScout.lineup.v1', LS_BUDGET = 'motionScout.budget.v1', LS_HISTW = 'motionScout.historyWeight.v1';
  var PLATFORM = { x: { label: 'X', short: 'X' }, youtube: { label: 'YouTube', short: 'YT' } };
  var RARITIES = ['common', 'rare', 'epic', 'legendary'];
  var CAP_MIN = 8, CAP_MAX = 40;

  var state = {
    cfg: MS.clonePublicConfig(),
    stats: null, statsError: null,          // server result: { meta, creators: [{ key, handle, platforms, followers, stars, stats }] }
    official: null, officialError: null,    // { asOf, rows: [{ key, name, handle, position, delta }] }
    history: null, historyError: null,      // server: { names: [...], snapshots: [{ t, p: [position per name] }] }
    board: null,                            // official rows joined with stats and history (see buildBoard)
    lastPicks: [],                          // keys of the current deck draft
    lineup: [],                             // keys of "My lineup this week" (max 5)
    histWeight: 0,                          // builder: how much a creator's usual score counts, 0-100%
    onlyMine: true,                         // deck from owned creators only (when cards are set)
    sort: { key: 'rank', dir: -1 }
  };

  /* ---------- helpers ---------- */
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fInt(n) { return n == null ? '—' : Math.round(n).toLocaleString('en-US'); }
  function fK(n) {
    if (n == null) return '—';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K';
    return String(Math.round(n));
  }
  function fTime(iso) {
    var t = Date.parse(iso);
    return isFinite(t) ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }) : 'latest';
  }
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } }
  function lsDel(k) { try { window.localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  function rarityLabel(r) { return r.charAt(0).toUpperCase() + r.slice(1); }
  function starsText(c) { return c.stars != null ? c.stars + '★' : '≈' + c.estStars + '★'; }

  /* ---------- data ---------- */
  // Creator stats (X + YouTube, last 14 days) from the server. Only context: the order comes from Motion.
  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timed out')); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }
  // Everything from the servers is checked before it's used: numbers are numbers, dates are dates.
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function cleanStats(res) {
    if (!res || typeof res !== 'object' || !res.meta || !Array.isArray(res.creators)) throw new Error('unexpected answer from the server');
    res.creators = res.creators.filter(function (c) { return c && typeof c.key === 'string'; });
    res.creators.forEach(function (c) {
      c.stars = c.stars != null && isFinite(Number(c.stars)) ? Number(c.stars) : null;
      c.stats = (Array.isArray(c.stats) ? c.stats : []).filter(function (x) { return x && typeof x === 'object'; });
      c.stats.forEach(function (x) {
        ['posts', 'activeDays', 'days', 'views', 'interactions', 'followersNow'].forEach(function (k) { if (x[k] != null) x[k] = num(x[k]); });
        x.daily = (Array.isArray(x.daily) ? x.daily : []).filter(function (d) { return Array.isArray(d) && /^\d{4}-\d{2}-\d{2}$/.test(d[0]); })
          .map(function (d) { return [d[0], Math.max(0, Math.round(num(d[1]))), Math.max(0, num(d[2]))]; })
          .sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
      });
    });
    return res;
  }
  function cleanHistory(h) {
    if (!h || !Array.isArray(h.names) || !Array.isArray(h.snapshots)) throw new Error('unexpected answer from the server');
    h.names = h.names.map(String);
    h.snapshots = h.snapshots.filter(function (x) { return x && isFinite(Date.parse(x.t)) && Array.isArray(x.p); }).map(function (x) {
      return { t: x.t, p: h.names.map(function (n, i) { var v = Math.round(Number(x.p[i])); return v > 0 && v < 10000 ? v : null; }) };
    }).sort(function (a, b) { return Date.parse(a.t) - Date.parse(b.t); });
    return h;
  }
  // The last server answers are kept in this browser so a repeat visit shows them at once while fresh ones load
  // (the server takes a couple of seconds to answer). Older than a day: not used.
  // X posts/views come from the Grok automations, which need X Premium. Paused since 2026-11-30, so the
  // page hides everything built on them (creator-page X section, X parts of Insights). false = back on.
  var X_PAUSED = true;
  var LS_C_STATS = 'motionScout.cache.stats.v1', LS_C_HIST = 'motionScout.cache.history.v1', LS_C_MET = 'motionScout.cache.metrics.v1';
  function cacheGet(k) {
    try { var o = JSON.parse(lsGet(k) || 'null'); return o && o.at && Date.now() - o.at < 864e5 ? o.d : null; } catch (e) { return null; }
  }
  function cachePut(k, d) { lsSet(k, JSON.stringify({ at: Date.now(), d: d })); }
  function fromCache() {
    try { var s = !X_PAUSED && cacheGet(LS_C_STATS); if (s && !state.stats) state.stats = cleanStats(s); } catch (e) { /* bad cache: wait for the server */ }
    try { var h = cacheGet(LS_C_HIST); if (h && !state.history) { h = cleanHistory(h); if (h.snapshots.length) state.history = h; } } catch (e) { /* same */ }
    try { var m = cacheGet(LS_C_MET); if (m && !state.metrics) state.metrics = cleanMetrics(m); } catch (e) { /* same */ }
  }
  // A newer request wins: an answer that arrives after a later Refresh is ignored.
  var gen = { stats: 0, history: 0, official: 0, metrics: 0 };
  var sigs = { official: '', metrics: '' }, loadedAt = { official: 0, metrics: 0 }; // what's on screen, and when it was last checked

  // Each creator's last 3 days on X, YouTube, Instagram and TikTok, from Motion's own analytics (api/metrics.js).
  var METRICS_URL = /\.vercel\.app$/.test(location.hostname) || location.hostname === 'localhost' ? '/api/metrics' : 'https://motion-scout.vercel.app/api/metrics';
  function cleanMetrics(j) {
    if (!j || !Array.isArray(j.creators) || !j.creators.length) throw new Error('no creator stats yet');
    var by = {};
    j.creators.forEach(function (c) { if (c && c.id) by[c.id] = c.platforms || {}; });
    return { asOf: j.asOf, windowSize: j.windowSize || '3d', by: by };
  }
  function loadMetrics() {
    if (!window.fetch) return;
    var g = ++gen.metrics;
    withTimeout(fetch(METRICS_URL).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || 'HTTP ' + r.status); return j; }); }), 30000)
      .then(function (j) {
        if (g !== gen.metrics) return;
        loadedAt.metrics = Date.now();
        var sig = JSON.stringify(j.creators) + j.asOf;
        if (sig === sigs.metrics && !state.metricsError) { renderStatus(); return; }
        sigs.metrics = sig; state.metricsError = null;
        state.metrics = cleanMetrics(j);
        cachePut(LS_C_MET, j);
        rebuild();
      })
      .catch(function (e) { if (g !== gen.metrics) return; state.metricsError = e.message; rebuild(); });
  }
  function loadStats() {
    if (X_PAUSED) { state.stats = null; state.statsError = 'paused'; return; }
    state.statsError = null;
    var g = ++gen.stats;
    withTimeout(API.live(state.cfg), 20000)
      .then(function (res) {
        if (g !== gen.stats) return;
        if (!res || !res.creators || !res.creators.length) throw new Error((res && res.errors && res.errors[0]) || 'no data yet');
        state.stats = cleanStats(res);
        cachePut(LS_C_STATS, res);
        rebuild();
      })
      .catch(function (e) { if (g !== gen.stats) return; state.statsError = e.message; rebuild(); });
  }

  // Official leaderboard snapshots the server logs every 4 hours (rank history, movers, My lineup).
  function loadHistory() {
    state.historyError = null;
    var g = ++gen.history;
    withTimeout(API.history(state.cfg), 20000)
      .then(function (h) {
        if (g !== gen.history) return;
        h = cleanHistory(h);
        if (!h.snapshots.length) throw new Error('no snapshots yet');
        state.history = h;
        cachePut(LS_C_HIST, h);
        rebuild();
      })
      .catch(function (e) { if (g !== gen.history) return; state.historyError = e.message; rebuild(); });
  }

  // Minutes to add to UTC to get New York time at that moment (handles daylight saving).
  function nyOffsetMin(d) {
    var m = d.toLocaleString('en-US', { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .match(/(\d+)\/(\d+)\/(\d+),?\s*(\d+):(\d+)/);
    if (!m) return -300;
    return Math.round((Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4] % 24, +m[5]) - Math.floor(d.getTime() / 60000) * 60000) / 60000); // both to the minute
  }
  // Lineups lock on Monday 7 AM ET: the latest such moment at or before `now`.
  function lastLock(now) {
    for (var i = 0; i < 8; i++) {
      var day = new Date(now.getTime() - i * 864e5), off = nyOffsetMin(day);
      var local = new Date(day.getTime() + off * 60000);
      if (local.getUTCDay() !== 1) continue;
      var lock = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 7, 0) - off * 60000;
      if (lock <= now.getTime()) return new Date(lock);
    }
    return new Date(now.getTime() - 7 * 864e5);
  }

  // Motion's public leaderboard has names and ranks only. Names are matched to X handles
  // through js/creators-data.js (generated from data/creators.csv).
  // First field of `names` that holds a number in [lo, hi] (whole numbers for stars), else null.
  function pickNum(r, names, lo, hi) {
    for (var i = 0; i < names.length; i++) {
      var v = r[names[i]];
      if (v != null && v !== '' && isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi) return hi === 8 ? Math.round(Number(v)) : Number(v);
    }
    return null;
  }
  function loadOfficial() {
    var url = state.cfg.officialUrl;
    if (!url || !window.fetch) { state.officialError = 'not configured'; rebuild(); return; }
    var byName = Object.create(null), g = ++gen.official;
    (MS.CREATORS || []).forEach(function (c) { byName[c.name.toLowerCase()] = c; });
    // stars and Motion Scores come from the game's own leaderboard, relayed by /api/official (no CORS there);
    // if it fails, the page still works from ranks alone
    var extraUrl = /.vercel.app$/.test(location.hostname) || location.hostname === 'localhost' ? '/api/official' : 'https://motion-scout.vercel.app/api/official';
    var extra = withTimeout(fetch(extraUrl, { cache: 'no-store' }), 15000)
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    // if the leaderboard site is down, the game's own list (via /api/official, a different server) has the same ranks
    var mainErr = null;
    withTimeout(fetch(url, { cache: 'no-store' }), 20000)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function (e) { mainErr = e; return null; })
      .then(function (j) { return extra.then(function (x) { return [j, x]; }); })
      .then(function (both) {
        var j = both[0], game = Object.create(null);
        if (!(j && Array.isArray(j.rows) && j.rows.length)) {
          if (!(both[1] && Array.isArray(both[1].rows) && both[1].rows.length)) throw mainErr || new Error('the leaderboard is empty');
          j = { asOf: both[1].asOf || '', rows: both[1].rows.map(function (r) { return { id: r.id, name: r.name, position: r.rank, delta: r.delta }; }) };
        }
        ((both[1] && both[1].rows) || []).forEach(function (r) { if (r && r.id) game[r.id] = r; });
        if (g !== gen.official) return;
        var place = function (r) { return Number(r.position || r.rank); }; // the leaderboard site said `position` until 9 Dec 2026, `rank` since
        var rows = (j && Array.isArray(j.rows) ? j.rows : []).filter(function (r) { return r && place(r) > 0 && r.name; }).map(function (r) {
          var name = String(r.name), c = byName[name.toLowerCase()], gm = game[r.id] || {};
          var key = (c && (c.x || c.name) || name).toLowerCase();
          return { key: key, id: /^[\w-]{1,64}$/.test(r.id || '') ? r.id : null, name: name, handle: c && c.x ? c.x : null,
            position: gm.rank > 0 ? Math.round(Number(gm.rank)) : Math.round(place(r)),
            delta: gm.rank > 0 && gm.delta != null && isFinite(Number(gm.delta)) ? Math.round(Number(gm.delta)) : Math.round(num(r.delta)),
            stars: pickNum(gm, ['stars'], 1, 8) || pickNum(r, ['stars', 'starRating', 'star', 'tier'], 1, 8),
            score: pickNum(gm, ['score'], 0, 1e9) != null ? pickNum(gm, ['score'], 0, 1e9) : pickNum(r, ['score', 'points', 'pts', 'fantasyPoints'], 0, 1e9),
            coverage: pickNum(gm, ['coverage'], 0, 1) }; // share of the creator's socials Motion reads (0.25 a platform)
        }).sort(function (a, b) { return a.position - b.position; });
        if (!rows.length) throw new Error('the leaderboard is empty');
        loadedAt.official = Date.now();
        var sig = JSON.stringify(rows.map(function (r) { return [r.id || r.key, r.position, r.delta, r.stars, r.score]; })) + (j.asOf || j.capturedAt || '');
        if (sig === sigs.official && !state.officialError) { renderStatus(); return; }
        sigs.official = sig;
        state.officialError = null;
        state.official = { asOf: j.asOf || j.capturedAt || '', rows: rows };
        rebuild();
        if (MS.refreshDetail) MS.refreshDetail();
      })
      .catch(function (e) { if (g !== gen.official) return; state.officialError = e.message; rebuild(); });
  }

  // One row per creator on the official leaderboard:
  //   stars     the game's star rating (1-8) when /api/official answers; estStars ≈ from rank as a fallback
  //   points    Motion Score scaled so the top = 1,000; from rank (#1 = 1,000 … last ≈ 1,000 / N) as a fallback
  // views over Motion's 3-day window on all platforms (X counts impressions); null when Motion has none
  function reachOf(m) {
    var v = [m.x && m.x.impressions, m.youtube && m.youtube.views, m.instagram && m.instagram.views, m.tiktok && m.tiktok.views]
      .filter(function (n) { return n != null; });
    return v.length ? v.reduce(function (a, n) { return a + n; }, 0) : null;
  }
  function buildBoard() {
    if (!state.official) return null;
    var rows = state.official.rows, N = rows.length, bands = state.cfg.starBands;
    var withScore = rows.filter(function (r) { return r.score != null; }).length;
    var hasScores = withScore >= N * 0.8, topScore = hasScores ? Math.max.apply(null, rows.map(function (r) { return r.score || 0; }).concat([1])) : 1;
    var statsBy = {}, met = state.metrics ? state.metrics.by : {};
    (state.stats ? state.stats.creators : []).forEach(function (c) { statsBy[c.key] = c; });
    var list = rows.map(function (r) {
      var s = statsBy[r.key] || null;
      var pct = N > 1 ? (N - r.position) / (N - 1) * 100 : 100, est = 1;
      bands.forEach(function (b, i) { if (pct >= b) est = i + 1; });
      var x = s ? (s.stats || []).filter(function (p) { return p.platform === 'x'; })[0] : null;
      var yt = s ? (s.stats || []).filter(function (p) { return p.platform === 'youtube'; })[0] : null;
      return {
        key: r.key, id: r.id || null, name: r.name, handle: r.handle || (s && s.handle) || r.name, hasX: !!(r.handle || (s && s.handle)),
        avatar: MS.pfp(r.id) || null,
        position: r.position, delta: r.delta, coverage: r.coverage,
        stars: r.stars || mineStars(r.key) || (s && s.stars != null ? s.stars : null), estStars: est, predictedStars: est,
        starsFrom: r.stars ? 'game' : mineStars(r.key) ? 'yours' : (s && s.stars != null) ? 'game' : null,
        // real scores when Motion publishes them (scaled so the top creator = 1,000), else value from rank
        points: hasScores ? Math.round(1000 * (r.score || 0) / topScore) : Math.round(1000 * (N - r.position + 1) / N), score: r.score,
        platforms: s ? s.platforms : [], x: x, yt: yt,
        perPost: x && x.posts > 0 ? x.views / x.posts : null,
        m: r.id && met[r.id] ? met[r.id] : null, reach: r.id && met[r.id] ? reachOf(met[r.id]) : null
      };
    });
    // rank history: each creator's positions over the logged snapshots, and the change since the lock
    var hist = state.history, lock = lastLock(new Date()), base = null;
    if (hist) {
      var idx = {};
      hist.names.forEach(function (n, i) { idx[n.toLowerCase()] = i; });
      var snaps = hist.snapshots;
      for (var k = snaps.length - 1; k >= 0; k--) if (Date.parse(snaps[k].t) <= lock.getTime()) { base = snaps[k]; break; }
      if (!base) base = snaps[0];
      list.forEach(function (c) {
        var i = idx[c.name.toLowerCase()];
        if (i == null) return;
        c.hi = i; // column of this creator in the history snapshots
        c.series =snaps.map(function (sn) { return { t: sn.t, p: sn.p[i] }; }).filter(function (x) { return x.p; });
        var b = base.p[i];
        c.basePos = b || null;
        c.weekChange = b ? b - c.position : null; // + = climbed
      });
      if (hasScores) usualLevels(list, snaps);
    }
    var onBoard = {};
    list.forEach(function (c) { onBoard[c.key] = true; });
    var extra = (state.stats ? state.stats.creators : []).filter(function (c) { return !onBoard[c.key]; })
      .map(function (c) { return c.handle; });
    // "at lock" only if the base snapshot is within 8 hours before the lock (snapshots come every 4 hours)
    var baseAt = base ? Date.parse(base.t) : null;
    return { list: list, extra: extra, N: N, hasScores: hasScores, lock: lock, baseT: base ? base.t : null, sinceLock: !!(base && baseAt <= lock.getTime() && lock.getTime() - baseAt <= 8 * 3600e3) };
  }

  // What each creator usually scores, from the saved ranks: every past rank is worth what that rank scores today.
  //   usual  average over the last HIST_DAYS days
  //   share  how much of that time they were at today's level (95% of it) or higher
  //   risk   for creators scoring RISK_FROM or more: is today's score their normal level (low) or a rare high (high)?
  // Tested on the ranks of 18 Nov - 6 Dec 2026 (creators scoring 500+, a week later): the low group lost 15% or more
  // about 1 time in 10, mid and high about 1 in 2. An even mix of today and usual was closer to the next score than either alone.
  var HIST_DAYS = 21, HIST_MIN = 42, RISK_FROM = 500;
  function usualLevels(list, snaps) {
    var curve = [], from = Date.now() - HIST_DAYS * 864e5;
    list.forEach(function (c) { curve[c.position] = c.points; });
    var at = function (p) { while (p > 0 && curve[p] == null) p--; return curve[p] || 0; };
    list.forEach(function (c) {
      var v = (c.series || []).filter(function (x) { return Date.parse(x.t) >= from; }).map(function (x) { return at(x.p); });
      if (v.length < HIST_MIN) return; // under a week of ranks says too little
      var share = v.filter(function (x) { return x >= c.points * 0.95; }).length / v.length;
      c.usual = Math.round(v.reduce(function (a, b) { return a + b; }, 0) / v.length);
      c.share = share;
      c.risk = c.points < RISK_FROM ? null : share >= 0.5 ? 'low' : share >= 0.2 ? 'mid' : 'high';
    });
  }
  // what a creator counts for in the builder: today's score, mixed with the usual one by the History slider
  function deckPoints(c) { var w = state.histWeight / 100; return w && c.usual != null ? c.points * (1 - w) + c.usual * w : c.points; }

  function rebuild() {
    stabCache = {};
    state.board = buildBoard();
    renderHow();
    renderAll();
    if (cpick) cpick.refresh();
  }

  /* ---------- render ---------- */
  function renderStatus() {
    var el = $('data-status'), o = state.official;
    el.classList.toggle('is-demo', !o);
    if (!o) {
      el.innerHTML = state.officialError
        ? 'Official leaderboard unavailable right now <button type="button" class="status-refresh" id="btn-refresh">Try again</button>'
        : 'Loading the official leaderboard…';
      return;
    }
    var stats = state.metrics
      ? 'Social stats from Motion · last 3 days, updated ' + fDay(state.metrics.asOf)
      : state.metricsError ? 'Social stats unavailable right now' : 'Loading social stats…';
    var stale = state.officialError || (state.metrics && state.metricsError) ? ' · couldn’t refresh just now, showing the last data' : '';
    el.innerHTML = esc('Creator ranks · updated ' + fTime(o.asOf) + ' · ' + o.rows.length + ' creators · ' + stats + stale) +
      ' <button type="button" class="status-refresh" id="btn-refresh">Refresh</button>';
  }
  function refreshAll() {
    $('data-status').textContent = 'Refreshing…';
    loadOfficial(); loadMetrics();
    if (state.cfg.apiUrl) { loadStats(); loadHistory(); }
  }
  function renderAll() {
    renderStatus();
    $('errors').innerHTML = !state.official && state.officialError
      ? '<div class="err">Couldn’t load Motion’s official leaderboard (' + esc(state.officialError) + '). Try again in a minute.</div>' : '';
    var has = !!state.board;
    ['lineup-section', 'ranking-section'].forEach(function (id) { $(id).hidden = !has && !!state.officialError; });
    if (has) { renderLineup(); renderMyLineup(); renderMovers(); renderRanking(); if (MS.tournament) MS.tournament.redraw(); }
    if (document.body.getAttribute('data-tab') === 'insights') renderInsights();
    if (document.body.getAttribute('data-tab') === 'map') renderMap();
    if (has && detailKey && $('detail').open) { // stats or history arrived
      var st = $('detail').scrollTop, hadFocus = $('detail').contains(document.activeElement);
      openDetail(detailKey, true); $('detail').scrollTop = st;
      if (hadFocus) $('detail').querySelector('.modal-x').focus();
    }
    if (pendingCreator && has) {
      var pc = pendingCreator.toLowerCase(), hit = state.board.list.filter(function (c) { return c.handle.toLowerCase() === pc || c.key === pc; })[0];
      if (hit) { pendingCreator = null; openDetail(hit.key); }
    }
  }

  function chipsFor(c) {
    return (c.platforms || []).filter(function (id) { return id !== 'x'; })
      .map(function (id) { var p = PLATFORM[id] || { label: id, short: id }; return '<span class="chip chip-pf" title="' + esc(p.label) + '">' + esc(p.short) + '</span>'; }).join('');
  }
  function deltaHtml(d) {
    return d > 0 ? '<span class="dl up">▲' + d + '</span>' : d < 0 ? '<span class="dl down">▼' + (-d) + '</span>' : '<span class="dl">–</span>';
  }
  function tierOf(c) { var s = c.stars != null ? c.stars : c.estStars; return s >= 7 ? 4 : s >= 5 ? 3 : s >= 4 ? 2 : s >= 2 ? 1 : 0; }

  /* ---------- build a deck ---------- */
  var myCards = {}; // creator key → best rarity you own
  try { myCards = JSON.parse(lsGet(LS_CARDS) || '{}') || {}; } catch (e) { myCards = {}; }
  Object.keys(myCards).forEach(function (k) { // older versions stored just the rarity
    if (typeof myCards[k] === 'string') myCards[k] = { r: myCards[k], s: null };
  });
  function mineStars(key) { return myCards[key] && myCards[key].s ? myCards[key].s : null; }
  function cardBoosts() {
    var out = {};
    Object.keys(myCards).forEach(function (k) { var b = state.cfg.cardBoosts[myCards[k].r]; if (b > 0) out[k] = b; });
    return out;
  }
  // every rarity you own per creator (known after a wallet import)
  function ownedAll() {
    var out = {};
    Object.keys(myCards).forEach(function (k) { if (Array.isArray(myCards[k].all)) out[k] = myCards[k].all; });
    return out;
  }
  function setHistWeight(v) {
    v = Math.round(Math.min(100, Math.max(0, Number(v) || 0)) / 25) * 25;
    if (v === state.histWeight) return;
    state.histWeight = v;
    if (v) lsSet(LS_HISTW, String(v)); else lsDel(LS_HISTW);
    renderLineup();
  }
  // One card from the Marketplace in place of one card of this deck: up to 3 swaps, each adding more points for a higher price
  var SWAP_MAX = 100; // dollars: these are small steps, not whale buys
  function swapsHtml(lu, caps) {
    var cfg = state.cfg, inDeck = {}, all = [];
    lu.picks.forEach(function (p) { inDeck[p.c.key] = 1; });
    state.board.list.forEach(function (c) {
      var f = c.id ? MS.sales.floors(c.id) : null, stars = c.stars != null ? c.stars : c.predictedStars;
      if (!f || stars == null) return;
      RARITIES.forEach(function (r, ri) {
        if (!f[r] || !(f[r].price > 0) || f[r].price > SWAP_MAX) return;
        var b = cfg.cardBoosts[r] || 1;
        lu.picks.forEach(function (p) {
          if (inDeck[c.key] && p.c.key !== c.key) return; // five different creators
          if (lu.stars - p.stars + stars > lu.cap) return;
          if (ri && caps[r] != null && lu.count[ri] - (p.ri === ri ? 1 : 0) + 1 > caps[r]) return;
          var gain = deckPoints(c) * b - deckPoints(p.c) * p.boost, today = c.points * b - p.c.points * p.boost;
          if (gain >= 20) all.push({ c: c, r: r, out: p.c, price: f[r].price, gain: gain, today: today });
        });
      });
    });
    all.sort(function (a, b) { return a.price - b.price || b.gain - a.gain; });
    var front = [], top = 0;
    all.forEach(function (s) { if (s.gain > top) { top = s.gain; front.push(s); } });
    if (!front.length) return '';
    // the cheapest step up, the biggest one, and the one between them with the most points per dollar
    var pick = [front[0]], rest = front.slice(1, -1).sort(function (a, b) { return b.gain / b.price - a.gain / a.price; });
    if (rest.length) pick.push(rest[0]);
    if (front.length > 1) pick.push(front[front.length - 1]);
    var was = MS.locks && MS.locks.standing ? MS.locks.standing(lu.score) : null;
    return '<div class="lineup-pack lineup-swaps"><p><b>One-card swaps</b> at today’s cheapest listings, up to $' + SWAP_MAX + ':</p><ul>' + pick.map(function (s) {
      var st = was ? MS.locks.standing(lu.score + s.today) : null;
      return '<li><b>$' + fUsd(s.price) + '</b> ' + esc(rarityLabel(s.r)) + ' @' + esc(s.c.handle) + (s.c === s.out ? ' instead of your ' : ' for ') + (s.c === s.out ? 'current card' : '@' + esc(s.out.handle)) +
        ' <em>+' + fInt(s.gain) + ' pts</em>' + (st && st.place < was.place ? ' · #' + was.place + ' → #' + st.place : '') + '</li>';
    }).join('') + '</ul><p>What the numbers say right now, not advice: scores and listings change. <b>DYOR.</b></p></div>';
  }
  function setStarCap(v) {
    v = Math.round(Math.min(CAP_MAX, Math.max(CAP_MIN, Number(v) || state.cfg.lineup.starCap)));
    if (v === state.cfg.lineup.starCap) { $('cap-num').value = v; return; }
    state.cfg.lineup.starCap = v;
    lsSet(LS_SET, JSON.stringify(savedSettings()));
    renderLineup();
  }

  function renderLineup() {
    var cfg = state.cfg, boosts = cardBoosts(), list = state.board.list;
    var useCards = Object.keys(boosts).length > 0;
    var rules = tourRules(), budget = state.budget;
    var rarityOf = {};
    Object.keys(myCards).forEach(function (k) { if (myCards[k].r) rarityOf[k] = myCards[k].r; });
    var floorsReady = !!(MS.sales && MS.sales.ready && MS.sales.ready());
    var lu = LU.best(list, cfg, useCards ? boosts : null, { onlyOwned: state.onlyMine, rarity: rarityOf, ownedAll: ownedAll(), value: deckPoints, caps: rules.caps,
      budget: budget, floors: floorsReady ? function (c) { return c.id ? MS.sales.floors(c.id) : null; } : null });
    var owned = list.filter(function (c) { return myCards[c.key] && myCards[c.key].r; }).length;
    var histReady = list.some(function (c) { return c.usual != null; }), hw = histReady ? state.histWeight : 0;
    $('lineup-title').textContent = 'Build a deck · ≤' + cfg.lineup.starCap + '★' + (budget ? ' · $' + fUsd(budget) : '');
    $('lineup-sub').textContent = 'Set a star cap and, if you like, how many dollars you’ll spend: the builder drafts the ' + cfg.lineup.size + ' creators with the best ' + (state.board.hasScores ? 'Motion Score' : 'rank-based value') + ' that fit, with card boosts and the tournament’s rarity limits. A planning draft: submit your lineup in Motion’s Homebase.';
    // The controls are drawn once, so dragging the slider isn't interrupted by re-rendering.
    if (!$('cap-range')) {
      $('lineup').innerHTML = '<div class="card-cut lineup-box">' +
        '<div class="wallet-box"><div class="wallet-head"><b id="wallet-title"></b><span class="muted" id="wallet-sub"></span></div>' +
        '<form class="wallet-form" id="wallet-form"' + (MS.wallet ? '' : ' hidden') + '><input type="text" id="wallet-in" placeholder="Paste your wallet address, 0x…" aria-label="Your wallet address" maxlength="60" autocomplete="off" autocapitalize="off" spellcheck="false">' +
          '<button type="submit" class="btn btn-pink" id="wallet-go"><span>Load my cards</span></button></form>' +
        '<div class="wallet-acts"><button type="button" class="link-btn" id="btn-cards"></button><button type="button" class="link-btn" id="wallet-again">Load another wallet</button>' +
          '<label class="only-mine" id="only-mine-box"><input type="checkbox" id="only-mine"> Only creators I own</label></div>' +
        '<p class="wallet-status" id="wallet-status" aria-live="polite"></p></div>' +
        '<div class="lineup-bar">' +
        '<label class="cap-ctl"><span>Star cap</span>' +
          '<input type="range" id="cap-range" min="' + CAP_MIN + '" max="' + CAP_MAX + '" step="1" aria-label="Star cap">' +
          '<input type="number" id="cap-num" min="' + CAP_MIN + '" max="' + CAP_MAX + '" step="1" inputmode="numeric" aria-label="Star cap, number"><b>★</b></label>' +
        '<label class="cap-ctl budget-ctl"><span>Budget</span><b>$</b><input type="number" id="budget-num" min="0" step="1" inputmode="decimal" placeholder="any" aria-label="Budget in dollars"></label>' +
        '<label class="cap-ctl hist-ctl" title="0 = today’s Motion Scores only. Further right = each creator’s usual level counts more."><span>History</span><input type="range" id="hist-range" min="0" max="100" step="25" aria-label="How much each creator’s history counts, percent"><b id="hist-out"></b></label>' +
        '<button type="button" class="btn btn-ghost" id="btn-config"><span>Boosts</span></button>' +
        '<span class="muted" id="lineup-mode"></span></div><div id="lineup-rules"></div><div id="lineup-body"></div></div>';
      if (budget) $('budget-num').value = budget;
    }
    $('lineup-rules').innerHTML = rulesHtml(rules, cfg.lineup.starCap);
    if (String($('cap-range').value) !== String(cfg.lineup.starCap)) $('cap-range').value = cfg.lineup.starCap;
    if (document.activeElement !== $('cap-num')) $('cap-num').value = cfg.lineup.starCap;
    // the wallet row: a field until cards are in, then what's loaded
    var showForm = !!MS.wallet && (!owned || state.walletAgain);
    $('wallet-title').textContent = owned ? 'Your cards: ' + owned + ' creator' + (owned === 1 ? '' : 's') : 'Build from your own cards';
    $('wallet-sub').textContent = showForm ? 'Just the public address: nothing to connect or sign. Your browser reads it from the blockchain, we don’t receive or save it.' : '';
    $('wallet-form').hidden = !showForm;
    $('btn-cards').textContent = owned ? 'Edit cards' : MS.wallet ? 'or add cards by hand' : 'Add cards by hand';
    $('wallet-again').hidden = !owned || !MS.wallet;
    $('wallet-again').textContent = state.walletAgain ? 'Keep these cards' : 'Load another wallet';
    $('only-mine-box').hidden = !owned;
    if (Number($('hist-range').value) !== state.histWeight) $('hist-range').value = state.histWeight;
    $('hist-range').disabled = !histReady;
    $('hist-out').textContent = !histReady ? '…' : hw ? hw + '%' : 'Off';
    $('only-mine').checked = state.onlyMine && !budget;
    $('only-mine').disabled = !useCards || !!budget;
    $('lineup-mode').textContent = budget
      ? 'Buying at today’s cheapest Marketplace listings' + (useCards ? ', plus the cards you own (free)' : '') + '. The builder picks which rarity to buy for each creator.' + (floorsReady ? '' : ' Loading prices…')
      : !useCards
      ? 'No cards loaded, so every creator counts with a Common 1× card.'
      : state.onlyMine ? 'Picking only from creators you have cards of, with each card’s Score Boost.'
      : 'Picking from everyone: your cards add their boosts, the rest count as Common 1×.';
    state.lastPicks = lu.error ? [] : lu.picks.map(function (p) { return p.c.key; });
    state.lastLu = lu.error ? null : lu;
    if (budget && !floorsReady) {
      $('lineup-body').innerHTML = '<div class="empty">' + (MS.sales && MS.sales.failed && MS.sales.failed()
        ? 'Couldn’t read Marketplace prices right now. Clear the budget to draft without prices, or try again in a minute.' : 'Loading Marketplace prices…') + '</div>';
      state.lastPicks = []; state.lastLu = null;
      return;
    }
    if (lu.error) { $('lineup-body').innerHTML = '<div class="empty">' + esc(lu.error) + '</div>'; return; }
    // the same deck at each creator's average score (see usualLevels), shown once every pick has one
    var avg = lu.picks.every(function (p) { return p.c.usual != null; }) ? lu.picks.reduce(function (a, p) { return a + p.c.usual * (p.boost || 1); }, 0) : null;
    var avgDiff = avg != null && lu.score > 0 ? Math.round((avg / lu.score - 1) * 100) : 0;
    $('lineup-body').innerHTML = (hw ? '<p class="lineup-warn lineup-hist"><span aria-hidden="true">ⓘ</span> ' + (hw === 100 ? 'Creators count at their <b>usual</b> score' : 'Creators count ' + (100 - hw) + '% by today’s score and ' + hw + '% by their <b>usual</b> one') + ', the average over the last ' + histDays() + ' days. ' +
      '<b>Risk</b> is marked from ' + RISK_FROM + ' points up: <b class="rk-low">low</b> = today’s score is their normal level, <b class="rk-mid">mid</b> = they reach it sometimes, <b class="rk-high">high</b> = a rare high for them. ' +
      'On ranks from 18 Nov to 6 Dec, low-risk creators lost 15% or more within a week about 1 time in 10, mid and high about 1 in 2. A short history, so a hint, not a forecast.</p>' :
      '<p class="lineup-warn"><span aria-hidden="true">ⓘ</span> Picks are based on creators’ scores so far. We don’t forecast how they’ll score in the tournament yet, so treat this as a starting point, not a prediction. Move <b>History</b> to count what creators usually score.</p>') +
      '<div class="lineup-picks">' +
      lu.picks.map(function (p) {
        var r = p.rarity;
        return '<button type="button" class="lineup-pick' + (r ? ' r-' + r : '') + '" data-key="' + esc(p.c.key) + '">' +
          '<span class="lp-top">' + avatarHtml(p.c, 34) + '<span class="lp-rank">#' + p.c.position + '</span></span>' +
          '<span class="lp-handle">@' + esc(p.c.handle) + '</span>' +
          '<span class="lp-meta"><b>' + (p.predicted ? '≈' : '') + p.stars + '★</b>' +
            (p.rarity && (budget || (useCards && r)) ? ' · ' + esc(rarityLabel(p.rarity)) + ' <b>' + p.boost + '×</b>' : '') + '</span>' +
          (budget ? '<span class="lp-buy">' + (p.owned ? 'yours' : '<b>$' + fUsd(p.cost) + '</b>' + (p.listing && p.listing.listed ? ' · ' + p.listing.listed + ' listed' : '')) + '</span>' : '') +
          (p.c.usual != null ? '<span class="lp-hist">' + (hw && p.c.risk ? '<i class="rk rk-' + p.c.risk + '" title="At this level or higher ' + Math.round(p.c.share * 100) + '% of the last ' + histDays() + ' days">' + p.c.risk + ' risk</i>' : '') +
            '<span>now ' + fInt(p.c.points) + ' · avg ' + fInt(p.c.usual) + '</span></span>' : '') +
        '</button>';
      }).join('') + '</div>' +
      '<div class="lineup-total"><span>' + (lu.usesPredicted ? 'Estimated stars' : 'Stars') + ' <b>' + (lu.usesPredicted ? '≈' : '') + lu.stars + ' / ' + lu.cap + '</b></span>' +
        (budget ? '<span>Cost <b>$' + fUsd(lu.cost) + ' / $' + fUsd(budget) + '</b></span>' : '') + '<span>Deck value' + (avg != null ? ' now' : '') + ' <b>' + fInt(lu.score) + '</b></span>' +
        (avg != null ? '<span title="The same deck at each creator’s average over the last ' + histDays() + ' days: every past rank counts as what that rank scores today">' + histDays() + '-day average <b>' + fInt(avg) + '</b>' + (avgDiff ? ' <small class="muted">' + (avgDiff > 0 ? '+' : '−') + Math.abs(avgDiff) + '%</small>' : '') + '</span>' : '') +
        (hw && hw < 100 ? '<span>With history <b>' + fInt(lu.valued) + '</b></span>' : '') +
        (MS.shareCard ? '<button type="button" class="btn btn-pink btn-share" data-share="draft"><span>Share as image</span></button>' : '') + '</div>' +
      standingHtml(lu.score) +
      (!budget && useCards && state.onlyMine && floorsReady ? swapsHtml(lu, rules.caps) : '') +
      (budget ? packValueHtml() : '') +
      '<p class="lineup-note muted">' + (state.board.hasScores ? 'The deck is valued by Motion’s creator scores (top creator = 1,000) × card boost. ' : 'Motion doesn’t publish creator scores yet, so the deck is valued by official rank (#1 = 1,000 … last ≈ ' + fInt(1000 / state.board.N) + ') × card boost. ') +
      (lu.usesPredicted ? '<b>Stars marked ≈ are estimated from rank</b>, so the real total may differ: add the stars your cards show with <b>Edit cards</b>. ' : '') +
      (budget ? 'Prices are the cheapest listing of each rarity on Motion’s Marketplace right now, checked every minute; a listing can sell or change before you buy. ' : '') +
      (avg != null ? 'The average is an estimate from saved ranks: every rank a creator held in the last ' + histDays() + ' days counts as what that rank scores today. If it’s well below the value now, the deck is riding a hot streak. ' : '') +
      'Rarity limits come from the tournament’s rules.</p>';
  }

  // The coming tournament's deck rules (Motion's tournament API, via /api/locks); until they load, the
  // first tournament's: 5 cards, 32★, at most 3 rare, 2 epic and 1 legendary.
  var TOUR_DEFAULT = { label: null, size: 5, starCap: 32, caps: { rare: 3, epic: 2, legendary: 1 } };
  var askedLocks = 0; // when the rules were last asked for: a failed load is retried a minute later on the next redraw
  function tourRules() {
    var r = MS.locks && MS.locks.rules ? MS.locks.rules() : null;
    if (!r && MS.locks && MS.locks.load && Date.now() - askedLocks > 60e3) { askedLocks = Date.now(); MS.locks.load(); }
    return r || TOUR_DEFAULT;
  }
  function rulesHtml(r, cap) {
    var caps = ['rare', 'epic', 'legendary'].filter(function (k) { return r.caps[k] != null; })
      .map(function (k) { return r.caps[k] + ' ' + k; }).join(' · ');
    var dates = r.startsAt ? ' (' + new Date(r.startsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) + '–' + new Date(r.endsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) + ')' : '';
    return '<p class="lineup-rules"><b>Tournament' + esc(dates) + ':</b> ' + r.size + ' creators, up to <b>' + r.starCap + '★</b>' + (caps ? ', at most ' + esc(caps) : '') + '.' +
      (r.locksAt && Date.parse(r.locksAt) > Date.now() ? ' Lineups lock ' + esc(fTime(r.locksAt)) + '.' : '') +
      (cap !== r.starCap ? ' <button type="button" class="status-refresh" id="cap-tour" data-cap="' + r.starCap + '">Use ' + r.starCap + '★</button>' : '') + '</p>';
  }
  // What a pack's 7 random cards would cost at today's cheapest listings, using the docs' drop rates:
  // each card is a star group (docs rate, split evenly over its creators) × a rarity (docs rate).
  // Rarities with no listing are left out and the rest scaled up; null when too little is listed to say.
  function packValue() {
    var d = MS.packs && MS.packs.docs, list = state.board && state.board.list;
    if (!d || !list || !(MS.sales && MS.sales.ready && MS.sales.ready())) return null;
    var tiers = {}, RARS = ['common', 'rare', 'epic', 'legendary'], ev = 0, covered = 0;
    list.forEach(function (c) { if (c.id && c.stars >= 1 && c.stars <= 8) (tiers[c.stars] = tiers[c.stars] || []).push(c); });
    Object.keys(tiers).forEach(function (t) {
      tiers[t].forEach(function (c) {
        var f = MS.sales.floors(c.id) || {};
        RARS.forEach(function (r, i) {
          var p = d.stars[t - 1] / 100 / tiers[t].length * d.rarity[i] / 100;
          if (f[r] && f[r].price > 0) { ev += p * f[r].price; covered += p; }
        });
      });
    });
    return covered >= 0.5 ? { pack: ev / covered * d.cards, price: d.price, cards: d.cards } : null;
  }
  // where this deck would land among the lineups already locked for the tournament (all valued on today's
  // Motion Scores, the same way the game adds up a lineup), and that place's prize from Motion's table
  function standingHtml(points) {
    if (!state.board || !state.board.hasScores || !MS.locks || !MS.locks.standing) return '';
    var st = MS.locks.standing(points);
    if (!st) return '';
    var won = st.prize ? ' → <b>' + esc(st.prizeText) + '</b>' : st.paid ? ', outside the top ' + st.paid + ' who get prizes' : '';
    // what each prize step takes today, and how far this deck is from it
    var tiers = (st.tiers || []).map(function (x) {
      return '<li class="' + (x.reached ? 'is-in' : '') + '"><b>Top ' + x.top + '</b>' +
        '<span class="lt-floor">' + (x.floor > 0 ? 'over ' + fInt(x.floor) + ' pts' : 'any score') + '</span>' +
        '<span class="lt-prize">' + esc(x.prize) + '</span>' +
        '<span class="lt-me">' + (x.reached ? '✓ in' : '−' + fInt(x.short) + ' pts') + '</span></li>';
    }).join('');
    return '<div class="lineup-pack lineup-place"><p><span aria-hidden="true">🏆</span> Against the ' + fInt(st.of - 1) + ' lineup' + (st.of === 2 ? '' : 's') + ' locked so far, this deck would place about <b>#' + st.place + ' of ' + fInt(st.of) + '</b> at today’s Motion Scores' + won + '.' +
      (st.short ? ' <b>' + fInt(st.short) + ' pts</b> more would pass #' + (st.place - 1) + (st.nextPrize && st.nextPrize !== st.prizeText ? ' (' + esc(st.nextPrize) + ')' : '') + '.' : ' That’s first place.') + ' ' +
      'The tournament scores ' + esc(fDay(st.startsAt)) + ' on, and more lineups will come in, so the real place will differ. <a href="#locks">Top 50 →</a></p>' +
      (tiers ? '<p class="lt-head">Score each prize step takes right now:</p><ul class="lineup-tiers">' + tiers + '</ul>' : '') + '</div>';
  }
  function packValueHtml() {
    var v = packValue();
    if (!v) return '';
    return '<p class="lineup-pack"><b>Packs:</b> a Starter Pack is $' + v.price + ' for ' + v.cards + ' random cards. At the cheapest listings right now (updates as they change) those cards would cost about <b>$' +
      fInt(v.pack) + '</b> on average, but you can’t choose the creators, much of that comes from the chance of a rare or better, and thin listings may not sell at these prices. <b>DYOR.</b></p>';
  }
  function fUsd(v) { v = +v || 0; return v >= 100 || v === Math.round(v) ? Math.round(v).toLocaleString('en-US') : v.toFixed(2); }
  function setBudget(v) {
    v = Number(v);
    state.budget = v > 0 ? Math.min(1e6, v) : null;
    if (state.budget) lsSet(LS_BUDGET, String(state.budget)); else lsDel(LS_BUDGET);
    renderLineup();
  }

  function histDays() { // days of rank history behind "usual"
    var s = state.history && state.history.snapshots;
    return s && s.length ? Math.min(HIST_DAYS, Math.max(1, Math.round((Date.now() - Date.parse(s[0].t)) / 864e5))) : HIST_DAYS;
  }
  // My cards from a wallet: read from the blockchain in this browser (js/wallet.js), replaces the list
  function importWallet() {
    var inp = $('wallet-in'), btn = $('wallet-go'), addr = inp.value.trim();
    var say = function (s, bad) { var el = $('wallet-status'); if (el) { el.textContent = s; el.classList.toggle('err-text', !!bad); } };
    if (!MS.wallet.valid(addr)) { say('That doesn’t look like a wallet address: it starts with 0x and has 42 characters.', true); inp.focus(); return; }
    btn.disabled = true; say('Reading your cards from the blockchain…');
    MS.wallet.read(addr).then(function (got) {
      var by = {}, next = {}, total = 0;
      state.board.list.forEach(function (c) { if (c.id) by[c.id] = c; });
      got.forEach(function (g) {
        var c = by[g.id];
        if (!c) return;
        total += g.n;
        var m = next[c.key] || (next[c.key] = { r: '', s: null, all: [] });
        m.all.push(g.rarity);
        if (!m.r || RARITIES.indexOf(g.rarity) > RARITIES.indexOf(m.r)) m.r = g.rarity;
      });
      btn.disabled = false;
      if (!total) { say('No Motion cards in this wallet. Use the address your Motion account shows.', true); return; }
      myCards = next; state.walletAgain = false; inp.value = '';
      saveCards();
      $('btn-cards').focus({ preventScroll: true }); // the field it was in is hidden now
      say('Loaded ' + total + ' card' + (total === 1 ? '' : 's') + ' of ' + Object.keys(next).length + ' creators. ' + (state.budget ? 'They’re free in the deck below; your $' + fUsd(state.budget) + ' budget buys the rest.' : 'Your best deck is below.'));
    }).catch(function () { btn.disabled = false; say('Couldn’t read the blockchain right now. Please try again.', true); });
  }
  function fillCards() {
    var dlg = $('cards');
    Array.prototype.forEach.call(dlg.querySelectorAll('select[data-card]'), function (s) { s.value = myCards[s.dataset.card] ? myCards[s.dataset.card].r || '' : ''; });
    Array.prototype.forEach.call(dlg.querySelectorAll('select[data-stars]'), function (s) { s.value = myCards[s.dataset.stars] && myCards[s.dataset.stars].s ? String(myCards[s.dataset.stars].s) : ''; });
  }

  function openCards() {
    var list = state.board.list.slice().sort(function (a, b) { return a.handle.localeCompare(b.handle); });
    var b = state.cfg.cardBoosts;
    var opts = '<option value="">— none</option>' + RARITIES.map(function (r) {
      return '<option value="' + r + '">' + rarityLabel(r) + ' ' + b[r] + '×</option>';
    }).join('');
    var starOpts = '<option value="">★ ?</option>' + [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return '<option value="' + n + '">' + n + '★</option>'; }).join('');
    var dlg = $('cards');
    dlg.innerHTML = '<div class="modal-head"><h2 id="cards-title">My cards</h2><button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>' +
      '<div class="modal-body"><p class="muted">For each creator you own, pick your rarest card and the stars the game shows on it. The deck builder then uses only these creators, with their boosts and real stars. Saved in this browser only.</p>' +
      '<input type="search" id="cards-filter" class="cards-filter" placeholder="Search creators" aria-label="Search creators" autocomplete="off">' +
      '<p class="cards-empty muted" id="cards-empty" hidden>No creators match your search. <button type="button" class="status-refresh" id="cards-search-clear">Clear search</button></p>' +
      '<div class="cards-list">' + list.map(function (c) {
        return '<label class="cards-row" data-name="' + esc((c.handle + ' ' + c.name).toLowerCase()) + '"><span>@' + esc(c.handle) + ' <small class="muted">#' + c.position + '</small></span>' +
          '<span class="cards-sel"><select data-card="' + esc(c.key) + '" aria-label="Card rarity for @' + esc(c.handle) + '">' + opts + '</select>' +
          '<select data-stars="' + esc(c.key) + '" aria-label="Stars for @' + esc(c.handle) + '">' + starOpts + '</select></span></label>';
      }).join('') + '</div></div>' +
      '<div class="cfg-actions"><button type="button" class="btn btn-ghost" id="cards-clear"><span>Clear all</span></button>' +
      '<button type="button" class="btn btn-pink" data-close><span>Done</span></button></div>';
    fillCards();
    dlg.showModal();
  }
  function saveCards() { lsSet(LS_CARDS, JSON.stringify(myCards)); rebuild(); }

  /* ---------- rank history: sparklines and movers ---------- */
  function moveText(d) { return d > 0 ? '<span class="dl up">▲' + d + '</span>' : d < 0 ? '<span class="dl down">▼' + (-d) + '</span>' : '<span class="dl">–</span>'; }
  // Rank over the logged snapshots; #1 at the top. Needs at least two points.
  function sparkline(c, w, h, big) {
    var pts = c.series || [];
    if (pts.length < 2) return '';
    var t0 = Date.parse(pts[0].t), t1 = Date.parse(pts[pts.length - 1].t), span = Math.max(1, t1 - t0);
    var ps = pts.map(function (x) { return x.p; }), lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
    if (hi - lo < 4) { var mid = (hi + lo) / 2; lo = mid - 2; hi = mid + 2; }
    var pad = big ? 8 : 2;
    var xy = pts.map(function (x) {
      return [pad + (Date.parse(x.t) - t0) / span * (w - 2 * pad), pad + (x.p - lo) / (hi - lo) * (h - 2 * pad)];
    });
    var d = xy.map(function (q, i) { return (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join(' ');
    var last = xy[xy.length - 1];
    var up = c.weekChange != null ? c.weekChange : pts[0].p - pts[pts.length - 1].p; // same reference as Movers
    return '<svg class="spark' + (big ? ' spark-big' : '') + (up > 0 ? ' up' : up < 0 ? ' down' : '') + '" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" aria-hidden="true">' +
      '<path d="' + d + '"/><circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="' + (big ? 4 : 2.2) + '"/></svg>';
  }

  var mvPeriod = /[?&]movers=day\b/.test(location.search) ? 'day' : 'week'; // ?movers=day opens on the 24-hour view
  function renderMovers() {
    var el = $('movers'), b = state.board;
    if (!el) return;
    if (!state.history) {
      el.innerHTML = state.historyError
        ? '<div class="movers-empty muted">Rank history isn’t available yet. Movers will show up here once snapshots of the official leaderboard are collected.</div>'
        : '<div class="movers-empty muted">Loading rank history…</div>';
      return;
    }
    // Each row: { c, base, ch, pts }. Week = since Monday's lock; day = since the snapshot about 24 hours before the latest one.
    var snaps = state.history.snapshots, rows, since, nSnaps;
    if (mvPeriod === 'day') {
      var lastT = Date.parse(snaps[snaps.length - 1].t), dayBase = snaps[0];
      for (var k = snaps.length - 1; k >= 0; k--) if (Date.parse(snaps[k].t) <= lastT - 23 * 3600e3) { dayBase = snaps[k]; break; }
      var dayT = Date.parse(dayBase.t);
      rows = b.list.filter(function (c) { return c.hi != null && dayBase.p[c.hi]; }).map(function (c) {
        var p0 = dayBase.p[c.hi];
        return { c: c, base: p0, ch: p0 - c.position, pts: (c.series || []).filter(function (x) { return Date.parse(x.t) >= dayT; }) };
      });
      since = 'last 24 hours (since ' + esc(fTime(dayBase.t)) + ')';
      nSnaps = snaps.filter(function (s) { return Date.parse(s.t) > dayT; }).length;
    } else {
      rows = b.list.filter(function (c) { return c.weekChange != null; }).map(function (c) { return { c: c, base: c.basePos, ch: c.weekChange, pts: c.series }; });
      since = b.sinceLock ? 'since Monday’s lock (' + esc(fTime(b.lock.toISOString())) + ')' : 'since ' + esc(fTime(b.baseT)) + ', when tracking started';
      nSnaps = snaps.length;
    }
    if (!rows.length) { el.innerHTML = '<div class="movers-empty muted">Not enough rank history to compare yet. Movers show up after the next leaderboard update.</div>'; return; }
    var up = rows.filter(function (r) { return r.ch > 0; }).sort(function (x, y) { return y.ch - x.ch || x.c.position - y.c.position; }).slice(0, 5);
    var down = rows.filter(function (r) { return r.ch < 0; }).sort(function (x, y) { return x.ch - y.ch || x.c.position - y.c.position; }).slice(0, 5);
    var item = function (r) {
      var c = r.c;
      return '<button type="button" class="mv-item" data-key="' + esc(c.key) + '"><span class="mv-move">' + moveText(r.ch) + '</span>' +
        '<span class="mv-who">' + avatarHtml(c, 28) + '<span>@' + esc(c.handle) + '<small>#' + r.base + ' → #' + c.position + '</small></span></span>' +
        sparkline({ series: r.pts, weekChange: r.ch }, 70, 20) + '</button>';
    };
    var seg = '<div class="seg mv-seg" role="group" aria-label="Period">' + [['week', 'This week'], ['day', '24 hours']].map(function (p) {
      return '<button type="button" class="seg-btn' + (mvPeriod === p[0] ? ' active' : '') + '" data-mv="' + p[0] + '" aria-pressed="' + (mvPeriod === p[0]) + '">' + p[1] + '</button>';
    }).join('') + '</div>';
    el.innerHTML = '<div class="movers card-cut"><div class="movers-head"><h3>Movers</h3><span class="muted">' + since + ' · ' + nSnaps + ' snapshots</span>' + seg + '</div>' +
      (up.length || down.length
        ? '<div class="movers-cols"><div><h4 class="up">Climbing</h4>' + (up.map(item).join('') || '<p class="muted">Nobody yet.</p>') + '</div>' +
          '<div><h4 class="down">Falling</h4>' + (down.map(item).join('') || '<p class="muted">Nobody yet.</p>') + '</div></div>'
        : '<p class="muted">No rank changes yet. Motion updates the leaderboard about every 4 hours.</p>') + '</div>';
  }

  /* ---------- my lineup this week ---------- */
  // Saved as { lock, picks }: the week it was picked for (older versions saved just the picks).
  try {
    var savedLu = JSON.parse(lsGet(LS_LINEUP) || '[]');
    var luPicks = Array.isArray(savedLu) ? savedLu : savedLu && Array.isArray(savedLu.picks) ? savedLu.picks : [];
    state.lineup = luPicks.filter(function (k) { return typeof k === 'string'; }).slice(0, 5);
    state.lineupLock = savedLu && !Array.isArray(savedLu) && typeof savedLu.lock === 'string' ? savedLu.lock : null;
  } catch (e) { state.lineup = []; state.lineupLock = null; }
  function saveLineup() {
    state.lineupLock = lastLock(new Date()).toISOString();
    lsSet(LS_LINEUP, JSON.stringify({ lock: state.lineupLock, picks: state.lineup }));
    renderMyLineup();
  }
  function renderMyLineup() {
    var el = $('mylineup'), b = state.board;
    if (!el || !b) return;
    var by = {};
    b.list.forEach(function (c) { by[c.key] = c; });
    var picks = state.lineup.map(function (k) { return by[k]; }).filter(Boolean);
    var gone = state.lineup.filter(function (k) { return !by[k]; });
    var oldWeek = picks.length && state.lineupLock && Date.parse(state.lineupLock) < b.lock.getTime() - 3600e3;
    var notes = (oldWeek ? '<p class="ml-note">These are your picks for the week of ' + esc(new Date(state.lineupLock).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })) +
        '. Pick this week’s five, or <button type="button" class="link-btn" id="ml-keep">keep them for this week</button>.</p>' : '') +
      (gone.length ? '<p class="ml-note">Not on the leaderboard anymore: ' + gone.map(function (k) {
        return '@' + esc(k) + ' <button type="button" class="link-btn" data-ml-remove="' + esc(k) + '">remove</button>';
      }).join(', ') + '</p>' : '');
    var boost = function (c) { var m = myCards[c.key]; return m && m.r ? state.cfg.cardBoosts[m.r] || 1 : 1; };
    var valueAt = function (pos) { return Math.round(1000 * (b.N - pos + 1) / b.N); };
    var head = '<div class="ml-head"><h3>My lineup this week</h3>' +
      '<span class="ml-actions"><button type="button" class="btn btn-ghost" id="ml-use"><span>Use this draft</span></button>' +
      '<button type="button" class="btn btn-ghost" id="ml-edit"><span>Pick creators</span></button>' +
      (picks.length ? '<button type="button" class="btn btn-ghost" id="ml-clear"><span>Clear</span></button>' : '') +
      (picks.length && MS.shareCard ? '<button type="button" class="btn btn-pink" data-share="mine"><span>Share as image</span></button>' : '') + '</span></div>';
    if (!picks.length) {
      el.innerHTML = '<div class="card-cut ml-box">' + head + notes + '<p class="muted">Track the five you submitted: see how their official ranks move through the week, from Monday’s lock to Friday’s results. Saved in this browser.</p></div>';
      return;
    }
    // the change compares the same cards: only those with a rank at the base snapshot
    var withBase = picks.filter(function (c) { return c.basePos; }), hasBase = withBase.length > 0;
    var nowVal = 0, baseVal = 0, nowSame = 0;
    var rows = picks.map(function (c) {
      var bst = boost(c);
      nowVal += valueAt(c.position) * bst;
      if (c.basePos) { baseVal += valueAt(c.basePos) * bst; nowSame += valueAt(c.position) * bst; }
      return '<tr data-key="' + esc(c.key) + '"><td class="ml-who"><button type="button" class="tbl-who" data-key="' + esc(c.key) + '">' + avatarHtml(c, 26) + '@' + esc(c.handle) + '</button></td><td>' + starsText(c) + '</td><td>' + (c.basePos ? '#' + c.basePos : '—') + '</td><td><b>#' + c.position + '</b></td><td>' +
        (c.weekChange != null ? moveText(c.weekChange) : '—') + '</td><td>' + sparkline(c, 80, 20) + '</td></tr>';
    }).join('');
    var label = b.sinceLock ? 'At lock' : (b.baseT ? 'Since ' + esc(fTime(b.baseT)) : 'At lock');
    el.innerHTML = '<div class="card-cut ml-box">' + head + notes +
      '<div class="tbl-wrap"><table class="tbl ml-tbl"><thead><tr><th>Creator</th><th>Stars</th><th>' + label + '</th><th>Now</th><th>Change</th><th>Trend</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="lineup-total"><span>Deck value now <b>' + fInt(nowVal) + '</b></span>' +
      (hasBase ? '<span>' + label + ' <b>' + fInt(baseVal) + '</b></span><span>Change <b>' + (nowSame - baseVal >= 0 ? '+' : '−') + fInt(Math.abs(nowSame - baseVal)) + '</b>' +
        (withBase.length < picks.length ? ' <small class="muted">(' + withBase.length + ' of ' + picks.length + ' cards have history)</small>' : '') + '</span>' : '') + '</div>' +
      (state.history ? '' : '<p class="muted">Rank history is still loading or not collected yet, so changes appear once snapshots exist.</p>') + '</div>';
  }
  function openLineupPicker() {
    var list = state.board.list.slice().sort(function (a, b) { return a.position - b.position; });
    var dlg = $('lineup-dlg');
    dlg.innerHTML = '<div class="modal-head"><h2 id="lineup-dlg-title">My lineup</h2><button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>' +
      '<div class="modal-body"><p class="muted">Pick the five creators you submitted this week (<span id="ml-count">' + state.lineup.length + '</span>/5).</p>' +
      '<input type="search" id="ml-filter" class="cards-filter" placeholder="Search creators" aria-label="Search creators" autocomplete="off">' +
      '<div class="cards-list">' + list.map(function (c) {
        return '<label class="cards-row" data-name="' + esc((c.handle + ' ' + c.name).toLowerCase()) + '"><span>@' + esc(c.handle) + ' <small class="muted">#' + c.position + '</small></span>' +
          '<input type="checkbox" data-ml="' + esc(c.key) + '"' + (state.lineup.indexOf(c.key) >= 0 ? ' checked' : '') + ' aria-label="Pick @' + esc(c.handle) + '"></label>';
      }).join('') + '</div></div>' +
      '<div class="cfg-actions"><button type="button" class="btn btn-pink" data-close><span>Done</span></button></div>';
    syncPickerLimit();
    dlg.showModal();
  }
  /* ---------- share a deck as an image (js/share-card.js draws it) ---------- */
  function sharePick(c, boost, rarity) {
    var r = rarity || (myCards[c.key] && myCards[c.key].r);
    return { name: c.name, handle: c.handle, avatar: c.avatar, position: c.position,
      stars: c.stars != null ? c.stars : c.estStars, predicted: c.stars == null, rarity: r || null, boost: r ? boost || state.cfg.cardBoosts[r] : null };
  }
  function shareDeck(kind) {
    var b = state.board, day = new Date(state.official.asOf || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    if (kind === 'draft') {
      var lu = state.lastLu;
      if (!lu) return null;
      return { title: 'My Motion deck', sub: '≤' + lu.cap + '★ star cap · official ranks of ' + day,
        picks: lu.picks.map(function (p) { return sharePick(p.c, p.boost, p.rarity); }),
        totals: [['Deck value', fInt(lu.score)], ['Stars', (lu.usesPredicted ? '≈' : '') + lu.stars + '/' + lu.cap]].concat(lu.budget ? [['Cost', '$' + fUsd(lu.cost)]] : []),
        note: lu.usesPredicted ? '≈ stars estimated from rank until the game shows them' : '',
        tweet: 'My Motion deck: ' + lu.picks.map(function (p) { return '@' + p.c.handle; }).join(' ') + '\n\nBuilt with motion-scout.vercel.app by @MotionScout #Mogathon' };
    }
    var by = {};
    b.list.forEach(function (c) { by[c.key] = c; });
    var picks = state.lineup.map(function (k) { return by[k]; }).filter(Boolean);
    if (!picks.length) return null;
    var valueAt = function (pos) { return Math.round(1000 * (b.N - pos + 1) / b.N); };
    var bst = function (c) { var m = myCards[c.key]; return m && m.r ? state.cfg.cardBoosts[m.r] || 1 : 1; };
    var now = 0, then = 0, same = 0, moved = picks.some(function (c) { return c.basePos; });
    picks.forEach(function (c) { now += valueAt(c.position) * bst(c); if (c.basePos) { then += valueAt(c.basePos) * bst(c); same += valueAt(c.position) * bst(c); } });
    var ch = same - then, stars = picks.reduce(function (a, c) { return a + (c.stars != null ? c.stars : c.estStars); }, 0);
    return { title: 'My lineup this week', sub: 'Official ranks of ' + day + (b.sinceLock ? ' · change since Monday’s lock' : ''),
      picks: picks.map(function (c) { return sharePick(c); }),
      totals: moved ? [['Since lock', (ch >= 0 ? '+' : '−') + fInt(Math.abs(ch))], ['Deck value', fInt(now)]] : [['Deck value', fInt(now)], ['Stars', '≈' + stars]],
      note: picks.some(function (c) { return c.stars == null; }) ? '≈ stars estimated from rank until the game shows them' : '',
      tweet: 'My Motion lineup this week: ' + picks.map(function (c) { return '@' + c.handle; }).join(' ') + '\n\nTracking it on motion-scout.vercel.app by @MotionScout #Mogathon' };
  }
  var shareBlob = null;
  function openShare(kind) {
    var deck = shareDeck(kind), dlg = $('share-dlg');
    if (!deck || !dlg) return;
    shareBlob = null;
    var canFile = false;
    try { canFile = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })); } catch (e) { canFile = false; }
    var canCopy = !!(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write);
    dlg.innerHTML = '<div class="modal-head"><h2 id="share-title">Share your deck</h2><button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>' +
      '<div class="modal-body"><div class="share-prev" id="share-prev"><span class="muted">Drawing the card…</span></div>' +
      '<p class="muted share-tip">X can’t attach an image from a link: save or copy the card, then add it to your post.</p></div>' +
      '<div class="cfg-actions share-actions">' +
        (canFile ? '<button type="button" class="btn btn-pink" data-share-do="share" disabled><span>Share…</span></button>' : '') +
        '<button type="button" class="btn ' + (canFile ? 'btn-ghost' : 'btn-pink') + '" data-share-do="save" disabled><span>Save image</span></button>' +
        (canCopy ? '<button type="button" class="btn btn-ghost" data-share-do="copy" disabled><span>Copy image</span></button>' : '') +
        '<a class="btn btn-ghost" target="_blank" rel="noopener" href="https://x.com/intent/post?text=' + encodeURIComponent(deck.tweet) + '"><span>Post on X</span></a>' +
      '</div><p class="share-status muted" id="share-status" aria-live="polite"></p>';
    dlg.showModal();
    MS.shareCard.draw(deck).then(function (cv) {
      cv.toBlob(function (blob) {
        if (!blob) { $('share-status').textContent = 'Couldn’t draw the card in this browser.'; return; }
        shareBlob = blob;
        var url = URL.createObjectURL(blob);
        $('share-prev').innerHTML = '<img src="' + url + '" alt="Your deck as a card: ' + esc(deck.picks.map(function (p) { return '@' + p.handle; }).join(', ')) + '">';
        Array.prototype.forEach.call(dlg.querySelectorAll('[data-share-do]'), function (x) { x.disabled = false; });
      }, 'image/png');
    }).catch(function () { $('share-status').textContent = 'Couldn’t draw the card. Please try again.'; });
  }
  function shareAction(what) {
    if (!shareBlob) return;
    var name = 'motion-deck.png', st = $('share-status');
    if (what === 'save') {
      var a = document.createElement('a'), url = URL.createObjectURL(shareBlob);
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      st.textContent = 'Saved ' + name + '.';
    } else if (what === 'copy') {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': shareBlob })])
        .then(function () { st.textContent = 'Copied. Paste it into your post.'; }, function () { st.textContent = 'Couldn’t copy here. Use Save image instead.'; });
    } else if (what === 'share') {
      navigator.share({ files: [new File([shareBlob], name, { type: 'image/png' })], text: 'Built with motion-scout.vercel.app by @MotionScout #Mogathon' })
        .catch(function () { /* closed the share sheet */ });
    }
  }
  function syncPickerLimit() {
    var full = state.lineup.length >= 5;
    Array.prototype.forEach.call($('lineup-dlg').querySelectorAll('input[data-ml]'), function (i) { i.disabled = full && !i.checked; });
    if ($('ml-count')) $('ml-count').textContent = state.lineup.length;
  }

  /* ---------- avatars and big charts ---------- */
  // Profile pictures come from Motion's public leaderboard; initials show if one doesn't load.
  function avatarHtml(c, size) {
    var initials = String(c.name || c.handle || '?').split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase();
    return '<span class="ava" style="width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.38) + 'px" aria-hidden="true"><i>' + esc(initials) + '</i>' +
      (c.avatar ? '<img src="' + esc(c.avatar) + '" alt="" loading="lazy" decoding="async" onerror="this.remove()">' : '') + '</span>';
  }
  function shortTime(iso) {
    var t = Date.parse(iso);
    return isFinite(t) ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  }
  // Rank over every logged snapshot, #1 at the top, with axes, points and Monday's lock.
  function rankChart(c) {
    var pts = c.series || [];
    if (pts.length < 2) return '<p class="muted">The trend appears after the next leaderboard update (Motion updates about every 4 hours).</p>';
    var narrow = window.innerWidth < 700, W = narrow ? 560 : 900, H = narrow ? 300 : 240, L = narrow ? 54 : 46, R = 16, T = 16, B = 34;
    var t0 = Date.parse(pts[0].t), t1 = Date.parse(pts[pts.length - 1].t), span = Math.max(1, t1 - t0);
    var ps = pts.map(function (x) { return x.p; }), best = Math.min.apply(null, ps), worst = Math.max.apply(null, ps);
    var lo = Math.max(1, best - 2), hi = worst + 2;
    var X = function (t) { return L + (Date.parse(t) - t0) / span * (W - L - R); };
    var Y = function (p) { return T + (p - lo) / (hi - lo) * (H - T - B); };
    var ticks = [lo, Math.round((lo + hi) / 2), hi];
    var grid = ticks.map(function (p) {
      return '<line class="ch-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(p).toFixed(1) + '" y2="' + Y(p).toFixed(1) + '"/>' +
        '<text class="ch-ax" x="' + (L - 8) + '" y="' + (Y(p) + 4).toFixed(1) + '" text-anchor="end">#' + p + '</text>';
    }).join('');
    var xl = [pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]].filter(function (x, i, a) { return a.indexOf(x) === i; }).map(function (x, i, a) {
      return '<text class="ch-ax" x="' + X(x.t).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="' + (i === 0 ? 'start' : i === a.length - 1 ? 'end' : 'middle') + '">' + esc(shortTime(x.t)) + '</text>';
    }).join('');
    var lock = state.board && state.board.lock ? state.board.lock.getTime() : null, lockLine = '';
    if (lock && lock > t0 && lock < t1) {
      var lx = X(new Date(lock).toISOString()).toFixed(1);
      lockLine = '<line class="ch-lock" x1="' + lx + '" x2="' + lx + '" y1="' + T + '" y2="' + (H - B) + '"/><text class="ch-ax ch-lock-t" x="' + lx + '" y="' + (T + 10) + '" text-anchor="middle">lock</text>';
    }
    var line = pts.map(function (x, i) { return (i ? 'L' : 'M') + X(x.t).toFixed(1) + ' ' + Y(x.p).toFixed(1); }).join(' ');
    var area = line + ' L' + X(pts[pts.length - 1].t).toFixed(1) + ' ' + (H - B) + ' L' + X(pts[0].t).toFixed(1) + ' ' + (H - B) + ' Z';
    var dots = pts.map(function (x) { return '<circle class="ch-dot" cx="' + X(x.t).toFixed(1) + '" cy="' + Y(x.p).toFixed(1) + '" r="3.5"/>'; }).join('');
    var tips = pts.map(function (x, i) {
      var d = i ? pts[i - 1].p - x.p : null;
      var ch = d == null ? 'first snapshot' : d > 0 ? '<span class="pos">▲' + d + '</span> since the update before' : d < 0 ? '<span class="neg">▼' + (-d) + '</span> since the update before' : 'no change';
      return [+X(x.t).toFixed(1), +Y(x.p).toFixed(1), '<small>' + esc(shortTime(x.t)) + '</small><b>#' + x.p + '</b><span>' + ch + '</span>'];
    });
    var up = c.weekChange != null ? c.weekChange : pts[0].p - pts[pts.length - 1].p;
    return chartWrap(tips, W, '<svg class="rank-chart' + (up > 0 ? ' up' : up < 0 ? ' down' : '') + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Rank of @' + esc(c.handle) + ' over time, from #' + pts[0].p + ' to #' + pts[pts.length - 1].p + '">' +
      grid + lockLine + '<path class="ch-area" d="' + area + '"/><path class="ch-line" d="' + line + '"/>' + dots + xl +
      '<line class="ch-cross" x1="0" x2="0" y1="' + T + '" y2="' + (H - B) + '"/><circle class="ch-hot" r="7" cx="-20" cy="-20"/></svg>');
  }
  /* Rank or Motion Score over time on the creator page: one chart, a switch above it. The rank comes from the hourly
   * log of the official leaderboard; the score from the snapshots saved a few times a day (/api/scores, loaded on first use). */
  var trendMode = 'rank', scoreHist = {}, trendC = null; // scoreHist: id → { points } | 'loading' | 'error'
  function trendSection(c) {
    trendC = c;
    var seg = '<div class="seg d-trend-seg" role="group" aria-label="Chart">' + [['rank', 'Rank'], ['score', 'Motion Score']].map(function (m) {
      return '<button type="button" class="seg-btn' + (trendMode === m[0] ? ' active' : '') + '" data-trend="' + m[0] + '" aria-pressed="' + (trendMode === m[0]) + '">' + m[1] + '</button>';
    }).join('') + '</div>';
    return '<section class="dsec" id="d-trend"><div class="d-trend-head"><h3>' + (trendMode === 'score' ? 'Motion Score history' : 'Rank history') + '</h3>' + seg + '</div>' +
      (trendMode === 'score' ? scoreChart(c) : rankChart(c)) + '</section>';
  }
  function redrawTrend() {
    var el = document.getElementById('d-trend');
    if (el && trendC) { el.outerHTML = trendSection(trendC); var b = document.querySelector('[data-trend="' + trendMode + '"]'); if (b) b.focus({ preventScroll: true }); }
  }
  function loadScores(id) {
    scoreHist[id] = 'loading';
    fetch('/api/scores?id=' + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)); })
      .then(function (j) { scoreHist[id] = { points: (j && j.points) || [] }; })
      .catch(function () { scoreHist[id] = 'error'; })
      .then(function () { if (trendC && trendC.id === id && trendMode === 'score') redrawTrend(); });
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-trend]');
    if (!t || t.getAttribute('data-trend') === trendMode) return;
    trendMode = t.getAttribute('data-trend');
    redrawTrend();
  });
  // Motion Score over the saved snapshots, top of the chart = higher score, Monday's lock marked like on the rank chart.
  function scoreChart(c) {
    if (!c.id) return '<p class="muted">No score history for this creator.</p>';
    var h = scoreHist[c.id];
    if (!h) { loadScores(c.id); h = 'loading'; }
    if (h === 'loading') return '<p class="muted">Loading the score history…</p>';
    if (h === 'error') return '<p class="muted">Couldn’t load the score history right now. <button type="button" class="link-btn" data-trend-retry="">Try again</button></p>';
    var pts = h.points.map(function (x) { return { t: x[0], v: x[1], r: x[2] }; });
    if (pts.length < 2) return '<p class="muted">The score history fills in as Motion publishes new leaderboards (a few times a day).</p>';
    var narrow = window.innerWidth < 700, W = narrow ? 560 : 900, H = narrow ? 300 : 240, L = narrow ? 54 : 50, R = 16, T = 16, B = 34;
    var t0 = Date.parse(pts[0].t), t1 = Date.parse(pts[pts.length - 1].t), span = Math.max(1, t1 - t0);
    var vs = pts.map(function (x) { return x.v; }), mn = Math.min.apply(null, vs), mx = Math.max.apply(null, vs), pad = Math.max(10, (mx - mn) * 0.12);
    var lo = Math.max(0, Math.floor((mn - pad) / 10) * 10), hi = Math.min(1000, Math.ceil((mx + pad) / 10) * 10);
    if (hi <= lo) hi = lo + 10;
    var X = function (t) { return L + (Date.parse(t) - t0) / span * (W - L - R); };
    var Y = function (v) { return T + (hi - v) / (hi - lo) * (H - T - B); };
    var ticks = [hi, Math.round((lo + hi) / 2), lo];
    var grid = ticks.map(function (v) {
      return '<line class="ch-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"/>' +
        '<text class="ch-ax" x="' + (L - 8) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + fInt(v) + '</text>';
    }).join('');
    var xl = [pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]].filter(function (x, i, a) { return a.indexOf(x) === i; }).map(function (x, i, a) {
      return '<text class="ch-ax" x="' + X(x.t).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="' + (i === 0 ? 'start' : i === a.length - 1 ? 'end' : 'middle') + '">' + esc(shortTime(x.t)) + '</text>';
    }).join('');
    var lock = state.board && state.board.lock ? state.board.lock.getTime() : null, lockLine = '';
    if (lock && lock > t0 && lock < t1) {
      var lx = X(new Date(lock).toISOString()).toFixed(1);
      lockLine = '<line class="ch-lock" x1="' + lx + '" x2="' + lx + '" y1="' + T + '" y2="' + (H - B) + '"/><text class="ch-ax ch-lock-t" x="' + lx + '" y="' + (T + 10) + '" text-anchor="middle">lock</text>';
    }
    var line = pts.map(function (x, i) { return (i ? 'L' : 'M') + X(x.t).toFixed(1) + ' ' + Y(x.v).toFixed(1); }).join(' ');
    var area = line + ' L' + X(pts[pts.length - 1].t).toFixed(1) + ' ' + (H - B) + ' L' + X(pts[0].t).toFixed(1) + ' ' + (H - B) + ' Z';
    var dots = pts.map(function (x) { return '<circle class="ch-dot" cx="' + X(x.t).toFixed(1) + '" cy="' + Y(x.v).toFixed(1) + '" r="3.5"/>'; }).join('');
    var tips = pts.map(function (x, i) {
      var d = i ? Math.round((x.v - pts[i - 1].v) * 10) / 10 : null;
      var ch = d == null ? 'first snapshot' : d > 0 ? '<span class="pos">▲' + d + '</span> since the snapshot before' : d < 0 ? '<span class="neg">▼' + (-d) + '</span> since the snapshot before' : 'no change';
      return [+X(x.t).toFixed(1), +Y(x.v).toFixed(1), '<small>' + esc(shortTime(x.t)) + '</small><b>' + fInt(x.v) + '</b><span>' + (x.r ? '#' + x.r + ' · ' : '') + ch + '</span>'];
    });
    var up = pts[pts.length - 1].v - pts[0].v;
    return chartWrap(tips, W, '<svg class="rank-chart' + (up > 0 ? ' up' : up < 0 ? ' down' : '') + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Motion Score of @' + esc(c.handle) + ' over time, from ' + fInt(pts[0].v) + ' to ' + fInt(pts[pts.length - 1].v) + '">' +
      grid + lockLine + '<path class="ch-area" d="' + area + '"/><path class="ch-line" d="' + line + '"/>' + dots + xl +
      '<line class="ch-cross" x1="0" x2="0" y1="' + T + '" y2="' + (H - B) + '"/><circle class="ch-hot" r="7" cx="-20" cy="-20"/></svg>') +
      '<p class="muted ch-note">Motion Score: the creator’s points on the official 7-day leaderboard (top = 1,000), saved a few times a day.</p>';
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-trend-retry]');
    if (t && trendC && trendC.id) { delete scoreHist[trendC.id]; redrawTrend(); }
  });
  // Views per day as bars, the number of posts above each bar.
  function dailyChart(s) {
    var days = (s && s.daily) || [];
    if (days.length < 2) return '';
    var narrow = window.innerWidth < 700, W = narrow ? 560 : 900, H = narrow ? 250 : 200, L = 8, R = 8, T = 22, B = 30, n = days.length;
    var max = Math.max.apply(null, days.map(function (d) { return d[2] || 0; }).concat([1]));
    var bw = (W - L - R) / n;
    var bars = days.map(function (d, i) {
      var h = (d[2] || 0) / max * (H - T - B), x = L + i * bw + bw * 0.15, y = H - B - h;
      var label = i === 0 || i === n - 1 || i % 2 === 0 ? '<text class="ch-ax" x="' + (x + bw * 0.35).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle">' + esc(d[0].slice(5).replace('-', '/')) + '</text>' : '';
      return '<rect class="ch-bar' + (d[1] ? '' : ' empty') + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + Math.max(1, h).toFixed(1) + '" rx="3"/>' +
        (d[1] ? '<text class="ch-cnt" x="' + (x + bw * 0.35).toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" text-anchor="middle">' + d[1] + '</text>' : '') + label;
    }).join('');
    var tips = days.map(function (d, i) {
      var day = new Date(d[0] + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
      return [+(L + i * bw + bw * 0.5).toFixed(1), +(H - B - (d[2] || 0) / max * (H - T - B)).toFixed(1), '<small>' + esc(day) + '</small><b>' + fInt(d[2] || 0) + '</b><span>views · ' + d[1] + ' post' + (d[1] === 1 ? '' : 's') + '</span>'];
    });
    return chartWrap(tips, W, '<svg class="daily-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Views per day over the last ' + n + ' days">' + bars +
      '<rect class="ch-band" x="-100" y="' + T + '" width="' + bw.toFixed(1) + '" height="' + (H - T - B) + '"/></svg>') +
      '<p class="muted ch-note">Bars: views per day. Numbers: posts that day.</p>';
  }
  // Hover (or tap) a chart to see the value at the nearest point: tips = [[x, y, html], ...] in viewBox units.
  // xy: pick the nearest point in both directions (scatter charts) instead of by x only.
  function chartWrap(tips, W, svg, xy) {
    return '<div class="ch-wrap" data-w="' + W + '"' + (xy ? ' data-xy="1"' : '') + ' data-tips="' + esc(JSON.stringify(tips)) + '">' + svg + '<div class="ch-tip" aria-hidden="true"></div></div>';
  }
  MS.chartWrap = chartWrap; // used by js/sales.js
  function chartHover(e) {
    var wrap = e.target.closest && e.target.closest('.ch-wrap');
    if (!wrap) return;
    var tips = wrap._tips || (wrap._tips = JSON.parse(wrap.dataset.tips || '[]'));
    var svg = wrap.querySelector('svg'), box = svg.getBoundingClientRect(), k = box.width / +wrap.dataset.w;
    if (!tips.length || !k) return;
    var vx = (e.clientX - box.left) / k, vy = (e.clientY - box.top) / k, best = 0, xy = !!wrap.dataset.xy;
    var dist = function (p) { return xy ? (p[0] - vx) * (p[0] - vx) + (p[1] - vy) * (p[1] - vy) : Math.abs(p[0] - vx); };
    tips.forEach(function (p, i) { if (dist(p) < dist(tips[best])) best = i; });
    var p = tips[best], tip = wrap.querySelector('.ch-tip');
    var cross = svg.querySelector('.ch-cross'), hot = svg.querySelector('.ch-hot'), band = svg.querySelector('.ch-band');
    if (cross) { cross.setAttribute('x1', p[0]); cross.setAttribute('x2', p[0]); }
    if (hot) { hot.setAttribute('cx', p[0]); hot.setAttribute('cy', p[1]); }
    if (band) band.setAttribute('x', p[0] - band.getAttribute('width') / 2);
    if (wrap._shown !== best) { tip.innerHTML = p[2]; wrap._shown = best; }
    wrap.classList.add('is-hover');
    var px = p[0] * k, py = p[1] * k, tw = tip.offsetWidth, th = tip.offsetHeight;
    var left = Math.min(Math.max(px - tw / 2, 4), box.width - tw - 4);
    var top = py - th - 14 < 0 ? py + 16 : py - th - 14;
    tip.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)';
  }
  document.addEventListener('pointermove', chartHover);
  document.addEventListener('pointerdown', chartHover);
  document.addEventListener('pointerover', function (e) {
    Array.prototype.forEach.call(document.querySelectorAll('.ch-wrap.is-hover'), function (w) { if (!w.contains(e.target)) { w.classList.remove('is-hover'); w._shown = null; } });
  });
  function tile(label, value, sub, cls) {
    return '<div class="dt' + (cls ? ' ' + cls : '') + '"><small>' + label + '</small><b>' + value + '</b>' + (sub ? '<span>' + sub + '</span>' : '') + '</div>';
  }

  /* ---------- leaderboard ---------- */
  var SORTS = [
    { key: 'rank', label: '#' },
    { key: 'handle', label: 'Creator' },
    { key: 'delta', label: 'Change' },
    { key: 'mx', label: 'X' },
    { key: 'myt', label: 'YouTube' },
    { key: 'mig', label: 'Instagram' },
    { key: 'mtt', label: 'TikTok' },
    { key: 'stars', label: 'Stars' },
    { key: 'reach', label: 'Views 3d' },
    { key: 'floor', label: 'Floor' }
  ];
  var STAT_COLS = [
    { key: 'mx', short: 'X', p: 'x', metric: 'impressions', what: 'impressions' },
    { key: 'myt', short: 'YT', p: 'youtube', metric: 'views', what: 'views' },
    { key: 'mig', short: 'IG', p: 'instagram', metric: 'views', what: 'views' },
    { key: 'mtt', short: 'TT', p: 'tiktok', metric: 'views', what: 'views' }
  ].map(function (s) {
    s.get = function (c) { return c.m && c.m[s.p] && c.m[s.p][s.metric] != null ? c.m[s.p][s.metric] : null; };
    s.chg = function (c) { return c.m && c.m[s.p] ? c.m[s.p][s.metric + 'Chg'] : null; };
    s.fmt = fK;
    return s;
  });
  // +25% / −40% against the 3 days before, as Motion reports it
  function chgHtml(v) {
    if (v == null || !isFinite(v)) return '';
    var p = Math.round(v * 100);
    return '<small class="chg ' + (p > 0 ? 'up' : p < 0 ? 'down' : '') + '">' + (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toLocaleString('en-US') + '%</small>';
  }
  // null = no data: always sorted to the bottom, in both directions
  function sortVal(c, key) {
    if (key === 'rank') return -c.position;
    if (key === 'handle') return c.handle.toLowerCase();
    if (key === 'delta') return c.delta;
    if (key === 'stars') return (c.stars != null ? c.stars : c.estStars) * 1e5 + (c.score != null ? c.score : -c.position);
    if (key === 'perPost') return c.perPost;
    if (key === 'reach') return c.reach;
    if (key === 'floor') return MS.sales && c.id ? MS.sales.rowPrice(c.id) : null;
    var col = STAT_COLS.filter(function (s) { return s.key === key; })[0];
    var v = col ? col.get(c) : null;
    return v == null ? null : v;
  }
  var STAT_SORTS = { mx: 1, myt: 1, mig: 1, mtt: 1, reach: 1 };
  function sortBtn(s) {
    var active = state.sort.key === s.key;
    var arrow = active ? (state.sort.dir < 0 ? ' ▼' : ' ▲') : '';
    return '<button type="button" class="sort-btn' + (active ? ' active' : '') + '" data-sort="' + s.key + '"' +
      ' aria-pressed="' + active + '">' + s.label + arrow + '</button>';
  }

  function renderRanking() {
    var byKey = {}; SORTS.forEach(function (s) { byKey[s.key] = s; });
    var hasStats = !!state.metrics;
    if (!hasStats && STAT_SORTS[state.sort.key]) state.sort = { key: 'rank', dir: -1 };
    $('rank-head').innerHTML = sortBtn(byKey.rank) + sortBtn(byKey.handle) + sortBtn(byKey.delta) +
      '<div class="sort-subs">' + (hasStats ? STAT_COLS.map(function (s) { return sortBtn(byKey[s.key]); }).join('') : '<span class="muted">Social stats</span>') + '</div>' +
      sortBtn(byKey.stars) + (hasStats ? sortBtn(byKey.reach) : '<span></span>') + sortBtn(byKey.floor);
    $('mobile-sort').innerHTML = '<span>Sort</span>' + SORTS.filter(function (s) { return hasStats || !STAT_SORTS[s.key]; })
      .map(function (s) { return sortBtn(s.key === 'rank' ? { key: 'rank', label: 'Rank' } : s); }).join('');

    var list = state.board.list;
    var max = {};
    STAT_COLS.forEach(function (s) { max[s.key] = Math.max.apply(null, list.map(function (c) { return s.get(c) || 0; }).concat([0])); });
    if (state.find) { var hit = {}; findCreators(state.find).forEach(function (c) { hit[c.key] = 1; }); list = list.filter(function (c) { return hit[c.key]; }); }
    var sorted = list.slice().sort(function (a, b) {
      var va = sortVal(a, state.sort.key), vb = sortVal(b, state.sort.key);
      if (va == null || vb == null) return (va == null) - (vb == null) || a.position - b.position;
      var d = typeof va === 'string' ? va.localeCompare(vb) : (va - vb);
      return d * state.sort.dir || a.position - b.position;
    });
    var noStats = state.metricsError ? 'Social stats unavailable right now' : 'Loading social stats…';
    if (state.find && !sorted.length) { $('ranking').innerHTML = '<p class="empty">No creator matches “' + esc(state.find) + '”.</p>'; return; }
    $('ranking').innerHTML = sorted.map(function (c) {
      var subs = STAT_COLS.map(function (s) {
        var v = s.get(c), w = v != null && max[s.key] > 0 ? v / max[s.key] * 100 : 0;
        return '<div class="sub" title="' + esc(s.label || s.short) + ' ' + s.what + ', last 3 days">' +
          '<div class="sub-top"><span>' + s.short + '</span>' + (v == null ? '—' : s.fmt(v, c)) + '</div>' +
          '<div class="bar"><i style="width:' + (v > 0 ? Math.max(2, w) : 0) + '%"></i></div>' + (v == null ? '' : chgHtml(s.chg(c))) + '</div>';
      }).join('');
      return '<button type="button" class="rank-row t' + tierOf(c) + (c.position <= 3 ? ' top3' : '') + '" data-key="' + esc(c.key) + '">' +
        '<span class="r-rank">' + (c.position < 10 ? '0' : '') + c.position + '</span>' +
        '<span class="r-who">' + avatarHtml(c, 38) + '<span class="r-whotext"><span class="r-handle">@' + esc(c.handle) + '</span><span class="r-name">' + esc(c.name) + '</span>' +
          '<span class="chips">' + fmtChip(c) + chipsFor(c) + '</span></span></span>' +
        '<span class="r-score">' + deltaHtml(c.delta) + '<small>change</small>' + sparkline(c, 64, 18) + '</span>' +
        '<span class="r-subs">' + (hasStats ? subs : '<span class="muted r-nostats">' + noStats + '</span>') + '</span>' +
        '<span class="r-stars"><span class="pred" title="' + (c.stars != null ? 'Stars from the game' : 'Estimated from rank') + '">' + starsText(c) + '</span>' + (c.score != null && state.board.hasScores ? '<br><small title="Motion Score from the game (top = 1,000)">' + fInt(c.score) + ' pts</small>' : '') +
          (c.starsFrom === 'game' ? '' : '<br><small>' + (c.starsFrom === 'yours' ? 'your card' : 'from rank') + '</small>') + '</span>' +
        '<span class="r-value">' + (hasStats ? '<b>' + fK(c.reach) + '</b><small>views · 3 days</small>' : '') + '</span>' +
        '<span class="r-card">' + (MS.sales && c.id ? MS.sales.rowCell(c.id) : '') + '</span>' +
      '</button>';
    }).join('') + (state.board.extra.length
      ? '<p class="muted rank-extra">Tracked but not on the official leaderboard yet: ' + state.board.extra.map(function (h) { return '@' + esc(h); }).join(', ') + '.</p>' : '');
  }

  /* ---------- how it works ---------- */
  function renderHow() {
    var cfg = state.cfg;
    var bands = cfg.starBands.map(function (b, i) { return { s: i + 1, b: b }; }).reverse().map(function (x) {
      return x.s === 1 ? '1★ the rest' : x.s + '★ top ' + +(100 - x.b).toFixed(2) + '%';
    }).join(' · ');
    $('how-body').innerHTML =
      '<div class="card-cut how-card"><h3>Official <em>leaderboard</em></h3><p>The order comes straight from Motion’s public leaderboard (<a href="https://leaderboard.motion.game" target="_blank" rel="noopener">leaderboard.motion.game</a>), which Motion refreshes every 4 hours. Arrows show the change since its last update; press Refresh to reload. Motion Scores come from the game’s own leaderboard (the one in the Pack Shop).</p></div>' +
      (state.board && state.board.list.every(function (c) { return c.stars != null; })
        ? '<div class="card-cut how-card"><h3><em>Stars</em></h3><p>Each creator’s star rating (1–8) comes straight from the game, which updates stars every 30 minutes. Ranks and Motion Scores change every 4 hours, so a creator’s stars can move while their rank stays the same. If the game doesn’t answer, stars are estimated (≈) from rank with Fantasy Top’s published split.</p></div>'
        : '<div class="card-cut how-card"><h3>Stars <em>≈</em></h3><p>Until real stars from the game load, each creator’s stars are estimated from their rank with Fantasy Top’s published split: ' + esc(bands) + '. Real stars in the game can differ.</p></div>') +
      '<div class="card-cut how-card"><h3>Build a <em>deck</em></h3><p>Five different creators whose stars fit under your cap. ' + (state.board && state.board.hasScores ? 'Each creator is worth their Motion Score (top = 1,000)' : 'Each creator is worth their rank (#1 = 1,000, the last ≈ ' + (state.board ? fInt(1000 / state.board.N) : '13') + ')') + ' × your card’s boost:</p><ul>' +
        RARITIES.map(function (r) { return '<li>' + rarityLabel(r) + ': ' + cfg.cardBoosts[r] + '×</li>'; }).join('') + '</ul>' +
        '<p>The search is exact, so it’s the best draft for that cap' + (state.board && state.board.hasScores ? ' by current Motion Scores. Scores move during the tournament, and the tournament’s rarity limits still need checking in the game. <b>History</b> mixes in what each creator usually scores, from the saved ranks, and marks how unusual today’s score is for them.' : ' by rank-based value. Real stars and the tournament’s boost limits still need checking in the game.') + '</p></div>' +
      '<div class="card-cut how-card"><h3>Rank <em>history</em></h3><p>Motion Scout saves every snapshot of the official leaderboard (about every 4 hours) from ' + (state.history && state.history.snapshots.length ? esc(fTime(state.history.snapshots[0].t)) : 'now on') + '. <b>Movers</b> compares each creator with their rank at Monday’s 7 AM ET lineup lock; <b>My lineup this week</b> does the same for your five.</p></div>' +
      '<div class="card-cut how-card"><h3>Social <em>stats</em></h3><p>Views and engagement on X, YouTube, Instagram and TikTok over the last 3 days, from Motion’s own analytics (updated once a day), with the change against the 3 days before. They’re context for your picks: they don’t change the order.</p></div>' +
      '<div class="card-cut how-card"><h3>Locks, packs and <em>prices</em></h3><p><b>Locks</b> and <b>Starter Pack</b> stats are read from the Fluent blockchain: the lineups players lock each week, and every pack opened since launch with the cards that came out. Floors and sales come from Motion’s Marketplace. All of it refreshes about once a minute.</p></div>' +
      '<div class="card-cut how-card how-wide"><h3>Game <em>rules</em></h3><p>From <a href="https://docs.motion.game" target="_blank" rel="noopener">docs.motion.game</a>: Motion scores creators on X, Instagram, TikTok and YouTube during each Monday-to-Friday tournament; the top creator gets 1,000 pts; stars (1–8) reflect each creator’s performance relative to others over the past 14 days and count toward each tournament’s star cap; Lineup Score = sum of each creator’s Motion Score × card boost; submitted lineups are ranked on the Tournament Leaderboard in Arena. Motion Scout is a community planning tool, not the game’s score.</p></div>';
  }

  /* ---------- creator search: name or @handle, with the site's own suggestion list ---------- */
  // boxes: <div class="cs" data-cs="name"><input class="cs-input"><ul class="cs-list"></ul></div>; MS.creatorSearch.on[name] = { query(q), pick(c) }
  function normQ(s) { return String(s || '').toLowerCase().replace(/^\s*@+/, '').replace(/\s+/g, ' ').trim(); }
  function findCreators(q) {
    q = normQ(q);
    if (!q || !state.board) return [];
    var nq = q.replace(/ /g, '');
    return state.board.list.map(function (c) {
      var name = c.name.toLowerCase(), h = (c.handle || '').toLowerCase(), flat = name.replace(/\s+/g, '');
      var s = name.indexOf(q) === 0 || h.indexOf(nq) === 0 ? 0 : name.split(/\s+/).some(function (w) { return w.indexOf(q) === 0; }) ? 1 : flat.indexOf(nq) >= 0 || h.indexOf(nq) >= 0 ? 2 : -1;
      return { c: c, s: s };
    }).filter(function (x) { return x.s >= 0; }).sort(function (a, b) { return a.s - b.s || a.c.position - b.c.position; }).map(function (x) { return x.c; });
  }
  var cs = MS.creatorSearch = MS.creatorSearch || { on: {} }; // js/tournament.js adds its board before this file loads
  cs.ids = function (q) { return findCreators(q).map(function (c) { return c.id; }); };
  cs.on.global = { query: function (q) { state.find = normQ(q); if (state.board) renderRanking(); } };
  function csBox(input) { var w = input.closest('.cs'); return { wrap: w, list: w.querySelector('.cs-list'), on: cs.on[w.getAttribute('data-cs')] || {} }; }
  function csClose(input) { var b = csBox(input); b.list.hidden = true; b.list.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
  function csShow(input) {
    var b = csBox(input), q = normQ(input.value), hits = findCreators(q).slice(0, 6);
    b.list.innerHTML = hits.map(function (c, i) {
      return '<li role="option" id="' + b.list.id + '-' + i + '" class="cs-opt" data-cs-key="' + esc(c.key) + '" aria-selected="false">' + avatarHtml(c, 28) +
        '<span class="cs-who"><b>' + esc(c.name) + '</b>' + (c.hasX ? '<small>@' + esc(c.handle) + '</small>' : '') + '</span><span class="cs-rank">' + esc(b.on.rank ? b.on.rank(c) : '#' + c.position) + '</span></li>';
    }).join('') || (q ? '<li class="cs-none">No creator matches “' + esc(input.value.trim()) + '”</li>' : '');
    b.list.hidden = !b.list.innerHTML;
    input.setAttribute('aria-expanded', String(!b.list.hidden));
    input.removeAttribute('aria-activedescendant');
  }
  function csMove(input, step) {
    var opts = csBox(input).list.querySelectorAll('.cs-opt');
    if (!opts.length) return;
    var at = -1;
    Array.prototype.forEach.call(opts, function (o, i) { if (o.classList.contains('active')) at = i; });
    at = (at + step + opts.length) % opts.length;
    Array.prototype.forEach.call(opts, function (o, i) { o.classList.toggle('active', i === at); o.setAttribute('aria-selected', String(i === at)); });
    input.setAttribute('aria-activedescendant', opts[at].id);
    opts[at].scrollIntoView({ block: 'nearest' });
  }
  function csPick(input, key) {
    var c = state.board && state.board.list.filter(function (x) { return x.key === key; })[0], b = csBox(input);
    if (!c) return;
    input.value = c.name;
    csClose(input);
    if (b.on.query) b.on.query(c.name);
    if (b.on.pick) b.on.pick(c); else openDetail(c.key);
  }
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains('cs-input')) return;
    var b = csBox(t);
    if (b.on.query) b.on.query(t.value);
    csShow(t);
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains('cs-input')) return;
    var b = csBox(t);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (b.list.hidden) csShow(t); csMove(t, e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') {
      var o = b.list.querySelector('.cs-opt.active') || (!b.list.hidden && b.list.querySelectorAll('.cs-opt').length === 1 ? b.list.querySelector('.cs-opt') : null);
      if (o) { e.preventDefault(); csPick(t, o.getAttribute('data-cs-key')); }
    } else if (e.key === 'Escape') {
      if (!b.list.hidden) { e.preventDefault(); e.stopPropagation(); csClose(t); }
      else if (t.value) { e.preventDefault(); t.value = ''; if (b.on.query) b.on.query(''); }
    }
  });
  document.addEventListener('mousedown', function (e) { if (e.target.closest && e.target.closest('.cs-list')) e.preventDefault(); }); // keep the focus in the box
  document.addEventListener('click', function (e) {
    var o = e.target.closest && e.target.closest('.cs-opt');
    if (o) { csPick(o.closest('.cs').querySelector('.cs-input'), o.getAttribute('data-cs-key')); return; }
    Array.prototype.forEach.call(document.querySelectorAll('.cs-input[aria-expanded="true"]'), function (i) { if (!i.closest('.cs').contains(e.target)) csClose(i); });
  });
  document.addEventListener('focusout', function (e) { var t = e.target; if (t.classList && t.classList.contains('cs-input')) setTimeout(function () { if (document.activeElement !== t) csClose(t); }, 150); });
  document.addEventListener('focusin', function (e) { var t = e.target; if (t.classList && t.classList.contains('cs-input') && t.value) csShow(t); });

  /* ---------- detail modal ---------- */
  var detailKey = null;
  // the Locks tab (js/locks.js) opens a creator's page by Motion's talent id
  // redraw the open creator page (js/sales.js calls this when its data arrives)
  // Motion's own numbers for the creator: the last 3 days on each platform and the change against the 3 days before
  function motionStatsHtml(c) {
    if (!state.metrics) return '';
    var m = c.m || {}, rows = [
      ['X', m.x, 'impressions', 'likes'], ['YouTube', m.youtube, 'views', 'engagements'],
      ['Instagram', m.instagram, 'views', 'engagements'], ['TikTok', m.tiktok, 'views', 'engagements']
    ];
    var tiles = rows.map(function (r) {
      var p = r[1];
      if (!p || p[r[2]] == null) return tile(r[0], '—', 'no data from Motion');
      return tile(r[0], fK(p[r[2]]) + ' ' + chgHtml(p[r[2] + 'Chg']), r[2] + (p[r[3]] != null ? ' · ' + fK(p[r[3]]) + ' ' + r[3] : ''));
    }).join('');
    return '<section class="dsec"><h3>Last 3 days <span class="muted">from Motion · updated ' + esc(fDay(state.metrics.asOf)) + '</span></h3><div class="dtiles">' + tiles + '</div>' +
      '<p class="muted ch-note">Motion’s own analytics, updated once a day. Percentages compare with the 3 days before.</p></section>';
  }
  MS.onSales = function () { if (state.board) { renderRanking(); if (state.budget || Object.keys(myCards).length) renderLineup(); } }; // Marketplace floors arrived or changed (js/sales.js)
  MS.onLocks = function () { if (state.board) renderLineup(); }; // the tournament's rules arrived (js/locks.js)
  MS.refreshDetail = function () {
    if (!detailKey || !$('detail').open) return;
    var st = $('detail').scrollTop; openDetail(detailKey, true); $('detail').scrollTop = st;
  };
  MS.openCreatorById = function (id) {
    var c = state.board && state.board.list.filter(function (x) { return x.id === id; })[0];
    if (!c) return false;
    openDetail(c.key);
    return true;
  };
  // a creator's live rank, stars and Motion Score, for the pack cards on Insights (js/packs.js)
  MS.creatorById = function (id) {
    var c = state.board && state.board.list.filter(function (x) { return x.id === id; })[0];
    return c ? { name: c.name, handle: c.hasX ? c.handle : null, position: c.position, stars: c.stars, score: c.score, delta: c.delta, coverage: c.coverage } : null;
  };
  function openDetail(key, keepScroll) {
    var c = state.board && state.board.list.filter(function (x) { return x.key === key; })[0];
    if (!c) return;
    detailKey = key;
    var b = state.board, x = c.x, yt = c.yt;
    var since = b.sinceLock ? 'Since Monday’s lock' : 'Since tracking started';
    var tr = MS.tournament && MS.tournament.creator && c.id ? MS.tournament.creator(c.id) : null; // their place in the running tournament
    var head = '<div class="dh">' + avatarHtml(c, 72) +
      '<div class="dh-who"><h2 id="detail-title">' + esc(c.name) + '</h2>' +
        (c.hasX ? '<a class="dh-handle" href="https://x.com/' + encodeURIComponent(c.handle) + '" target="_blank" rel="noopener">@' + esc(c.handle) + '</a>' : '<span class="dh-handle muted">No X account tracked</span>') +
        '<button type="button" class="link-btn dh-copy" data-copy-link="' + esc(pageId(c)) + '">Copy link to this page</button>' +
        '<div class="chips">' + chipsFor(c) + (c.starsFrom === 'yours' ? '<span class="chip">your card</span>' : '') + '</div>' + headMix(c) + '</div>' +
      '<div class="dh-ranks">' + (tr && tr.place ? '<div class="dh-rank dh-trank"><b>#' + tr.place + '</b><small>tournament</small></div>' : '') + '<div class="dh-rank"><b>#' + c.position + '</b><small>' + (tr && tr.place ? 'global' : 'of ' + b.N) + '</small></div></div>' +
      '<button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>';
    var tiles = '<div class="dtiles">' +
      tile('Official rank', '#' + c.position, 'as of ' + esc(shortTime(state.official.asOf))) +
      tile('Last update', moveText(c.delta), 'change in rank') +
      tile(since, c.weekChange != null ? moveText(c.weekChange) : '—', c.basePos ? '#' + c.basePos + ' → #' + c.position : 'no history yet') +
      tile('Stars', starsText(c), c.starsFrom === 'yours' ? 'from your card' : c.stars != null ? 'from the game' : 'estimated from rank', 'hot') +
      (b.hasScores && c.score != null ? tile('Motion Score', fInt(c.score), 'from the game, top = 1,000') : tile('Deck value', fInt(c.points), '× your card’s boost')) +
      swingTile(c) +
    '</div>';
    var body = tournamentHtml(tr) + (MS.sales && c.id ? MS.sales.creatorSection(c.id) : '') + motionStatsHtml(c) +
      contentHtml(c) + trendSection(c);
    if (x) {
      var eng = x.views > 0 ? (x.interactions / x.views * 100) : null;
      body += '<section class="dsec"><h3>X · last ' + x.days + ' days <span class="muted">' + esc(x.dateFrom || '') + ' → ' + esc(x.dateTo || '') + '</span></h3><div class="dtiles">' +
        tile('Followers', fK(x.followersNow)) +
        tile('Posts', fInt(x.posts), x.activeDays + ' of ' + x.days + ' days active') +
        tile('Views', fK(x.views), fK(x.posts ? x.views / x.posts : null) + ' per post') +
        tile('Interactions', fK(x.interactions), fK(x.posts ? x.interactions / x.posts : null) + ' per post') +
        tile('Engagement', eng == null ? '—' : eng.toFixed(eng < 1 ? 2 : 1) + '%', 'interactions ÷ views') +
      '</div>' + dailyChart(x) +
      '<p class="muted ch-note">Original posts and quotes only, as Motion counts them. Interactions = likes + replies + reposts + quotes.</p></section>' +
      rhythmHtml(x);
    } else if (!X_PAUSED) {
      body += '<section class="dsec"><h3>X</h3><p class="muted">' + (state.stats ? 'No stats collected for this creator yet.' : 'Creator stats temporarily unavailable.') + '</p></section>';
    }
    if (yt) {
      body += '<section class="dsec"><h3>YouTube · last ' + yt.days + ' days</h3><div class="dtiles">' +
        tile('Subscribers', fK(yt.followersNow)) + tile('Videos', fInt(yt.posts)) + tile('Views', fK(yt.views)) + tile('Likes + comments', fK(yt.interactions)) +
      '</div>' + dailyChart(yt) + '</section>';
    }
    var dlg = $('detail');
    dlg.className = 'modal modal-detail t' + tierOf(c);
    dlg.innerHTML = head + '<div class="modal-body">' + tiles + body + '</div>';
    if (!dlg.open) dlg.showModal();
    if (!keepScroll) dlg.scrollTop = 0;
    // a link to this creator's page: #c/<handle>
    if (location.hash !== '#c/' + encodeURIComponent(pageId(c))) history.replaceState(null, '', '#c/' + encodeURIComponent(pageId(c)));
  }
  // the creator in the running tournament: its own points race, separate from the global leaderboard above
  function tournamentHtml(tr) {
    if (!tr) return '';
    var day = function (iso) { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }; // as on the tournament board
    var title = '<h3>' + (tr.live ? 'This tournament' : 'Last tournament') + ' <span class="muted">' + esc(day(tr.from)) + '–' + esc(day(tr.to)) + ' · scores from ' + esc(shortTime(tr.asOf)) + '</span></h3>';
    if (!tr.place) return '<section class="dsec">' + title + '<p class="muted">Not in the tournament’s top ' + tr.of + ' right now, so no points yet.</p></section>';
    var d = tr.was ? tr.was - tr.place : 0, best = Math.min.apply(null, tr.path);
    return '<section class="dsec">' + title + '<div class="dtiles">' +
      tile('Tournament place', '#' + tr.place, 'of ' + tr.of + (tr.was ? ' · ' + (d ? (d > 0 ? '▲' : '▼') + Math.abs(d) + ' since the last update' : 'same as the last update') : ''), 'hot') +
      tile('Points', fInt(tr.score), 'the top creator has 1,000') +
      tile('Picked by', Math.round(tr.picked * 100) + '%', 'of the lineups') +
      (tr.path.length > 1 ? tile('Best place', '#' + best, 'started at #' + tr.path[0]) : '') +
    '</div>' +
      (tr.by ? '<p class="dt-nets">' + tr.by.map(function (x) { return '<span><i style="background:' + x.color + '"></i>' + x.net + ' <b>' + fInt(x.pts) + '</b></span>'; }).join('') + '</p>' : '') +
      (tr.path.length > 1 ? '<p class="muted ch-note">Place after each update: ' + tr.path.map(function (p) { return '#' + p; }).join(' → ') + '</p>' : '') +
      '<p class="muted ch-note">Only posts made during the tournament count here, so this place can differ a lot from the global rank (last 7 days).</p></section>';
  }
  function pageId(c) { return c.hasX ? c.handle : c.key; }
  function creatorLink(id) {
    var base = location.protocol === 'file:' ? 'https://motion-scout.vercel.app/' : location.origin + location.pathname;
    return base + '#c/' + encodeURIComponent(id);
  }
  // Average posts a day / week, tournament days vs weekends, and the busiest weekdays.
  function fAvg(n) { return n == null ? '—' : n < 10 ? n.toFixed(1).replace(/\.0$/, '') : fInt(n); }
  function rhythmHtml(x) {
    var d = (x && x.daily) || [];
    if (d.length < 7) return '';
    var NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    var wk = NAMES.map(function () { return { n: 0, posts: 0, views: 0 }; });
    var wd = { n: 0, posts: 0 }, we = { n: 0, posts: 0 }, best = null, total = 0;
    d.forEach(function (r) {
      var i = (new Date(r[0] + 'T12:00:00Z').getUTCDay() + 6) % 7, g = i < 5 ? wd : we;
      wk[i].n++; wk[i].posts += r[1]; wk[i].views += r[2] || 0;
      g.n++; g.posts += r[1]; total += r[1];
      if (r[1] && (!best || (r[2] || 0) > (best[2] || 0))) best = r;
    });
    var perDay = total / d.length, perWd = wd.n ? wd.posts / wd.n : null, perWe = we.n ? we.posts / we.n : null;
    var tiles = '<div class="dtiles">' +
      tile('Posts a day', fAvg(perDay), 'average over ' + d.length + ' days', 'hot') +
      tile('Posts a week', fAvg(perDay * 7), 'at that pace') +
      tile('Mon–Fri', fAvg(perWd == null ? null : perWd * 5), (perWd == null ? '—' : fAvg(perWd)) + ' a day, when tournaments score') +
      tile('Sat–Sun', fAvg(perWe == null ? null : perWe * 2), (perWe == null ? '—' : fAvg(perWe)) + ' a day on weekends') +
      tile('Best day', best ? fK(best[2]) : '—', best ? esc(dayLabel(best[0])) + ' · ' + best[1] + ' post' + (best[1] === 1 ? '' : 's') : 'no posts yet') +
    '</div>';
    var narrow = window.innerWidth < 700, W = narrow ? 560 : 900, H = narrow ? 240 : 190, L = 8, R = 8, T = 30, B = 30, bw = (W - L - R) / 7;
    var avg = wk.map(function (g) { return g.n ? g.posts / g.n : 0; });
    var max = Math.max.apply(null, avg.concat([0.1]));
    var bars = avg.map(function (v, i) {
      var h = v / max * (H - T - B), xx = L + i * bw + bw * 0.18, y = H - B - h;
      return '<rect class="ch-bar' + (i > 4 ? ' wkend' : '') + (v ? '' : ' empty') + '" x="' + xx.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + (bw * 0.64).toFixed(1) + '" height="' + Math.max(1, h).toFixed(1) + '" rx="3"/>' +
        '<text class="ch-cnt" x="' + (L + i * bw + bw / 2).toFixed(1) + '" y="' + (y - 7).toFixed(1) + '" text-anchor="middle">' + fAvg(v) + '</text>' +
        '<text class="ch-ax" x="' + (L + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle">' + NAMES[i].slice(0, 3) + '</text>';
    }).join('');
    var tips = avg.map(function (v, i) {
      var g = wk[i];
      return [+(L + i * bw + bw / 2).toFixed(1), +(H - B - v / max * (H - T - B)).toFixed(1),
        '<small>' + NAMES[i] + 's · ' + g.n + ' in the window</small><b>' + fAvg(v) + '</b><span>posts on average · ' + fK(g.n ? g.views / g.n : 0) + ' views</span>'];
    });
    return '<section class="dsec"><h3>Posting rhythm <span class="muted">X · last ' + d.length + ' days</span></h3>' + tiles +
      chartWrap(tips, W, '<svg class="daily-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Average posts on X by day of the week">' + bars +
        '<rect class="ch-band" x="-100" y="' + T + '" width="' + bw.toFixed(1) + '" height="' + (H - T - B) + '"/></svg>') +
      '<p class="muted ch-note">Average posts on each day of the week. Tournaments score Monday to Friday; weekends are shown dimmer.</p></section>';
  }
  // How much the rank moved over the last 7 days, compared with every other creator.
  function swingTile(c) {
    if (!state.history || c.hi == null) return '';
    var rows = stabRows(7).rows, me = rows.filter(function (r) { return r.c.key === c.key; })[0];
    if (!me) return '';
    var others = rows.length - 1;
    var lower = rows.filter(function (r) { return r.sd < me.sd; }).length, higher = rows.filter(function (r) { return r.sd > me.sd; }).length;
    var pct = others ? (lower + (others - lower - higher) / 2) / others : 0.5;
    var label = pct < 1 / 3 ? 'Steady' : pct > 2 / 3 ? 'Swingy' : 'Average swing';
    var vs = !others ? '' : higher >= lower ? ', steadier than ' + Math.round(higher / others * 100) + '% of creators' : ', swingier than ' + Math.round(lower / others * 100) + '% of creators';
    return tile('Rank range · 7 days', me.best === me.worst ? '#' + me.best : '#' + me.best + '–' + me.worst, label + ' (±' + me.sd.toFixed(1) + ' places' + vs + ')');
  }

  /* ---------- content map: what kind of content each creator makes (hand-tagged, js/content-map.js) ---------- */
  var CM = MS.CONTENT || { formats: [], topics: [], by: {} };
  var FORMAT_COLOR = { 'Streams': '#A77BFF', 'Videos': '#FF3977', 'Podcasts & shows': '#FFC94D', 'Threads & essays': '#7AFDFD', 'Takes': '#93A6C4', 'Memes': '#5CF08A', 'News': '#FF8A3D' };
  var TOPIC_COLOR = { 'Gaming & streaming': '#A77BFF', 'Sports': '#FF8A3D', 'Culture & comedy': '#FF6BD6', 'Tech & AI': '#7AFDFD', 'Crypto & markets': '#FFC94D', 'Business': '#4DA3FF', 'Politics': '#FF3977', 'Health & science': '#5CF08A' };
  var cmFilter = null; // { kind: 'f' | 't', name } highlights one format or topic
  function contentOf(c) { return CM.by[c.key] || null; }
  function mixText(m) { return m.map(function (x) { return x[0] + (m.length > 1 ? ' ' + x[1] + '%' : ''); }).join(' · '); }
  function mixBar(m, colors) {
    return '<span class="cm-bar">' + m.map(function (x) {
      return '<i style="width:' + x[1] + '%;background:' + colors[x[0]] + '" title="' + esc(x[0] + ' ' + x[1] + '%') + '"></i>';
    }).join('') + '</span><span class="cm-legend">' + m.map(function (x) {
      return '<span><b style="background:' + colors[x[0]] + '"></b>' + esc(x[0]) + (m.length > 1 ? ' <em>' + x[1] + '%</em>' : '') + '</span>';
    }).join('') + '</span>';
  }
  // compact mix under the name in a creator's page: format bar + main format and topic
  function headMix(c) {
    var m = contentOf(c);
    if (!m) return '';
    return '<a class="dh-mix" href="#map" title="' + esc(mixText(m.f) + ' / ' + mixText(m.t)) + '"><span class="cm-bar">' + m.f.map(function (x) {
      return '<i style="width:' + x[1] + '%;background:' + FORMAT_COLOR[x[0]] + '"></i>';
    }).join('') + '</span><span class="dh-mix-t">' + m.f.map(function (x) { return esc(x[0]) + (m.f.length > 1 ? ' ' + x[1] + '%' : ''); }).join(' · ') +
      ' <em>·</em> ' + esc(m.t[0][0]) + (m.t.length > 1 ? ' ' + m.t[0][1] + '%' : '') + '</span></a>';
  }
  function fmtChip(c) {
    var m = contentOf(c);
    return m ? '<span class="chip chip-cm" style="--c:' + FORMAT_COLOR[m.f[0][0]] + '" title="' + esc(mixText(m.f) + ' / ' + mixText(m.t)) + '">' + esc(m.f[0][0]) + '</span>' : '';
  }
  function contentHtml(c) {
    var m = contentOf(c);
    if (!m) return '';
    return '<section class="dsec"><h3>Content <span class="muted">estimated by hand</span></h3><div class="cm-mix">' +
      '<div><small>Format</small>' + mixBar(m.f, FORMAT_COLOR) + '</div><div><small>Topic</small>' + mixBar(m.t, TOPIC_COLOR) + '</div></div>' +
      '<p class="muted ch-note">What they mostly post, roughly. <a href="#map">See every creator on the content map →</a></p></section>';
  }
  function renderMap() {
    var el = $('cmap');
    if (!el) return;
    if (!state.board) { el.innerHTML = '<div class="empty">' + (state.officialError ? 'Couldn’t load Motion’s official leaderboard.' : 'Loading the official leaderboard…') + '</div>'; return; }
    var list = state.board.list.filter(contentOf);
    var cell = {};
    list.forEach(function (c) { var m = contentOf(c), k = m.f[0][0] + '|' + m.t[0][0]; (cell[k] = cell[k] || []).push(c); });
    var who = function (c) {
      var m = contentOf(c), on = !cmFilter || (cmFilter.kind === 'f' ? m.f : m.t).some(function (x) { return x[0] === cmFilter.name; });
      return '<button type="button" class="cm-who' + (on ? '' : ' dim') + '" data-key="' + esc(c.key) + '" title="' + esc(c.name + ' · #' + c.position + '\n' + mixText(m.f) + '\n' + mixText(m.t)) + '"' +
        ' aria-label="' + esc(c.name + ', rank ' + c.position + ', ' + mixText(m.f) + ', ' + mixText(m.t)) + '">' + avatarHtml(c, 36) + '<i class="cm-rk">' + c.position + '</i>' +
        (m.f.length > 1 ? '<i class="cm-mixdot" style="background:' + FORMAT_COLOR[m.f[1][0]] + '"></i>' : '') + '</button>';
    };
    var avg = function (a, f) { return a.length ? a.reduce(function (s2, c) { return s2 + f(c); }, 0) / a.length : null; };
    var ppd = function (c) { return c.x && c.x.days ? c.x.posts / c.x.days : 0; };
    var usedTopics = CM.topics.filter(function (t) { return list.some(function (c) { return contentOf(c).t[0][0] === t; }); });
    var head = '<div class="cm-row cm-headrow"><div class="cm-fmt"></div>' + usedTopics.map(function (t) {
      var on = cmFilter && cmFilter.kind === 't' && cmFilter.name === t;
      return '<button type="button" class="cm-th' + (on ? ' active' : '') + '" data-cm-t="' + esc(t) + '" aria-pressed="' + !!on + '"><b style="background:' + TOPIC_COLOR[t] + '"></b>' + esc(t) + '</button>';
    }).join('') + '</div>';
    var rows = CM.formats.map(function (f) {
      var inF = list.filter(function (c) { return contentOf(c).f[0][0] === f; });
      if (!inF.length) return '';
      var on = cmFilter && cmFilter.kind === 'f' && cmFilter.name === f;
      return '<div class="cm-row" style="--fc:' + FORMAT_COLOR[f] + '"><button type="button" class="cm-fmt' + (on ? ' active' : '') + '" data-cm-f="' + esc(f) + '" aria-pressed="' + !!on + '"><b>' + esc(f) + '</b>' +
        '<small>' + inF.length + ' creator' + (inF.length === 1 ? '' : 's') + ' · avg #' + Math.round(avg(inF, function (c) { return c.position; })) + '</small></button>' +
        usedTopics.map(function (t) {
          var cs = (cell[f + '|' + t] || []).sort(function (a, b) { return a.position - b.position; });
          return '<div class="cm-cell' + (cs.length ? '' : ' empty') + '"><span class="cm-cell-t">' + esc(t) + '</span>' + cs.map(who).join('') + '</div>';
        }).join('') + '</div>';
    }).join('');
    // which formats and topics rank best (by main format/topic)
    var showPpd = !!state.stats; // posts a day come from our X stats: hidden while they're off
    var stat = function (kind, names, colors) {
      return names.map(function (n) {
        var g = list.filter(function (c) { return contentOf(c)[kind][0][0] === n; });
        return g.length ? { n: n, g: g, rank: avg(g, function (c) { return c.position; }), ppd: avg(g, ppd), best: g.slice().sort(function (a, b) { return a.position - b.position; })[0] } : null;
      }).filter(Boolean).sort(function (a, b) { return a.rank - b.rank; }).map(function (x) {
        return '<tr><td><span class="cm-key"><b style="background:' + colors[x.n] + '"></b>' + esc(x.n) + '</span></td><td>' + x.g.length + '</td><td>#' + Math.round(x.rank) + '</td>' + (showPpd ? '<td>' + fAvg(x.ppd) + '</td>' : '') +
          '<td><button type="button" class="tbl-who" data-key="' + esc(x.best.key) + '">' + avatarHtml(x.best, 22) + '@' + esc(x.best.handle) + ' <small class="muted">#' + x.best.position + '</small></button></td></tr>';
      }).join('');
    };
    var thead = function (label) { return '<thead><tr><th>' + label + '</th><th>Creators</th><th>Avg rank</th>' + (showPpd ? '<th>Posts a day</th>' : '') + '<th>Best ranked</th></tr></thead>'; };
    el.innerHTML = '<div class="cm card-cut">' +
      (cmFilter ? '<p class="cm-filter">Highlighting <b>' + esc(cmFilter.name) + '</b>, as main or side content. <button type="button" class="link-btn" data-cm-clear>Show everyone</button></p>' : '') +
      '<div class="cm-grid" style="--cols:' + usedTopics.length + '">' + head + rows + '</div>' +
      '<p class="muted ch-note">Rows: main format. Columns: main topic. The number is the official rank; a small dot means they also make another format (hover for the mix). Click a format or topic to highlight everyone who makes it, even on the side. Formats and topics are tagged by hand from what each creator posts, so read them as a rough guide.</p></div>' +
      '<div class="cm-stats"><div class="ins-card card-cut"><h3>Which formats rank best</h3><div class="tbl-wrap"><table class="tbl cm-tbl">' + thead('Format') + '<tbody>' + stat('f', CM.formats, FORMAT_COLOR) + '</tbody></table></div></div>' +
      '<div class="ins-card card-cut"><h3>Which topics rank best</h3><div class="tbl-wrap"><table class="tbl cm-tbl">' + thead('Topic') + '<tbody>' + stat('t', CM.topics, TOPIC_COLOR) + '</tbody></table></div></div></div>' +
      '<p class="muted ch-note">Average official rank right now, by each creator’s main format or topic.' + (showPpd ? ' Posts a day: original posts and quotes on X over the last 14 days.' : '') + '</p>';
  }

  /* ---------- insights: Week in Motion, steady vs swingy, X activity vs rank ---------- */
  var DAY = 864e5;
  var ins = { week: 0, weekPicked: false, stabTop: true, xr: 'views', act: { key: 'ppd', dir: -1 }, actAll: false, eff: { key: 'gp', dir: -1 }, effAll: false };
  function isoDay(t) { return new Date(t).toISOString().slice(0, 10); }
  function dayLabel(iso) { return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }); }
  function snapBefore(t) {
    var s = state.history.snapshots, out = null;
    for (var i = 0; i < s.length; i++) { if (Date.parse(s[i].t) <= t) out = s[i]; else break; }
    return out;
  }
  function snapAfter(t) {
    var s = state.history.snapshots;
    for (var i = 0; i < s.length; i++) if (Date.parse(s[i].t) >= t) return s[i];
    return null;
  }
  function snapsBetween(a, b) { return state.history.snapshots.filter(function (s) { var t = Date.parse(s.t); return t >= a && t <= b; }); }
  function sdOf(a) {
    var m = a.reduce(function (x, y) { return x + y; }, 0) / a.length;
    return Math.sqrt(a.reduce(function (x, y) { return x + (y - m) * (y - m); }, 0) / a.length);
  }
  function xDaysFor(c, dates) {
    var set = {};
    dates.forEach(function (d) { set[d] = 1; });
    return c.x && c.x.daily ? c.x.daily.filter(function (d) { return set[d[0]]; }) : [];
  }
  function sum(a, f) { return a.reduce(function (s, x) { return s + f(x); }, 0); }
  // Spearman rank correlation: -1..1, how often a higher a goes with a higher b.
  function spearman(a, b) {
    var rk = function (v) {
      var idx = v.map(function (x, i) { return i; }).sort(function (i, j) { return v[i] - v[j]; }), r = [];
      for (var i = 0; i < idx.length;) {
        var j = i; while (j + 1 < idx.length && v[idx[j + 1]] === v[idx[i]]) j++;
        for (var k = i; k <= j; k++) r[idx[k]] = (i + j) / 2;
        i = j + 1;
      }
      return r;
    };
    var ra = rk(a), rb = rk(b), n = a.length;
    if (n < 3) return null;
    var ma = sum(ra, Number) / n, mb = sum(rb, Number) / n, cov = 0, va = 0, vb = 0;
    for (var i = 0; i < n; i++) { cov += (ra[i] - ma) * (rb[i] - mb); va += (ra[i] - ma) * (ra[i] - ma); vb += (rb[i] - mb) * (rb[i] - mb); }
    return va && vb ? cov / Math.sqrt(va * vb) : null;
  }

  // Tournament weeks (Monday 7 AM ET lock to the next lock) that rank history covers, newest first.
  function insightWeeks() {
    var h = state.history;
    if (!h || !h.snapshots.length) return [];
    var first = Date.parse(h.snapshots[0].t), starts = [], L = lastLock(new Date()).getTime();
    for (var i = 0; i < 8; i++) { starts.push(L); if (L <= first) break; L = lastLock(new Date(L - 60000)).getTime(); }
    return starts.map(function (s, i) { return { start: s, end: i ? starts[i - 1] : null }; });
  }
  function weekStats(w) {
    var end = w.end || Date.now(), late = false;
    var s0 = snapBefore(w.start);
    if (!s0) { s0 = snapAfter(w.start); late = true; }
    var s1 = snapBefore(end);
    if (!s0 || !s1 || Date.parse(s1.t) < w.start || Date.parse(s1.t) <= Date.parse(s0.t)) return null;
    var within = snapsBetween(Date.parse(s0.t), Date.parse(s1.t));
    var dates = [];
    for (var i = 0; i < 7; i++) dates.push(isoDay(w.start + i * DAY));
    var xDates = {};
    var rows = state.board.list.filter(function (c) { return c.hi != null && s1.p[c.hi]; }).map(function (c) {
      var a = s0.p[c.hi], b = s1.p[c.hi];
      var ps = within.map(function (s) { return s.p[c.hi]; }).filter(Boolean);
      var xd = xDaysFor(c, dates), top = null;
      xd.forEach(function (d) { xDates[d[0]] = 1; if (d[1] && (!top || (d[2] || 0) > (top[2] || 0))) top = d; });
      return {
        c: c, a: a, b: b, change: a ? a - b : null, n: ps.length,
        best: Math.min.apply(null, ps), worst: Math.max.apply(null, ps),
        atTop: ps.filter(function (p) { return p === 1; }).length,
        posts: xd.length ? sum(xd, function (d) { return d[1]; }) : null,
        views: xd.length ? sum(xd, function (d) { return d[2] || 0; }) : null, top: top, xdays: xd.length
      };
    });
    return { w: w, s0: s0, s1: s1, late: late, n: within.length, rows: rows, xDates: dates.filter(function (d) { return xDates[d]; }) };
  }
  function wkRow(r, sub, val, cls) {
    return '<li><button type="button" class="wk-row" data-key="' + esc(r.c.key) + '">' + avatarHtml(r.c, 30) +
      '<span class="wk-who"><b>@' + esc(r.c.handle) + '</b><small>' + sub + '</small></span><span class="wk-val' + (cls ? ' ' + cls : '') + '">' + val + '</span></button></li>';
  }
  function wkBox(title, cls, items) {
    return '<div class="wk-box' + (cls ? ' ' + cls : '') + '"><h4>' + title + '</h4>' +
      (items.length ? '<ol class="wk-list">' + items.join('') + '</ol>' : '<p class="muted">Nobody yet.</p>') + '</div>';
  }
  function topBy(rows, f, n, keep) {
    return rows.filter(keep).sort(function (a, b) { return f(b) - f(a) || a.b - b.b; }).slice(0, n);
  }
  function fRange(t0, t1) {
    var a = new Date(t0), b = new Date(t1), o = { day: 'numeric', month: 'short', timeZone: 'UTC' };
    return a.getUTCMonth() === b.getUTCMonth() ? a.getUTCDate() + '–' + b.toLocaleDateString('en-GB', o) : a.toLocaleDateString('en-GB', o) + ' – ' + b.toLocaleDateString('en-GB', o);
  }
  function weekMeme(w) {
    if (!memes.list) return null;
    var win = (memes.winners || []).filter(function (x) { var t = Date.parse(x.weekEnd); return t >= w.start && t < w.start + 7 * DAY; })[0];
    return win ? { win: win, m: memeById(win.id) } : null;
  }
  function renderWeek() {
    var el = $('wk');
    if (!state.history) {
      el.innerHTML = '<div class="empty">' + (state.historyError ? 'Rank history isn’t available right now.' : 'Loading rank history…') + '</div>';
      return;
    }
    var weeks = insightWeeks().map(weekStats).filter(Boolean);
    if (!weeks.length) { el.innerHTML = '<div class="empty">The week shows up after the next leaderboard update.</div>'; return; }
    // early in a new week (under a day of updates), open last week's full recap unless a week was picked
    if (!ins.weekPicked) ins.week = weeks.length > 1 && !weeks[0].w.end && Date.parse(weeks[0].s1.t) - weeks[0].w.start < DAY ? 1 : 0;
    if (ins.week >= weeks.length) ins.week = 0;
    var S = weeks[ins.week], rows = S.rows, live = !S.w.end;
    var segLabel = function (x) { return !x.w.end ? 'This week' : 'Week of ' + new Date(x.w.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };
    var seg = weeks.length > 1 ? '<div class="seg wk-seg" role="group" aria-label="Pick a week">' + weeks.slice(0, 6).map(function (x, i) {
      return '<button type="button" class="seg-btn' + (i === ins.week ? ' active' : '') + '" data-wk="' + i + '" aria-pressed="' + (i === ins.week) + '">' + esc(segLabel(x)) + '</button>';
    }).join('') + '</div>' : '';
    var up = topBy(rows, function (r) { return r.change; }, 3, function (r) { return r.change > 0; });
    var down = topBy(rows, function (r) { return -r.change; }, 3, function (r) { return r.change < 0; });
    var steady = topBy(rows, function (r) { return -(r.worst - r.best); }, 3, function (r) { return r.n === S.n && r.b <= 30; });
    var views = topBy(rows, function (r) { return r.views; }, 3, function (r) { return r.views > 0; });
    var posts = topBy(rows, function (r) { return r.posts; }, 3, function (r) { return r.posts > 0; });
    var days = topBy(rows, function (r) { return r.top[2] || 0; }, 3, function (r) { return r.top; });
    var top1 = rows.filter(function (r) { return r.b === 1; })[0];
    var xd = S.xDates.length, allViews = sum(rows, function (r) { return r.views || 0; }), allPosts = sum(rows, function (r) { return r.posts || 0; });
    var span = esc(fRange(S.w.start, S.w.start + 6 * DAY)), showX = !!state.stats;
    var sub = 'Ranks ' + esc(shortTime(S.s0.t)) + ' → ' + esc(shortTime(S.s1.t)) + ' · ' + S.n + ' updates' + (S.late ? ' (tracking started mid-week)' : '') +
      (showX ? ' · X: ' + (xd ? xd + ' of 7 days' + (xd < 7 ? ', ' + esc(dayLabel(S.xDates[0]).slice(0, 3)) + '–' + esc(dayLabel(S.xDates[xd - 1]).slice(0, 3)) : '') : 'no days yet') : '');
    var hero = top1 ? '<button type="button" class="wk-hero" data-key="' + esc(top1.c.key) + '">' + avatarHtml(top1.c, 64) +
      '<span><small>' + (live ? '#1 right now' : '#1 at the end of the week') + '</small><b>@' + esc(top1.c.handle) + '</b>' +
      '<em>' + (top1.atTop === S.n ? 'held #1 in every update' : 'at #1 in ' + top1.atTop + ' of ' + S.n + ' updates') + '</em></span></button>' : '';
    var nums = '<div class="wk-nums">' +
      '<div><b>' + (up[0] ? '▲' + up[0].change : '–') + '</b><small>biggest climb' + (up[0] ? ' · @' + esc(up[0].c.handle) : '') + '</small></div>' +
      '<div><b>' + (down[0] ? '▼' + (-down[0].change) : '–') + '</b><small>biggest fall' + (down[0] ? ' · @' + esc(down[0].c.handle) : '') + '</small></div>' +
      (showX ? '<div><b>' + (xd ? fK(allViews) : '—') + '</b><small>views on X, all creators</small></div>' +
      '<div><b>' + (xd ? fInt(allPosts) : '—') + '</b><small>posts on X' + (xd ? ' · ' + fAvg(allPosts / xd) + ' a day' : '') + '</small></div>' : '') + '</div>';
    var meme = weekMeme(S.w), memeBox;
    if (meme && meme.m) {
      memeBox = '<div class="wk-box wk-meme"><h4>🏆 Meme of the week</h4><button type="button" class="wk-meme-btn" data-open-meme="' + esc(meme.m.id) + '">' +
        (meme.m.media ? '<img src="' + esc(meme.m.media) + '" alt="Meme by @' + esc(meme.m.author) + '" loading="lazy" referrerpolicy="no-referrer">' : '<span class="meme-text">' + esc(meme.m.text || 'Open the post') + '</span>') +
        '</button><p class="muted">by @' + esc(meme.m.author) + ' · ' + meme.win.likes + (meme.win.likes === 1 ? ' like' : ' likes') + '</p></div>';
    } else {
      memeBox = '<div class="wk-box wk-meme"><h4>🏆 Meme of the week</h4><p class="muted">' +
        (live || !memes.list ? 'Crowned on Sunday at 17:00 UTC from the most-liked meme.' : 'No winner that week.') +
        '</p><a class="link-btn" href="#memes">Go to the memes →</a></div>';
    }
    el.innerHTML = '<div class="wk card-cut">' +
      '<div class="wk-head"><div><span class="wk-tag">Week in Motion</span><h3>' + span + (live ? ' <em class="wk-live">live</em>' : '') + '</h3><p class="muted">' + sub + '</p></div>' + seg + '</div>' +
      '<div class="wk-top">' + hero + nums + '</div>' +
      '<div class="wk-grid">' +
        wkBox('Climbing', 'up', up.map(function (r) { return wkRow(r, '#' + r.a + ' → #' + r.b, '▲' + r.change, 'up'); })) +
        wkBox('Falling', 'down', down.map(function (r) { return wkRow(r, '#' + r.a + ' → #' + r.b, '▼' + (-r.change), 'down'); })) +
        wkBox('Held their place · top 30', '', steady.map(function (r) { return wkRow(r, r.best === r.worst ? 'never moved' : 'between #' + r.best + ' and #' + r.worst, '#' + r.b); })) +
        (showX ? wkBox('Most views on X', '', views.map(function (r) { return wkRow(r, fAvg(r.posts) + ' posts', fK(r.views)); })) +
        wkBox('Posted the most', '', posts.map(function (r) { return wkRow(r, fAvg(r.posts / r.xdays) + ' a day', fInt(r.posts)); })) +
        wkBox('Biggest single day', '', days.map(function (r) { return wkRow(r, esc(dayLabel(r.top[0])) + ' · ' + r.top[1] + ' post' + (r.top[1] === 1 ? '' : 's'), fK(r.top[2])); })) : '') +
        memeBox +
      '</div>' +
      '<p class="wk-foot"><span>motion-scout.vercel.app</span><span class="muted">Community tool, not affiliated with Motion · ranks from Motion’s public leaderboard' + (showX ? ', posts and views from X' : '') + '</span></p></div>';
  }

  // Rank spread over the last `days` days of snapshots (standard deviation in places).
  var stabCache = {};
  function stabRows(days) {
    if (stabCache[days]) return stabCache[days];
    return (stabCache[days] = stabRowsRaw(days));
  }
  function stabRowsRaw(days) {
    var s = state.history.snapshots, last = Date.parse(s[s.length - 1].t);
    var win = snapsBetween(last - days * DAY, last);
    var rows = state.board.list.filter(function (c) { return c.hi != null; }).map(function (c) {
      var pts = win.map(function (x) { return { t: x.t, p: x.p[c.hi] }; }).filter(function (x) { return x.p; });
      var ps = pts.map(function (x) { return x.p; });
      return { c: c, pts: pts, sd: ps.length > 1 ? sdOf(ps) : null, best: Math.min.apply(null, ps), worst: Math.max.apply(null, ps) };
    }).filter(function (r) { return r.sd != null; });
    return { win: win, rows: rows };
  }
  function renderStab() {
    var el = $('stab');
    if (!state.history) { el.innerHTML = ''; return; }
    var R = stabRows(7), rows = R.rows.filter(function (r) { return !ins.stabTop || r.c.position <= 25; });
    if (R.win.length < 3) { el.innerHTML = ''; return; }
    var item = function (r) {
      return '<button type="button" class="st-item" data-key="' + esc(r.c.key) + '">' + avatarHtml(r.c, 30) +
        '<span class="st-who"><b>@' + esc(r.c.handle) + '</b><small>' + (r.best === r.worst ? 'always #' + r.best : '#' + r.best + ' to #' + r.worst) + ' · now #' + r.c.position + '</small></span>' +
        sparkline({ series: r.pts }, 80, 22) + '<span class="st-sd">±' + r.sd.toFixed(1) + '</span></button>';
    };
    var steady = rows.slice().sort(function (a, b) { return a.sd - b.sd || a.c.position - b.c.position; }).slice(0, 6);
    var swingy = rows.slice().sort(function (a, b) { return b.sd - a.sd || a.c.position - b.c.position; }).slice(0, 6);
    el.innerHTML = '<div class="ins-card card-cut"><div class="ins-head"><div><h3>Steady or swingy</h3><p class="muted">How far each creator’s official rank moved over the last 7 days (' + R.win.length + ' updates since ' + esc(shortTime(R.win[0].t)) +
      '). A steady rank is easier to plan around; a swingy one can climb or drop a lot within a week. ± is the typical distance from their average rank, in places.</p></div>' +
      '<div class="seg" role="group" aria-label="Which creators"><button type="button" class="seg-btn' + (ins.stabTop ? ' active' : '') + '" data-stab="top" aria-pressed="' + ins.stabTop + '">Top 25</button>' +
      '<button type="button" class="seg-btn' + (ins.stabTop ? '' : ' active') + '" data-stab="all" aria-pressed="' + !ins.stabTop + '">Everyone</button></div></div>' +
      '<div class="movers-cols"><div><h4 class="st-h steady">Steadiest</h4>' + steady.map(item).join('') + '</div>' +
      '<div><h4 class="st-h swingy">Swingiest</h4>' + swingy.map(item).join('') + '</div></div></div>';
  }

  // Does posting on X go with climbing? Each dot is a creator: X activity over the same days vs their rank change.
  var XR = {
    views: { label: 'Views', axis: 'views on X', get: function (r) { return r.views; } },
    posts: { label: 'Posts', axis: 'posts on X', get: function (r) { return r.posts; } },
    perPost: { label: 'Views per post', axis: 'views per post', get: function (r) { return r.posts ? r.views / r.posts : null; } }
  };
  function xrData() {
    var meta = state.stats && state.stats.meta, s = state.history.snapshots;
    if (!meta || !meta.dateTo) return null;
    var first = Date.parse(s[0].t), lastSnap = Date.parse(s[s.length - 1].t);
    var endT = Math.min(Date.parse(meta.dateTo + 'T00:00:00Z') + DAY, Math.floor(lastSnap / DAY) * DAY);
    var startT = Math.max(endT - 7 * DAY, Math.ceil(first / DAY) * DAY);
    if (endT - startT < 2 * DAY) return null;
    var dates = [];
    for (var t = startT; t < endT; t += DAY) dates.push(isoDay(t));
    var s0 = snapBefore(startT) || snapAfter(startT), s1 = snapBefore(endT);
    if (!s0 || !s1 || s0 === s1) return null;
    var rows = state.board.list.filter(function (c) { return c.hi != null && c.x && s0.p[c.hi] && s1.p[c.hi]; }).map(function (c) {
      var xd = xDaysFor(c, dates);
      return { c: c, a: s0.p[c.hi], b: s1.p[c.hi], change: s0.p[c.hi] - s1.p[c.hi], posts: sum(xd, function (d) { return d[1]; }), views: sum(xd, function (d) { return d[2] || 0; }), days: xd.length };
    }).filter(function (r) { return r.days === dates.length; });
    return { dates: dates, s0: s0, s1: s1, rows: rows };
  }
  function renderXr() {
    var el = $('xr');
    if (!state.history || !state.stats) { el.innerHTML = ''; return; }
    var D = xrData();
    if (!D || D.rows.length < 10) { el.innerHTML = ''; return; }
    var M = XR[ins.xr], rows = D.rows.filter(function (r) { return M.get(r) != null; });
    var segXr = '<div class="seg" role="group" aria-label="Measure">' + Object.keys(XR).map(function (k) {
      return '<button type="button" class="seg-btn' + (ins.xr === k ? ' active' : '') + '" data-xr="' + k + '" aria-pressed="' + (ins.xr === k) + '">' + XR[k].label + '</button>';
    }).join('') + '</div>';
    if (rows.length < 10) {
      el.innerHTML = '<div class="ins-card card-cut"><div class="ins-head"><div><h3>X activity and rank change</h3></div>' + segXr + '</div><p class="muted">Not enough creators with posts over these days to compare ' + esc(M.axis) + ' yet.</p></div>';
      return;
    }
    var lg = function (v) { return Math.log(v + 1) / Math.LN10; };
    var xs = rows.map(function (r) { return lg(M.get(r)); }), ch = rows.map(function (r) { return r.change; });
    var rho = spearman(rows.map(M.get), ch);
    var narrow = window.innerWidth < 700, W = narrow ? 520 : 900, H = narrow ? 460 : 380, L = narrow ? 60 : 52, R = 18, T = 18, B = 44;
    // creators with none of it go in their own column on the left, so the scale starts where activity starts
    var nz = xs.filter(function (v) { return v > 0; }), hasZero = nz.length < xs.length;
    var x1 = Math.ceil(Math.max.apply(null, nz.concat([1]))), x0 = Math.min(x1 - 1, Math.floor(Math.min.apply(null, nz.concat([x1]))));
    var zx = x0 - 0.6, lo = hasZero ? zx - 0.25 : x0;
    xs = xs.map(function (v) { return v > 0 ? v : zx; });
    var m = Math.max(3, Math.max.apply(null, ch.map(Math.abs))) + 1;
    var X = function (v) { return L + (v - lo) / (x1 - lo) * (W - L - R); };
    var Y = function (c) { return T + (m - c) / (2 * m) * (H - T - B); };
    var grid = hasZero ? '<text class="ch-ax" x="' + X(zx).toFixed(1) + '" y="' + (H - 18) + '" text-anchor="middle">none</text>' +
      '<line class="ch-grid ch-zero" x1="' + X(x0 - 0.3).toFixed(1) + '" x2="' + X(x0 - 0.3).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '"/>' : '';
    for (var k = x0; k <= x1; k++) {
      grid += '<line class="ch-grid" x1="' + X(k).toFixed(1) + '" x2="' + X(k).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '"/>' +
        '<text class="ch-ax" x="' + X(k).toFixed(1) + '" y="' + (H - 18) + '" text-anchor="' + (k === x0 && !hasZero ? 'start' : k === x1 ? 'end' : 'middle') + '">' + (['1', '10', '100', '1K', '10K', '100K', '1M', '10M', '100M', '1B'][k] || fK(Math.pow(10, k))) + '</text>';
    }
    var step = m > 12 ? 10 : 5, yt = [];
    for (var v = -Math.floor(m / step) * step; v <= m; v += step) yt.push(v);
    grid += yt.map(function (v) {
      return '<line class="ch-grid' + (v === 0 ? ' ch-zero' : '') + '" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"/>' +
        '<text class="ch-ax" x="' + (L - 8) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + (v > 0 ? '▲' + v : v < 0 ? '▼' + (-v) : '0') + '</text>';
    }).join('');
    var tips = [], dots = rows.map(function (r, i) {
      var cx = X(xs[i]), cy = Y(r.change);
      tips.push([+cx.toFixed(1), +cy.toFixed(1), '<small>@' + esc(r.c.handle) + ' · #' + r.a + ' → #' + r.b + '</small><b>' + (r.change > 0 ? '<span class="pos">▲' + r.change + '</span>' : r.change < 0 ? '<span class="neg">▼' + (-r.change) + '</span>' : '±0') + '</b>' +
        '<span>' + fK(r.views) + ' views · ' + r.posts + (r.posts === 1 ? ' post' : ' posts') + (r.posts ? ' · ' + fK(r.views / r.posts) + ' a post' : '') + '</span>']);
      return '<circle class="sc-dot' + (r.change > 0 ? ' up' : r.change < 0 ? ' down' : '') + '" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="6"/>';
    }).join('');
    var svg = '<svg class="rank-chart xr-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Each creator’s ' + esc(M.axis) + ' against their rank change">' + grid + dots +
      '<text class="ch-ax" x="' + (W - R) + '" y="' + (H - 2) + '" text-anchor="end">' + esc(M.axis) + ' (log scale) →</text><circle class="ch-hot" r="9" cx="-20" cy="-20"/></svg>';
    // a plain-words verdict, plus the most and least active thirds
    var sorted = rows.slice().sort(function (a, b) { return M.get(b) - M.get(a); }), third = Math.max(1, Math.floor(sorted.length / 3));
    var avgCh = function (a) { return sum(a, function (r) { return r.change; }) / a.length; };
    var hiC = avgCh(sorted.slice(0, third)), loC = avgCh(sorted.slice(-third));
    var f1 = function (v) { return (v > 0 ? '▲' : v < 0 ? '▼' : '±') + Math.abs(v).toFixed(1); };
    var a = rho == null ? 0 : Math.abs(rho);
    var strength = a < 0.15 ? 'No clear link' : a < 0.35 ? 'A weak link' : a < 0.6 ? 'A clear link' : 'A strong link';
    var dir = rho > 0 ? 'more ' + M.axis + ' went with climbing' : 'more ' + M.axis + ' went with falling';
    var verdict = '<p class="xr-verdict"><b>' + strength + '</b>' + (a < 0.15 ? ': over these days, ' + esc(M.axis) + ' said little about who climbed.' : ': over these days, ' + esc(dir) + '.') +
      ' <span class="muted">(Spearman ρ = ' + (rho == null ? '—' : rho.toFixed(2)) + ', ' + rows.length + ' creators)</span></p>';
    el.innerHTML = '<div class="ins-card card-cut"><div class="ins-head"><div><h3>X activity and rank change</h3><p class="muted">Each dot is a creator: their ' + esc(M.axis) + ' from ' + esc(dayLabel(D.dates[0])) + ' to ' + esc(dayLabel(D.dates[D.dates.length - 1])) +
      ' against how many places they moved over the same days (rank at ' + esc(shortTime(D.s0.t)) + ' → ' + esc(shortTime(D.s1.t)) + '). Higher = climbed. It shows how the two went together, not what caused what.</p></div>' +
      segXr + '</div>' + verdict +
      chartWrap(tips, W, svg, true) +
      '<div class="xr-thirds"><div><small>Most ' + esc(M.axis) + ' (top third)</small><b class="' + (hiC > 0 ? 'up' : hiC < 0 ? 'down' : '') + '">' + f1(hiC) + '</b><span>places on average</span></div>' +
      '<div><small>Least ' + esc(M.axis) + ' (bottom third)</small><b class="' + (loC > 0 ? 'up' : loC < 0 ? 'down' : '') + '">' + f1(loC) + '</b><span>places on average</span></div></div>' +
      '<p class="muted ch-note">Motion also scores Instagram, TikTok and YouTube, which aren’t counted here, and a rank moves when everyone else’s scores move too. Read it as a hint, not a rule: the picture gets clearer as more weeks are collected.</p></div>';
  }
  // Who posts the most on X, their average reach (views per post) and their rank.
  var ACT = [
    { key: 'handle', label: 'Creator' },
    { key: 'ppd', label: 'Posts a day', get: function (r) { return r.ppd; }, fmt: fAvg },
    { key: 'vpp', label: 'Avg reach', title: 'Average views per post', get: function (r) { return r.vpp; }, fmt: fK },
    { key: 'vpd', label: 'Views a day', get: function (r) { return r.vpd; }, fmt: fK },
    { key: 'rank', label: 'Rank now', get: function (r) { return r.c.position; }, fmt: function (v) { return '#' + v; } },
    { key: 'avg', label: 'Avg rank · 7d', get: function (r) { return r.avg; }, fmt: function (v) { return v == null ? '—' : '#' + Math.round(v); } }
  ];
  function renderAct() {
    var el = $('act');
    if (!state.stats) { el.innerHTML = ''; return; }
    var avgRank = {};
    if (state.history) stabRows(7).rows.forEach(function (r) { avgRank[r.c.key] = sum(r.pts, function (x) { return x.p; }) / r.pts.length; });
    var rows = state.board.list.filter(function (c) { return c.x && c.x.days; }).map(function (c) {
      return { c: c, ppd: c.x.posts / c.x.days, vpp: c.x.posts ? c.x.views / c.x.posts : null, vpd: c.x.views / c.x.days, avg: avgRank[c.key] != null ? avgRank[c.key] : null };
    });
    var col = ACT.filter(function (a) { return a.key === ins.act.key; })[0], dir = ins.act.dir;
    rows.sort(function (a, b) {
      if (col.key === 'handle') return a.c.handle.toLowerCase().localeCompare(b.c.handle.toLowerCase()) * dir;
      var va = col.get(a), vb = col.get(b);
      if (va == null || vb == null) return (va == null) - (vb == null) || a.c.position - b.c.position;
      return (va - vb) * dir || a.c.position - b.c.position;
    });
    var shown = ins.actAll ? rows : rows.slice(0, 20), days = state.stats.meta ? state.stats.meta.windowDays || 14 : 14;
    var head = ACT.map(function (a) {
      var on = a.key === ins.act.key;
      return '<th' + (on ? ' aria-sort="' + (dir < 0 ? 'descending' : 'ascending') + '"' : '') + '><button type="button" class="act-sort' + (on ? ' active' : '') + '" data-act="' + a.key + '"' + (a.title ? ' title="' + a.title + '"' : '') + '>' + a.label + (on ? (dir < 0 ? ' ▼' : ' ▲') : '') + '</button></th>';
    }).join('');
    var body = shown.map(function (r) {
      return '<tr data-key="' + esc(r.c.key) + '"><td><button type="button" class="tbl-who act-who" data-key="' + esc(r.c.key) + '">' + avatarHtml(r.c, 26) + '<b>@' + esc(r.c.handle) + '</b></button></td>' +
        ACT.slice(1).map(function (a) { return '<td' + (a.key === ins.act.key ? ' class="act-on"' : '') + '>' + a.fmt(a.get(r)) + '</td>'; }).join('') + '</tr>';
    }).join('');
    el.innerHTML = '<div class="ins-card card-cut"><div class="ins-head"><div><h3>Who posts the most</h3><p class="muted">Posts a day, average reach (views per post) and views a day on X over the last ' + days +
      ' days, next to each creator’s rank now and their average rank over the last 7 days. Click a column to sort, a creator to open their page.</p></div></div>' +
      '<div class="tbl-wrap"><table class="tbl act-tbl"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
      (rows.length > 20 ? '<div class="act-more"><button type="button" class="btn btn-ghost" data-act-all><span>' + (ins.actAll ? 'Show top 20' : 'Show all ' + rows.length) + '</span></button></div>' : '') + '</div>';
  }
  // Rank vs activity: each creator's place by posts (views, interactions) a day next to their place on Motion's board.
  // Gap = activity place - rank place: positive = ranks higher than their posting would suggest.
  var EFF = [
    { key: 'handle', label: 'Creator' },
    { key: 'rank', label: 'Avg rank · 7d', get: function (r) { return r.rank; }, fmt: function (v, r) { return '#' + Math.round(v) + (r.rankPlace !== Math.round(v) ? ' <small>' + r.rankPlace + ' here</small>' : ''); } },
    { key: 'ppd', label: 'Posts a day', get: function (r) { return r.ppd; }, fmt: function (v, r) { return fAvg(v) + ' <small>#' + r.pPlace + '</small>'; } },
    { key: 'gp', label: 'Gap · posts', title: 'Place by posts a day minus place on the leaderboard', gap: 1, get: function (r) { return r.pPlace - r.rankPlace; } },
    { key: 'vpd', label: 'Views a day', get: function (r) { return r.vpd; }, fmt: function (v, r) { return fK(v) + ' <small>#' + r.vPlace + '</small>'; } },
    { key: 'gv', label: 'Gap · views', title: 'Place by views a day minus place on the leaderboard', gap: 1, get: function (r) { return r.vPlace - r.rankPlace; } },
    { key: 'ipd', label: 'Interactions a day', title: 'Likes + replies + reposts + quotes a day', get: function (r) { return r.ipd; }, fmt: function (v, r) { return fK(v) + ' <small>#' + r.iPlace + '</small>'; } },
    { key: 'gi', label: 'Gap · interactions', title: 'Place by interactions a day minus place on the leaderboard', gap: 1, get: function (r) { return r.iPlace - r.rankPlace; } }
  ];
  function fGap(g) { return g > 0 ? '<span class="dl up">▲' + g + '</span>' : g < 0 ? '<span class="dl down">▼' + (-g) + '</span>' : '<span class="dl">0</span>'; }
  function placesBy(rows, f, prop) { // 1 = the most; ties share a place
    var sorted = rows.slice().sort(function (a, b) { return f(b) - f(a); });
    sorted.forEach(function (r, i) { r[prop] = i && f(sorted[i - 1]) === f(r) ? sorted[i - 1][prop] : i + 1; });
  }
  function renderEff() {
    var el = $('eff');
    if (!state.stats) { el.innerHTML = ''; return; }
    var avgRank = {};
    if (state.history) stabRows(7).rows.forEach(function (r) { avgRank[r.c.key] = sum(r.pts, function (x) { return x.p; }) / r.pts.length; });
    var rows = state.board.list.filter(function (c) { return c.x && c.x.days; }).map(function (c) {
      return { c: c, rank: avgRank[c.key] != null ? avgRank[c.key] : c.position, ppd: c.x.posts / c.x.days, vpd: c.x.views / c.x.days, ipd: (c.x.interactions || 0) / c.x.days };
    });
    placesBy(rows, function (r) { return -r.rank; }, 'rankPlace');
    placesBy(rows, function (r) { return r.ppd; }, 'pPlace');
    placesBy(rows, function (r) { return r.vpd; }, 'vPlace');
    placesBy(rows, function (r) { return r.ipd; }, 'iPlace');
    var col = EFF.filter(function (a) { return a.key === ins.eff.key; })[0], dir = ins.eff.dir;
    rows.sort(function (a, b) {
      if (col.key === 'handle') return a.c.handle.toLowerCase().localeCompare(b.c.handle.toLowerCase()) * dir;
      return (col.get(a) - col.get(b)) * dir || a.rankPlace - b.rankPlace;
    });
    var shown = ins.effAll ? rows : rows.slice(0, 20);
    var head = EFF.map(function (a) {
      var on = a.key === ins.eff.key;
      return '<th' + (on ? ' aria-sort="' + (dir < 0 ? 'descending' : 'ascending') + '"' : '') + (a.gap ? ' class="eff-gap"' : '') + '><button type="button" class="act-sort' + (on ? ' active' : '') + '" data-eff="' + a.key + '"' + (a.title ? ' title="' + a.title + '"' : '') + '>' + a.label + (on ? (dir < 0 ? ' ▼' : ' ▲') : '') + '</button></th>';
    }).join('');
    var body = shown.map(function (r) {
      return '<tr data-key="' + esc(r.c.key) + '"><td><button type="button" class="tbl-who act-who" data-key="' + esc(r.c.key) + '">' + avatarHtml(r.c, 26) + '<b>@' + esc(r.c.handle) + '</b></button></td>' +
        EFF.slice(1).map(function (a) { return '<td class="' + (a.gap ? 'eff-gap' : '') + (a.key === ins.eff.key ? ' act-on' : '') + '">' + (a.gap ? fGap(a.get(r)) : a.fmt(a.get(r), r)) + '</td>'; }).join('') + '</tr>';
    }).join('');
    // the two ends, in words
    var byGap = rows.slice().sort(function (a, b) { return (b.pPlace - b.rankPlace) - (a.pPlace - a.rankPlace) || a.rankPlace - b.rankPlace; });
    var hi = byGap.slice(0, 3), lo = byGap.slice(-3).reverse();
    var names = function (a) { return a.map(function (r) { return '@' + esc(r.c.handle); }).join(', '); };
    el.innerHTML = '<div class="ins-card card-cut"><div class="ins-head"><div><h3>Rank vs activity</h3><p class="muted">Each creator’s place among ' + rows.length +
      ' creators by posts, views and interactions a day on X, next to their place on Motion’s board (average rank over 7 days). Gaps compare places among these ' + rows.length + ' creators: <b class="up-t">▲</b> means they rank higher than that activity would suggest, <b class="down-t">▼</b> lower. Click a column to sort.</p></div></div>' +
      '<div class="eff-ends"><div><small>Most rank for their posts</small><b>' + names(hi) + '</b></div><div><small>Post the most for their rank</small><b>' + names(lo) + '</b></div></div>' +
      '<div class="tbl-wrap"><table class="tbl act-tbl eff-tbl"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
      (rows.length > 20 ? '<div class="act-more"><button type="button" class="btn btn-ghost" data-eff-all><span>' + (ins.effAll ? 'Show top 20' : 'Show all ' + rows.length) + '</span></button></div>' : '') +
      '<p class="muted ch-note">X only: Motion also scores Instagram, TikTok and YouTube, so a big ▲ can simply mean a creator is strongest on another platform.</p></div>';
  }
  var xrNarrow = window.innerWidth < 700;
  window.addEventListener('resize', function () { // the scatter is taller on phones
    var n = window.innerWidth < 700;
    if (n !== xrNarrow) { xrNarrow = n; if (document.body.getAttribute('data-tab') === 'insights' && state.board && state.history) renderXr(); }
  });
  function renderInsights() {
    if (!$('wk')) return;
    if (MS.sales && MS.sales.showMarket) MS.sales.showMarket(); // its points per $ need the board, so it redraws with it
    if (!state.board) { $('wk').innerHTML = '<div class="empty">' + (state.officialError ? 'Couldn’t load Motion’s official leaderboard.' : 'Loading the official leaderboard…') + '</div>'; $('stab').innerHTML = $('xr').innerHTML = $('act').innerHTML = $('eff').innerHTML = ''; return; }
    renderWeek(); renderAct(); renderEff(); renderStab(); renderXr();
  }

  /* ---------- settings (official game rules only) ---------- */
  var SETTINGS = [
    ['lineup.starCap', 'Deck star cap (8–40)'],
    ['cardBoosts.common', 'Common boost ×'], ['cardBoosts.rare', 'Rare boost ×'],
    ['cardBoosts.epic', 'Epic boost ×'], ['cardBoosts.legendary', 'Legendary boost ×']
  ];
  function getPath(o, p) { return p.split('.').reduce(function (a, k) { return a[k]; }, o); }
  function setPath(o, p, v) { var ks = p.split('.'), last = ks.pop(); ks.reduce(function (a, k) { return a[k]; }, o)[last] = v; }
  function savedSettings() {
    var o = {};
    SETTINGS.forEach(function (f) { o[f[0]] = getPath(state.cfg, f[0]); });
    return o;
  }
  function applySaved(o) {
    SETTINGS.forEach(function (f) { if (typeof o[f[0]] === 'number' && isFinite(o[f[0]])) setPath(state.cfg, f[0], o[f[0]]); });
  }
  function openSettings() {
    var dlg = $('config');
    dlg.innerHTML = '<form method="dialog" id="cfg-form" novalidate>' +
      '<div class="modal-head"><h2 id="config-title">Boosts and cap</h2><button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>' +
      '<div class="modal-body"><div class="cfg-section"><h3>Game rules</h3><p class="muted">From docs.motion.game. Change them if a tournament uses different values. Saved in this browser.</p><div class="cfg-grid">' +
      SETTINGS.map(function (f) {
        return '<label>' + f[1] + '<input type="number" step="any" data-path="' + f[0] + '" value="' + getPath(state.cfg, f[0]) + '"></label>';
      }).join('') + '</div></div></div>' +
      '<div class="cfg-actions"><p class="cfg-error" id="cfg-error"></p>' +
      '<button type="button" class="btn btn-ghost" id="cfg-reset"><span>Reset defaults</span></button>' +
      '<button type="submit" class="btn btn-pink"><span>Apply</span></button></div></form>';
    dlg.showModal();
    $('cfg-form').addEventListener('submit', function (e) { e.preventDefault(); applySettings(); });
    $('cfg-reset').addEventListener('click', function () {
      state.cfg = MS.clonePublicConfig();
      lsDel(LS_SET);
      dlg.close();
      rebuild(); renderHow();
    });
  }
  function applySettings() {
    var next = JSON.parse(JSON.stringify(state.cfg)), bad = false;
    Array.prototype.forEach.call($('config').querySelectorAll('input[data-path]'), function (inp) {
      var v = parseFloat(inp.value);
      if (!isFinite(v)) bad = true; else setPath(next, inp.dataset.path, v);
    });
    var err = bad ? 'Every field needs a number.'
      : !(next.lineup.starCap >= CAP_MIN && next.lineup.starCap <= CAP_MAX && next.lineup.starCap % 1 === 0) ? 'Star cap must be a whole number from ' + CAP_MIN + ' to ' + CAP_MAX + '.'
      : RARITIES.some(function (r) { return !(next.cardBoosts[r] > 0); }) ? 'Card boosts must be above 0.' : null;
    if (err) { $('cfg-error').textContent = err; return; }
    state.cfg = next;
    lsSet(LS_SET, JSON.stringify(savedSettings()));
    $('config').close();
    rebuild(); renderHow();
  }

  /* ---------- tabs: one view at a time, chosen by the URL hash ---------- */
  // #play (How to play) · #build (Build a deck) · #leaderboard · #about. Old section links still work.
  var TABS = ['play', 'build', 'leaderboard', 'locks', 'insights', 'map', 'memes', 'about'];
  var pendingCreator = null; // #c/<handle>: open that creator's page once the leaderboard loads
  function creatorFromHash() {
    var m = (location.hash || '').match(/^#c\/([^\/]{1,80})$/);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (e) { return null; }
  }
  var OLD_HASH = { howto: 'play', top: 'play', 'lineup-section': 'build', 'check-section': 'build', deck: 'build',
    'ranking-section': 'leaderboard', sales: 'leaderboard', packs: 'insights', roadmap: 'about', how: 'about' };
  var LS_TAB = 'motionScout.tab.v1';
  function tabFromHash() {
    var h = (location.hash || '').replace(/^#/, '');
    return TABS.indexOf(h) >= 0 ? h : OLD_HASH[h] || null;
  }
  function showTab(tab, keepScroll) {
    if (TABS.indexOf(tab) < 0) tab = 'play';
    Array.prototype.forEach.call(document.querySelectorAll('[data-views]'), function (el) {
      el.hidden = el.getAttribute('data-views').split(' ').indexOf(tab) < 0;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.topnav-links a[data-tab]'), function (a) {
      var on = a.getAttribute('data-tab') === tab;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      if (on && a.parentNode.scrollWidth > a.parentNode.clientWidth) a.parentNode.scrollLeft = a.offsetLeft - (a.parentNode.clientWidth - a.offsetWidth) / 2;
    });
    document.body.setAttribute('data-tab', tab);
    lsSet(LS_TAB, tab);
    if (!keepScroll) window.scrollTo(0, 0);
    // the deck builder's slider and lists are measured on screen: redraw when its tab opens
    if (tab === 'build' && state.board) renderLineup();
    if (tab === 'memes') { loadMemes(); lsSet(LS_MEMES_SEEN, '1'); document.body.classList.add('memes-seen'); }
    if (tab === 'insights') { loadMemes(); renderInsights(); if (MS.packs) MS.packs.show(); }
    if (tab === 'map') renderMap();
    if (tab === 'locks' && MS.locks) MS.locks.show();
    if (tab === 'leaderboard' && MS.tournament) MS.tournament.show();
  }
  window.addEventListener('hashchange', function () {
    var ch = creatorFromHash();
    if (ch) { if (!document.body.getAttribute('data-tab')) showTab('leaderboard'); pendingCreator = ch; renderAll(); return; }
    var tab = tabFromHash() || 'play';
    if ($('detail').open) $('detail').close(); // a link inside a creator's page went to another tab
    if (location.hash.replace(/^#/, '') !== tab) history.replaceState(null, '', '#' + tab); // old section links → tab name
    showTab(tab);
  });

  /* ---------- how to play: card deck ---------- */
  // Cards lie in a stack. Tapping the top card throws it to the back of the deck; Back brings
  // the last card to the front. `deckOrder` holds card indexes from top to bottom.
  var deck = $('deck'), deckCards = deck ? Array.prototype.slice.call(deck.querySelectorAll('.deck-card')) : [];
  var deckOrder = deckCards.map(function (c, i) { return i; }), deckBusy = false;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function layoutDeck() {
    deckOrder.forEach(function (idx, p) {
      var c = deckCards[idx], shown = p < 4;
      c.style.zIndex = String(deckCards.length - p);
      c.style.transform = 'translateY(' + (shown ? p * 14 : 42) + 'px) scale(' + (shown ? 1 - p * 0.045 : 0.865) + ')';
      c.style.opacity = shown ? '1' : '0';
      c.classList.toggle('is-top', p === 0);
      c.setAttribute('aria-hidden', String(p !== 0));
    });
    if ($('deck-pos')) $('deck-pos').textContent = (deckOrder[0] + 1) + ' / ' + deckCards.length;
  }
  function deckNext() {
    if (deckBusy || !deckCards.length) return;
    var top = deckCards[deckOrder[0]];
    deckOrder.push(deckOrder.shift());
    layoutDeck(); // the next card rises right away, while the old top card flies out
    if (reduceMotion) return;
    deckBusy = true;
    top.style.zIndex = String(deckCards.length + 1);
    top.style.opacity = '1';
    top.style.transform = 'translate(118%, 30px) rotate(12deg)';
    setTimeout(function () { top.style.zIndex = '0'; layoutDeck(); deckBusy = false; }, 330);
  }
  function deckBack() {
    if (deckBusy || !deckCards.length) return;
    deckOrder.unshift(deckOrder.pop());
    var c = deckCards[deckOrder[0]];
    if (!reduceMotion) {
      c.style.transition = 'none';
      c.style.zIndex = String(deckCards.length + 1);
      c.style.opacity = '1';
      c.style.transform = 'translate(-118%, 30px) rotate(-12deg)';
      void c.offsetWidth; // apply the start position before animating in
      c.style.transition = '';
    }
    layoutDeck();
  }
  if (deck) {
    layoutDeck();
    deck.addEventListener('click', deckNext);
    deck.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); deckNext(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); deckBack(); }
    });
  }

  /* ---------- memes wall ---------- */
  // Approved memes come from the server (every one is reviewed first). Each is shown with X's
  // official embed, so the author keeps the views and a deleted post disappears here too.
  // Likes are anonymous: one per browser per meme. Meme of the week = most liked since Monday's lock.
  var LS_VOTER = 'motionScout.voter.v1', LS_LIKED = 'motionScout.liked.v1', LS_MSORT = 'motionScout.memeSort.v1';
  var MEMES_PAGE = 12, LS_MEMES_SEEN = 'motionScout.memesSeen.v1';
  if (lsGet(LS_MEMES_SEEN)) document.body.classList.add('memes-seen'); // the menu dot is only for people who haven't opened Memes yet
  var memes = { list: null, error: null, loading: false, sort: lsGet(LS_MSORT) === 'top' ? 'top' : 'new', shown: MEMES_PAGE, liked: {}, likeBusy: {}, motwId: null, winners: [], nextReveal: null };
  try { memes.liked = JSON.parse(lsGet(LS_LIKED) || '{}') || {}; } catch (e) { memes.liked = {}; }
  var CREATOR_BY_X = {};
  (MS.CREATORS || []).forEach(function (c) { if (c.x) CREATOR_BY_X[c.x.toLowerCase()] = c; });

  function voterId() {
    var v = lsGet(LS_VOTER);
    if (v && /^[a-z0-9]{8,40}$/.test(v)) return v;
    var a = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    v = Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join('');
    lsSet(LS_VOTER, v);
    return v;
  }
  var widgetsReady = null;
  function loadWidgets() {
    if (widgetsReady) return widgetsReady;
    widgetsReady = new Promise(function (resolve, reject) {
      if (window.twttr && window.twttr.widgets) { resolve(window.twttr); return; }
      var s = document.createElement('script');
      s.src = 'https://platform.twitter.com/widgets.js'; s.async = true; s.charset = 'utf-8';
      s.onload = function () { if (window.twttr && window.twttr.ready) window.twttr.ready(resolve); else reject(new Error('no widgets')); };
      s.onerror = function () { reject(new Error('blocked')); };
      document.head.appendChild(s);
    });
    return widgetsReady;
  }
  // Swap the text fallback for X's embed; hide the card if the post is gone.
  function embedMeme(el, m) {
    loadWidgets().then(function (tw) {
      return tw.widgets.createTweet(m.id, el.querySelector('.meme-embed'), { theme: 'dark', dnt: true, conversation: 'none', align: 'center' });
    }).then(function (node) {
      el.classList.add(node ? 'is-embedded' : 'is-gone');
      var wait = el.querySelector('.meme-fallback .muted'); if (wait && !node) wait.textContent = 'This post isn’t available on X anymore.';
    }).catch(function () { // embeds blocked in this browser: the text version stays
      var wait = el.querySelector('.meme-fallback .muted'); if (wait) wait.textContent = 'The post can’t be shown here. Open it on X instead.';
    });
  }
  function memeAgo(iso) {
    var t = Date.parse(iso), s = (Date.now() - t) / 1000;
    if (!isFinite(t)) return '';
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    if (s < 7 * 86400) return Math.round(s / 86400) + 'd ago';
    return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  function likeBtnHtml(m) {
    var on = !!memes.liked[m.id];
    return '<button type="button" class="meme-like' + (on ? ' is-liked' : '') + '" data-like="' + esc(m.id) + '" aria-pressed="' + on + '" aria-label="Like this meme">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.2 4.4 2.6.8-1.4 2.3-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/></svg>' +
      '<b>' + m.likes + '</b></button>';
  }
  function memeCreatorHtml(m) {
    var info = m.creator && CREATOR_BY_X[m.creator];
    if (!info) return '';
    var c = state.board && state.board.list.filter(function (x) { return x.key === m.creator; })[0];
    var who = c || { name: info.name, handle: info.x };
    return '<button type="button" class="meme-creator" data-key="' + esc(m.creator) + '" title="About ' + esc(who.name) + '">' +
      avatarHtml(who, 22) + '<span>' + esc(who.name) + '</span></button>';
  }
  function memeUrl(m) { return 'https://x.com/' + encodeURIComponent(m.author) + '/status/' + m.id; }
  function memeById(id) { return memes.list && memes.list.filter(function (x) { return x.id === id; })[0]; }
  function isWinner(id) { return (memes.winners || []).some(function (w) { return w.id === id; }); }
  // A tile: the meme's picture (or video/GIF frame) at its own shape, author, likes, creator.
  // Opening it shows the full post from X. Without a stored picture the X embed is shown, cut short.
  function memeHtml(m, big) {
    var ratio = m.mediaRatio ? Math.min(1.25, Math.max(0.5, m.mediaRatio)) : 0.75;
    var media = m.media
      ? '<button type="button" class="meme-media" data-open-meme="' + esc(m.id) + '" style="aspect-ratio:' + (1 / ratio).toFixed(3) + '" aria-label="Open the meme by @' + esc(m.author) + '">' +
          '<img src="' + esc(m.media) + '" alt="Meme by @' + esc(m.author) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer">' +
          (m.mediaType === 'video' ? '<span class="meme-play" aria-hidden="true">▶</span>' : m.mediaType === 'gif' ? '<span class="meme-gif" aria-hidden="true">GIF</span>' : '') +
          (isWinner(m.id) && !big ? '<span class="meme-trophy">🏆 Meme of the week</span>' : '') +
        '</button>'
      : '<div class="meme-cut"><div class="meme-embed"></div>' +
          '<div class="meme-fallback">' + (m.text ? '<p class="meme-text">' + esc(m.text) + '</p>' : '') + '</div>' +
          '<button type="button" class="meme-open" data-open-meme="' + esc(m.id) + '"><span>Open the post</span></button></div>';
    var pic = m.authorPic ? '<img class="meme-pfp" src="' + esc(m.authorPic) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : '';
    return '<article class="meme card-cut' + (big ? ' meme-big' : '') + (m.media ? '' : ' meme-noimg') + '" data-meme="' + esc(m.id) + '">' + media +
      '<div class="meme-meta"><a class="meme-author" href="' + esc(memeUrl(m)) + '" target="_blank" rel="noopener" title="See the post on X">' + pic +
        '<b>' + esc(m.authorName || m.author) + '</b><span class="muted">@' + esc(m.author) + '</span></a>' +
        (m.text && m.media ? '<p class="meme-caption">' + esc(m.text) + '</p>' : '') + '</div>' +
      '<div class="meme-foot">' + likeBtnHtml(m) + memeCreatorHtml(m) + '<span class="meme-time muted">' + esc(memeAgo(m.time)) + '</span></div>' +
      '</article>';
  }
  function fDay(t) { return new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); }
  function fReveal(iso) {
    var t = Date.parse(iso);
    return fDay(t) + ' at ' + new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  function untilText(iso) {
    var s = Math.max(0, (Date.parse(iso) - Date.now()) / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), mi = Math.floor(s % 3600 / 60);
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + mi + 'm' : mi + 'm';
  }
  // Meme of the week: revealed by the server every Sunday (likes before the reveal only).
  function renderMotw() {
    var box = $('motw');
    if (!memes.list) { box.innerHTML = '<div class="motw-head"><span class="motw-tag">Meme of the week</span></div><p class="motw-empty">' + (memes.error ? 'Couldn’t load memes right now.' : 'Loading…') + '</p>'; memes.motwId = null; return; }
    var w = (memes.winners || []).filter(function (x) { return memeById(x.id); })[0] || null;
    var next = memes.nextReveal ? '<p class="motw-next">Next winner: <b>' + esc(fReveal(memes.nextReveal)) + '</b> <span class="muted">(in ' + esc(untilText(memes.nextReveal)) + ')</span></p>' : '';
    if (!w) {
      memes.motwId = '';
      box.innerHTML = '<div class="motw-head"><span class="motw-tag">Meme of the week</span></div>' +
        '<p class="motw-empty">' + (memes.nextReveal
          ? 'The first winner is revealed on <b>' + esc(fReveal(memes.nextReveal)) + '</b> (your time), in ' + esc(untilText(memes.nextReveal)) + '. Every meme sent in this week can win: like your favorites below.'
          : 'No winner yet. Like your favorites below.') + '</p>';
      return;
    }
    if (memes.motwId === w.id && box.querySelector('.meme')) { // same winner: just refresh the counter and likes
      var n = box.querySelector('.motw-next'); if (n) n.outerHTML = next;
      return;
    }
    memes.motwId = w.id;
    var m = memeById(w.id), end = Date.parse(w.weekEnd);
    box.innerHTML = '<div class="motw-head"><span class="motw-tag">🏆 Meme of the week</span>' +
      '<span class="motw-sub muted">' + esc('Week ending ' + fDay(end)) + ' · ' + w.likes + (w.likes === 1 ? ' like' : ' likes') + '</span></div>' +
      memeHtml(m, true) + next;
    var el = box.querySelector('.meme');
    if (!m.media) embedMeme(el, m);
  }
  function sortedMemes() {
    var t = function (m) { return Date.parse(m.time) || 0; };
    return memes.list.slice().sort(memes.sort === 'top'
      ? function (a, b) { return b.likes - a.likes || t(b) - t(a); }
      : function (a, b) { return t(b) - t(a); });
  }
  function renderMemes(from) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-msort]'), function (b) {
      var on = b.dataset.msort === memes.sort;
      b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
    });
    var wall = $('memes-wall');
    renderMotw();
    if (!memes.list) {
      wall.innerHTML = memes.error
        ? '<div class="empty">Couldn’t load memes right now. <button type="button" class="link-btn" id="memes-retry">Try again</button></div>'
        : '<div class="empty">Loading memes…</div>';
      $('memes-more').hidden = true;
      return;
    }
    var list = sortedMemes();
    $('memes-count').textContent = list.length ? list.length + (list.length === 1 ? ' meme' : ' memes') : '';
    $('memes-more').hidden = list.length <= memes.shown;
    if (!list.length) {
      var mk = MS.MemeMaker;
      wall.innerHTML = '<div class="empty">No memes on the wall yet. Be the first: post yours on X and submit it above.' +
        (mk ? ' Need one? Pick a template below, add your text and post it.' : '') + '</div>' +
        (mk ? '<div class="mk-grid mk-wall-grid">' + mk.gridHtml('') + '</div>' : '');
      return;
    }
    from = from || 0;
    var part = list.slice(from, memes.shown);
    if (!from) wall.innerHTML = '';
    wall.insertAdjacentHTML('beforeend', part.map(function (m) { return memeHtml(m); }).join(''));
    var cards = wall.querySelectorAll('.meme');
    part.forEach(function (m, i) { if (!m.media) embedMeme(cards[from + i], m); });
  }
  function loadMemes(force) {
    if (memes.loading || (memes.list && !force)) return;
    memes.loading = true;
    if (!memes.list) renderMemes();
    withTimeout(API.memes(state.cfg), 20000).then(function (r) {
      memes.list = (r.memes || []).filter(function (m) { return /^\d{5,25}$/.test(m.id) && /^\w{1,15}$/.test(m.author); });
      memes.list.forEach(function (m) {
        m.likes = Math.max(0, Math.round(num(m.likes)));
        m.mediaRatio = num(m.mediaRatio) || null;
        if (!/^https:\/\/pbs\.twimg\.com\//.test(m.media || '')) m.media = '';
        if (!/^https:\/\/pbs\.twimg\.com\//.test(m.authorPic || '')) m.authorPic = '';
      });
      memes.winners = (Array.isArray(r.winners) ? r.winners : []).filter(function (w) { return w && /^\d{5,25}$/.test(w.id); })
        .map(function (w) { return { id: w.id, likes: Math.max(0, Math.round(num(w.likes))), weekStart: w.weekStart, weekEnd: w.weekEnd }; });
      memes.nextReveal = r.nextReveal || null;
      memes.error = null;
    }).catch(function (e) {
      if (/unknown mode/.test(e.message)) memes.list = []; // server not updated yet: just an empty wall
      else memes.error = e.message;
    }).then(function () {
      memes.loading = false; memes.shown = MEMES_PAGE; memes.motwId = null; renderMemes();
      if (document.body.getAttribute('data-tab') === 'insights' && state.board && state.history) renderWeek();
    });
  }
  function setLikeButtons(m) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-like="' + m.id + '"]'), function (b) {
      var on = !!memes.liked[m.id];
      b.classList.toggle('is-liked', on); b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Take your like back' : 'Like this meme');
      b.querySelector('b').textContent = String(m.likes);
    });
  }
  // Tap to like, tap again to take it back.
  function likeMeme(id) {
    var m = memeById(id);
    if (!m || memes.likeBusy[id]) return;
    var undo = !!memes.liked[id];
    var apply = function (liked) {
      if (liked) memes.liked[id] = 1; else delete memes.liked[id];
      lsSet(LS_LIKED, JSON.stringify(memes.liked));
    };
    apply(!undo); m.likes = Math.max(0, m.likes + (undo ? -1 : 1)); setLikeButtons(m);
    memes.likeBusy[id] = true;
    withTimeout(API.likeMeme(state.cfg, id, voterId(), undo), 20000).then(function (r) {
      if (r && r.likes != null) { m.likes = r.likes; setLikeButtons(m); }
    }).catch(function (e) {
      apply(undo); m.likes = Math.max(0, m.likes + (undo ? 1 : -1)); setLikeButtons(m);
      Array.prototype.forEach.call(document.querySelectorAll('[data-like="' + id + '"]'), function (b) { b.title = 'Couldn’t save that: ' + e.message; });
    }).then(function () { delete memes.likeBusy[id]; });
  }
  // The full post from X in a window, with likes and a link out.
  function openMeme(id) {
    var m = memeById(id);
    if (!m) return;
    var dlg = $('meme-dlg');
    dlg.innerHTML = '<div class="modal-head"><h2 id="meme-dlg-title">Meme by @' + esc(m.author) + '</h2><button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>' +
      '<div class="modal-body"><article class="meme meme-full" data-meme="' + esc(m.id) + '"><div class="meme-embed"></div>' +
        '<div class="meme-fallback">' + (m.media ? '<img class="meme-full-img" src="' + esc(m.media) + '" alt="Meme by @' + esc(m.author) + '" referrerpolicy="no-referrer">' : '') +
          (m.text ? '<p class="meme-text">' + esc(m.text) + '</p>' : '') + '<p class="muted">Loading the post from X…</p></div>' +
        '<div class="meme-foot">' + likeBtnHtml(m) + memeCreatorHtml(m) + '<a class="meme-x" href="' + esc(memeUrl(m)) + '" target="_blank" rel="noopener">Open on X →</a></div>' +
      '</article></div>';
    dlg.showModal();
    embedMeme(dlg.querySelector('.meme'), m);
  }
  // Creator picker: a searchable list with avatars (replaces a plain <select>, which can't be searched or styled).
  // It opens inline, inside the form card, because the card's clip-path would cut off a floating dropdown.
  var cpick = (function () {
    var val = $('meme-creator'), btn = $('cpick-btn'), pop = $('cpick-pop'), q = $('cpick-search'), ul = $('cpick-list');
    var items = [], shown = [], active = 0;
    function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
    function people() {
      var board = {};
      (state.board ? state.board.list : []).forEach(function (c) { board[c.key] = c; });
      return (MS.CREATORS || []).filter(function (c) { return c.x; }).map(function (c) {
        var key = c.x.toLowerCase(), b = board[key];
        return { key: key, name: c.name, handle: c.x, avatar: b ? b.avatar : null, rank: b ? b.position : null, s: norm(c.name + ' ' + c.x) };
      }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    }
    function find(key) { return items.filter(function (c) { return c.key === key; })[0]; }
    function renderBtn() {
      var c = find(val.value) || (val.value ? CREATOR_BY_X[val.value] && { name: CREATOR_BY_X[val.value].name, handle: CREATOR_BY_X[val.value].x } : null);
      btn.innerHTML = c
        ? avatarHtml(c, 26) + '<span class="cpick-who"><b>' + esc(c.name) + '</b><small>@' + esc(c.handle) + '</small></span><i class="cpick-caret" aria-hidden="true"></i>'
        : '<span class="cpick-none">No creator</span><i class="cpick-caret" aria-hidden="true"></i>';
    }
    function rowHtml(c, i) {
      var on = c ? c.key === val.value : !val.value;
      return '<li role="option" id="cpick-o' + i + '" data-i="' + i + '" class="cpick-opt' + (i === active ? ' is-active' : '') + '" aria-selected="' + on + '">' +
        (c ? avatarHtml(c, 28) + '<span class="cpick-who"><b>' + esc(c.name) + '</b><small>@' + esc(c.handle) + '</small></span>' + (c.rank ? '<span class="cpick-rank">#' + c.rank + '</span>' : '')
           : '<span class="cpick-noava" aria-hidden="true">—</span><span class="cpick-who"><b>No creator</b><small>The meme isn’t about anyone in particular</small></span>') + '</li>';
    }
    function renderList() {
      var t = norm(q.value.trim().replace(/^@/, ''));
      shown = t ? items.filter(function (c) { return c.s.indexOf(t) >= 0; }) : [null].concat(items);
      if (t) shown.sort(function (a, b) { return (a.s.indexOf(t) === 0 ? 0 : 1) - (b.s.indexOf(t) === 0 ? 0 : 1); });
      if (active >= shown.length) active = Math.max(0, shown.length - 1);
      ul.innerHTML = shown.length ? shown.map(rowHtml).join('') : '<li class="cpick-empty">No creator matches “' + esc(q.value.trim()) + '”</li>';
      q.setAttribute('aria-activedescendant', shown.length ? 'cpick-o' + active : '');
    }
    function moveTo(i) {
      if (!shown.length) return;
      active = (i + shown.length) % shown.length;
      Array.prototype.forEach.call(ul.children, function (li) { li.classList.toggle('is-active', +li.dataset.i === active); });
      var li = $('cpick-o' + active);
      if (li) li.scrollIntoView({ block: 'nearest' });
      q.setAttribute('aria-activedescendant', 'cpick-o' + active);
    }
    function open() {
      items = people();
      q.value = '';
      active = 0;
      renderList();
      var cur = shown.map(function (c) { return c ? c.key : ''; }).indexOf(val.value);
      pop.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      $('cpick').classList.add('is-open');
      if (cur > 0) moveTo(cur);
      q.focus();
    }
    function close(focusBtn) {
      if (pop.hidden) return;
      pop.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      $('cpick').classList.remove('is-open');
      if (focusBtn) btn.focus();
    }
    function choose(i) {
      var c = shown[i];
      if (c === undefined) return;
      val.value = c ? c.key : '';
      renderBtn();
      close(true);
    }
    btn.addEventListener('click', function () { if (pop.hidden) open(); else close(true); });
    q.addEventListener('input', function () { active = 0; renderList(); ul.scrollTop = 0; });
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveTo(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveTo(active - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'Tab') close(false);
    });
    ul.addEventListener('mousedown', function (e) { e.preventDefault(); });
    ul.addEventListener('click', function (e) {
      var li = e.target.closest('[data-i]');
      if (li) choose(+li.dataset.i);
    });
    document.addEventListener('click', function (e) { if (!$('cpick').contains(e.target)) close(false); });
    items = people();
    renderBtn();
    return { reset: function () { val.value = ''; renderBtn(); }, refresh: function () { items = people(); renderBtn(); } };
  })();
  // A link to a post on X → https://x.com/<user>/status/<id>, or null.
  function postLink(raw) {
    var u;
    try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
    if (!/^(www\.|mobile\.)?(x|twitter)\.com$/i.test(u.hostname)) return null;
    var m = u.pathname.match(/^\/(\w{1,15})\/status(?:es)?\/(\d{5,25})(?:\/(?:photo|video)\/\d{1,2})?\/?$/i);
    return m ? 'https://x.com/' + m[1] + '/status/' + m[2] : null;
  }
  (function initMemeForm() {
    var sel = $('meme-creator');
    $('meme-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var url = postLink($('meme-url').value.trim()), st = $('meme-status');
      if (!url) {
        st.className = 'fb-status err-text'; st.textContent = 'Paste a link to your post on X, like https://x.com/you/status/123…';
        $('meme-url').focus();
        return;
      }
      $('meme-send').disabled = true;
      st.className = 'fb-status'; st.textContent = 'Checking your post…';
      withTimeout(API.submitMeme(state.cfg, { url: url, creator: sel.value, website: $('meme-website').value }), 30000).then(function (r) {
        st.className = 'fb-status ok-text';
        st.textContent = r.duplicate
          ? (r.status === 'live' ? 'That meme is already on the wall.' : 'Already submitted: it’s waiting for review.')
          : 'Thanks! Your meme is in review and shows up here once it’s approved.';
        if (!r.duplicate) { $('meme-url').value = ''; cpick.reset(); }
      }).catch(function (err) {
        st.className = 'fb-status err-text';
        st.textContent = /unknown mode/.test(err.message) ? 'Submissions open very soon. Please try again later.' : err.message;
      }).then(function () { $('meme-send').disabled = false; });
    });
  })();

  /* ---------- feedback ---------- */
  function openFeedback() {
    var dlg = $('feedback');
    dlg.innerHTML = '<form id="fb-form" novalidate>' +
      '<div class="modal-head"><h2 id="feedback-title">Feedback</h2><button type="button" class="modal-x" data-close aria-label="Close">✕</button></div>' +
      '<div class="modal-body">' +
        '<p class="muted">Found a problem or have an idea? Tell me here. I read every message.</p>' +
        '<div class="fb-types" role="radiogroup" aria-label="Type">' +
          ['problem', 'idea', 'other'].map(function (t, i) {
            return '<label><input type="radio" name="fb-type" value="' + t + '"' + (i === 0 ? ' checked' : '') + '><span>' + (t === 'problem' ? 'Report a problem' : t === 'idea' ? 'Suggest an idea' : 'Something else') + '</span></label>';
          }).join('') + '</div>' +
        '<label class="fb-field"><span>Message</span><textarea id="fb-message" rows="6" maxlength="3000" placeholder="What happened, or what would make Motion Scout better?" required></textarea></label>' +
        '<label class="fb-field"><span>Your email <em>· optional, only if you’d like a reply</em></span><input type="email" id="fb-contact" maxlength="200" autocomplete="email" inputmode="email" placeholder="you@example.com"></label>' +
        '<label class="fb-hp" aria-hidden="true">Website<input type="text" id="fb-website" tabindex="-1" autocomplete="off"></label>' +
        '<p class="fb-status" id="fb-status" aria-live="polite"></p>' +
      '</div>' +
      '<div class="cfg-actions"><button type="button" class="btn btn-ghost" data-close><span>Cancel</span></button>' +
      '<button type="submit" class="btn btn-pink" id="fb-send"><span>Send</span></button></div></form>';
    dlg.showModal();
    $('fb-message').focus();
    var noEmailOk = false;
    // no email: ask first, since then there's no way to reply once the problem is fixed
    function askNoEmail() {
      var c = $('fb-confirm');
      if (!c) { c = document.createElement('dialog'); c.id = 'fb-confirm'; c.className = 'modal fb-confirm'; c.setAttribute('aria-labelledby', 'fb-confirm-title'); document.body.appendChild(c); }
      c.innerHTML = '<div class="modal-body"><h3 id="fb-confirm-title">Send without an email?</h3>' +
        '<p class="muted">Without an email I can’t reply to you or tell you when the problem is fixed.</p>' +
        '<div class="cfg-actions"><button type="button" class="btn btn-ghost" data-fbc="add"><span>No, add email</span></button>' +
        '<button type="button" class="btn btn-pink" data-fbc="send"><span>Yes, send</span></button></div></div>';
      c.onclick = function (ev) {
        var b = ev.target.closest('[data-fbc]');
        if (ev.target === c || b) c.close();
        if (!b) return;
        if (b.getAttribute('data-fbc') === 'send') { noEmailOk = true; $('fb-form').requestSubmit ? $('fb-form').requestSubmit() : $('fb-form').dispatchEvent(new Event('submit', { cancelable: true })); }
        else $('fb-contact').focus();
      };
      c.showModal();
      c.querySelector('[data-fbc="add"]').focus();
    }
    $('fb-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var msg = $('fb-message').value.trim(), st = $('fb-status');
      if (msg.length < 5) { st.className = 'fb-status err-text'; st.textContent = 'Please write a few words.'; $('fb-message').focus(); return; }
      var contact = $('fb-contact').value.trim();
      if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact)) {
        st.className = 'fb-status err-text'; st.textContent = 'That email doesn’t look right. Leave it empty if you don’t need a reply.'; $('fb-contact').focus(); return;
      }
      if (!contact && !noEmailOk) { askNoEmail(); return; }
      var checked = dlg.querySelector('input[name="fb-type"]:checked');
      $('fb-send').disabled = true;
      st.className = 'fb-status'; st.textContent = 'Sending…';
      withTimeout(API.feedback(state.cfg, {
        type: checked ? checked.value : 'other', message: msg, contact: contact,
        page: document.body.getAttribute('data-tab') || '', website: $('fb-website').value
      }), 20000).then(function () {
        dlg.querySelector('.modal-body').innerHTML = '<p class="fb-done">Thanks! Your message was sent.</p>';
        dlg.querySelector('.cfg-actions').innerHTML = '<button type="button" class="btn btn-pink" data-close><span>Close</span></button>';
      }).catch(function (err) {
        $('fb-send').disabled = false;
        st.className = 'fb-status err-text';
        st.textContent = 'Couldn’t send: ' + err.message + '. Please try again in a minute.';
      });
    });
  }

  function refocus(sel) { var el = document.querySelector(sel); if (el) el.focus(); }

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    var closer = t.closest('[data-close]');
    if (closer) { closer.closest('dialog').close(); return; }
    if (t.tagName === 'DIALOG') { t.close(); return; } // click on backdrop
    var wkb = t.closest('[data-wk]');
    if (wkb) { ins.week = +wkb.dataset.wk; ins.weekPicked = true; renderWeek(); refocus('[data-wk="' + ins.week + '"]'); return; }
    var mvb = t.closest('[data-mv]');
    if (mvb) { mvPeriod = mvb.dataset.mv; renderMovers(); refocus('[data-mv="' + mvPeriod + '"]'); return; }
    var stb = t.closest('[data-stab]');
    if (stb) { ins.stabTop = stb.dataset.stab === 'top'; renderStab(); refocus('[data-stab="' + stb.dataset.stab + '"]'); return; }
    var ab = t.closest('[data-act]');
    if (ab) {
      var k = ab.dataset.act;
      ins.act = ins.act.key === k ? { key: k, dir: -ins.act.dir } : { key: k, dir: k === 'handle' || k === 'rank' || k === 'avg' ? 1 : -1 };
      renderAct();
      var again = document.querySelector('[data-act="' + k + '"]'); if (again) again.focus();
      return;
    }
    if (t.closest('[data-act-all]')) { ins.actAll = !ins.actAll; renderAct(); refocus('[data-act-all]'); return; }
    var eb = t.closest('[data-eff]');
    if (eb) {
      var ek = eb.dataset.eff;
      ins.eff = ins.eff.key === ek ? { key: ek, dir: -ins.eff.dir } : { key: ek, dir: ek === 'handle' || ek === 'rank' ? 1 : -1 };
      renderEff();
      var again2 = document.querySelector('[data-eff="' + ek + '"]'); if (again2) again2.focus();
      return;
    }
    if (t.closest('[data-eff-all]')) { ins.effAll = !ins.effAll; renderEff(); refocus('[data-eff-all]'); return; }
    if (t.closest('#ml-keep')) { saveLineup(); return; }
    var mlr = t.closest('[data-ml-remove]');
    if (mlr) { state.lineup = state.lineup.filter(function (k) { return k !== mlr.dataset.mlRemove; }); saveLineup(); return; }
    var xrb = t.closest('[data-xr]');
    if (xrb) { ins.xr = xrb.dataset.xr; renderXr(); refocus('[data-xr="' + ins.xr + '"]'); return; }
    var cl = t.closest('[data-copy-link]');
    if (cl) {
      var link = creatorLink(cl.dataset.copyLink), done = function (ok) { cl.textContent = ok ? 'Link copied' : link; setTimeout(function () { cl.textContent = 'Copy link to this page'; }, 2500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(function () { done(true); }, function () { done(false); });
      else done(false);
      return;
    }
    var cmf = t.closest('[data-cm-f]'), cmt = t.closest('[data-cm-t]');
    if (cmf || cmt) {
      var nf = cmf ? { kind: 'f', name: cmf.dataset.cmF } : { kind: 't', name: cmt.dataset.cmT };
      cmFilter = cmFilter && cmFilter.kind === nf.kind && cmFilter.name === nf.name ? null : nf;
      renderMap();
      refocus(cmf ? '[data-cm-f="' + nf.name + '"]' : '[data-cm-t="' + nf.name + '"]');
      return;
    }
    if (t.closest('[data-cm-clear]')) { cmFilter = null; renderMap(); return; }
    var dk = t.closest('[data-deck]');
    if (dk) { if (dk.dataset.deck === '1') deckNext(); else deckBack(); return; }
    var sb = t.closest('[data-sort]');
    if (sb) {
      var key = sb.dataset.sort;
      if (state.sort.key === key) state.sort.dir *= -1;
      else state.sort = { key: key, dir: key === 'handle' ? 1 : -1 };
      var where = sb.closest('#mobile-sort') ? '#mobile-sort' : '#rank-head';
      renderRanking();
      var again = document.querySelector(where + ' [data-sort="' + key + '"]');
      if (again) again.focus();
      return;
    }
    if (t.closest('#btn-cards')) { openCards(); return; }
    if (t.closest('#btn-config')) { openSettings(); return; }
    if (t.closest('#btn-refresh')) { refreshAll(); return; }
    if (t.closest('[data-feedback]')) { openFeedback(); return; }
    var lk = t.closest('[data-like]');
    if (lk) { likeMeme(lk.dataset.like); return; }
    var ms = t.closest('[data-msort]');
    if (ms) {
      if (memes.sort !== ms.dataset.msort) { memes.sort = ms.dataset.msort; lsSet(LS_MSORT, memes.sort); memes.shown = MEMES_PAGE; renderMemes(); }
      return;
    }
    var om = t.closest('[data-open-meme]');
    if (om) { openMeme(om.dataset.openMeme); return; }
    if (t.closest('#memes-more')) { var from = memes.shown; memes.shown += MEMES_PAGE; renderMemes(from); return; }
    if (t.closest('#memes-retry')) { memes.error = null; loadMemes(true); return; }
    if (t.closest('#ml-use')) { if (state.lastPicks.length) { state.lineup = state.lastPicks.slice(0, 5); saveLineup(); } return; }
    if (t.closest('#ml-edit')) { openLineupPicker(); return; }
    var shb = t.closest('[data-share]');
    if (shb) { openShare(shb.dataset.share); return; }
    var shd = t.closest('[data-share-do]');
    if (shd) { shareAction(shd.dataset.shareDo); return; }
    if (t.closest('#ml-clear')) { state.lineup = []; saveLineup(); return; }
    if (t.closest('#cards-search-clear')) {
      var f = $('cards-filter'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); f.focus();
      return;
    }
    if (t.closest('#cards-clear')) {
      myCards = {};
      Array.prototype.forEach.call($('cards').querySelectorAll('select[data-card], select[data-stars]'), function (s) { s.value = ''; });
      saveCards();
      return;
    }
    var card = t.closest('[data-key]');
    if (card && t.closest('#meme-dlg')) { $('meme-dlg').close(); openDetail(card.dataset.key); return; }
    if (card && !t.closest('dialog')) openDetail(card.dataset.key);
  });
  var budgetTimer = null;
  $('lineup').addEventListener('input', function (e) {
    if (e.target.id === 'cap-range') setStarCap(e.target.value);
    if (e.target.id === 'hist-range') setHistWeight(e.target.value);
    if (e.target.id === 'budget-num') { clearTimeout(budgetTimer); var v = e.target.value; budgetTimer = setTimeout(function () { setBudget(v); }, 300); }
  });
  $('lineup').addEventListener('click', function (e) {
    if (!(e.target.closest && e.target.closest('#wallet-again'))) return;
    state.walletAgain = !state.walletAgain; $('wallet-status').textContent = ''; renderLineup();
    if (state.walletAgain) $('wallet-in').focus();
  });
  $('lineup').addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('#cap-tour'); if (b) setStarCap(b.getAttribute('data-cap')); });
  $('lineup').addEventListener('change', function (e) {
    if (e.target.id === 'cap-num') setStarCap(e.target.value);
    if (e.target.id === 'only-mine') { state.onlyMine = e.target.checked; lsSet('motionScout.onlyMine.v1', state.onlyMine ? '1' : '0'); renderLineup(); }
  });
  $('lineup').addEventListener('submit', function (e) { if (e.target.id === 'wallet-form') { e.preventDefault(); importWallet(); } });
  $('cards').addEventListener('change', function (e) {
    var d = e.target.dataset || {}, key = d.card || d.stars;
    if (!key) return;
    var m = myCards[key] || { r: '', s: null };
    if (d.card) { m.r = e.target.value; delete m.all; } else m.s = e.target.value ? Number(e.target.value) : null;
    if (m.r || m.s) myCards[key] = m; else delete myCards[key];
    saveCards();
  });
  $('lineup-dlg').addEventListener('change', function (e) {
    var key = e.target.dataset && e.target.dataset.ml;
    if (!key) return;
    var i = state.lineup.indexOf(key);
    if (e.target.checked && i < 0 && state.lineup.length < 5) state.lineup.push(key);
    if (!e.target.checked && i >= 0) state.lineup.splice(i, 1);
    syncPickerLimit();
    saveLineup();
  });
  $('lineup-dlg').addEventListener('input', function (e) {
    if (e.target.id !== 'ml-filter') return;
    var q = e.target.value.trim().toLowerCase().replace(/^@/, '');
    Array.prototype.forEach.call($('lineup-dlg').querySelectorAll('.cards-row'), function (row) { row.hidden = q && row.dataset.name.indexOf(q) < 0; });
  });
  $('cards').addEventListener('input', function (e) {
    if (e.target.id !== 'cards-filter') return;
    var q = e.target.value.trim().toLowerCase().replace(/^@/, '');
    var shown = 0;
    Array.prototype.forEach.call($('cards').querySelectorAll('.cards-row'), function (row) {
      row.hidden = q && row.dataset.name.indexOf(q) < 0;
      if (!row.hidden) shown++;
    });
    $('cards-empty').hidden = shown > 0;
  });

  // closing a creator's page puts the tab back in the address bar
  $('detail').addEventListener('close', function () {
    if (creatorFromHash()) history.replaceState(null, '', '#' + (document.body.getAttribute('data-tab') || 'leaderboard'));
  });

  /* ---------- boot ---------- */
  try { applySaved(JSON.parse(lsGet(LS_SET) || '{}') || {}); } catch (e) { /* ignore bad settings */ }
  state.onlyMine = lsGet('motionScout.onlyMine.v1') !== '0';
  state.histWeight = [25, 50, 75, 100].indexOf(Number(lsGet(LS_HISTW))) >= 0 ? Number(lsGet(LS_HISTW)) : 0;
  state.budget = Number(lsGet(LS_BUDGET)) > 0 ? Number(lsGet(LS_BUDGET)) : null;
  state.cfg.lineup.starCap = Math.round(Math.min(CAP_MAX, Math.max(CAP_MIN, state.cfg.lineup.starCap)));
  ['motionScout.data.v1', 'motionScout.source.v1', 'motionScout.self.v1'].forEach(lsDel); // left over from older versions
  renderHow();
  renderAll();
  (function () {
    pendingCreator = creatorFromHash();
    // #build/0x…: the bot's "build a deck from your cards" link. The address stays in this browser (a # part never reaches a server)
    var wm = (location.hash || '').match(/^#build\/(0x[0-9a-fA-F]{40})$/);
    if (wm) {
      history.replaceState(null, '', '#build');
      var tries = 0, wt = setInterval(function () { // once the leaderboard and the wallet form are there
        if (++tries > 120) { clearInterval(wt); return; }
        if (!state.board || !$('wallet-in') || !$('wallet-go')) return;
        clearInterval(wt);
        $('wallet-in').value = wm[1];
        importWallet();
      }, 500);
    }
    var tab = pendingCreator ? 'leaderboard' : tabFromHash() || lsGet(LS_TAB) || 'play';
    if (TABS.indexOf(tab) < 0) tab = 'play';
    if (!pendingCreator && location.hash.replace(/^#/, '') !== tab) history.replaceState(null, '', '#' + tab);
    showTab(tab);
  })();
  if (state.cfg.apiUrl) fromCache();
  loadOfficial(); loadMetrics();
  var LIVE = { official: 2 * 60e3, metrics: 30 * 60e3 };
  function typing() { var a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'button' && a.type !== 'checkbox' && a.type !== 'range'; }
  function liveCheck() {
    if (document.hidden || typing()) return; // a redraw would drop what's being typed: try again next round
    var now = Date.now();
    if (now - loadedAt.official >= LIVE.official - 5000) { loadedAt.official = now; loadOfficial(); }
    if (now - loadedAt.metrics >= LIVE.metrics - 5000) { loadedAt.metrics = now; loadMetrics(); }
  }
  setInterval(liveCheck, 30000);
  document.addEventListener('visibilitychange', liveCheck);
  if (state.cfg.apiUrl) { loadStats(); loadHistory(); } else { state.statsError = 'no server URL'; state.historyError = 'no server URL'; }
})();
