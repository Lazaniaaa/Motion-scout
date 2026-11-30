/* Vercel function: Motion's creator stars and scores (GET /api/official).
 * The game's global leaderboard (motion.game/api/analytics/leaderboards/global) has each creator's
 * star rating and Motion Score, but it can't be read from other sites (no CORS), so this relays it.
 */
'use strict';

const URL = 'https://motion.game/api/analytics/leaderboards/global';
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';

async function page(offset) {
  const r = await fetch(URL + '?limit=100&offset=' + offset, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const rows = [];
    let first = null;
    for (let offset = 0, guard = 0; offset != null && guard < 10; guard++) {
      const j = await page(offset);
      if (!first) first = j;
      (j.results || []).forEach((r) => rows.push(r));
      offset = j.pagination && j.pagination.nextOffset != null ? j.pagination.nextOffset : null;
    }
    if (!rows.length) throw new Error('empty');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=900, stale-if-error=86400');
    res.status(200).json({
      asOf: first.asOf || null, windowSize: first.windowSize || null,
      rows: rows.map((r) => ({ id: r.talentId, name: r.talentName, rank: r.rank, delta: r.rankDelta, score: r.score, stars: r.starScore, coverage: r.coverageScore }))
    });
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    res.status(503).json({ error: 'Motion’s leaderboard is not answering right now' });
  }
};
