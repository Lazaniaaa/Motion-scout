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
const PACK_FORMAT = 2; // see packFormat below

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

  const rarityOf = {}, cardOf = {}; // token id (64 hex) -> 0..3 / { id, r }
  board.forEach((t) => { if (!t.talentId) return; const h = talentHash(t.talentId); for (let r = 1; r <= 4; r++) for (let v = 1; v <= 2; v++) { const k = tokenIdFor(h, r, v).slice(2).toLowerCase(); rarityOf[k] = r - 1; cardOf[k] = { id: t.talentId, r: r - 1 }; } });
  const tokSupply = {}, tokBurned = {}, own = {}; // per token: in existence, burned; own: address -> token -> count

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
      const k = id.toLowerCase();
      if (from === ZERO) { tokSupply[k] = (tokSupply[k] || 0) + n; if (r != null) { supply[r] += n; if (d && block >= LAUNCH_BLOCK) d.minted[r] += n; } }
      if (to === ZERO) { tokSupply[k] = (tokSupply[k] || 0) - n; tokBurned[k] = (tokBurned[k] || 0) + n; if (r != null) { supply[r] -= n; if (d && block >= LAUNCH_BLOCK) d.burned[r] += n; } }
      move(from, -n); move(to, n);
      if (!system(from)) { const o = own[from] = own[from] || {}; o[k] = (o[k] || 0) - n; }
      if (!system(to)) { const o = own[to] = own[to] || {}; o[k] = (o[k] || 0) + n; }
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

  // Prices. A rarity's price on a day: the median sale (from $1) over the 3 days to it, widened to 7 days and then to all
  // sales when there are fewer than 3. A card's price now: its median sale over the last 14 days, else its rarity's price
  // (listings aren't used: an asking price isn't a price anyone paid, and epic floors sit at many times what epics sell for). Pack EV and market caps are only as good as these: thin markets move them a lot.
  const real = sales.filter((x) => x.price >= 1 && RAR.indexOf(x.rarity) >= 0).map((x) => ({ t: Date.parse(x.t), r: RAR.indexOf(x.rarity), id: x.id, p: x.price }));
  const rarityPrice = (end, r) => {
    for (const span of [3, 7]) { const a = real.filter((x) => x.r === r && x.t < end && x.t >= end - span * 86400000).map((x) => x.p); if (a.length >= 3) return median(a); }
    const all = real.filter((x) => x.r === r && x.t < end).map((x) => x.p);
    return all.length ? median(all) : null;
  };
  // the share of each rarity among all cards pulled from packs, so the EV uses the real odds
  const pulled = (packs.rarity || [0, 0, 0, 0]), pulledAll = pulled.reduce((a, b) => a + b, 0) || 1, PER_PACK = 7;
  const perPack = pulled.map((v) => v / pulledAll * PER_PACK);
  order.forEach((date) => {
    const d = days[date], end = Math.min(Date.parse(date + 'T00:00:00Z') + 86400000, t1 * 1000);
    d.price = [0, 1, 2, 3].map((r) => { const v = rarityPrice(end, r); return v == null ? null : round2(v); });
    d.cap = d.price.every((v) => v != null) ? Math.round(d.supply.reduce((a, c, r) => a + c * d.price[r], 0)) : null;
  });

  // creators: cards in existence, burned and holders per rarity, a price per card, and a market cap
  const nowMs = t1 * 1000, floors = (market && market.floors) || [];
  const cr = {};
  board.forEach((t) => { if (t.talentId) cr[t.talentId] = { id: t.talentId, name: t.talentName, rank: t.rank || null, stars: t.starScore || null, supply: [0, 0, 0, 0], burned: [0, 0, 0, 0], holders: 0, price: [null, null, null, null], src: ['', '', '', ''], floor: [null, null, null, null], listed: [0, 0, 0, 0], last: [null, null, null, null], cap: 0 }; });
  Object.keys(tokSupply).forEach((k) => { const c = cardOf[k]; if (c && cr[c.id]) { cr[c.id].supply[c.r] += tokSupply[k]; cr[c.id].burned[c.r] += tokBurned[k] || 0; } });
  Object.keys(own).forEach((a) => { const seenC = {}; Object.keys(own[a]).forEach((k) => { const c = cardOf[k]; if (c && own[a][k] > 0 && !seenC[c.id] && cr[c.id]) { seenC[c.id] = 1; cr[c.id].holders++; } }); });
  floors.forEach((f) => { const c = cr[f.id], r = RAR.indexOf(f.rarity); if (!c || r < 0) return; if (c.floor[r] == null || f.price < c.floor[r]) c.floor[r] = f.price; c.listed[r] += f.listed || 0; });
  real.slice().sort((a, b) => a.t - b.t).forEach((x) => { const c = cr[x.id]; if (c) c.last[x.r] = x.p; });
  const nowRarity = [0, 1, 2, 3].map((r) => rarityPrice(nowMs + 1, r));
  Object.keys(cr).forEach((id) => {
    const c = cr[id];
    for (let r = 0; r < 4; r++) {
      const wk = real.filter((x) => x.id === id && x.r === r && x.t >= nowMs - 14 * 86400000).map((x) => x.p);
      if (wk.length) { c.price[r] = round2(median(wk)); c.src[r] = 'sales'; }
      else if (nowRarity[r] != null) { c.price[r] = round2(nowRarity[r]); c.src[r] = 'rarity'; }
      c.cap += (c.supply[r] || 0) * (c.price[r] || 0);
    }
    c.cap = Math.round(c.cap);
  });
  const creators = Object.keys(cr).map((k) => cr[k]).filter((c) => c.supply.some((v) => v > 0) || c.burned.some((v) => v > 0)).sort((a, b) => b.cap - a.cap);
  const capNow = creators.reduce((a, c) => a + c.cap, 0);

  // Pack value (Insights). Prices for three windows, 14, 7 and 3 days back: a card's median sale (from $1) in the window,
  // else its rarity's median in the window (widened to 7 and 14 days, then all sales, when it has under 3 sales), after
  // the 3% fee. Sent as a table of the card kinds the packs hold, and every pack open (newest first) as
  // [packs in it, then the table index of each of its cards]. A buy of several packs is one open whose cards can't be
  // told apart. Without Marketplace sales (Motion's feed down) there are no prices: nothing is sent rather than $0s.
  const PRICE_DAYS = [14, 7, 3], PACK_WINDOWS = [100, 250, 500, 0], BAD = 75, GOOD = 125, TRADE_IN = 12, DAY = 86400000;
  const priced = real.length > 0 && nowRarity.every((v) => v != null);
  const salesOf = {}; // creator id + rarity -> its sales
  real.forEach((x) => { (salesOf[x.id + '|' + x.r] = salesOf[x.id + '|' + x.r] || []).push(x); });
  const rarityAt = (end, r, D) => {
    for (const span of [D, 7, 14].filter((v, i, arr) => v >= D && arr.indexOf(v) === i)) {
      const a = real.filter((x) => x.r === r && x.t < end && x.t >= end - span * DAY).map((x) => x.p);
      if (a.length >= 3) return median(a);
    }
    const all = real.filter((x) => x.r === r && x.t < end).map((x) => x.p);
    return all.length ? median(all) : null;
  };
  const pricer = (end, D) => { // (id, r) -> [price after the fee or null, 1 when from the card's own sales]
    const rar = [0, 1, 2, 3].map((r) => rarityAt(end, r, D)), memo = {};
    return (id, r) => {
      const k = id + '|' + r;
      if (!(k in memo)) {
        const own = (salesOf[k] || []).filter((x) => x.t < end && x.t >= end - D * DAY).map((x) => x.p);
        const v = own.length ? median(own) : rar[r];
        memo[k] = [v == null ? null : round2(v * (1 - FEE)), own.length ? 1 : 0];
      }
      return memo[k];
    };
  };
  let packPrices = null, packCards = null;
  if (priced) {
    const keys = [], at = {};
    (packs.all || []).forEach((o) => o.cards.forEach((c) => { const k = c.id + '|' + (c.rarity - 1); if (!(k in at)) { at[k] = keys.length; keys.push(k); } }));
    packPrices = { days: PRICE_DAYS, p: {}, own: {} };
    PRICE_DAYS.forEach((D) => {
      const pr = pricer(t1 * 1000 + 1, D), got = keys.map((k) => { const i = k.lastIndexOf('|'); return pr(k.slice(0, i), +k.slice(i + 1)); });
      packPrices.p[D] = got.map((g) => g[0]); packPrices.own[D] = got.map((g) => g[1]);
    });
    packCards = (packs.all || []).map((o) => {
      const row = [o.packs || 1];
      o.cards.forEach((c) => { const i = at[c.id + '|' + (c.rarity - 1)]; for (let k = 0; k < c.n; k++) row.push(i); });
      return row;
    });
  }

  // The same, day by day: the latest 100, 250 and 500 packs opened by the end of each day (and all of them), at that day's
  // prices, selling every card or trading the cheap ones in (a card under 1/12 of the average pack counts at that 1/12).
  // w[days][pack window] = [average, average with trade-ins, % bad, % average, % good, the same three with trade-ins, packs].
  const opens = (packs.all || []).map((o) => ({ t: Date.parse(o.at), q: o.packs || 1, cards: o.cards })); // newest first
  const pct1 = (k, all) => (all ? Math.round(k / all * 1000) / 10 : 0);
  const packDays = !priced ? null : order.map((date) => {
    const end = Math.min(Date.parse(date + 'T00:00:00Z') + DAY, t1 * 1000);
    const before = opens.filter((o) => o.t < end), w = {};
    PRICE_DAYS.forEach((D) => {
      const pr = pricer(end, D);
      w[D] = PACK_WINDOWS.map((N) => {
        const list = [];
        for (let i = 0; i < before.length && (!N || list.length < N); i++) {
          const o = before[i], cards = [];
          let gap = false;
          o.cards.forEach((c) => { const v = pr(c.id, c.rarity - 1)[0]; if (v == null) gap = true; for (let k = 0; k < c.n; k++) cards.push(v); });
          if (gap) return null; // a rarity with no sales yet
          for (let k = 0; k < o.q && (!N || list.length < N); k++) list.push({ q: o.q, cards });
        }
        if (!list.length) return null;
        const at = (f) => list.map((pk) => pk.cards.reduce((a, c) => a + Math.max(c, f), 0) / pk.q);
        const sell = at(0), floor = sell.reduce((a, b) => a + b, 0) / sell.length / TRADE_IN, trade = at(floor);
        const split = (v) => { const bad = v.filter((x) => x < BAD).length, good = v.filter((x) => x > GOOD).length; return [pct1(bad, v.length), pct1(v.length - bad - good, v.length), pct1(good, v.length)]; };
        const avg = (v) => round2(v.reduce((a, b) => a + b, 0) / v.length);
        return [avg(sell), avg(trade)].concat(split(sell), split(trade), [list.length]);
      });
    });
    return { date, w };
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
    ev: { perPack: perPack.map((v) => Math.round(v * 1000) / 1000), price: nowRarity.map((v) => (v == null ? null : round2(v))), packPrice: 100, tradeIn: 12, fee: FEE },
    // packFormat: raise it whenever packPrices / packCards / packDays change shape, so a page loaded before a release
    // (which keeps refreshing these) asks to be reloaded instead of misreading them
    creators, capNow, packFormat: PACK_FORMAT, packPrices, packCards, packDays, priced,
    partial: !market || !!(market.partial && market.partial.sales)
  };
}

// One wallet's Marketplace trades, read from the chain only. A Marketplace sale is one transaction where the exchange
// contract moves the card from the seller to the buyer and the buyer pays in the stablecoin: to the seller, and 3% to
// the fee wallet. (All card moves between wallets go through the exchange or the PackMinter.) A buy of cards from
// several sellers in one transaction splits the price by what each seller got.
const EXCHANGE = '0xcfde5dba228968a84c853552f1db5a228442b542';
const STABLE = '0xd48e565561416de59da1050ed70b8d75e8ef28f9'; // 6 decimals, a dollar each
const ERC20_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
async function trades(wallet) {
  const w = wallet.toLowerCase(), topic = '0x' + '0'.repeat(24) + w.slice(2);
  const latest = parseInt(await rpc('eth_blockNumber', []), 16) - 5;
  const ranges = [];
  for (let f = LAUNCH_BLOCK; f <= latest; f += MAX_RANGE) ranges.push([f, Math.min(latest, f + MAX_RANGE - 1)]);
  const q = (r, pos) => { const t = [[SINGLE, BATCH], null, null, null]; t[pos] = topic; return rpc('eth_getLogs', [{ address: CARDS, topics: t, fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]); };
  const [outs, ins, headBlk, launchBlk, board] = await Promise.all([
    Promise.all(ranges.map((r) => q(r, 2))), Promise.all(ranges.map((r) => q(r, 3))),
    rpc('eth_getBlockByNumber', ['0x' + latest.toString(16), false]), rpc('eth_getBlockByNumber', ['0x' + LAUNCH_BLOCK.toString(16), false]),
    talents()
  ]);
  const t1 = parseInt(headBlk.timestamp, 16), t0 = parseInt(launchBlk.timestamp, 16), rate = (t1 - t0) / (latest - LAUNCH_BLOCK);
  const cardOf = {};
  board.forEach((t) => { if (!t.talentId) return; const h = talentHash(t.talentId); for (let r = 1; r <= 4; r++) for (let v = 1; v <= 2; v++) cardOf[tokenIdFor(h, r, v).slice(2).toLowerCase()] = { id: t.talentId, name: t.talentName, r: r - 1 }; });
  const txs = {};
  [].concat.apply([], outs.concat(ins)).forEach((l) => { if (!l.removed && addrOf(l.topics[1]) === EXCHANGE) txs[l.transactionHash] = parseInt(l.blockNumber, 16); });
  const hashes = Object.keys(txs), receipts = [];
  for (let i = 0; i < hashes.length; i += 25) receipts.push.apply(receipts, await Promise.all(hashes.slice(i, i + 25).map((h) => rpc('eth_getTransactionReceipt', [h]))));
  const out = [];
  receipts.forEach((rc) => {
    if (!rc || rc.status === '0x0') return;
    const pays = [], moves = [];
    rc.logs.forEach((l) => {
      const a = l.address.toLowerCase();
      if (a === STABLE && l.topics[0] === ERC20_TRANSFER) pays.push({ from: addrOf(l.topics[1]), to: addrOf(l.topics[2]), usd: parseInt(l.data, 16) / 1e6 });
      else if (a === CARDS.toLowerCase() && (l.topics[0] === SINGLE || l.topics[0] === BATCH) && addrOf(l.topics[1]) === EXCHANGE) {
        const wd = words(l.data), ids = l.topics[0] === SINGLE ? [wd.at(0)] : list(wd, 0), amts = l.topics[0] === SINGLE ? [wd.num(1)] : list(wd, 1).map((x) => parseInt(x, 16));
        moves.push({ from: addrOf(l.topics[2]), to: addrOf(l.topics[3]), ids, amts });
      }
    });
    const t = new Date((t0 + (parseInt(rc.blockNumber, 16) - LAUNCH_BLOCK) * rate) * 1000).toISOString();
    moves.forEach((m) => {
      if (m.from !== w && m.to !== w) return;
      const paid = pays.filter((x) => x.from === m.to), total = paid.reduce((a, x) => a + x.usd, 0);
      const sellers = {}; moves.filter((x) => x.to === m.to).forEach((x) => { sellers[x.from] = 1; });
      const toSellers = paid.filter((x) => sellers[x.to]).reduce((a, x) => a + x.usd, 0), toThis = paid.filter((x) => x.to === m.from).reduce((a, x) => a + x.usd, 0);
      const gross = toSellers ? total * toThis / toSellers : total / moves.filter((x) => x.to === m.to).length;
      const cards = m.amts.reduce((a, b) => a + b, 0) || 1;
      m.ids.forEach((id, i) => {
        const c = cardOf[id.toLowerCase()] || null, share = (m.amts[i] || 0) / cards;
        out.push({ t, side: m.to === w ? 'buy' : 'sell', id: c ? c.id : null, name: c ? c.name : 'Unknown card', rarity: c ? RAR[c.r] : null, qty: m.amts[i] || 0, price: round2(gross * share), got: round2(toThis * share) });
      });
    });
  });
  out.sort((a, b) => (a.t < b.t ? 1 : -1));
  const sum = (side, k) => round2(out.filter((x) => x.side === side).reduce((a, x) => a + x[k], 0));
  return {
    list: out,
    buys: out.filter((x) => x.side === 'buy').length, bought: sum('buy', 'price'),
    sells: out.filter((x) => x.side === 'sell').length, sold: sum('sell', 'price'), fees: round2(sum('sell', 'price') - sum('sell', 'got'))
  };
}

module.exports = { build, trades };
