/* Onchain activity for the Onchain tab (served by /api/packs?onchain=1: the Hobby plan allows 12 functions).
 *
 * Everything comes from public sources:
 *   - the Cards contract (ERC-1155) on Fluent: every TransferSingle / TransferBatch since the first card.
 *     A mint goes to the PackMinter, which hands the cards to the opener; a trade-in sends 12 cards back to the
 *     PackMinter, which burns them. So supply = minted - burned, and a holder is any other address with cards.
 *   - Starter Pack payments (api/packs.js) and Marketplace sales with their 3% seller fee (api/sales.js).
 * Players' wallets are smart accounts (they have code), so contracts can't be told apart by eth_getCode:
 * only the zero address and the PackMinter are left out of holders.
 * Days are UTC; block times are interpolated between two read blocks (Fluent makes one block a second).
 */
'use strict';

const { tokenIdFor, talentHash, talents } = require('./locks.js').shared;

const RPC = 'https://rpc.fluent.xyz';
const CARDS = '0xbA02b13aEA8930af9F49d1dAD8c3aC2615FF6778';
const PACK_MINTER = '0x21737cc301f32f404e6ebcca4454ac55cbba484a';
const OFFICIAL = '0x6fd2705066f76c834814ce23018fd403cc95d0c9'; // "Motion Official" Marketplace seller
const FIRST_BLOCK = 21316118; // the first card event (Motion's tests); balances need every transfer
const LAUNCH_BLOCK = 22284566; // 2026-11-30 16:00 UTC: the daily series start here
const MAX_RANGE = 100000;
const FEE = 0.03; // Marketplace seller fee, used when a sale doesn't state it
const SINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';
const BATCH = '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb';
const ZERO = '0x0000000000000000000000000000000000000000';
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';
const RAR = ['common', 'rare', 'epic', 'legendary'];

async function rpc(method, params) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(RPC, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('rpc HTTP ' + r.status);
      const j = await r.json();
      if (j.error) throw new Error('rpc ' + method + ': ' + (j.error.message || JSON.stringify(j.error)));
      return j.result;
    } catch (e) { last = e; await new Promise((ok) => setTimeout(ok, 400 * (i + 1))); }
  }
  throw last;
}

const words = (data) => { const d = (data || '0x').replace(/^0x/, ''); return { at: (i) => d.slice(i * 64, i * 64 + 64), num: (i) => parseInt(d.slice(i * 64, i * 64 + 64), 16) }; };
const list = (w, slot) => { const o = w.num(slot) / 32, n = w.num(o), out = []; for (let j = 0; j < n; j++) out.push(w.at(o + 1 + j)); return out; };
const addrOf = (topic) => '0x' + topic.slice(26).toLowerCase();
const round2 = (x) => Math.round(x * 100) / 100;
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// packsBuild: api/packs.js's build (one read of the PackMinter for both answers); salesBuild: api/sales.js's
async function build(packsBuild, salesBuild) {
  const latest = parseInt(await rpc('eth_blockNumber', []), 16) - 5;
  const ranges = [];
  for (let f = FIRST_BLOCK; f <= latest; f += MAX_RANGE) ranges.push([f, Math.min(latest, f + MAX_RANGE - 1)]);
  const [parts, headBlk, launchBlk, board, packs, market] = await Promise.all([
    Promise.all(ranges.map((r) => rpc('eth_getLogs', [{ address: CARDS, topics: [[SINGLE, BATCH]], fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]))),
    rpc('eth_getBlockByNumber', ['0x' + latest.toString(16), false]),
    rpc('eth_getBlockByNumber', ['0x' + LAUNCH_BLOCK.toString(16), false]),
    talents(),
    packsBuild(),
    salesBuild({ wallets: true }).catch(() => null)
  ]);
  const t1 = parseInt(headBlk.timestamp, 16), t0 = parseInt(launchBlk.timestamp, 16), rate = (t1 - t0) / (latest - LAUNCH_BLOCK);
  const dayOf = (b) => new Date((t0 + (b - LAUNCH_BLOCK) * rate) * 1000).toISOString().slice(0, 10);
  const firstDay = new Date(t0 * 1000).toISOString().slice(0, 10), lastDay = new Date(t1 * 1000).toISOString().slice(0, 10);

  const rarityOf = {}; // token id (64 hex) -> 0..3
  board.forEach((t) => { if (!t.talentId) return; const h = talentHash(t.talentId); for (let r = 1; r <= 4; r++) for (let v = 1; v <= 2; v++) rarityOf[tokenIdFor(h, r, v).slice(2).toLowerCase()] = r - 1; });

  const logs = [].concat.apply([], parts).filter((l) => !l.removed)
    .sort((a, b) => parseInt(a.blockNumber, 16) - parseInt(b.blockNumber, 16) || parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));

  // every UTC day from launch to today
  const days = {}, order = [];
  for (let t = Date.parse(firstDay + 'T00:00:00Z'); t <= Date.parse(lastDay + 'T00:00:00Z'); t += 86400000) {
    const date = new Date(t).toISOString().slice(0, 10);
    order.push(date);
    days[date] = { date, minted: [0, 0, 0, 0], burned: [0, 0, 0, 0], supply: [0, 0, 0, 0], holders: 0, newHolders: 0, active: 0, packs: 0, bought: 0, free: 0, exchange: 0, packUsd: 0, sales: 0, volume: 0, fees: 0, revenue: 0, median: [null, null, null, null] };
  }

  const bal = {}; // address -> cards held (all kinds)
  const supply = [0, 0, 0, 0];
  let holders = 0, unknown = 0;
  const seen = {}; // address -> first day it held cards
  const system = (a) => a === ZERO || a === PACK_MINTER;
  const move = (a, n) => {
    if (system(a)) return;
    const was = bal[a] || 0, now = was + n;
    bal[a] = now;
    if (was <= 0 && now > 0) holders++; else if (was > 0 && now <= 0) holders--;
  };
  let cur = null, active = {};
  const close = (date) => { // end of a day: keep the running totals
    const d = days[date];
    if (!d) return;
    d.supply = supply.slice(); d.holders = holders; d.active = Object.keys(active).length;
  };
  logs.forEach((l) => {
    const block = parseInt(l.blockNumber, 16), date = block < LAUNCH_BLOCK ? firstDay : dayOf(block);
    if (date !== cur) {
      if (cur) { close(cur); active = {}; for (let i = order.indexOf(cur) + 1; i < order.indexOf(date); i++) close(order[i]); }
      cur = date; active = {};
    }
    const from = addrOf(l.topics[2]), to = addrOf(l.topics[3]), w = words(l.data);
    const ids = l.topics[0] === SINGLE ? [w.at(0)] : list(w, 0);
    const amts = l.topics[0] === SINGLE ? [w.num(1)] : list(w, 1).map((x) => parseInt(x, 16));
    const d = days[date];
    ids.forEach((id, i) => {
      const n = amts[i] || 0, r = rarityOf[id.toLowerCase()];
      if (!n) return;
      if (r == null) unknown += n;
      if (from === ZERO) { if (r != null) { supply[r] += n; if (d && block >= LAUNCH_BLOCK) d.minted[r] += n; } }
      if (to === ZERO) { if (r != null) { supply[r] -= n; if (d && block >= LAUNCH_BLOCK) d.burned[r] += n; } }
      move(from, -n); move(to, n);
    });
    [from, to].forEach((a) => { if (!system(a)) { active[a] = 1; if (!seen[a] && bal[a] > 0) { seen[a] = date; if (d && block >= LAUNCH_BLOCK) d.newHolders++; } } });
  });
  if (cur) { close(cur); active = {}; for (let i = order.indexOf(cur) + 1; i < order.length; i++) close(order[i]); }
  // a day with no events before the first one keeps zeros; carry the totals forward
  order.forEach((date, i) => { if (i && !days[date].supply.some(Boolean) && !days[date].holders) { days[date].supply = days[order[i - 1]].supply.slice(); days[date].holders = days[order[i - 1]].holders; } });

  // packs and their payments, by day and by wallet
  (packs.days || []).forEach((p) => {
    const d = days[p.date];
    if (!d) return;
    d.packs = p.packs; d.bought = p.paid; d.free = p.free; d.exchange = p.exchange; d.packUsd = round2(p.usd);
  });

  // Marketplace: volume, the 3% seller fee, median price per rarity
  const buys = {}, byDay = {};
  const sales = (market && market.sales) || [];
  sales.forEach((s) => {
    const date = s.t.slice(0, 10), d = days[date];
    if (!d || !(s.price > 0)) return;
    const usd = s.price * (s.qty || 1), fee = s.fee != null ? s.fee : usd * FEE;
    d.sales += 1; d.volume += usd; d.fees += fee;
    const r = RAR.indexOf(s.rarity);
    if (r >= 0 && s.price >= 1) ((byDay[date] = byDay[date] || [[], [], [], []])[r]).push(s.price); // under $1 is a transfer between own accounts
    if (s.buyer) buys[s.buyer] = (buys[s.buyer] || 0) + usd;
  });
  order.forEach((date) => {
    const d = days[date];
    d.volume = round2(d.volume); d.fees = round2(d.fees); d.revenue = round2(d.packUsd + d.fees);
    if (byDay[date]) d.median = byDay[date].map((a) => (a.length ? round2(median(a)) : null));
  });

  // concentration: the share of all held cards in the biggest wallets
  const held = Object.keys(bal).filter((a) => bal[a] > 0).map((a) => ({ a, n: bal[a] })).sort((x, y) => y.n - x.n);
  const heldTotal = held.reduce((s, h) => s + h.n, 0);
  const top = [10, 25, 50, 100].map((k) => ({ top: k, cards: held.slice(0, k).reduce((s, h) => s + h.n, 0) }))
    .map((t) => Object.assign(t, { share: heldTotal ? Math.round(t.cards / heldTotal * 1000) / 10 : 0 }));
  const topWallets = held.slice(0, 10).map((h) => ({ w: h.a.slice(0, 6) + '…' + h.a.slice(-4), n: h.n, official: h.a === OFFICIAL }));

  // spending per player: Starter Packs paid plus Marketplace buys
  const spend = {};
  Object.keys(packs.spenders || {}).forEach((a) => { spend[a] = (spend[a] || 0) + packs.spenders[a]; });
  Object.keys(buys).forEach((a) => { spend[a] = (spend[a] || 0) + buys[a]; });
  const payers = Object.keys(spend).filter((a) => spend[a] > 0 && a !== OFFICIAL).map((a) => spend[a]);
  const packPayers = Object.keys(packs.spenders || {}).filter((a) => packs.spenders[a] > 0).length;

  const list2 = order.map((k) => days[k]);
  const sum = (f) => list2.reduce((s, d) => s + f(d), 0);
  return {
    asOf: new Date(t1 * 1000).toISOString(), block: latest, since: new Date(t0 * 1000).toISOString(),
    days: list2,
    total: {
      supply: supply.slice(), supplyAll: supply.reduce((a, b) => a + b, 0),
      minted: [0, 1, 2, 3].map((r) => sum((d) => d.minted[r])), burned: [0, 1, 2, 3].map((r) => sum((d) => d.burned[r])),
      holders, heldTotal, perHolder: holders ? Math.round(heldTotal / holders * 10) / 10 : 0,
      packs: sum((d) => d.packs), exchange: sum((d) => d.exchange), packUsd: round2(sum((d) => d.packUsd)),
      sales: sum((d) => d.sales), volume: round2(sum((d) => d.volume)), fees: round2(sum((d) => d.fees)), revenue: round2(sum((d) => d.revenue)),
      payers: payers.length, packPayers, avgSpend: payers.length ? round2(payers.reduce((a, b) => a + b, 0) / payers.length) : 0, medianSpend: round2(median(payers) || 0),
      unknownCards: unknown
    },
    top, topWallets,
    holding: held.map((h) => h.n), // every holder's card count, biggest first (no addresses): the page's rank-range picker
    partial: !market || !!(market.partial && market.partial.sales)
  };
}

module.exports = { build };
