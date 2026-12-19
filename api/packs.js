/* Vercel function: Starter Packs opened since launch and the cards that came out of them (GET /api/packs).
 *
 * Everything here is public: the Fluent blockchain and Motion's creator leaderboard (no login).
 *   - PackMinter writes PackOpenRequested when someone buys, claims or trades for packs (with the amount
 *     paid in USDnr, 6 decimals) and PackOpened when the randomness arrives (the 7 cards per pack).
 *   - StarterPackExchangeRequested marks a pack got by trading in 12 cards (those cards are burned).
 *   - A pack with nothing paid that isn't an exchange is a free promo pack; under $100 a pack is discounted ($50, $75 and $90 so far).
 *   - Card token ids are keccak256(abi.encode(talentIdHash, rarity 1-4, version)), so each card is matched
 *     to a creator and rarity without reading anything else on-chain.
 * Days are UTC. Fluent makes one block per second; block times are read at both ends and interpolated.
 * The CDN keeps the answer for a minute, so the site's "new pack" popup is at most about a minute late.
 */
'use strict';

const { tokenIdFor, talentHash } = require('./locks')._test;
const { CARD_VERSIONS } = require('./locks').shared;

const RPC = 'https://rpc.fluent.xyz';
const API = 'https://motion.game/api';
const PACK_MINTER = '0x21737CC301f32F404e6EbCcA4454Ac55cBBa484A';
const LAUNCH_BLOCK = 22284566; // 2026-11-30 16:00 UTC; earlier pack opens were Motion's tests
const MAX_RANGE = 100000; // the RPC refuses wider eth_getLogs ranges
const RECENT = 40; // pack opens listed under "Latest packs"
const OPENERS = 10, OPENERS_ALL = 100; // top pack openers on the page / in ?all=1
// a wallet as the site shows it: start and end only (0x561e…bfc7)
const shortWallet = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const TOPIC = {
  requested: '0x5b5bdfa928257f1b960739bb02178e57fd66c6375979812823a8f60f4a5cbb26',
  opened: '0x6f69e5db1913880510f8f044b905ced8087333faf75a125cdeee63bb9fea8598',
  exchange: '0xf32705d62e7ecc6f07fff7f96334a2a71c9d6eb4a4d4930bf24a418c3cebb31a',
  refunded: '0x4178ec094d31e0a3fd6ff51eebddc8ab5aa88b763eb4227e52865e9f62fd643b'
};
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';

async function getJson(url, init) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(12000) }, init, { headers: Object.assign({ 'User-Agent': UA, Accept: 'application/json' }, init && init.headers) }));
      if (!r.ok) throw new Error(url.split('?')[0] + ' HTTP ' + r.status);
      return await r.json();
    } catch (e) { last = e; await new Promise((ok) => setTimeout(ok, 300 * (i + 1))); }
  }
  throw last;
}
async function rpc(method, params) {
  const j = await getJson(RPC, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  if (j.error) throw new Error('rpc ' + method + ': ' + (j.error.message || JSON.stringify(j.error)));
  return j.result;
}
async function talents() {
  const rows = [];
  for (let offset = 0, guard = 0; offset != null && guard < 10; guard++) {
    const j = await getJson(API + '/analytics/leaderboards/global?limit=100&offset=' + offset);
    (j.results || []).forEach((r) => rows.push(r));
    offset = j.pagination && j.pagination.nextOffset != null ? j.pagination.nextOffset : null;
  }
  await require('./_stars.js').freshen(rows); // the list's own stars can be 4 hours old
  return rows;
}

const hexWords = (data) => { const d = (data || '0x').replace(/^0x/, ''); return { at: (i) => d.slice(i * 64, i * 64 + 64), num: (i) => parseInt(d.slice(i * 64, i * 64 + 64), 16) }; };
const arr = (w, slot) => { const o = w.num(slot) / 32, n = w.num(o), out = []; for (let j = 0; j < n; j++) out.push(w.at(o + 1 + j)); return out; };

async function build(at) { // at: read up to this block
  const [latestHex, board] = await Promise.all([at ? null : rpc('eth_blockNumber', []), talents()]);
  const latest = at || parseInt(latestHex, 16) - 5; // a few seconds behind the newest block, so a lagging RPC server can't return fewer events
  const ranges = [];
  for (let f = LAUNCH_BLOCK; f <= latest; f += MAX_RANGE) ranges.push([f, Math.min(latest, f + MAX_RANGE - 1)]);
  const topics = [[TOPIC.requested, TOPIC.opened, TOPIC.exchange, TOPIC.refunded]];
  const [parts, headBlk, launchBlk] = await Promise.all([
    Promise.all(ranges.map((r) => rpc('eth_getLogs', [{ address: PACK_MINTER, topics, fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]))),
    rpc('eth_getBlockByNumber', ['0x' + latest.toString(16), false]),
    rpc('eth_getBlockByNumber', ['0x' + LAUNCH_BLOCK.toString(16), false])
  ]);
  const t1 = parseInt(headBlk.timestamp, 16), t0 = parseInt(launchBlk.timestamp, 16);
  const timeOf = (b) => (t0 + (b - LAUNCH_BLOCK) * (latest > LAUNCH_BLOCK ? (t1 - t0) / (latest - LAUNCH_BLOCK) : 1)) * 1000;
  const logs = [].concat.apply([], parts).filter((l) => !l.removed)
    .sort((a, b) => parseInt(a.blockNumber, 16) - parseInt(b.blockNumber, 16) || parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));

  // card token id -> creator + rarity
  const cardOf = {};
  board.forEach((t) => { for (let r = 1; r <= 4; r++) CARD_VERSIONS.forEach((v) => { cardOf[tokenIdFor(talentHash(t.talentId), r, v).slice(2)] = { id: t.talentId, rarity: r }; }); });

  const req = {}, exchange = {}, refunded = {}, opened = [];
  logs.forEach((l) => {
    const id = parseInt(l.topics[1], 16), w = hexWords(l.data), block = parseInt(l.blockNumber, 16);
    if (l.topics[0] === TOPIC.requested) req[id] = { block, t: parseInt(l.blockTimestamp, 16) * 1000 || timeOf(block), buyer: '0x' + l.topics[3].slice(26).toLowerCase(), qty: w.num(5), paid: Number(BigInt('0x' + w.at(6))) / 1e6 };
    else if (l.topics[0] === TOPIC.exchange) exchange[id] = 1;
    else if (l.topics[0] === TOPIC.refunded) refunded[id] = 1;
    else if (l.topics[0] === TOPIC.opened) opened.push({ id, block, t: parseInt(l.blockTimestamp, 16) * 1000 || timeOf(block), ids: arr(w, 1), amounts: arr(w, 2).map((x) => parseInt(x, 16)) });
  });

  const byId = {};
  board.forEach((t) => { byId[t.talentId] = { id: t.talentId, name: t.talentName, stars: t.starScore || null, pulled: [0, 0, 0, 0] }; });
  let singlePacks = 0;
  const total = { packs: 0, cards: 0, paidPacks: 0, usd: 0, full: 0, discount: 0, free: 0, exchange: 0, wallets: 0, unknownCards: 0 };
  const days = {}, wallets = {}, openers = {}, spenders = {}, payersByDay = {}, paidByDay = {}, rarity = [0, 0, 0, 0], withRarity = [0, 0, 0, 0], stars = [0, 0, 0, 0, 0, 0, 0, 0], legendary = [], recent = [];
  opened.forEach((o) => {
    const r = req[o.id];
    if (!r || refunded[o.id]) return; // opened without a request after launch: a test leftover
    const kind = exchange[o.id] ? 'exchange' : r.paid === 0 ? 'free' : r.paid / r.qty < 100 ? 'discount' : 'full';
    const at = r.t, date = new Date(at).toISOString().slice(0, 10);
    const d = days[date] = days[date] || { date, packs: 0, paid: 0, promo: 0, usd: 0, free: 0, exchange: 0 };
    d.packs += r.qty; total.packs += r.qty; total[kind] += r.qty;
    if (kind === 'full' || kind === 'discount') { d.paid += r.qty; d.usd += r.paid; total.paidPacks += r.qty; total.usd += r.paid; if (kind === 'discount') d.promo += r.qty; } // paid includes promo
    else d[kind] += r.qty;
    wallets[r.buyer] = 1;
    const w = shortWallet(r.buyer);
    const op = openers[r.buyer] = openers[r.buyer] || { w, packs: 0, paid: 0, usd: 0, free: 0, exchange: 0, pulled: [0, 0, 0, 0], cards: {}, last: null, opens: [] };
    op.packs += r.qty; op.last = new Date(at).toISOString(); if (!op.first) op.first = op.last;
    if (kind === 'full' || kind === 'discount') { op.paid += r.qty; op.usd += r.paid; spenders[r.buyer] = (spenders[r.buyer] || 0) + r.paid; (payersByDay[date] = payersByDay[date] || {})[r.buyer] = 1; const pd = paidByDay[date] = paidByDay[date] || {}; pd[r.buyer] = (pd[r.buyer] || 0) + r.paid; } else op[kind] += r.qty;
    // odds per single pack: only opens whose 7 cards are all known, so an unknown card can't sit in the count without its rarity
    if (r.qty === 1) {
      const has = [0, 0, 0, 0]; let n = 0, known = true;
      o.ids.forEach((tok, i) => { const c = cardOf[tok.toLowerCase()], k = o.amounts[i] || 0; n += k; if (!k) return; if (!c || !byId[c.id]) known = false; else has[c.rarity - 1] = 1; });
      if (known && n === 7) { singlePacks++; has.forEach((h, i) => { withRarity[i] += h; }); }
    }
    const mine = []; op.opens.push({ t: new Date(o.t).toISOString(), packs: r.qty, paid: kind === 'exchange' ? 0 : r.paid, kind, cards: mine }); // for ?wallet=: when each card came
    const got = []; // this open's cards, for "Latest packs" and the popup
    recent.push({ id: o.id, at: new Date(at).toISOString(), kind, packs: r.qty, paid: r.paid, w, cards: got });
    o.ids.forEach((tok, i) => {
      const n = o.amounts[i] || 0, c = cardOf[tok.toLowerCase()];
      total.cards += n;
      if (!c || !byId[c.id]) { total.unknownCards += n; return; }
      const who = byId[c.id];
      who.pulled[c.rarity - 1] += n; rarity[c.rarity - 1] += n;
      got.push({ id: who.id, name: who.name, stars: who.stars, rarity: c.rarity, n });
      op.pulled[c.rarity - 1] += n; mine.push([who.id, c.rarity, n]);
      const ck = who.id + c.rarity, have = op.cards[ck] = op.cards[ck] || { id: who.id, name: who.name, stars: who.stars, rarity: c.rarity, n: 0 };
      have.n += n;
      if (who.stars >= 1 && who.stars <= 8) stars[who.stars - 1] += n;
      if (c.rarity === 4) for (let k = 0; k < n; k++) legendary.push({ id: who.id, name: who.name, at: new Date(at).toISOString() });
    });
  });
  total.wallets = Object.keys(wallets).length;
  // wallets by packs opened, each with its best pulls: every epic and legendary (up to 15),
  // topped up with the best rares and commons so there are at least 5
  const top = Object.keys(openers).map((k) => openers[k])
    .sort((a, b) => b.packs - a.packs || b.usd - a.usd || (a.last < b.last ? -1 : 1))
    .slice(0, OPENERS_ALL)
    .map((op) => {
      const cards = Object.keys(op.cards).map((k) => op.cards[k])
        .sort((a, b) => b.rarity - a.rarity || (b.stars || 0) - (a.stars || 0) || b.n - a.n || a.name.localeCompare(b.name));
      const hits = cards.filter((c) => c.rarity >= 3).length;
      return { w: op.w, packs: op.packs, paid: op.paid, usd: Math.round(op.usd * 100) / 100, free: op.free, exchange: op.exchange, pulled: op.pulled, best: cards.slice(0, Math.min(15, Math.max(5, hits))) };
    });
  total.usd = Math.round(total.usd * 100) / 100;

  return {
    asOf: new Date(t1 * 1000).toISOString(), block: latest, since: new Date(t0 * 1000).toISOString(),
    total, rarity, withRarity, singlePacks, stars,
    days: Object.keys(days).sort().map((k) => days[k]),
    creators: Object.keys(byId).map((k) => byId[k]).map((c) => Object.assign(c, { n: c.pulled.reduce((a, b) => a + b, 0) })),
    legendary,
    openers: top.slice(0, OPENERS), // the top pack openers (?all=1 has the top 100)
    openersAll: top,
    recent: recent.slice(-RECENT).reverse(), // newest first: the "Latest packs" list (the popup uses the first 12)
    all: recent.slice().reverse(), // every open since launch, for "See all packs" (?all=1 only)
    spenders, // full wallet -> USD paid, for ?onchain=1's averages only (never sent)
    payersByDay, // date -> full wallets that paid for a pack that day, for ?onchain=1 only (never sent)
    paidByDay, // date -> full wallet -> USD paid for packs that day, for ?onchain=1 only (never sent)
    byWallet: openers // full wallet -> its packs and pulls, for ?wallet= only (never sent whole)
  };
}

/* The newest PackOpened event of the last ~30 minutes as "block-position" (up to the same block build() reads to); without one, "q" + the half hour, so a quiet
 * stretch still moves on now and then. Cheap: two RPC calls and a few events (Vercel bills CPU time, not the wait).
 * The page asks this every minute and loads the full answer at ?m=<mark> only when it changes: one full build per
 * new pack event, shared by every visitor through the CDN, instead of one every few minutes. */
const MARK_SPAN = 1800; // blocks, about 30 minutes
async function packMark() {
  const head = parseInt(await rpc('eth_blockNumber', []), 16) - 5; // as in build(): an event past its block would mark an answer without it
  const logs = await rpc('eth_getLogs', [{ address: PACK_MINTER, topics: [TOPIC.opened], fromBlock: '0x' + (head - MARK_SPAN).toString(16), toBlock: '0x' + head.toString(16) }]);
  const l = (logs || []).filter((x) => !x.removed).pop();
  return l ? parseInt(l.blockNumber, 16) + '-' + parseInt(l.logIndex, 16) : 'q' + Math.floor(head / MARK_SPAN);
}

/* The Onchain answer the snapshot Action saves every 30 minutes (site/.github/scripts/motion-snapshot.js) in the
 * repo's "static" branch (one commit, replaced each run). Used while it's under 75 minutes old; older or missing, the function builds its own as before. */
const SAVED_ONCHAIN = 'https://raw.githubusercontent.com/Lazaniaaa/Motion-scout/static/onchain.json';
async function savedOnchain() {
  try {
    const r = await fetch(SAVED_ONCHAIN, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const text = await r.text(), m = /"asOf":"([^"]+)"/.exec(text.slice(0, 200)); // asOf is the answer's first field
    return m && text.slice(0, 200).includes('"priceRule":' + require('./_onchain.js').PRICE_RULE + ',') && Date.now() - Date.parse(m[1]) < 75 * 60e3 && /"priced":true/.test(text) ? text : null;
  } catch (e) { return null; }
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    if (req.query && req.query.onchain === '1') { // the Onchain tab (a mode here: the Hobby plan allows 12 functions)
      const saved = await savedOnchain();
      if (saved) { // built by the snapshot Action: passed on as it is, a few ms of CPU instead of over a second
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=900, stale-while-revalidate=1800, stale-if-error=86400');
        return res.status(200).send(saved);
      }
      const body = await require('./_onchain.js').build(build, require('./sales.js')._test.build);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      // without Marketplace prices, keep the copy only a minute so the next visit tries again
      res.setHeader('Cache-Control', body.priced ? 'public, max-age=0, s-maxage=1800, stale-while-revalidate=3600, stale-if-error=86400' : 'public, max-age=0, s-maxage=60');
      return res.status(200).json(body);
    }
    if (req.query && req.query.mark === '1') {
      const mark = await packMark();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=45, stale-while-revalidate=30');
      return res.status(200).json({ mark });
    }
    const m = String(req.query && req.query.m || '');
    if (m) { // the full answer for one mark: built once, kept an hour (a later event gets a new mark, so a new copy)
      // a mark that isn't today's (made up, or already passed) never builds: it goes to the regular copy
      if (!/^(\d+-\d+|q\d+)$/.test(m) || m !== await packMark()) { res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30'); res.setHeader('Location', '/api/packs'); return res.status(307).end(); }
    }
    const wq = String(req.query && req.query.wallet || '').toLowerCase();
    if (wq) { // one wallet's packs and Marketplace trades, for the Onchain tab's wallet lookup (the address isn't kept)
      if (!/^0x[0-9a-f]{40}$/.test(wq)) return res.status(400).json({ error: 'not a wallet address' });
      const at = parseInt(await rpc('eth_blockNumber', []), 16) - 5; // packs, trades and (in the page) the cards held: all at this block
      const [out, trades] = await Promise.all([build(at), require('./_onchain.js').trades(wq, at)]); // both from the chain
      const op = out.byWallet[wq] || null, r2 = (x) => Math.round(x * 100) / 100;
      const body = {
        asOf: out.asOf, block: at, wallet: wq.slice(0, 6) + '…' + wq.slice(-4),
        packs: op ? { packs: op.packs, paid: op.paid, usd: r2(op.usd), free: op.free, exchange: op.exchange, pulled: op.pulled, first: op.first || null, last: op.last, opens: op.opens } : null,
        trades
      };
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120, stale-while-revalidate=300');
      return res.status(200).json(body);
    }
    const out = await build(), all = req.query && req.query.all === '1';
    const short = m && /^\d+-/.test(m) && out.block < parseInt(m, 10); // another RPC server is behind the mark: don't keep this copy long
    const body = all ? { asOf: out.asOf, block: out.block, recent: out.all, openers: out.openersAll } : Object.assign({}, out, { all: undefined, openersAll: undefined, spenders: undefined, payersByDay: undefined, paidByDay: undefined, byWallet: undefined });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=' + (short ? 15 : m ? 3600 : all ? 300 : 180) + ', stale-while-revalidate=600, stale-if-error=86400');
    res.status(200).json(body);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    res.status(503).json({ error: 'Couldn’t read the packs from the blockchain right now' });
  }
};
module.exports._test = { build };
