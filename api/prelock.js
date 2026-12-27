/* Vercel function: what each card cost just before a tournament's lineups locked (GET /api/prelock?t=<tournament id>).
 * The site's snapshot job (.github/scripts/motion-snapshot.js) saves every card's cheapest Marketplace listing a few
 * times a day into the public motion-log branch; this picks the last save before the lock.
 * Answer: { tournament, locksAt, at, floors: { "<creator id>|<rarity>": price }, starsAt, stars: { "<first 8 of creator id>": 1-8 } },
 * at = null when no save is close enough. Stars are the last ones saved at least STARS_BEFORE ahead of the lock (the stars
 * players saw while making their decks), from the leaderboard saves (scores/) and the star saves (stars/); when Motion froze
 * the stars for the tournament, those.
 * Once the lock has passed the answer never changes, so the CDN keeps it for a day.
 */
'use strict';

const API = 'https://motion.game/api';
const ROOT = 'https://raw.githubusercontent.com/Lazaniaaa/Motion-scout/motion-log/';
const LOG = ROOT + 'market/';
const MAX_AGE = 24 * 36e5; // a save older than this before the lock says too little
const STARS_BEFORE = 5 * 36e5;
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';

async function get(url, json) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404 && !json) return '';
  if (!r.ok) throw new Error(url.split('?')[0] + ' HTTP ' + r.status);
  return json ? r.json() : r.text();
}
// one CSV line; fields may be quoted
function cells(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/* The cheapest listing of each creator + rarity as it stood at the lock, from the floors log.
 * The log has two kinds of saves: full ones (every listed card) and, since 13 Dec 2026, saves in between that hold only
 * the cards whose listing changed, with an empty-price, listed-0 row for a card no longer listed. So replay every save up
 * to the lock, token by token: a full save starts over, a save of changes updates only its cards. The CSV doesn't mark a
 * full save; one is told apart by its size (a full save lists nearly every listed card, a save of changes a handful).
 * Since 14 Dec 2026 floors-saves-YYYY-MM.csv marks each save full or delta with the number of cards listed; a marked save
 * is replayed by its mark, and only older ones fall back to the size rule.
 * Returns { at: the last save used (null if none within MAX_AGE of the lock), floors: { "<creator id>|<rarity>": price },
 * listed / expected: cards listed after the replay and the count the save recorded (null if unmarked) }. */
function floorsAt(rows, lock, modes) {
  modes = modes || {};
  const saves = {};
  rows.forEach((r) => { if (r.at && r.token && Date.parse(r.at) <= lock) (saves[r.at] = saves[r.at] || []).push(r); });
  const order = Object.keys(saves).sort();
  let live = new Map();
  order.forEach((at) => {
    const save = saves[at];
    const mode = modes[at] && modes[at].mode;
    if (mode ? mode === 'full' : !live.size || save.length >= 0.6 * live.size) live = new Map(); // a full save
    save.forEach((r) => { if (r.listed > 0 && r.price > 0 && r.id && r.rarity) live.set(r.token, r); else live.delete(r.token); });
  });
  const at = order.length && Date.parse(order[order.length - 1]) > lock - MAX_AGE ? order[order.length - 1] : null;
  const floors = {};
  if (at) live.forEach((r) => { const k = r.id + '|' + r.rarity; if (!(floors[k] <= r.price)) floors[k] = r.price; });
  return { at, floors, listed: at ? live.size : null, expected: at && modes[at] ? modes[at].listed : null };
}

async function build(id) {
  const all = await get(API + '/tournaments/all', true);
  const t = (Array.isArray(all) ? all : []).find((x) => x && x.tournamentId === id);
  if (!t) return null;
  const lock = Date.parse(t.lineupLocksAt);
  const months = [new Date(lock - 3 * MAX_AGE), new Date(lock)].map((d) => d.toISOString().slice(0, 7)).filter((m, i, a) => a.indexOf(m) === i);
  const rows = [];
  for (const m of months) {
    const text = await get(LOG + 'floors-' + m + '.csv', false);
    const lines = text.split('\n').filter(Boolean), head = cells(lines[0] || '');
    const col = (k) => head.indexOf(k);
    lines.slice(1).forEach((l) => { const c = cells(l); rows.push({ at: c[col('savedAt')], token: c[col('token')], id: c[col('talentId')], rarity: c[col('rarity')], price: Number(c[col('price')]), listed: Number(c[col('listed')]) }); });
  }
  const modes = {};
  for (const m of months) {
    const lines = (await get(LOG + 'floors-saves-' + m + '.csv', false)).split('\n').filter(Boolean), head = cells(lines[0] || '');
    lines.slice(1).forEach((l) => { const c = cells(l); modes[c[head.indexOf('savedAt')]] = { mode: c[head.indexOf('mode')], listed: Number(c[head.indexOf('listed')]) }; });
  }
  const { at: before, floors, listed, expected } = floorsAt(rows, lock, modes);
  if (expected != null && listed !== expected) console.warn('prelock: replay has ' + listed + ' cards listed, the save recorded ' + expected);
  // stars: every save up to STARS_BEFORE ahead of the lock, the latest wins
  const until = lock - STARS_BEFORE, snaps = {};
  for (const m of months) {
    const csv = (await get(ROOT + 'scores/' + m + '.csv', false)).split('\n').filter(Boolean), head = cells(csv[0] || '');
    const iAt = head.indexOf('asOf'), iId = head.indexOf('talentId'), iSt = head.indexOf('stars');
    csv.slice(1).forEach((l) => { const c = cells(l), n = Number(c[iSt]); if (c[iId] && n >= 1 && n <= 8) (snaps[c[iAt]] = snaps[c[iAt]] || {})[c[iId].slice(0, 8)] = n; });
    (await get(ROOT + 'stars/' + m + '.jsonl', false)).split('\n').filter(Boolean).forEach((l) => {
      try { const j = JSON.parse(l); if (j && j.asOf && j.stars) snaps[j.asOf] = Object.assign(snaps[j.asOf] || {}, j.stars); } catch (e) { /* a broken line */ }
    });
  }
  const froze = await require('./_stars.js').frozen(t);
  if (froze) snaps[froze.asOf] = froze.stars;
  const starsAt = froze ? froze.asOf : Object.keys(snaps).filter((at) => Date.parse(at) <= until && Date.parse(at) > lock - 3 * MAX_AGE).sort().pop() || null;
  return { tournament: t.tournamentId, locksAt: t.lineupLocksAt, at: before, floors, starsAt, stars: starsAt ? snaps[starsAt] : null, locked: Date.now() >= lock };
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const id = String((req.query && req.query.t) || '').toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(id)) { res.setHeader('Cache-Control', 'no-store'); res.status(400).json({ error: 'which tournament? ?t=0x…' }); return; }
  try {
    const out = await build(id);
    if (!out) { res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300'); res.status(404).json({ error: 'no such tournament' }); return; }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=' + (out.locked && out.at ? 86400 : 600) + ', stale-if-error=86400');
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    res.status(503).json({ error: 'couldn’t read the saved prices right now' });
  }
};
module.exports._test = { floorsAt, build, cells };
