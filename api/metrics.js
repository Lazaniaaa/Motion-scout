/* Vercel function: each creator's last-3-days numbers per platform, from Motion (GET /api/metrics).
 *
 * Motion publishes, for every creator, rolling 3-day sums on X (impressions, likes), YouTube, Instagram
 * and TikTok (views, engagements) plus the change against the 3 days before:
 *   motion.game/api/analytics/talents/<id>/summary  (public, no key; refreshed once a day at 00:00 UTC)
 * This reads all creators' summaries and keeps only those numbers. The CDN keeps the answer for
 * 30 minutes, so Motion's API sees about 80 requests per half hour at most.
 */
'use strict';

const { talents } = require('./locks.js').shared;

const API = 'https://motion.game/api';
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';
const PLATFORMS = { x: ['impressions', 'likes'], youtube: ['views', 'engagements'], instagram: ['views', 'engagements'], tiktok: ['views', 'engagements'] };

async function getJson(url) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { last = e; await new Promise((ok) => setTimeout(ok, 400 * (i + 1))); }
  }
  throw last;
}
async function pool(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}
const num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));

function pick(summary) {
  const m = summary.metricRollingStats || {}, p = m.platform || {}, out = {};
  Object.keys(PLATFORMS).forEach((k) => {
    const src = p[k] || {}, row = {};
    let any = false;
    PLATFORMS[k].forEach((metric) => {
      const v = src[metric] || {};
      if (v.available === false || v.metricSum == null) return;
      row[metric] = num(v.metricSum);
      row[metric + 'Chg'] = num(v.percentChangeVsPriorWindow); // 0.25 = +25% against the 3 days before
      any = true;
    });
    if (any) out[k] = row;
  });
  return { asOf: m.asOf || null, windowSize: m.windowSize || null, platforms: out };
}

async function build() {
  const board = await talents();
  const ids = board.map((t) => t.talentId).filter(Boolean);
  const got = await pool(ids, 8, (id) => getJson(API + '/analytics/talents/' + encodeURIComponent(id) + '/summary').then(pick).catch(() => null));
  const creators = [];
  let asOf = null, windowSize = null;
  got.forEach((g, i) => {
    if (!g) return;
    if (g.asOf && (!asOf || g.asOf > asOf)) asOf = g.asOf;
    windowSize = windowSize || g.windowSize;
    creators.push({ id: ids[i], platforms: g.platforms });
  });
  if (creators.length < ids.length * 0.75) throw new Error('only ' + creators.length + ' of ' + ids.length + ' creators answered');
  return { asOf, windowSize, fetchedAt: new Date().toISOString(), count: ids.length, creators };
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const out = await build();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Motion refreshes these once a day at 00:00 UTC: keep the copy until 00:15 UTC (one build a day per CDN region)
    const now = Date.now(), next = Math.ceil((now - 15 * 60e3) / 864e5) * 864e5 + 15 * 60e3;
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=' + Math.max(600, Math.round((next - now) / 1000)) + ', stale-while-revalidate=86400, stale-if-error=86400');
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    res.status(503).json({ error: 'could not read Motion’s creator stats right now', detail: String(e && e.message || e).slice(0, 200) });
  }
};
module.exports._test = { build };
