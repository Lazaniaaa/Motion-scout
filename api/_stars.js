/* Shared by the Vercel functions (the leading _ keeps it from being a page of its own).
 * Motion recalculates stars every 30 minutes, but its global leaderboard carries them along only with
 * the 4-hourly scores and ranks. The creator summaries (what the game's cards show) have the fresh ones.
 */
'use strict';

const URL = 'https://motion.game/api/analytics/talents/summary/query';
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';

// { asOf, by: { talentId: stars } }
async function read(ids) {
  const by = {};
  let asOf = null;
  for (let i = 0; i < ids.length; i += 100) { // Motion takes up to 100 creators at once
    const r = await fetch(URL, { method: 'POST', headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ talentIds: ids.slice(i, i + 100) }), signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error('stars HTTP ' + r.status);
    ((await r.json()).results || []).forEach((t) => {
      if (!(t.starScore >= 1 && t.starScore <= 8)) return;
      by[t.talentId] = t.starScore;
      if (t.asOf && (!asOf || t.asOf > asOf)) asOf = t.asOf;
    });
  }
  return { asOf, by };
}

// Puts the fresh stars into the leaderboard's rows; if Motion doesn't answer, the rows keep their own.
// Returns the time of the stars, or null.
async function freshen(rows) {
  try {
    const s = await read(rows.map((r) => r.talentId).filter(Boolean));
    rows.forEach((r) => { if (s.by[r.talentId]) r.starScore = s.by[r.talentId]; });
    return s.asOf;
  } catch (e) { return null; }
}

module.exports = { read, freshen };
