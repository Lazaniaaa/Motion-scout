/* Vercel function: card sales on Motion's Marketplace (GET /api/sales).
 *
 * The Marketplace runs on Rarible's protocol; the game reads its activity feed through
 * motion.game/api/marketplace/union (public, no key). This relays the SELL activities of the
 * Cards collection and names each card (creator + rarity) from its token id:
 *   tokenId = keccak256(abi.encode(talentIdHash, rarity 1-4, cardVersion)), see api/locks.js.
 * Floors: each card's cheapest active listing, from the collection's items (Rarible keeps bestSellOrder on each).
 * Bids: each card's highest active bid from MIN_BID up, from the same items (bestBidOrder), so it costs no extra request.
 * Only sales from VISIBLE_FROM on count, the same cut-off the game uses (earlier ones were Motion's tests).
 * The CDN keeps the answer for 1 minute, so Motion's API sees at most about one request a minute.
 */
'use strict';

const { tokenIdFor, talentHash, talents, RARITY, CARD_VERSIONS } = require('./locks.js').shared;

const FEED = 'https://motion.game/api/marketplace/union/activities/search';
const ITEMS = 'https://motion.game/api/marketplace/union/items/byCollection';
const COLLECTION = 'FLUENT:0xba02b13aea8930af9f49d1dad8c3ac2615ff6778';
const VISIBLE_FROM = '2026-11-30T05:00:00.000Z'; // the game's VITE_ACTIVITY_VISIBLE_FROM
const OFFICIAL = '0x6fd2705066f76c834814ce23018fd403cc95d0c9'; // "Motion Official" listings (docs: Marketplace)
const MIN_BID = 2; // $1 bids (and $1.01 on top of them) are placeholders, not offers
const PAGE = 100, MAX_PAGES = 100; // 10,000 sales back to the cut-off; about 700 in the first 20 days
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';

async function feedPage(cursor) {
  const body = { size: PAGE, sort: 'LATEST', filter: { blockchains: ['FLUENT'], collections: [COLLECTION], types: ['SELL'] } };
  if (cursor) body.cursor = cursor;
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(FEED, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('marketplace HTTP ' + r.status);
      return await r.json();
    } catch (e) { last = e; await new Promise((ok) => setTimeout(ok, 400 * (i + 1))); }
  }
  throw last;
}

async function itemsPage(cont) {
  const url = ITEMS + '?collection=' + encodeURIComponent(COLLECTION) + '&size=' + PAGE + (cont ? '&continuation=' + encodeURIComponent(cont) : '');
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('marketplace items HTTP ' + r.status);
      return await r.json();
    } catch (e) { last = e; await new Promise((ok) => setTimeout(ok, 400 * (i + 1))); }
  }
  throw last;
}
const MAX_ITEM_PAGES = 20; // 2,000 card types; there are about 4 per creator today
async function allItems() {
  const out = [];
  let cont = null;
  for (let p = 0; p < MAX_ITEM_PAGES; p++) {
    const j = await itemsPage(cont);
    if (!j || !Array.isArray(j.items)) throw new Error('Marketplace listings: unexpected reply'); // not the same as nothing listed
    const list = j.items;
    out.push(...list);
    cont = j && j.continuation;
    if (!cont || list.length < PAGE) break;
    if (p === MAX_ITEM_PAGES - 1) out.partial = true; // more pages left: some floors may be missing
  }
  return out;
}

const addr = (s) => String(s || '').replace(/^[A-Z]+:/, '').toLowerCase();
// null, '' and missing stay missing (Number(null) would be 0: a sale with no price would show as $0)
// a wallet's start and end, as on the pack opens: full addresses never leave this function (opts.wallets is for our own sums)
const shortWallet = (a) => (/^0x[0-9a-f]{40}$/.test(a) ? a.slice(0, 6) + '…' + a.slice(-4) : null);
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

async function build(opts) {
  const from = (opts && opts.from) || VISIBLE_FROM; // opts.from: tests only
  const [board, items, acts] = await Promise.all([talents(), allItems().catch(() => null), (async () => {
    const out = [];
    let cursor = null;
    for (let p = 0; p < MAX_PAGES; p++) {
      const j = await feedPage(cursor);
      if (!j || !Array.isArray(j.activities)) throw new Error('Marketplace sales: unexpected reply'); // not the same as no sales
      const list = j.activities;
      out.push(...list);
      cursor = j && j.cursor;
      // newest first: stop once a page reaches back past the cut-off
      if (!cursor || list.length < PAGE || list.some((a) => a.date < from)) break;
      if (p === MAX_PAGES - 1) out.partial = true; // stopped before the cut-off: the oldest sales are left out
    }
    return out;
  })()]);

  // token id (decimal) -> creator + rarity, for every card version tried (locks.js CARD_VERSIONS)
  const names = {};
  board.forEach((t) => {
    if (!t.talentId) return;
    const h = talentHash(t.talentId);
    for (let r = 1; r <= 4; r++) for (const v of CARD_VERSIONS) {
      names[BigInt(tokenIdFor(h, r, v)).toString()] = { id: t.talentId, name: t.talentName || null, stars: num(t.starScore), rarity: RARITY[r - 1], version: v };
    }
  });

  const seen = new Set();
  const sales = acts.filter((a) => a && !a.reverted && a.date >= from && /SELL|ACCEPT_BID/.test(a['@type'] || a.type || '')).map((a) => {
    const nft = a.nft || {}, tok = String(nft.type && nft.type.tokenId || ''), card = names[tok] || null;
    const qty = num(nft.value) || 1, paid = num(a.payment && a.payment.value);
    const price = num(a.price) != null ? num(a.price) : paid != null ? paid / qty : null;
    return {
      t: a.date, key: a.id, token: tok, id: card ? card.id : null, name: card ? card.name : null, stars: card ? card.stars : null,
      rarity: card ? card.rarity : null, version: card ? card.version : null, price, qty,
      official: addr(a.seller) === OFFICIAL, bid: a.type === 'ACCEPT_BID' || a['@type'] === 'ACCEPT_BID', w: shortWallet(addr(a.buyer)), // w: who bought it
      ...(opts && opts.wallets ? { buyer: addr(a.buyer), seller: addr(a.seller), fee: num(a.raribleSellerFees && a.raribleSellerFees.value) } : {})
    };
  }).filter((s) => s.price != null && s.price > 0 && !seen.has(s.key) && seen.add(s.key)).sort((a, b) => (a.t < b.t ? 1 : -1));

  // cheapest active listing per card (creator + rarity + version); null when the items list didn't load
  const floors = items && items.filter((it) => it && !it.deleted && it.bestSellOrder && it.bestSellOrder.status === 'ACTIVE').map((it) => {
    const o = it.bestSellOrder, tok = String(it.tokenId), card = names[tok] || null;
    return {
      token: tok, id: card ? card.id : null, name: card ? card.name : null, stars: card ? card.stars : null,
      rarity: card ? card.rarity : null, version: card ? card.version : null,
      price: num(o.makePrice), listed: num(it.totalStock) || num(o.makeStock) || 1, official: addr(o.maker) === OFFICIAL, since: o.createdAt || null
    };
  }).filter((f) => f.price != null && f.price > 0);

  // highest active bid per card, listed or not (no wallets); null when the items list didn't load
  const now = Date.now();
  const bids = items && items.filter((it) => it && !it.deleted && it.bestBidOrder && it.bestBidOrder.status === 'ACTIVE' && !(Date.parse(it.bestBidOrder.endedAt) <= now)).map((it) => {
    const card = names[String(it.tokenId)] || null;
    return card && { id: card.id, rarity: card.rarity, version: card.version, price: num(it.bestBidOrder.takePrice) };
  }).filter((b) => b && b.price >= MIN_BID);

  // partial: a list was longer than this reads (never so far); the page then says so instead of showing gaps as "not listed"
  const partial = { sales: !!acts.partial, floors: !!(items && items.partial) };
  return { asOf: new Date().toISOString(), from, sales, floors, bids, partial };
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const out = await build();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=180, stale-while-revalidate=600, stale-if-error=86400');
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
    res.status(503).json({ error: 'could not read Marketplace sales right now', detail: String(e && e.message || e).slice(0, 200) });
  }
};
module.exports._test = { build, VISIBLE_FROM };
