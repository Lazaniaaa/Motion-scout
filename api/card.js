/* Vercel function: a card's official picture (GET /api/card?id=<creator id>&r=<rarity 1-4>[&w=<width>]).
 *
 * Every card is an ERC-1155 token on Fluent. The Cards contract's uri() points to public metadata at
 * cdn.motion.game/metadata/cards/<token id>.json, whose "image" is the card's picture (a 1000×1400 PNG, about 1.2 MB).
 * The token id is keccak256(abi.encode(talentIdHash, rarity, version 1)), so it is worked out here from the creator and rarity;
 * the picture's file name isn't, so the metadata is read once and the answer is a redirect:
 *   - on Vercel, to Vercel's image optimizer (/_vercel/image, allowed for cdn.motion.game/cards/ in vercel.json),
 *     which serves a small WebP at the width asked for;
 *   - anywhere else (local dev), to the PNG itself.
 * Card pictures don't change, so the CDN keeps the redirect for a day and serves it stale for a month.
 */
'use strict';

const { tokenIdFor, talentHash } = require('./locks')._test;

const META = 'https://cdn.motion.game/metadata/cards/';
const IMAGE = /^https:\/\/cdn\.motion\.game\/cards\/[\w/.-]+\.png$/;
const WIDTHS = [256, 384, 640]; // must match images.sizes in vercel.json
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';
const cache = new Map(); // token id → picture URL, for as long as this function instance lives

async function imageOf(token) {
  if (cache.has(token)) return cache.get(token);
  const r = await fetch(META + token + '.json', { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const url = j && typeof j.image === 'string' && IMAGE.test(j.image) ? j.image : null;
  if (!url) throw new Error('no picture');
  cache.set(token, url);
  return url;
}

module.exports = async function (req, res) {
  const q = req.query || {};
  const id = String(q.id || ''), rarity = Number(q.r);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || [1, 2, 3, 4].indexOf(rarity) < 0) {
    res.status(400).json({ error: 'id (a creator id) and r (rarity 1-4) are needed' });
    return;
  }
  const w = WIDTHS.filter((x) => x >= Number(q.w || 384))[0] || WIDTHS[WIDTHS.length - 1];
  try {
    const token = tokenIdFor(talentHash(id.toLowerCase()), rarity, 1).replace(/^0x/, '').toLowerCase();
    const url = await imageOf(token);
    const target = process.env.VERCEL ? '/_vercel/image?url=' + encodeURIComponent(url) + '&w=' + w + '&q=80' : url;
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=2592000');
    res.setHeader('Location', target);
    res.status(302).end();
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
    res.status(404).json({ error: 'No picture for this card right now' });
  }
};
