/* Motion Wrapped: one player's first month on Motion (GET /api/wrapped?wallet=0x…), for the card at /wrapped.
 *
 * The month: 30 days from the launch, 2026-11-30 16:00 UTC to 2026-12-30 16:00 UTC. Until then it's counted up to now.
 * Every wallet is counted in one go and kept in memory, so a lookup costs nothing however many people come at once:
 *   - packs and pulls: the PackMinter's events (api/packs.js);
 *   - Marketplace trades: every sale's receipt on Fluent (api/_onchain.js), without the under-$1 transfers between own wallets;
 *   - prizes: what Motion's prize wallet paid out;
 *   - lineups, places and scores: Motion's own tournament boards (api/tournament.js).
 * No dollar amounts and no profit in the answer: Motion asked for that (29 Dec 2026).
 */
'use strict';
const L = require('./locks.js').shared;
const O = require('./_onchain.js');

const { rpc, CARDS, SINGLE, BATCH, LAUNCH_BLOCK, MAX_RANGE, EXCHANGE, STABLE, BLEND, PRIZE_PAYER, ERC20_TRANSFER } = O.chain;
const FROM = Date.UTC(2026, 10, 30, 16), DAYS = 30, TO = FROM + DAYS * 864e5;
const LAST_BLOCK = LAUNCH_BLOCK + DAYS * 86400; // Fluent makes one block a second
const KEEP = 15 * 60e3; // until the month is over the count is redone this often
const RAR = ['common', 'rare', 'epic', 'legendary'];
const REAL_SALE = 1; // dollars a card; less is a card moved between a player's own wallets
const addrOf = (topic) => '0x' + topic.slice(26).toLowerCase();
const hex = (n) => '0x' + n.toString(16);

const receipts = {}; // hash -> receipt: they never change, so each is read once
async function readReceipts(hashes) {
  const need = hashes.filter((h) => !receipts[h]);
  for (let i = 0; i < need.length; i += 25) await Promise.all(need.slice(i, i + 25).map(async (h) => { const rc = await rpc('eth_getTransactionReceipt', [h]); if (rc) receipts[h] = rc; }));
  const missing = hashes.filter((h) => !receipts[h]).length;
  if (missing) throw new Error(missing + ' sale receipts missing'); // a count without them would be wrong
}

const boards = {}; // tournament id -> its board once it's final
async function tournaments(end) {
  const T = require('./tournament.js')._test, list = await L.getJson('https://motion.game/api/tournaments/all');
  const mine = (Array.isArray(list) ? list : []).filter((t) => t && t.tournamentId && Date.parse(t.lineupLocksAt || t.startsAt) <= end);
  return Promise.all(mine.map(async (t) => {
    if (boards[t.tournamentId]) return boards[t.tournamentId];
    const b = await T.build(String(t.tournamentId).toLowerCase());
    const out = {
      no: b.tournament.no, kind: b.tournament.kind || null, over: !!t.finalizedAt && Date.parse(t.finalizedAt) <= end && b.scored,
      decks: (b.lineups.length ? b.lineups : b.locked || []).map((l) => ({ wallet: l.wallet, place: l.place || null, score: l.score, ids: l.cards.map((c) => b.creators[c[0]].id), pts: l.cards.map((c) => (b.lineups.length ? c[2] : 0) || 0) }))
    };
    if (!out.decks.length) throw new Error('no lineups for tournament ' + out.no);
    if (out.over) boards[t.tournamentId] = out;
    return out;
  }));
}

async function build() {
  const head = parseInt(await rpc('eth_blockNumber', []), 16) - 5, at = Math.min(head, LAST_BLOCK);
  const ranges = [];
  for (let f = LAUNCH_BLOCK; f <= at; f += MAX_RANGE) ranges.push([f, Math.min(at, f + MAX_RANGE - 1)]);
  const logs = (address, topics) => Promise.all(ranges.map((r) => rpc('eth_getLogs', [{ address, topics, fromBlock: hex(r[0]), toBlock: hex(r[1]) }]))).then((p) => [].concat(...p).filter((l) => !l.removed));
  const end = Math.min(TO, FROM + (at - LAUNCH_BLOCK) * 1000);
  const [packs, cardLogs, prizeLogs, talents, tours] = await Promise.all([
    require('./packs.js')._test.build(at), logs(CARDS, [[SINGLE, BATCH]]),
    logs([STABLE, BLEND], [ERC20_TRANSFER, '0x' + '0'.repeat(24) + PRIZE_PAYER.slice(2)]), L.talents(), tournaments(end)
  ]);
  const nameOf = {}, starsOf = {}, cardOf = {};
  talents.forEach((t) => {
    if (!t.talentId) return;
    nameOf[t.talentId] = t.talentName; starsOf[t.talentId] = t.starScore || null;
    const h = L.talentHash(t.talentId);
    for (let r = 1; r <= 4; r++) for (const v of L.CARD_VERSIONS) cardOf[L.tokenIdFor(h, r, v).slice(2).toLowerCase()] = { id: t.talentId, name: t.talentName, r: r - 1 };
  });
  const players = new Map();
  const of = (w) => { w = w.toLowerCase(); if (!players.has(w)) players.set(w, { market: { bought: 0, sold: 0, buys: {}, sales: {} }, prizes: { n: 0 }, decks: [] }); return players.get(w); };

  Object.keys(packs.byWallet).forEach((w) => { of(w).packs = packs.byWallet[w]; });

  const hashes = Array.from(new Set(cardLogs.filter((l) => addrOf(l.topics[1]) === EXCHANGE).map((l) => l.transactionHash)));
  await readReceipts(hashes);
  hashes.forEach((h) => {
    const rc = receipts[h], who = new Set();
    if (rc.status === '0x0') return;
    rc.logs.forEach((l) => { if (l.address.toLowerCase() === CARDS.toLowerCase() && (l.topics[0] === SINGLE || l.topics[0] === BATCH) && addrOf(l.topics[1]) === EXCHANGE) { who.add(addrOf(l.topics[2])); who.add(addrOf(l.topics[3])); } });
    who.forEach((w) => {
      const rows = O._test.receiptTrades(rc, w, '', cardOf).filter((x) => x.price / x.qty >= REAL_SALE);
      if (!rows.length) return;
      const m = of(w).market;
      rows.forEach((x) => {
        const buy = x.side === 'buy', all = buy ? m.buys : m.sales, key = x.id + x.rarity;
        m[buy ? 'bought' : 'sold'] += x.qty;
        if (x.id) (all[key] = all[key] || { id: x.id, name: x.name, stars: starsOf[x.id], rarity: RAR.indexOf(x.rarity) + 1, n: 0 }).n += x.qty;
      });
    });
  });

  const paid = {}; // wallet -> its prize transactions
  prizeLogs.forEach((l) => {
    const w = addrOf(l.topics[2]), p = of(w).prizes, k = (paid[w] = paid[w] || new Set());
    k.add(l.transactionHash); p.n = k.size;
  });

  tours.forEach((t) => t.decks.forEach((d) => { of(d.wallet).decks.push({ no: t.no, kind: t.kind, over: t.over, of: t.decks.length, place: d.place, score: d.score, ids: d.ids, pts: d.pts }); }));

  // how many wallets opened more packs than this one
  const counts = Object.keys(packs.byWallet).map((w) => packs.byWallet[w].packs).sort((a, b) => b - a), above = {};
  counts.forEach((n, i) => { if (!(n in above)) above[n] = i; });
  const out = new Map();
  players.forEach((p, w) => { const x = shape(p, w, { above, openers: counts.length, tours: tours.length, nameOf }); if (x) out.set(w, x); });
  return { at: Date.now(), end, final: at === LAST_BLOCK, tours: tours.length, openers: counts.length, players: out };
}

// one player's numbers as the card needs them; null when there's nothing to show
function shape(p, w, all) {
  const k = p.packs, decks = p.decks, m = p.market;
  if (!k && !decks.length && !m.bought && !m.sold && !p.prizes.n) return null;
  // the player's rarest cards: pulled; without a pack, bought; without those, sold
  const own = [['pulled', k && k.cards], ['bought', m.buys], ['sold', m.sales]].find((x) => x[1] && Object.keys(x[1]).length) || [null, {}];
  const best = Object.keys(own[1]).map((c) => own[1][c]).sort((a, b) => b.rarity - a.rarity || (b.stars || 0) - (a.stars || 0) || b.n - a.n || a.name.localeCompare(b.name));
  const done = decks.filter((d) => d.over && d.place), top = done.slice().sort((a, b) => a.place - b.place || b.of - a.of || a.no - b.no)[0], high = done.slice().sort((a, b) => b.score - a.score)[0];
  // the creator in most of the player's lineups; of equals, the one that brought more points
  const used = {};
  decks.forEach((d) => d.ids.forEach((id, i) => { const u = (used[id] = used[id] || { id, n: 0, pts: 0 }); u.n++; u.pts += d.pts[i]; }));
  const fav = Object.keys(used).map((id) => used[id]).sort((a, b) => b.n - a.n || b.pts - a.pts || a.id.localeCompare(b.id))[0];
  const r = {
    wallet: w.slice(0, 6) + '…' + w.slice(-4),
    packs: k ? { n: k.packs, free: k.free, tradeIns: k.exchange, pulled: k.pulled, cards: k.pulled.reduce((a, b) => a + b, 0), first: k.first, rank: all.above[k.packs] + 1, of: all.openers } : null,
    best: best.slice(0, 3).map((c) => ({ id: c.id, name: c.name, stars: c.stars, rarity: c.rarity, n: c.n })), bestFrom: own[0],
    lineups: { n: decks.length, of: all.tours, best: top ? { place: top.place, of: top.of, no: top.no, kind: top.kind } : null, high: high ? { score: high.score, no: high.no } : null },
    fav: fav ? { id: fav.id, name: all.nameOf[fav.id] || null, n: fav.n } : null,
    prizes: { n: p.prizes.n },
    market: { bought: m.bought, sold: m.sold }
  };
  r.title = titleOf(r);
  return r;
}

// a title for how the month was played: what the player did, never whether it paid off
// Half of the players opened one or two packs: their titles are about what they did with them.
function titleOf(r) {
  const k = r.packs, L = r.lineups, b = L.best, m = r.market, trades = m.bought + m.sold, few = k && k.n <= 2, from = few && 'from just ' + (k.n === 1 ? '1 pack.' : '2 packs.');
  if (b && b.place === 1) return ['Champion', 'Won a tournament outright.'];
  if (b && b.place <= 3) return ['Podium Finisher', 'Top 3 in a tournament.'];
  if (k && k.pulled[3]) return few ? ['Lucky Hand', 'A legendary ' + from] : ['Legend Puller', 'Pulled a legendary from a pack.'];
  if (k && k.rank <= 10) return ['Pack Machine', 'One of the 10 biggest pack openers.'];
  if (b && b.place <= 10) return ['Top 10 Drafter', 'Finished a tournament in the top 10.'];
  if (trades >= 40) return ['Market Maker', trades + ' cards bought and sold.'];
  if (L.n && L.n >= L.of) return ['Always Locked In', 'A lineup in every tournament.'];
  if (k && k.tradeIns >= 2) return ['Recycler', 'Traded cards in for ' + k.tradeIns + ' new packs.'];
  if (!k && m.bought) return ['Hand Picker', 'Skipped the packs, picked the cards.'];
  if (k && m.bought >= 5 && m.bought > k.cards) return ['Hand Picker', 'More cards bought than pulled.'];
  if (r.prizes.n && few) return ['Giant Slayer', 'Won a prize with just ' + (k.n === 1 ? '1 pack' : '2 packs') + ' opened.'];
  if (k && k.pulled[2]) return few ? ['Lucky Hand', 'An epic ' + from] : ['Epic Hunter', 'Pulled an epic from a pack.'];
  if (k && k.n === 1 && L.n >= 3) return ['One Pack Army', L.n + ' lineups, just 1 pack opened.'];
  if (L.n >= 3) return ['Regular', L.n + ' lineups locked.'];
  if (L.n === 2) return ['Back for More', '2 lineups locked.'];
  if (k && Date.parse(k.first) < FROM + 864e5) return ['Day One', 'Opened a pack in the first 24 hours.'];
  if (L.n) return ['First Draft', 'The first lineup is in.'];
  if (k) return ['Fresh Scout', 'The first cards are in.'];
  return ['Early Bird', 'On Motion in its first month.'];
}

let have = null, busy = null, failed = 0;
function refresh() {
  if (!busy) busy = build().then((d) => { have = d; return d; }, (e) => { failed = Date.now(); throw e; }).finally(() => { busy = null; });
  return busy;
}
// the count; an older one is served while a new one is on its way
function current() {
  if (!have) return refresh();
  if (!have.final && Date.now() - have.at > KEEP && Date.now() - failed > 60e3) refresh().catch((e) => console.error(new Date().toISOString(), 'wrapped', e.message));
  return Promise.resolve(have);
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store'); // already in memory: a copy per wallet would only push the other answers out of the server's cache
  const w = String((req && req.query && req.query.wallet) || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(w)) return res.status(400).json({ error: 'not a wallet address' });
  try {
    const d = await current(), p = d.players.get(w);
    if (!p) return res.status(404).json({ error: 'nothing on Motion for this wallet' });
    res.status(200).json(Object.assign({ from: new Date(FROM).toISOString(), to: new Date(TO).toISOString(), asOf: new Date(d.end).toISOString(), final: d.final }, p));
  } catch (e) {
    console.error(new Date().toISOString(), 'wrapped', e && e.message);
    res.status(503).json({ error: 'The numbers are being counted. Try again in a minute.' });
  }
};
module.exports.warm = current;
module.exports._test = { build, shape, titleOf, FROM, TO, LAST_BLOCK };
