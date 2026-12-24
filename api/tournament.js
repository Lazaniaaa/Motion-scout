/* Vercel function: the running (or last) tournament's own leaderboards (GET /api/tournament).
 * Creators by tournament points and every lineup by Lineup Score, as Motion publishes them.
 * ?t=<id>: the same boards for an earlier tournament.
 * ?past=1: every finished tournament's creator places and points, oldest first.
 * motion.game's API can't be read from other sites (no CORS), so this relays it in a smaller form.
 */
'use strict';
const L = require('./locks.js').shared;

const API = 'https://motion.game/api';
const r1 = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10);

// Motion's paged lists: the next offset is either in `pagination` or next to the results
async function allPages(url) {
  const rows = [];
  let head = null;
  for (let offset = 0, guard = 0; offset != null && guard < 30; guard++) {
    const j = await L.getJson(url + '?limit=100&offset=' + offset);
    if (!head) head = j;
    (j.results || []).forEach((r) => rows.push(r));
    offset = j.nextOffset != null ? j.nextOffset : j.pagination && j.pagination.nextOffset != null ? j.pagination.nextOffset : null;
  }
  return { head: head || {}, rows };
}

// a card's id is a hash of creator, rarity and version, so the rarity is found by trying all four
const rarityCache = {};
function rarityOf(talentId, uid) {
  uid = String(uid || '').toLowerCase();
  if (!(uid in rarityCache)) {
    let hit = 0;
    for (const v of L.CARD_VERSIONS) for (let r = 1; r <= 4 && !hit; r++) if (L.tokenIdFor(L.talentHash(talentId), r, v).toLowerCase() === uid) hit = r;
    rarityCache[uid] = hit;
  }
  return rarityCache[uid];
}

// a tournament that takes common cards only
function commons(t) { const c = t.constraints || {}; return [c.rareCardCap, c.epicCardCap, c.legendaryCardCap].every((v) => v === 0); }
function kindOf(t) { return commons(t) ? 'Commons' : null; }
// oldest first; of two that start together (28 Dec 2026) the one for all cards goes before the commons one
function byStart(a, b) { return Date.parse(a.startsAt) - Date.parse(b.startsAt) || commons(a) - commons(b) || String(a.tournamentId).localeCompare(String(b.tournamentId)); }

// the tournament that started last
function pick(list, now) {
  return (Array.isArray(list) ? list : []).filter((t) => t && t.tournamentId && Date.parse(t.startsAt) <= now)
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt) || byStart(a, b))[0] || null;
}

// its number, counted from Motion's first tournament
function numberOf(list, id) {
  return list.filter((t) => t && t.tournamentId && t.startsAt).sort(byStart).findIndex((t) => t.tournamentId === id) + 1 || null;
}

// The newest tournament whose lineups are locked: its decks are final from the lock, while Motion posts its boards
// only hours after the start (about 12 h for the first one). Until then the lineups come from the chain (chainDecks).
async function build(id) {
  const list = await L.getJson(API + '/tournaments/all'), now = Date.now();
  const started = (Array.isArray(list) ? list : []).filter((x) => x && x.tournamentId && Date.parse(x.lineupLocksAt || x.startsAt) <= now)
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt) || byStart(a, b));
  const t = started.find((x) => !id || String(x.tournamentId).toLowerCase() === id);
  if (!t) return { tournament: null, scored: false, creators: [], lineups: [] };
  // the others on right now: not final yet, or in the same days as this one. Their boards are at ?t=
  const also = id ? undefined : started.filter((x) => x !== t && (x.startsAt === t.startsAt || (!x.finalizedAt && Date.parse(x.endsAt) > now - 3 * 864e5)))
    .map((x) => ({ id: x.tournamentId, no: numberOf(list, x.tournamentId), kind: kindOf(x), startsAt: x.startsAt, endsAt: x.endsAt }));
  const [talents, users, full] = await Promise.all([
    allPages(API + '/analytics/tournaments/' + t.tournamentId + '/talent-leaderboard-public'), // Motion's public copy (11 Dec 2026): totals only, no split by network
    allPages(API + '/tournaments/' + t.tournamentId + '/user-leaderboard'),
    L.getJson(API + '/tournaments/' + t.tournamentId).catch(() => null)
  ]);
  const at = {}; // talent id -> its place in `creators`
  const creators = talents.rows.map((r, i) => { at[r.talentId] = i; return { id: r.talentId, name: r.talentName || null, rank: r.rank || null, score: r1(r.talentBaseScore),
    by: r.xScore == null ? null : [r.xScore, r.youtubeScore, r.instagramScore, r.tiktokScore].map(r1), picks: 0 }; }); // by: points from X, YouTube, Instagram, TikTok (no longer public)
  const lineups = users.rows.map((u) => ({
    wallet: String(u.walletAddress || '').toLowerCase(), rank: u.lineupTournamentRank || null, score: r1(u.lineupFinalScore),
    cards: (u.lineup || []).map((c) => {
      if (at[c.talentId] == null) { at[c.talentId] = creators.length; creators.push({ id: c.talentId, name: null, rank: null, score: null, by: null, picks: 0 }); }
      creators[at[c.talentId]].picks++;
      return [at[c.talentId], rarityOf(c.talentId, c.cardUID), r1(c.talentFinalScore)]; // [creator, rarity 1-4, points]
    })
  })).sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9) || b.score - a.score || a.wallet.localeCompare(b.wallet));
  lineups.forEach((l, i) => { l.place = i && l.score === lineups[i - 1].score ? lineups[i - 1].place : i + 1; }); // Motion's rank counts a tie as one place (49, 49, 50), so prizes go by this
  // Motion hasn't counted yet: every locked deck from the chain, without tournament points, in `locked` (not `lineups`,
  // which the Telegram bot reads as scored places). now: what the deck would score on today's Motion Scores
  const locked = lineups.length ? null : ((await chainDecks(t.tournamentId)) || []).map((d) => ({
    wallet: String(d.wallet || '').toLowerCase(), now: d.points,
    cards: d.cards.map((c) => { if (at[c[0]] == null) { at[c[0]] = creators.length; creators.push({ id: c[0], name: null, rank: null, score: null, by: null, picks: 0 }); } creators[at[c[0]]].picks++; return [at[c[0]], c[1]]; })
  })).sort((a, b) => b.now - a.now || a.wallet.localeCompare(b.wallet));
  return {
    tournament: { id: t.tournamentId, no: numberOf(list, t.tournamentId), kind: kindOf(t), also, startsAt: t.startsAt, endsAt: t.endsAt, status: t.status, finalizedAt: t.finalizedAt || null, locksAt: t.lineupLocksAt || null, constraints: t.constraints || null },
    asOf: talents.head.asOf || null, status: users.head.calculationStatus || null,
    scored: !!talents.head.asOf && lineups.some((l) => l.score > 0), // false until Motion's first count
    prizes: full ? L.prizesOf(full) : null, creators, lineups, locked
  };
}

// a locked tournament's decks: from the copy the snapshot Action saves (see api/locks.js SAVED), else a full build
async function chainDecks(id) {
  const find = (body) => { const T = body && (body.tournaments || []).find((x) => x.id === String(id).toLowerCase()); return T && T.decks; };
  try {
    const r = await fetch('https://raw.githubusercontent.com/Lazaniaaa/Motion-scout/static/locks.json', { signal: AbortSignal.timeout(5000) });
    const d = r.ok ? find(await r.json()) : null;
    if (d) return d;
  } catch (e) { /* the build below */ }
  try { return find(await require('./locks.js')._test.build()); } catch (e) { return null; }
}

// Finished tournaments: { id, no, kind, from, to, of, places: { first 8 characters of a creator's id: [place, points] } }.
// Final results don't change, so each is read from Motion once while this process lives.
const finals = {};
async function past() {
  const list = await L.getJson(API + '/tournaments/all');
  if (!Array.isArray(list)) throw new Error('no tournament list');
  const done = list.filter((t) => t && t.tournamentId && t.finalizedAt).sort(byStart);
  return { tournaments: (await Promise.all(done.map(async (t) => {
    if (finals[t.tournamentId]) return finals[t.tournamentId];
    const { head, rows } = await allPages(API + '/analytics/tournaments/' + t.tournamentId + '/talent-leaderboard-public');
    const places = {};
    rows.forEach((r) => { if (r.rank) places[String(r.talentId).slice(0, 8)] = [r.rank, r1(r.talentBaseScore)]; });
    const of = Object.keys(places).length, out = { id: t.tournamentId, no: numberOf(list, t.tournamentId), kind: kindOf(t), from: t.startsAt, to: t.endsAt, of, places };
    if (of && head.calculationStatus === 'final') finals[t.tournamentId] = out;
    return out;
  }))).filter((t) => t.of) };
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    if (req && req.query && req.query.past === '1') {
      const out = await past();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=604800');
      return res.status(200).json(out);
    }
    const id = String((req && req.query && req.query.t) || '').toLowerCase();
    if (id && !/^0x[0-9a-f]{64}$/.test(id)) { res.setHeader('Cache-Control', 'no-store'); return res.status(400).json({ error: 'which tournament? ?t=0x…' }); }
    const out = await build(id);
    if (id && !out.tournament) { res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300'); return res.status(404).json({ error: 'no such tournament' }); }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (id && out.tournament.finalizedAt && out.scored) { // final: nothing changes any more
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=86400, stale-while-revalidate=604800, stale-if-error=604800');
      return res.status(200).json(out);
    }
    // before Motion's first count nothing changes but the count itself: ask Motion every 10 minutes, not 2
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=' + (out.scored || !out.tournament ? 120 : 600) + ', stale-while-revalidate=600, stale-if-error=86400');
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
    res.status(503).json({ error: 'Motion’s tournament leaderboard is not answering right now' });
  }
};
module.exports._test = { build, pick, past };
