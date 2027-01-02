/* Motion Scout — public settings for the page.
 * No formula here: the scores come from the Apps Script Web App (apps-script/Code.gs),
 * which keeps the formula private. Only official game rules and URLs live in this file.
 */
(function (root) {
  'use strict';
  var MS = (root.MotionScout = root.MotionScout || {});

  // A creator's picture by Motion talent id. Motion's leaderboard has pictures for most; for the few it
  // doesn't, img/pfp/ holds their X profile picture (downloaded 2026-12-05; refresh if one changes).
  // the X account shown and linked for a creator where Motion's game links another one than the handle their stats are
  // kept under (the stats key stays the old handle)
  MS.X_HANDLE = { 'zohran mamdani': 'NYCMayor' };
  var OWN_PFP = ['8ff2ee17-bcce-57fe-abe9-c01f26653eff', '0682efbd-2cc0-541d-903f-0fb117295a93', 'ffff0019-d18f-575d-96f5-9d5883d9d09f',
    '93eb99be-12bf-5288-b9c0-5793587ac12b', 'cc7e26d1-1db4-519f-ad4e-71aff733f746', '3684bdca-10f0-58fc-9382-e6d8b583876e',
    '3743c6dd-f7da-5daa-aec0-6ad5b37fd125', 'a86b292c-9a9c-5efc-b039-f4307b110415',
    'e8972afb-64c7-5e82-884a-17cf70e265bb', '8db9fff2-8944-5571-8da8-343023d5cf27', 'd15b9ca5-cdb4-50f4-bb6f-e99749d7c7b9']; // Mike Solana, Jack Butcher, Chris Dixon: added 2026-12-13
  MS.pfp = function (id) {
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) return '';
    return OWN_PFP.indexOf(id) >= 0 ? 'img/pfp/' + id + '.jpg' : 'https://leaderboard.motion.game/portraits/' + encodeURIComponent(id) + '.jpg';
  };

  MS.PUBLIC_CONFIG = {
    // Web App URL of apps-script/Code.gs: returns scores (GET) and scores uploaded data / self-checks (POST).
    apiUrl: 'https://script.google.com/macros/s/AKfycbx8DoQw-yWY3wmGXbXNDd0NSfNaZLTVdoqDrvbF3dJ--ydsfumsfH1MyJ4W6h6pXiki_g/exec',

    // Cached copy of the reads above on Vercel (api/data.js), used when the page is served from Vercel
    // (*.vercel.app, or dataHost if the site moves to its own domain).
    dataUrl: '/api/data',
    dataHost: 'lazaniaaa.github.io', // the spare copy on GitHub Pages, for when Vercel is down

    // Motion's public leaderboard (rank only, no scores). Shown as "Official #N". Empty = off.
    officialUrl: 'https://leaderboard.motion.game/api/leaderboard',

    // Length of the scoring window in days (labels of the "Check yourself" form).
    windowDays: 14,

    // Official game rules (docs.motion.game): five different creators, star cap, card boosts.
    lineup: { size: 5, starCap: 30 },
    cardBoosts: { common: 1, rare: 1.5, epic: 2, legendary: 2.5 },

    // "Undervalued" = predicted stars at least this many above the creator's real stars.
    undervaluedMinGap: 1,

    // Predicted star split, same as Fantasy Top's published tiers: 8★ = top 7% … 1★ = bottom 7%.
    // Shown in "How it works"; the scores themselves come from the server.
    starBands: [0, 7, 18, 32, 50, 68, 82, 93]
  };

  // The data answers (/api/sales, /api/packs, /api/locks …) come from our own server, so Vercel's free plan isn't
  // spent on them. Some networks, antiviruses and extensions block that address ("Failed to fetch"): then, or when it's slow
  // or answers 5xx, the same request goes to the site's own /live/…, which Vercel passes on to the server (a rewrite, no function).
  // localStorage motionScout.dataServer = 'on' or 'off' overrides the default (on, except on localhost, which runs its own /api).
  var DATA_SERVER = 'https://45-76-86-120.sslip.io', DATA_ROUTES = /\/api\/(sales|packs|locks|tournament|prelock|official|metrics|launch|tokens|scores|data|wrapped)(?=[?#]|$)/;
  var DOWN_KEY = 'motionScout.dataServerDown', DOWN_FOR = 5 * 60e3, downAt = 0;
  function serverOn() {
    var pick = null;
    try { pick = root.localStorage.getItem('motionScout.dataServer'); downAt = Math.max(downAt, Number(root.sessionStorage.getItem(DOWN_KEY)) || 0); } catch (e) {}
    if (pick === 'off' || Date.now() - downAt < DOWN_FOR) return false;
    return pick === 'on' || !LOCAL.test(root.location.hostname);
  }
  function markDown() { downAt = Date.now(); try { root.sessionStorage.setItem(DOWN_KEY, String(downAt)); } catch (e) {} }
  var LOCAL = /^(localhost|127\.0\.0\.1)$/;
  MS.apiFetch = function (url, init) {
    var m = DATA_ROUTES.exec(String(url));
    if (!m) return root.fetch(url, init);
    var vercel = function () {
      if (LOCAL.test(root.location.hostname)) return root.fetch(url, init);
      return root.fetch((/\.vercel\.app$/.test(root.location.hostname) ? '' : 'https://motion-scout.vercel.app') + String(url).slice(m.index).replace('/api/', '/live/'), init);
    };
    if (!serverOn()) return vercel();
    var own = DATA_SERVER + String(url).slice(m.index), ctl = root.AbortController ? new AbortController() : null, timer = 0;
    var opts = Object.assign({}, init);
    if (ctl) {
      opts.signal = init && init.signal && root.AbortSignal && AbortSignal.any ? AbortSignal.any([init.signal, ctl.signal]) : (init && init.signal) || ctl.signal;
      timer = setTimeout(function () { ctl.abort(); }, /[?&]wallet=/.test(url) ? 15000 : 8000); // a wallet is read from the chain while you wait
    }
    return root.fetch(own, opts).then(function (r) {
      clearTimeout(timer);
      if (r.status >= 500) { markDown(); return vercel(); }
      return r;
    }, function (e) {
      clearTimeout(timer);
      if (init && init.signal && init.signal.aborted) throw e; // the caller gave up, not the server
      markDown(); return vercel();
    });
  };

  MS.clonePublicConfig = function () { return JSON.parse(JSON.stringify(MS.PUBLIC_CONFIG)); };
})(typeof window !== 'undefined' ? window : globalThis);
