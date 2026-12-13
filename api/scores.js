/* Vercel function: one creator's Motion Score over time (GET /api/scores?id=<talent id>).
 *
 * The snapshot job saves Motion's official 7-day leaderboard (rank and Motion Score of every creator) a few times
 * a day into the public motion-log branch, one CSV per month:
 *   scores/<yyyy-mm>.csv  asOf,windowSize,analyticsVersion,talentId,name,rank,score,stars,coverage
 * This reads the last two months and returns that creator's points, oldest first: { id, points: [[asOf, score, rank], ...] }.
 * The CDN keeps each creator's answer for 30 minutes.
 */
'use strict';

const ROOT = 'https://raw.githubusercontent.com/Lazaniaaa/Motion-scout/motion-log/scores/';
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';

async function month(m) {
  const r = await fetch(ROOT + m + '.csv', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return '';
  if (!r.ok) throw new Error('scores ' + m + ' HTTP ' + r.status);
  return r.text();
}
function months(now) {
  const d = new Date(now), cur = d.toISOString().slice(0, 7);
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1);
  return [d.toISOString().slice(0, 7), cur];
}

// one CSV line; a field may be quoted and hold commas (the snapshot quotes names like "Smith, Bob")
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
// Pure: the rows of one creator from the CSV texts, oldest first, one per asOf.
function pointsOf(texts, id) {
  const seen = {}, out = [];
  texts.forEach((text) => {
    const lines = String(text || '').split(/\r?\n/), head = cells(lines[0] || '');
    const iT = head.indexOf('asOf'), iId = head.indexOf('talentId'), iR = head.indexOf('rank'), iS = head.indexOf('score');
    if (iT < 0 || iId < 0 || iS < 0) return;
    for (let k = 1; k < lines.length; k++) {
      const c = cells(lines[k]);
      if (c[iId] !== id || seen[c[iT]]) continue;
      const s = Number(c[iS]), r = Number(c[iR]);
      if (!isFinite(s)) continue;
      seen[c[iT]] = 1;
      out.push([c[iT], Math.round(s * 10) / 10, isFinite(r) && r > 0 ? r : null]);
    }
  });
  return out.sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const id = String((req.query && req.query.id) || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) { res.status(400).json({ error: 'add ?id=<talent id>' }); return; }
  try {
    const texts = await Promise.all(months(Date.now()).map(month));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=1800, stale-while-revalidate=3600, stale-if-error=86400');
    res.status(200).json({ id, points: pointsOf(texts, id.toLowerCase()) });
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    res.status(503).json({ error: 'Couldn’t read the score history right now' });
  }
};
module.exports._test = { pointsOf, months };
