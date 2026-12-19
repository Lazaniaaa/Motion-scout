/* Saves Motion's public creator analytics so we keep a history (Motion's API only shows "now").
 * Run by .github/workflows/motion-snapshot.yml: started every 30 minutes from cron-job.org (workflow_dispatch), with GitHub's
 * own hourly schedule as a fallback (it skips most of its runs). Writes into the motion-log branch.
 * Each part below is saved on its own: when Motion's API fails for one part, the others are still kept, and the run
 * only fails when nothing could be read at all.
 *
 *   node .github/scripts/motion-snapshot.js <out dir> [<static dir>]
 *
 * <out>/scores/YYYY-MM.csv      the global creator leaderboard (7-day score, stars), one block per asOf
 * <out>/stars/YYYY-MM.jsonl     every creator's stars (Motion updates them every 30 min), one line per asOf, ids cut to 8 characters
 * <out>/metrics/YYYY-MM-DD.json each creator's 3-day X / YouTube / Instagram / TikTok sums (daily at 00:00 UTC)
 * <out>/tournaments/<id>.jsonl  each tournament's creator leaderboard, lineup scores (by wallet) and entrant count, one line per asOf
 * <out>/market/sales.csv        every card sale on the Marketplace (via api/sales.js), each once
 * <out>/market/floors-YYYY-MM.csv each card's cheapest listing and how many are listed: every card every 2 hours, and in the
 *                               runs between only the cards whose floor or count changed. A card that stopped being listed
 *                               gets a row with no price and listed 0. To read it: carry each token's last row forward.
 * <static>/onchain.json         the Onchain tab's answer (api/packs.js ?onchain=1 passes it on while it's fresh), each run
 * <static>/locks.json           /api/locks's answer (api/locks.js passes it on while it's fresh and no lineup moved)
 * <out>/state.json              what was already saved
 * All sources are public and need no key: https://motion.game/api
 */
'use strict';
const fs = require('fs');
const path = require('path');

const API = 'https://motion.game/api';
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';
const OUT = path.resolve(process.argv[2] || 'log');
// the API answers built here for Vercel to pass on (published to the repo's "static" branch, not kept in motion-log)
const STATIC = path.resolve(process.argv[3] || path.join(OUT, 'static'));
const staticFile = (name) => { fs.mkdirSync(STATIC, { recursive: true }); return path.join(STATIC, name); };

// Motion's API has short outages: retry for about a minute (2+4+8+16+30 s), but not on answers that won't change (4xx).
// Once a call has used up its retries the API counts as down and later calls try once, so the job ends well within its timeout.
// A web page instead of data lasts the whole run, so the first job gives up on it after 3 tries and the workflow's second
// job (LAST_TRY) starts over on another machine.
const PAGE_TRIES = process.env.LAST_TRY ? 6 : 3;
let down = false;
async function getJson(url) {
  let last, pages = 0;
  for (let i = 0; i < (down ? 1 : 6) && pages < PAGE_TRIES; i++) {
    if (i) await new Promise((ok) => setTimeout(ok, Math.min(30000, 2000 * 2 ** (i - 1))));
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) {
        last = new Error(url + ' HTTP ' + r.status);
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) throw Object.assign(last, { final: true });
        continue;
      }
      const text = await r.text();
      if (/^\s*</.test(text)) { pages++; last = new Error(url + ' answered with a web page instead of data'); continue; }
      return JSON.parse(text);
    } catch (e) { if (e.final) throw e; last = e; }
  }
  down = true;
  throw last;
}
async function allPages(url) { // Motion's paged lists: { results, pagination: { nextOffset } }
  const rows = [];
  let first = null;
  for (let offset = 0, guard = 0; offset != null && guard < 20; guard++) {
    const j = await getJson(url + (url.includes('?') ? '&' : '?') + 'limit=100&offset=' + offset);
    if (!first) first = j;
    (j.results || []).forEach((r) => rows.push(r));
    offset = j.nextOffset != null ? j.nextOffset : j.pagination && j.pagination.nextOffset != null ? j.pagination.nextOffset : null;
  }
  return { head: first || {}, rows };
}
async function pool(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}
const file = (...p) => { const f = path.join(OUT, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
const csv = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));

async function main() {
  const statePath = file('state.json');
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
  state.scores = state.scores || [];
  state.tournaments = state.tournaments || {};
  const did = [], failed = [];
  const part = async (name, fn) => { // one part failing (Motion API down) must not lose the others
    try { await fn(); } catch (e) { failed.push(name); console.log('::warning::' + name + ' skipped: ' + String(e.message || e).replace(/\s+/g, ' ')); }
  };

  // 1. global creator leaderboard (Motion refreshes it every few hours)
  let glob = { head: {}, rows: [] };
  await part('scores', async () => {
    glob = await allPages(API + '/analytics/leaderboards/global');
    const asOf = glob.head.asOf;
    if (asOf && !state.scores.includes(asOf)) {
      const f = file('scores', asOf.slice(0, 7) + '.csv');
      const head = fs.existsSync(f) ? '' : 'asOf,windowSize,analyticsVersion,talentId,name,rank,score,stars,coverage\n';
      fs.appendFileSync(f, head + glob.rows.map((r) => [asOf, glob.head.windowSize, glob.head.analyticsVersion, r.talentId, r.talentName, r.rank, r.score, r.starScore, r.coverageScore].map(csv).join(',')).join('\n') + '\n');
      state.scores = state.scores.concat(asOf).slice(-200);
      did.push('scores ' + asOf + ' (' + glob.rows.length + ')');
    }
  });

  // 1b. stars: recalculated every 30 minutes, apart from the scores
  if (glob.rows.length) await part('stars', async () => {
    const s = await require('../../api/_stars.js').read(glob.rows.map((r) => r.talentId).filter(Boolean));
    if (s.asOf && s.asOf !== state.starsAsOf) {
      const by = {};
      Object.keys(s.by).forEach((id) => { by[id.slice(0, 8)] = s.by[id]; });
      fs.appendFileSync(file('stars', s.asOf.slice(0, 7) + '.jsonl'), JSON.stringify({ asOf: s.asOf, stars: by }) + '\n');
      state.starsAsOf = s.asOf;
      did.push('stars ' + s.asOf + ' (' + Object.keys(by).length + ')');
    }
  });

  // 2. per-creator platform metrics (3-day rolling sums, updated once a day)
  const ids = glob.rows.map((r) => r.talentId).filter(Boolean);
  if (ids.length) await part('metrics', async () => {
    const probe = await getJson(API + '/analytics/talents/' + ids[0] + '/summary');
    const day = probe.metricRollingStats && probe.metricRollingStats.asOf ? probe.metricRollingStats.asOf.slice(0, 10) : null;
    if (day && !fs.existsSync(path.join(OUT, 'metrics', day + '.json'))) {
      const all = await pool(ids, 4, (id) => (id === ids[0] ? probe : getJson(API + '/analytics/talents/' + id + '/summary').catch((e) => ({ talentId: id, error: String(e.message || e) }))));
      const talents = all.map((j) => {
        const m = j.metricRollingStats || {}, p = m.platform || {}, plat = {};
        Object.keys(p).forEach((k) => {
          plat[k] = {};
          Object.keys(p[k] || {}).forEach((metric) => {
            const v = p[k][metric] || {};
            plat[k][metric] = { ok: v.available !== false, sum: v.metricSum == null ? null : v.metricSum, chg: v.percentChangeVsPriorWindow == null ? null : v.percentChangeVsPriorWindow };
          });
        });
        return {
          id: j.talentId, name: j.talentName || null, error: j.error || undefined,
          score: j.globalTalentLeaderboardScore, rank: j.globalTalentLeaderboardRank, stars: j.starScore, scoreAsOf: j.asOf,
          coverage: j.coverage || null, placements: j.placements || null, metricsAsOf: m.asOf || null, windowSize: m.windowSize || null, platforms: plat
        };
      });
      const missing = talents.filter((t) => t.error).length;
      if (missing > ids.length / 4) throw new Error('too many creator summaries failed: ' + missing);
      fs.writeFileSync(file('metrics', day + '.json'), JSON.stringify({ day, fetchedAt: new Date().toISOString(), talents }, null, 1) + '\n');
      did.push('metrics ' + day + ' (' + (talents.length - missing) + '/' + ids.length + ')');
    }
  });

  // 3. tournaments that are running or ended in the last 3 days: creator scores + entrants
  let tours = [];
  await part('tournaments', async () => {
    const tj = await getJson(API + '/tournaments/all');
    tours = Array.isArray(tj) ? tj : (tj.tournaments || tj.results || tj.data || []);
  });
  const now = Date.now();
  for (const t of tours) {
    if (!t || !t.tournamentId || Date.parse(t.lineupOpensAt || t.startsAt) > now || Date.parse(t.endsAt) < now - 3 * 864e5) continue;
    await part('tournament ' + t.tournamentId.slice(0, 10), async () => {
      const lb = await allPages(API + '/analytics/tournaments/' + t.tournamentId + '/talent-leaderboard-public');
      const entrants = await getJson(API + '/tournaments/' + t.tournamentId + '/entrant-count').catch(() => null);
      const key = lb.head.asOf || 'entrants@' + new Date().toISOString().slice(0, 13); // before scoring starts: hourly entrant counts
      const seen = state.tournaments[t.tournamentId] = state.tournaments[t.tournamentId] || [];
      if (seen.includes(key)) return;
      const users = lb.head.asOf ? await allPages(API + '/tournaments/' + t.tournamentId + '/user-leaderboard') : { rows: [] };
      const lineups = {};
      users.rows.forEach((u) => { lineups[String(u.walletAddress).toLowerCase()] = u.lineupFinalScore; });
      const line = { savedAt: new Date().toISOString(), asOf: lb.head.asOf || null, status: lb.head.calculationStatus || null, mode: lb.head.calculationMode || null,
        scoringVersion: lb.head.scoringVersion || null, analyticsVersion: lb.head.analyticsVersion || null, entrants, results: lb.rows, lineups };
      fs.appendFileSync(file('tournaments', t.tournamentId.slice(0, 10) + '.jsonl'), JSON.stringify(line) + '\n');
      state.tournaments[t.tournamentId] = seen.concat(key).slice(-500);
      did.push('tournament ' + t.tournamentId.slice(0, 10) + ' ' + key + ' (' + lb.rows.length + ')');
    });
  }

  // 4. Marketplace: every card sale (kept once, by activity id) and each card's floor, every run (changes only between full saves)
  let market = null; // read once: the Onchain answer below uses the same one (the buyers' wallets in it are only for its sums)
  await part('marketplace', async () => {
    market = await require('../../api/sales.js')._test.build({ wallets: true });
    const salesFile = file('market', 'sales.csv');
    const have = new Set();
    if (fs.existsSync(salesFile)) fs.readFileSync(salesFile, 'utf8').split('\n').slice(1).forEach((l) => { const k = l.split(',')[1]; if (k) have.add(k); });
    const fresh = market.sales.filter((s) => s.key && !have.has(s.key)).sort((a, b) => (a.t < b.t ? -1 : 1));
    if (fresh.length) {
      const head = fs.existsSync(salesFile) ? '' : 't,key,token,talentId,name,rarity,version,price,qty,official,bid\n';
      fs.appendFileSync(salesFile, head + fresh.map((s) => [s.t, s.key, s.token, s.id, s.name, s.rarity, s.version, s.price, s.qty, s.official, s.bid].map(csv).join(',')).join('\n') + '\n');
      did.push('sales +' + fresh.length);
    }
    const wasListed = Object.keys(state.floorLast || {}).length;
    // a partial list, or one that lost more than half the listings at once (an empty or broken reply from the Marketplace),
    // would read as cards being delisted, and api/prelock.js would replay it as a full save with nothing listed
    if (market.floors && wasListed >= 20 && market.floors.length < wasListed / 2) did.push('floors skipped: ' + market.floors.length + ' listed vs ' + wasListed + ' last time');
    else if (market.floors && !(market.partial && market.partial.floors)) {
      const at = market.asOf, last = state.floorLast || {}, now = {};
      const full = !(Date.now() - Date.parse(state.floorsFullAt) < 115 * 60e3);
      const rows = [];
      market.floors.forEach((x) => {
        const v = x.price + '|' + x.listed + '|' + x.official;
        now[x.token] = v;
        if (full || last[x.token] !== v) rows.push([at, x.token, x.id, x.name, x.rarity, x.version, x.price, x.listed, x.official]);
      });
      Object.keys(last).forEach((tok) => { if (!now[tok]) rows.push([at, tok, '', '', '', '', '', 0, '']); }); // no longer listed
      if (rows.length) {
        const f = file('market', 'floors-' + at.slice(0, 7) + '.csv');
        const head = fs.existsSync(f) ? '' : 'savedAt,token,talentId,name,rarity,version,price,listed,official\n';
        fs.appendFileSync(f, head + rows.map((r) => r.map(csv).join(',')).join('\n') + '\n');
        // which saves are full and how many cards were listed: api/prelock.js replays by this, and checks its count
        const m = file('market', 'floors-saves-' + at.slice(0, 7) + '.csv');
        fs.appendFileSync(m, (fs.existsSync(m) ? '' : 'savedAt,mode,listed,rows\n') + [at, full ? 'full' : 'delta', market.floors.length, rows.length].join(',') + '\n');
        did.push('floors ' + rows.length + (full ? ' (all)' : ' changed'));
      }
      state.floorLast = now;
      if (full) state.floorsFullAt = new Date().toISOString();
    }
    state.marketAt = new Date().toISOString();
  });

  // 5. the Onchain tab's whole answer (api/packs.js ?onchain=1), built here so Vercel only passes it on: one build costs
  // over a second of Vercel's CPU, and the Hobby plan has 4 hours a month. Only a priced answer is kept (the function
  // builds its own when this copy is missing or old). Same public fields as the API; no full wallet addresses.
  await part('onchain', async () => {
    const body = await require('../../api/_onchain.js').build(require('../../api/packs.js')._test.build, market ? async () => market : require('../../api/sales.js')._test.build);
    if (!body || !body.priced) { did.push('onchain skipped: no Marketplace prices'); return; }
    const text = JSON.stringify(body);
    if (/0x[0-9a-fA-F]{40}/.test(text)) throw new Error('onchain answer has a full wallet address: not saved');
    fs.writeFileSync(staticFile('onchain.json'), text);
    did.push('onchain ' + body.asOf);
  });

  // 6. /api/locks's answer, for the same reason (a build is ~0.3 s of Vercel's CPU). It has the full wallets of the
  // biggest holders, as the API does; the static branch keeps only the latest copy (one commit, replaced each run).
  await part('locks', async () => {
    const body = await require('../../api/locks.js')._test.build();
    if (!body || !body.holders || body.burned == null) { did.push('locks skipped: partial answer'); return; }
    fs.writeFileSync(staticFile('locks.json'), JSON.stringify(body));
    did.push('locks ' + body.asOf);
  });

  state.lastRun = new Date().toISOString();
  fs.writeFileSync(statePath, JSON.stringify(state, null, 1) + '\n');
  console.log(did.length ? did.join('\n') : 'nothing new');
  if (failed.length && !did.length && !glob.rows.length && !tours.length) throw new Error('Motion API unreachable, nothing read: ' + failed.join(', '));
}
main().catch((e) => { console.error(e); process.exit(1); });
