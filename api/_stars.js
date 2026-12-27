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

/* Since the tournament of 28 Dec 2026 Motion freezes the stars before lineups open (freezeStars, frozenStarsAsOf in seconds):
 * every deck counts the stars of that moment, however they move afterwards. Its leaderboard answers for a past time too.
 * { asOf, stars: { "<first 8 of creator id>": 1-8 } }, or null when this tournament has no frozen stars (yet).
 * They never change once set, so each moment is asked for once. */
const LIST = 'https://motion.game/api/analytics/leaderboards/global';
const kept = {};
async function frozen(t) {
  const at = t && t.freezeStars && t.frozenStarsAsOf > 0 ? t.frozenStarsAsOf * 1000 : 0;
  if (!at) return null;
  if (kept[at]) return kept[at];
  const iso = new Date(at).toISOString().replace('.000Z', 'Z'), stars = {};
  let asOf = null;
  for (let offset = 0, guard = 0; offset != null && guard < 10; guard++) {
    const r = await fetch(LIST + '?limit=100&offset=' + offset + '&asOf=' + iso, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('frozen stars HTTP ' + r.status);
    const j = await r.json();
    asOf = j.asOf;
    // it answers with the last count up to that time (one every 4 hours); anything else would be other stars
    if (!(Date.parse(asOf) <= at && at - Date.parse(asOf) < 5 * 36e5)) throw new Error('frozen stars: got ' + asOf + ' for ' + iso);
    (j.results || []).forEach((x) => { if (x.starScore >= 1 && x.starScore <= 8) stars[String(x.talentId).slice(0, 8)] = x.starScore; });
    offset = j.pagination && j.pagination.nextOffset != null ? j.pagination.nextOffset : null;
  }
  if (!Object.keys(stars).length) throw new Error('frozen stars: empty list');
  return (kept[at] = { asOf: iso, stars });
}

module.exports = { read, freshen, frozen };
