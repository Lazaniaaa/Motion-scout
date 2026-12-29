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

const { tokenIdFor, talentHash, talents, CARD_VERSIONS } = require('./locks.js').shared;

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
const PACK_FORMAT = 3; // see packFormat below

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
    packsBuild(latest), // the same block as the cards
    salesBuild({ wallets: true }).catch(() => null)
  ]);
  const t1 = parseInt(headBlk.timestamp, 16), t0 = parseInt(launchBlk.timestamp, 16), rate = (t1 - t0) / (latest - LAUNCH_BLOCK);
  const dayOf = (b) => new Date((t0 + (b - LAUNCH_BLOCK) * rate) * 1000).toISOString().slice(0, 10);
  const firstDay = new Date(t0 * 1000).toISOString().slice(0, 10), lastDay = new Date(t1 * 1000).toISOString().slice(0, 10);

  const rarityOf = {}, cardOf = {}; // token id (64 hex) -> 0..3 / { id, r }
  board.forEach((t) => { if (!t.talentId) return; const h = talentHash(t.talentId); for (let r = 1; r <= 4; r++) for (const v of CARD_VERSIONS) { const k = tokenIdFor(h, r, v).slice(2).toLowerCase(); rarityOf[k] = r - 1; cardOf[k] = { id: t.talentId, r: r - 1 }; } });
  const tokSupply = {}, tokBurned = {}, own = {}; // per token: in existence, burned; own: address -> token -> count

  const logs = [].concat.apply([], parts).filter((l) => !l.removed)
    .sort((a, b) => parseInt(a.blockNumber, 16) - parseInt(b.blockNumber, 16) || parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));

  // every UTC day from launch to today
  const days = {}, order = [];
  for (let t = Date.parse(firstDay + 'T00:00:00Z'); t <= Date.parse(lastDay + 'T00:00:00Z'); t += 86400000) {
    const date = new Date(t).toISOString().slice(0, 10);
    order.push(date);
    days[date] = { date, minted: [0, 0, 0, 0], burned: [0, 0, 0, 0], supply: [0, 0, 0, 0], holders: 0, newHolders: 0, active: 0, packs: 0, bought: 0, free: 0, exchange: 0, packUsd: 0, sales: 0, soldCards: 0, volume: 0, fees: 0, revenue: 0, payers: 0, payerUsd: 0, median: [null, null, null, null] };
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
  let cur = null, active = {}, early = null; // early: cards that existed before the launch (Motion's tests)
  const close = (date) => { // end of a day: keep the running totals
    const d = days[date];
    if (!d) return;
    d.supply = supply.slice(); d.holders = holders; d.active = Object.keys(active).length;
  };
  logs.forEach((l) => {
    const block = parseInt(l.blockNumber, 16), date = block < LAUNCH_BLOCK ? firstDay : l.blockTimestamp ? new Date(parseInt(l.blockTimestamp, 16) * 1000).toISOString().slice(0, 10) : dayOf(block);
    if (date !== cur) {
      if (cur) { close(cur); active = {}; for (let i = order.indexOf(cur) + 1; i < order.indexOf(date); i++) close(order[i]); }
      cur = date; active = {};
    }
    const from = addrOf(l.topics[2]), to = addrOf(l.topics[3]), w = words(l.data);
    const ids = l.topics[0] === SINGLE ? [w.at(0)] : list(w, 0);
    const amts = l.topics[0] === SINGLE ? [w.num(1)] : list(w, 1).map((x) => parseInt(x, 16));
    const d = days[date];
    if (early == null && block >= LAUNCH_BLOCK) early = supply.slice();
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
    [from, to].forEach((a) => { if (!system(a)) { if (block >= LAUNCH_BLOCK) active[a] = 1; if (!seen[a] && bal[a] > 0) { seen[a] = date; if (d && block >= LAUNCH_BLOCK) d.newHolders++; } } });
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
  const buys = {}, byDay = {}, payDay = {};
  const sales = ((market && market.sales) || []).filter((s) => Date.parse(s.t) <= t1 * 1000); // nothing newer than the block the cards are read at
  const exact = { volume: 0, fees: 0, packUsd: (packs.days || []).reduce((a, p) => a + (days[p.date] ? p.usd : 0), 0) }; // totals add up unrounded days
  sales.forEach((s) => {
    const date = s.t.slice(0, 10), d = days[date];
    if (!d || !(s.price > 0)) return;
    const usd = s.price * (s.qty || 1), fee = s.fee != null ? s.fee : usd * FEE;
    d.sales += 1; d.soldCards += s.qty || 1; d.volume += usd; d.fees += fee;
    if (s.buyer && s.buyer !== OFFICIAL) d.payerUsd += usd;
    const r = RAR.indexOf(s.rarity);
    if (r >= 0 && s.price >= 1) ((byDay[date] = byDay[date] || [[], [], [], []])[r]).push(s.price); // under $1 is a transfer between own accounts
    if (s.buyer) { buys[s.buyer] = (buys[s.buyer] || 0) + usd; (payDay[date] = payDay[date] || {})[s.buyer] = 1; }
  });
  // paying players a day: wallets that paid for a pack or bought on the Marketplace (the Official seller left out)
  Object.keys(packs.payersByDay || {}).forEach((date) => { Object.keys(packs.payersByDay[date]).forEach((a) => { (payDay[date] = payDay[date] || {})[a] = 1; }); });
  order.forEach((date) => { days[date].payers = Object.keys(payDay[date] || {}).filter((a) => a !== OFFICIAL).length; });
  // payerUsd: what those paying wallets spent that day (packs + Marketplace buys), so spend per paying wallet divides like by like
  Object.keys(packs.paidByDay || {}).forEach((date) => { if (days[date]) Object.keys(packs.paidByDay[date]).forEach((a) => { if (a !== OFFICIAL) days[date].payerUsd += packs.paidByDay[date][a]; }); });
  // different paying wallets over the last 7 and 14 days (today so far included) and since launch
  const payersOver = (n) => { const set = {}; order.slice(n ? -n : 0).forEach((date) => Object.keys(payDay[date] || {}).forEach((a) => { if (a !== OFFICIAL) set[a] = 1; })); return Object.keys(set).length; };
  const payersSpan = { 7: payersOver(7), 14: payersOver(14), 0: payersOver(0) };
  order.forEach((date) => {
    const d = days[date];
    exact.volume += d.volume; exact.fees += d.fees;
    d.volume = round2(d.volume); d.fees = round2(d.fees); d.revenue = round2(d.packUsd + d.fees);
    if (byDay[date]) d.median = byDay[date].map((a) => (a.length ? round2(median(a)) : null));
  });

  // Prices. A rarity's price on a day: the median sale (from $1) over the 3 days to it, widened to 7 days and then to all
  // sales when there are fewer than 3. A card's price now: its median sale over the last 14 days; else, from rare up, its own
  // last sale (prices inside a rarity differ too much for the rarity's: on sales up to 19 Dec 2026 a rare's last sale missed the next
  // by 1.2 times, the rarity's median by 2.2; for commons the median is closer); else its rarity's price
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
    const d = days[date], end = Math.min(Date.parse(date + 'T00:00:00Z') + 86400000, t1 * 1000 + 1);
    d.price = [0, 1, 2, 3].map((r) => { const v = rarityPrice(end, r); return v == null ? null : round2(v); });
    d.cap = d.price.every((v) => v != null) ? Math.round(d.supply.reduce((a, c, r) => a + c * d.price[r], 0)) : null;
  });

  // creators: cards in existence, burned and holders per rarity, a price per card, and a market cap
  const nowMs = t1 * 1000, floors = (market && market.floors) || [];
  const cr = {};
  board.forEach((t) => { if (t.talentId) cr[t.talentId] = { id: t.talentId, name: t.talentName, rank: Number(t.rank) > 0 ? Math.round(Number(t.rank)) : null, stars: Number(t.starScore) >= 1 && Number(t.starScore) <= 8 ? Math.round(Number(t.starScore)) : null, supply: [0, 0, 0, 0], burned: [0, 0, 0, 0], holders: 0, price: [null, null, null, null], src: ['', '', '', ''], own: [0, 0, 0, 0], floor: [null, null, null, null], listed: [0, 0, 0, 0], last: [null, null, null, null], cap: 0 }; });
  Object.keys(tokSupply).forEach((k) => { const c = cardOf[k]; if (c && cr[c.id]) { cr[c.id].supply[c.r] += tokSupply[k]; cr[c.id].burned[c.r] += tokBurned[k] || 0; } });
  Object.keys(own).forEach((a) => { const seenC = {}; Object.keys(own[a]).forEach((k) => { const c = cardOf[k]; if (c && own[a][k] > 0 && !seenC[c.id] && cr[c.id]) { seenC[c.id] = 1; cr[c.id].holders++; } }); });
  floors.forEach((f) => { const c = cr[f.id], r = RAR.indexOf(f.rarity); if (!c || r < 0) return; if (c.floor[r] == null || f.price < c.floor[r]) c.floor[r] = f.price; c.listed[r] += f.listed || 0; });
  real.slice().sort((a, b) => a.t - b.t).forEach((x) => { const c = cr[x.id]; if (c) c.last[x.r] = x.p; });
  const REAL_FROM = [4, 8, 30, 100]; // as js/sales.js: below these a sale is mostly a move between a player's own wallets
  const nowRarity = [0, 1, 2, 3].map((r) => rarityPrice(nowMs + 1, r));
  let capExact = 0;
  Object.keys(cr).forEach((id) => {
    const c = cr[id];
    for (let r = 0; r < 4; r++) {
      const wk = real.filter((x) => x.id === id && x.r === r && x.t <= nowMs && x.t >= nowMs - 14 * 86400000).map((x) => x.p);
      const old = wk.length || !r ? null : real.filter((x) => x.id === id && x.r === r && x.t <= nowMs && x.p >= REAL_FROM[r]).sort((a, b) => b.t - a.t)[0];
      c.own[r] = wk.length; // how many sales the price stands on
      if (wk.length) { c.price[r] = round2(median(wk)); c.src[r] = 'sales'; }
      else if (old) { c.price[r] = round2(old.p); c.src[r] = 'last'; }
      else if (nowRarity[r] != null) { c.price[r] = round2(nowRarity[r]); c.src[r] = 'rarity'; }
      c.cap += (c.supply[r] || 0) * (c.price[r] || 0);
    }
    capExact += c.cap; c.cap = Math.round(c.cap);
  });
  const creators = Object.keys(cr).map((k) => cr[k]).filter((c) => c.supply.some((v) => v > 0) || c.burned.some((v) => v > 0)).sort((a, b) => b.cap - a.cap);
  const capNow = Math.round(capExact);

  // Pack value (Insights): what past packs' cards would resell for, after the 3% fee, at prices from three windows (14, 7
  // and 3 days back). A card's price blends its own median sale in the window with its rarity's median in the window:
  // with n own sales the card's median weighs n / (n + K), so one odd sale can't set a card's price on its own. The
  // rarity's median needs 3 sales; with fewer it widens to 7 and 14 days, then all sales (and is flagged low confidence).
  // Sent as a table of the card kinds the packs hold (prices, own sale counts) and every complete pack open, newest first,
  // as [packs in it, then the table index of each of its cards]. An open whose cards aren't 7 per pack, or include a card
  // we can't place, is left out and counted. A buy of several packs is one open whose cards can't be told apart, so the
  // spread (median, bad/average/good, percentiles) uses single-pack opens only. Without Marketplace sales nothing is sent.
  const PRICE_DAYS = [14, 7, 3], PACK_WINDOWS = [100, 250, 500, 0], BAD = 75, GOOD = 125, TRADE_IN = 12, DAY = 86400000, K = 3, CARDS_PER_PACK = 7;
  const priced = real.length > 0 && nowRarity.every((v) => v != null);
  const salesOf = {}; // creator id + rarity -> its sales
  real.forEach((x) => { (salesOf[x.id + '|' + x.r] = salesOf[x.id + '|' + x.r] || []).push(x); });
  const rarityAt = (end, r, D) => { // [median, sales used, days looked back (0: all)]
    for (const span of [D, 7, 14].filter((v, i, arr) => v >= D && arr.indexOf(v) === i)) {
      const a = real.filter((x) => x.r === r && x.t < end && x.t >= end - span * DAY).map((x) => x.p);
      if (a.length >= 3) return [median(a), a.length, span];
    }
    const all = real.filter((x) => x.r === r && x.t < end).map((x) => x.p);
    return all.length ? [median(all), all.length, 0] : [null, 0, 0];
  };
  const pricer = (end, D) => { // (id, r) -> [price after the fee or null, own sales in the window]
    const rar = [0, 1, 2, 3].map((r) => rarityAt(end, r, D)), memo = {};
    const fn = (id, r) => {
      const k = id + '|' + r;
      if (!(k in memo)) {
        const own = (salesOf[k] || []).filter((x) => x.t < end && x.t >= end - D * DAY).map((x) => x.p), base = rar[r][0];
        const v = !own.length ? base : base == null ? median(own) : (own.length * median(own) + K * base) / (own.length + K);
        memo[k] = [v == null ? null : round2(v * (1 - FEE)), own.length];
      }
      return memo[k];
    };
    fn.rar = rar;
    return fn;
  };
  const complete = (o) => o.cards.reduce((a, c) => a + c.n, 0) === CARDS_PER_PACK * (o.packs || 1) && !o.unknown;
  const allOpens = packs.all || [], goodOpens = allOpens.filter(complete);
  let packPrices = null, packCards = null;
  if (priced) {
    const keys = [], at = {};
    goodOpens.forEach((o) => o.cards.forEach((c) => { const k = c.id + '|' + (c.rarity - 1); if (!(k in at)) { at[k] = keys.length; keys.push(k); } }));
    packPrices = { days: PRICE_DAYS, k: K, p: {}, n: {}, rar: {} };
    PRICE_DAYS.forEach((D) => {
      const pr = pricer(t1 * 1000 + 1, D), got = keys.map((k) => { const i = k.lastIndexOf('|'); return pr(k.slice(0, i), +k.slice(i + 1)); });
      packPrices.p[D] = got.map((g) => g[0]); packPrices.n[D] = got.map((g) => g[1]);
      packPrices.rar[D] = pr.rar.map((x) => [x[0] == null ? null : round2(x[0] * (1 - FEE)), x[1], x[2]]); // [price after the fee, sales, days (0: all)]
    });
    packCards = goodOpens.map((o) => {
      const row = [o.packs || 1];
      o.cards.forEach((c) => { const i = at[c.id + '|' + (c.rarity - 1)]; for (let k = 0; k < c.n; k++) row.push(i); });
      return row;
    });
  }

  // The same, day by day: the latest 100, 250 and 500 packs opened by the end of each day (and all of them), at that day's
  // prices. w[days][pack window] = [average selling every card, average trading cheap cards in (a card under 1/12 of the
  // average pack counts at that 1/12), median single pack, % bad, % average, % good (single packs, selling), packs, single packs].
  const opens = goodOpens.map((o) => ({ t: Date.parse(o.at), q: o.packs || 1, cards: o.cards })); // newest first
  const pct1 = (k, all) => (all ? Math.round(k / all * 1000) / 10 : 0);
  const packDays = !priced ? null : order.map((date) => {
    const end = Math.min(Date.parse(date + 'T00:00:00Z') + DAY, t1 * 1000 + 1); // + 1: the same cut as the table above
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
        const at = (f, l) => l.map((pk) => pk.cards.reduce((a, c) => a + Math.max(c, f), 0) / pk.q);
        const sell = at(0, list), floor = sell.reduce((a, b) => a + b, 0) / sell.length / TRADE_IN, trade = at(floor, list);
        const single = at(0, list.filter((pk) => pk.q === 1));
        const bad = single.filter((x) => x < BAD).length, good = single.filter((x) => x > GOOD).length;
        const avg = (v) => round2(v.reduce((a, b) => a + b, 0) / v.length);
        return [avg(sell), avg(trade), single.length ? round2(median(single)) : null, pct1(bad, single.length), pct1(single.length - bad - good, single.length), pct1(good, single.length), list.length, single.length];
      });
    });
    return { date, w };
  });
  const packSkipped = allOpens.length - goodOpens.length;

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
    asOf: new Date(t1 * 1000).toISOString(), priceRule: PRICE_RULE, block: latest, since: new Date(t0 * 1000).toISOString(),
    days: list2,
    total: {
      supply: supply.slice(), supplyAll: supply.reduce((a, b) => a + b, 0),
      minted: [0, 1, 2, 3].map((r) => sum((d) => d.minted[r])), burned: [0, 1, 2, 3].map((r) => sum((d) => d.burned[r])),
      holders, heldTotal, perHolder: holders ? Math.round(supply.reduce((x, y) => x + y, 0) / holders * 10) / 10 : 0, // cards in existence / holders, like the chart
      packs: sum((d) => d.packs), exchange: sum((d) => d.exchange), packUsd: round2(exact.packUsd),
      sales: sum((d) => d.sales), volume: round2(exact.volume), fees: round2(exact.fees), revenue: round2(exact.packUsd + exact.fees),
      early: early ? early.reduce((a, b) => a + b, 0) : 0, // early + minted - burned = in existence
      payers: payers.length, packPayers, avgSpend: payers.length ? round2(payers.reduce((a, b) => a + b, 0) / payers.length) : 0, medianSpend: round2(median(payers) || 0),
      unknownCards: unknown
    },
    top, topWallets, payersSpan,
    market: { ok: !!market, partial: !!(market && market.partial && market.partial.sales), asOf: (market && market.asOf) || null }, // the Marketplace feed behind volume, fees and prices

    holding: held.map((h) => h.n), // every holder's card count, biggest first (no addresses): the page's rank-range picker
    ev: { perPack: perPack.map((v) => Math.round(v * 1000) / 1000), price: nowRarity.map((v) => (v == null ? null : round2(v))), packPrice: 100, tradeIn: 12, fee: FEE },
    // packFormat: raise it whenever packPrices / packCards / packDays change shape, so a page loaded before a release
    // (which keeps refreshing these) asks to be reloaded instead of misreading them
    creators, capNow, packFormat: PACK_FORMAT, packPrices, packCards, packDays, packSkipped, priced,
    partial: !market || !!(market.partial && market.partial.sales)
  };
}

// One wallet's Marketplace trades, read from the chain only. A Marketplace sale is one transaction where the exchange
// contract moves the card from the seller to the buyer and the buyer pays in the stablecoin: to the seller, and 3% to
// the fee wallet. (All card moves between wallets go through the exchange or the PackMinter.) A buy of cards from
// several sellers in one transaction splits the price by what each seller got.
const PRICE_RULE = 2; // raise it when the way cards are priced changes: api/packs.js then won't pass on a saved copy made the old way
const EXCHANGE = '0xcfde5dba228968a84c853552f1db5a228442b542';
const STABLE = '0xd48e565561416de59da1050ed70b8d75e8ef28f9'; // 6 decimals, a dollar each
const BLEND = '0x1385b8f55a84f2bda13eed4099d29eae03d553b2'; // 18 decimals
// the wallet Motion pays tournament prizes from: one transaction about half an hour after a tournament is final
// (11 Dec 2026, 22:31 UTC: 50 winners, 12,075 USDnr and 200,000 BLEND, the whole prize table)
const PRIZE_PAYER = '0xe69e18237b6c4139997158a7b7194f7859ce64cb';
// the wallet that gets the Marketplace's 3% (every one of the 698 sales up to 19 Dec 2026 paid it)
const FEE_WALLET = '0x0b01761b56edc3181bd27edf91edcff1bb2e9423';
const ERC20_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/* One Marketplace transaction's buys and sells for wallet w. The cards move from seller to buyer (operator: the exchange)
 * and the stablecoin moves from buyer to seller and to the fee wallet in the same transaction. Moves are grouped by
 * buyer + seller first, so a payment is counted once however many transfer events carry the cards it paid for, then
 * split over those cards by count in millionths of a dollar, the stablecoin's smallest unit, so that any sum of them is exact.
 * Only the buyer's payments to this transaction's sellers and to the fee wallet count; any other stablecoin transfer by
 * the buyer in the same transaction is left out. A wallet that bought its own listing gets both rows: it lost the fee. Per-card prices inside one group are an estimate. */
function splitUnits(units, weights) {
  const all = weights.reduce((a, x) => a + x, 0) || 1, parts = weights.map((x) => Math.floor(units * x / all));
  let left = units - parts.reduce((a, x) => a + x, 0);
  for (let i = 0; left > 0 && parts.length; i = (i + 1) % parts.length, left--) parts[i]++;
  return parts;
}
function receiptTrades(rc, w, t, cardOf) {
  const pays = [], moves = [], out = [];
  rc.logs.forEach((l) => {
    const a = l.address.toLowerCase();
    if (a === STABLE && l.topics[0] === ERC20_TRANSFER) pays.push({ from: addrOf(l.topics[1]), to: addrOf(l.topics[2]), usd: parseInt(l.data, 16) / 1e6 });
    else if (a === CARDS.toLowerCase() && (l.topics[0] === SINGLE || l.topics[0] === BATCH) && addrOf(l.topics[1]) === EXCHANGE) {
      const wd = words(l.data), ids = l.topics[0] === SINGLE ? [wd.at(0)] : list(wd, 0), amts = l.topics[0] === SINGLE ? [wd.num(1)] : list(wd, 1).map((x) => parseInt(x, 16));
      moves.push({ from: addrOf(l.topics[2]), to: addrOf(l.topics[3]), ids, amts });
    }
  });
  const pairs = {};
  moves.forEach((m) => {
    if (m.from !== w && m.to !== w) return;
    const g = pairs[m.to + '|' + m.from] = pairs[m.to + '|' + m.from] || { to: m.to, from: m.from, n: {} };
    m.ids.forEach((id, i) => { g.n[id.toLowerCase()] = (g.n[id.toLowerCase()] || 0) + (m.amts[i] || 0); });
  });
  Object.keys(pairs).forEach((k) => {
    const g = pairs[k], paid = pays.filter((x) => x.from === g.to);
    const sellers = {}; moves.filter((x) => x.to === g.to).forEach((x) => { sellers[x.from] = 1; });
    const toSellers = paid.filter((x) => sellers[x.to]).reduce((a, x) => a + x.usd, 0), toThis = paid.filter((x) => x.to === g.from).reduce((a, x) => a + x.usd, 0);
    const toFee = paid.filter((x) => x.to === FEE_WALLET).reduce((a, x) => a + x.usd, 0);
    // the fee: what went to the fee wallet, if it looks like a fee (at most 5%); else the usual 3% of the price
    const fee = toSellers && toFee > 0 && toFee <= 0.05 * (toSellers + toFee) ? toFee * toThis / toSellers : toThis * FEE / (1 - FEE);
    const ids = Object.keys(g.n), counts = ids.map((id) => g.n[id]);
    const price = splitUnits(Math.round((toThis + fee) * 1e6), counts), got = splitUnits(Math.round(toThis * 1e6), counts);
    ids.forEach((id, i) => {
      const c = cardOf[id] || null;
      (g.to === g.from ? ['buy', 'sell'] : [g.to === w ? 'buy' : 'sell']).forEach((side) => out.push({ t, side, id: c ? c.id : null, name: c ? c.name : 'Unknown card', rarity: c ? RAR[c.r] : null, qty: g.n[id], price: price[i] / 1e6, got: got[i] / 1e6 }));
    });
  });
  return out;
}

// Cards that came or went without a sale or a pack: burned in a trade-in (12 for a pack), or sent.
// With these, packs and trades a wallet's cards at any moment are known exactly. [{ t, kind, cards: [[id, rarity 1-4, ±n]] }]
function moveList(logs, w, timeOf, cardOf) {
  const out = [];
  logs.forEach((l) => {
    if (l.removed || addrOf(l.topics[1]) === EXCHANGE) return;
    const from = addrOf(l.topics[2]), to = addrOf(l.topics[3]), minter = PACK_MINTER.toLowerCase();
    if (from === to || (to === w && addrOf(l.topics[1]) === minter) || (to === w && from === minter)) return; // a pack being opened (some are minted straight to the wallet): api/packs.js has it
    const wd = words(l.data), one = l.topics[0] === SINGLE, ids = one ? [wd.at(0)] : list(wd, 0), amts = one ? [wd.num(1)] : list(wd, 1).map((x) => parseInt(x, 16)), sign = to === w ? 1 : -1;
    const cards = ids.map((id, i) => { const c = cardOf[id.toLowerCase()]; return c && amts[i] ? [c.id, c.r + 1, sign * amts[i]] : null; }).filter(Boolean);
    if (cards.length) out.push({ t: timeOf(l), kind: to === minter ? 'burn' : sign > 0 ? 'in' : 'out', cards });
  });
  return out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}

// tournament prizes paid to a wallet, one row a payout: dollars and BLEND (two transfers in the same transaction)
function prizeList(logs, timeOf) {
  const by = {};
  logs.filter((l) => !l.removed).forEach((l) => {
    const p = by[l.transactionHash] = by[l.transactionHash] || { t: timeOf(l), usd: 0, blend: 0 };
    if (l.address.toLowerCase() === STABLE) p.usd += Number(BigInt(l.data)) / 1e6; else p.blend += Number(BigInt(l.data)) / 1e18;
  });
  return Object.keys(by).map((k) => ({ t: by[k].t, usd: round2(by[k].usd), blend: round2(by[k].blend) })).sort((a, b) => (a.t < b.t ? 1 : -1));
}

async function trades(wallet, at) { // at: read up to this block (else to the newest)
  const w = wallet.toLowerCase(), topic = '0x' + '0'.repeat(24) + w.slice(2);
  const latest = at || parseInt(await rpc('eth_blockNumber', []), 16) - 5;
  const ranges = [];
  for (let f = LAUNCH_BLOCK; f <= latest; f += MAX_RANGE) ranges.push([f, Math.min(latest, f + MAX_RANGE - 1)]);
  const q = (r, pos) => { const t = [[SINGLE, BATCH], null, null, null]; t[pos] = topic; return rpc('eth_getLogs', [{ address: CARDS, topics: t, fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]); };
  const won = (r) => rpc('eth_getLogs', [{ address: [STABLE, BLEND], topics: [ERC20_TRANSFER, '0x' + '0'.repeat(24) + PRIZE_PAYER.slice(2), topic], fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]);
  const [outs, ins, prizeLogs, headBlk, launchBlk, board] = await Promise.all([
    Promise.all(ranges.map((r) => q(r, 2))), Promise.all(ranges.map((r) => q(r, 3))), Promise.all(ranges.map(won)),
    rpc('eth_getBlockByNumber', ['0x' + latest.toString(16), false]), rpc('eth_getBlockByNumber', ['0x' + LAUNCH_BLOCK.toString(16), false]),
    talents()
  ]);
  const t1 = parseInt(headBlk.timestamp, 16), t0 = parseInt(launchBlk.timestamp, 16), rate = (t1 - t0) / (latest - LAUNCH_BLOCK);
  // the block's own time, which the Marketplace's feed has too; worked out from the block number if the RPC leaves it out
  const timeOf = (l) => new Date((parseInt(l.blockTimestamp, 16) || t0 + (parseInt(l.blockNumber, 16) - LAUNCH_BLOCK) * rate) * 1000).toISOString();
  const cardOf = {};
  board.forEach((t) => { if (!t.talentId) return; const h = talentHash(t.talentId); for (let r = 1; r <= 4; r++) for (const v of CARD_VERSIONS) cardOf[tokenIdFor(h, r, v).slice(2).toLowerCase()] = { id: t.talentId, name: t.talentName, r: r - 1 }; });
  const txs = {}, cardLogs = [].concat.apply([], outs.concat(ins));
  cardLogs.forEach((l) => { if (!l.removed && addrOf(l.topics[1]) === EXCHANGE) txs[l.transactionHash] = timeOf(l); });
  const hashes = Object.keys(txs), receipts = [];
  const receipt = (h) => rpc('eth_getTransactionReceipt', [h]).catch(() => null).then((rc) => rc || rpc('eth_getTransactionReceipt', [h]).catch(() => null)); // one retry
  for (let i = 0; i < hashes.length; i += 25) receipts.push.apply(receipts, await Promise.all(hashes.slice(i, i + 25).map(receipt)));
  const out = [];
  let missing = 0; // trades whose receipt didn't come back: the totals are then incomplete, and the page says so
  receipts.forEach((rc) => {
    if (!rc) { missing++; return; }
    if (rc.status === '0x0') return;
    out.push.apply(out, receiptTrades(rc, w, txs[rc.transactionHash], cardOf));
  });
  out.sort((a, b) => (a.t < b.t ? 1 : -1));
  const prizes = prizeList([].concat.apply([], prizeLogs), timeOf);
  const sum = (side, k) => round2(out.filter((x) => x.side === side).reduce((a, x) => a + x[k], 0));
  return {
    list: out, partial: missing > 0, missing, prizes, moves: moveList(cardLogs, w, timeOf, cardOf),
    soldCards: out.filter((x) => x.side === 'sell').reduce((a, x) => a + x.qty, 0), // sells: how many sales, some of several cards
    buys: out.filter((x) => x.side === 'buy').length, bought: sum('buy', 'price'),
    sells: out.filter((x) => x.side === 'sell').length, sold: sum('sell', 'price'), fees: round2(sum('sell', 'price') - sum('sell', 'got'))
  };
}

module.exports = { build, trades, PRICE_RULE, chain: { rpc, CARDS, SINGLE, BATCH, LAUNCH_BLOCK, MAX_RANGE, EXCHANGE, STABLE, BLEND, PRIZE_PAYER, ERC20_TRANSFER }, _test: { receiptTrades, splitUnits, prizeList, moveList } };
