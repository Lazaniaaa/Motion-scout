/* Vercel function: the running (or last) tournament's own leaderboards (GET /api/tournament).
 * Creators by tournament points and every lineup by Lineup Score, as Motion publishes them.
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
    for (let v = 1; v <= 3 && !hit; v++) for (let r = 1; r <= 4 && !hit; r++) if (L.tokenIdFor(L.talentHash(talentId), r, v).toLowerCase() === uid) hit = r;
    rarityCache[uid] = hit;
  }
  return rarityCache[uid];
}

// the tournament that started last
function pick(list, now) {
  return (Array.isArray(list) ? list : []).filter((t) => t && t.tournamentId && Date.parse(t.startsAt) <= now)
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))[0] || null;
}

async function build() {
  const t = pick(await L.getJson(API + '/tournaments/all'), Date.now());
  if (!t) return { tournament: null, scored: false, creators: [], lineups: [] };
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
  return {
    tournament: { id: t.tournamentId, startsAt: t.startsAt, endsAt: t.endsAt, status: t.status, finalizedAt: t.finalizedAt || null, locksAt: t.lineupLocksAt || null, constraints: t.constraints || null },
    asOf: talents.head.asOf || null, status: users.head.calculationStatus || null,
    scored: !!talents.head.asOf && lineups.some((l) => l.score > 0), // false until Motion's first count
    prizes: full ? L.prizesOf(full) : null, creators, lineups
  };
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const out = await build();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30, stale-while-revalidate=600, stale-if-error=86400');
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
    res.status(503).json({ error: 'Motion’s tournament leaderboard is not answering right now' });
  }
};
module.exports._test = { build, pick };
