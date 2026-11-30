/* Vercel function: Motion's launch time, relayed from the official countdown on Fluent's portal (GET /api/launch).
 * The portal has no API: the time is written into its page code as Date.parse("…Z") next to the @motiongame_ link.
 * This reads the portal page, finds that line in its scripts and answers { at, source }. The CDN keeps the answer
 * for 2 minutes, so if Motion moves the launch, the site's countdown follows within a few minutes.
 */
'use strict';

const PAGE = 'https://portal.fluent.xyz/user/app';
const ORIGIN = 'https://portal.fluent.xyz';
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';
// the launch time sits right before the @motiongame_ link in the same module
const NEAR_LINK = /Date\.parse\("(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z)"\)[^;]{0,200}x\.com\/motiongame_/;

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

async function findLaunch() {
  const html = await get(PAGE);
  const chunks = Array.from(new Set((html.match(/\/_next\/static\/chunks\/[\w\/.-]+\.js(?:\?[\w=&.-]*)?/g) || [])));
  if (!chunks.length) throw new Error('no scripts on the page');
  for (let i = 0; i < chunks.length; i += 6) { // a few at a time
    const found = await Promise.all(chunks.slice(i, i + 6).map(async function (c) {
      try { const m = (await get(ORIGIN + c)).match(NEAR_LINK); return m ? m[1] : null; } catch (e) { return null; }
    }));
    const hit = found.filter(Boolean)[0];
    if (hit) return hit;
  }
  return null;
}

module.exports = async function (req, res) {
  try {
    const at = await findLaunch();
    const t = at ? Date.parse(at) : NaN;
    // sanity: a real launch time is within a couple of months of now
    if (!isFinite(t) || Math.abs(t - Date.now()) > 60 * 864e5) throw new Error('no launch time found');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120, stale-while-revalidate=600, stale-if-error=86400');
    res.status(200).json({ at: new Date(t).toISOString(), source: PAGE });
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    res.status(404).json({ error: 'launch time not found on the official countdown' });
  }
};
