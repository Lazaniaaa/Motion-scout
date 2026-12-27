/* Vercel function: cards locked in Motion tournament lineups (GET /api/locks).
 *
 * Everything here is public: Motion's tournament API (no login) and the Fluent blockchain.
 *   - When someone submits a lineup, the LineupRegistry contract locks those cards in their wallet
 *     and writes one LineupSubmitted event plus one LineupEntryAdded event per card (with its stars).
 *   - Locked cards can't be moved or sold. The lock ends only when the lineup is replaced by a new
 *     one (LineupSuperseded), cancelled by Motion (LineupCancelled) or released after the prizes
 *     are paid (LineupReleased). So: locked = cards in lineups that have none of those three events.
 *   - Supply is read from the Cards contract (totalSupply per card), so it follows mints and burns.
 *   - Burned since launch: Cards transfers to the zero address from LAUNCH_BLOCK on. So far these are
 *     Starter Pack exchanges (PackMinter.exchangeCardsForStarterPack: 12 cards in, burned when the new pack opens).
 *     Burns before launch were Motion's tests and aren't counted.
 *   - Holders: every Cards transfer since the contract's first event, summed into balances per wallet.
 *     Motion's own contracts (PackMinter holding cards for a pending exchange) and the zero address aren't holders.
 * The CDN keeps the answer for 2 minutes.
 */
'use strict';

const RPC = 'https://rpc.fluent.xyz';
const API = 'https://motion.game/api';
const REGISTRY = '0x9a9256355D69E0dB16771a8F34E5eA8cF52BA8E6'; // LineupRegistry (proxy)
const CARDS = '0xbA02b13aEA8930af9F49d1dAD8c3aC2615FF6778'; // Cards, ERC-1155 (proxy)
// The registry went live at block 20802060. Before 22200000 there were only Motion's test tournaments
// (19-26 Nov 2026), all released, so nothing from then is still locked (checked 30 Nov 2026).
const FROM_BLOCK = 22200000;
const MAX_RANGE = 100000; // the RPC refuses wider eth_getLogs ranges
const BEHIND = 5; // blocks, about a second each
const LAUNCH_BLOCK = 22284566; // 2026-11-30 16:00 UTC, the game's launch
const CARDS_FROM = 20802000; // the Cards contract's first event is at block 20802064
const OFFICIAL = '0x6fd2705066f76c834814ce23018fd403cc95d0c9'; // "Motion Official", sells the launch Starter Packs' cards on the Marketplace
const NOT_HOLDERS = { '0x0000000000000000000000000000000000000000': 1, '0x21737cc301f32f404e6ebcca4454ac55cbba484a': 1 }; // zero address, PackMinter
const TRANSFER = { single: '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62', batch: '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb' };
const TOPIC = {
  submitted: '0x45a0b6dabeebf675c1d564df79875f2b396a68b5db56796d2a7413f88f9d54b4',
  entry: '0xa092efd5bc44aa1ac34ab4a2e82a72ea45322e6976ee169cd86d22cb2e6f9b19',
  superseded: '0x038518b9bb7e748bcf6cce93f519891d1a5be4b7f1683f9efab6bfe8cdd13731',
  cancelled: '0x9a72a600d6135466db9aca1b149a9b5b5e7a18ff7eb7f8bbab6290629c71db7f',
  released: '0xcdf478a33feb32a0c2c4207320a5d9116ac5a54301cd39bd4f2d2fb0a5f7a417'
};
const RARITY = ['common', 'rare', 'epic', 'legendary']; // on-chain values 1..4
const BOOST = [1, 1.5, 2, 2.5]; // Score Boost per rarity (docs: Understanding cards); Lineup Score = sum of Motion Score × boost
const UA = 'Mozilla/5.0 (compatible; MotionScout/1.0; +https://motion-scout.vercel.app)';

/* ---------- keccak-256 (for card token ids), small and dependency-free ---------- */
const M64 = (1n << 64n) - 1n;
const RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n,
  0x8000000000008009n, 0x8an, 0x88n, 0x80008009n, 0x8000000an, 0x8000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n,
  0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
function rotl(v, n) { return n ? ((v << BigInt(n)) | (v >> BigInt(64 - n))) & M64 : v; }
function keccakF(s) {
  for (let r = 0; r < 24; r++) {
    const C = [];
    for (let x = 0; x < 5; x++) C[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
    for (let x = 0; x < 5; x++) { const D = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) s[x + y] ^= D; }
    const B = new Array(25);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) s[x + 5 * y] = B[x + 5 * y] ^ ((~B[(x + 1) % 5 + 5 * y] & M64) & B[(x + 2) % 5 + 5 * y]);
    s[0] ^= RC[r];
  }
}
function keccak256(hex) { // hex string in, 0x-hex out
  const bytes = Buffer.from(hex.replace(/^0x/, ''), 'hex'), rate = 136;
  const p = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  p.set(bytes); p[bytes.length] = 0x01; p[p.length - 1] |= 0x80;
  const s = new Array(25).fill(0n);
  for (let o = 0; o < p.length; o += rate) {
    for (let i = 0; i < rate / 8; i++) { let v = 0n; for (let k = 7; k >= 0; k--) v = (v << 8n) | BigInt(p[o + i * 8 + k]); s[i] ^= v; }
    keccakF(s);
  }
  let out = '';
  for (let i = 0; i < 4; i++) { let v = s[i]; for (let k = 0; k < 8; k++) { out += Number(v & 0xffn).toString(16).padStart(2, '0'); v >>= 8n; } }
  return '0x' + out;
}

/* ---------- ids ---------- */
const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
// a talent's id (a UUID) is stored on-chain as its 16 bytes followed by zeros
const talentHash = (uuid) => '0x' + uuid.replace(/-/g, '').toLowerCase().padEnd(64, '0');
function uuidOf(hash) {
  const h = hash.replace(/^0x/, '').toLowerCase();
  if (!/^0{32}$/.test(h.slice(32))) return null;
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}
// Cards.tokenIdFor: keccak256(abi.encode(talentIdHash, uint8 rarity, uint16 cardVersion))
// Hashing is the costliest part of a build (~0.2 ms each, 948 per build), so the known ids come precomputed from
// api/_token-ids.json (tools/token-ids.js) and any other is remembered once hashed, for as long as the instance lives.
const tokenKey = (hash, rarity, version) => hash.replace(/^0x/, '').toLowerCase().slice(0, 32) + ':' + rarity + ':' + version;
let KNOWN_IDS = {}; try { KNOWN_IDS = require('./_token-ids.json'); } catch (e) { /* not built yet: hash them all */ }
const SEEN_IDS = new Map();
function tokenIdFor(hash, rarity, version) {
  const k = tokenKey(hash, rarity, version);
  let id = KNOWN_IDS[k] || SEEN_IDS.get(k);
  if (!id) { id = keccak256(word(hash) + word(rarity.toString(16)) + word(version.toString(16))); if (SEEN_IDS.size < 5000) SEEN_IDS.set(k, id); }
  return id;
}

/* ---------- network ---------- */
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
// average, median and best of a list of lineup scores (null when there are none)
function spread(list) {
  if (!list || !list.length) return null;
  const v = list.slice().sort((a, b) => a - b), mid = v.length >> 1;
  const r1 = (x) => Math.round(x * 10) / 10;
  return { n: v.length, avg: r1(v.reduce((a, b) => a + b, 0) / v.length), median: r1(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2), best: r1(v[v.length - 1]) };
}
// the prize table: places from-to and what each place gets, in USDnr (dollars) and BLEND
const PRIZE_TOKEN = {
  '0xd48e565561416de59da1050ed70b8d75e8ef28f9': { key: 'usd', decimals: 6 }, // USDnr
  '0x1385b8f55a84f2bda13eed4099d29eae03d553b2': { key: 'blend', decimals: 18 } // BLEND
};
function prizesOf(t) {
  const rows = (t && Array.isArray(t.prizeSchedule) ? t.prizeSchedule : []).map((p) => {
    const o = { from: p.fromPosition, to: p.toPosition, usd: 0, blend: 0, other: 0 };
    (p.prizesPerPosition || []).forEach((x) => {
      const tok = PRIZE_TOKEN[String(x.asset || '').toLowerCase()];
      let v = 0;
      try { v = Number(BigInt(x.amount)) / 10 ** (tok ? tok.decimals : 18); } catch (e) { v = 0; }
      if (tok) o[tok.key] += Math.round(v * 100) / 100; else o.other += 1;
    });
    return o;
  }).filter((o) => o.from > 0 && o.to >= o.from).sort((a, b) => a.from - b.from);
  return rows.length ? rows : null;
}

// one row of Motion's tournament leaderboard -> its Lineup Score
function lineupScore(r) {
  const v = r && r.lineupFinalScore != null ? Number(r.lineupFinalScore) : NaN;
  return Number.isFinite(v) ? v : null;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  for (let i = 0; i < items.length; i += size) {
    const part = await Promise.all(items.slice(i, i + size).map(fn));
    part.forEach((v, k) => { out[i + k] = v; });
  }
  return out;
}

// all lineup events of the registry from FROM_BLOCK to `latest`, in ranges the RPC accepts
async function lineupLogs(latest, from) {
  const ranges = [];
  for (let f = from || FROM_BLOCK; f <= latest; f += MAX_RANGE) ranges.push([f, Math.min(latest, f + MAX_RANGE - 1)]);
  const topics = [[TOPIC.submitted, TOPIC.entry, TOPIC.superseded, TOPIC.cancelled, TOPIC.released]];
  const parts = await pool(ranges, 6, (r) => rpc('eth_getLogs', [{ address: REGISTRY, topics, fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]));
  return [].concat.apply([], parts).filter((l) => !l.removed);
}

// every Cards transfer up to `latest` -> balance per wallet and token id: { wallet: { tokenId: n } }
async function balances(latest) {
  const ranges = [];
  for (let f = CARDS_FROM; f <= latest; f += MAX_RANGE) ranges.push([f, Math.min(latest, f + MAX_RANGE - 1)]);
  const parts = await pool(ranges, 6, (r) => rpc('eth_getLogs', [{ address: CARDS, topics: [[TRANSFER.single, TRANSFER.batch]], fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]));
  const logs = [].concat.apply([], parts).filter((l) => !l.removed)
    .sort((a, b) => parseInt(a.blockNumber, 16) - parseInt(b.blockNumber, 16) || parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));
  const bal = {};
  const add = (who, tok, v) => { const b = bal[who] = bal[who] || {}; b[tok] = (b[tok] || 0) + v; };
  logs.forEach((l) => {
    const from = '0x' + l.topics[2].slice(26).toLowerCase(), to = '0x' + l.topics[3].slice(26).toLowerCase();
    const d = l.data.replace(/^0x/, ''), at = (i) => d.slice(i * 64, i * 64 + 64), num = (i) => parseInt(at(i), 16);
    const items = [];
    if (l.topics[0] === TRANSFER.single) items.push(['0x' + at(0), num(1)]);
    else { const ids = num(0) / 32, vals = num(1) / 32, n = num(ids); for (let j = 0; j < n; j++) items.push(['0x' + at(ids + 1 + j), num(vals + 1 + j)]); }
    items.forEach(([tok, v]) => { add(from, tok, -v); add(to, tok, v); });
  });
  return bal;
}

// cards burned (sent to the zero address) from LAUNCH_BLOCK to `latest`: { cards, txs }
async function burnedSinceLaunch(latest) {
  const ranges = [];
  for (let f = LAUNCH_BLOCK; f <= latest; f += MAX_RANGE) ranges.push([f, Math.min(latest, f + MAX_RANGE - 1)]);
  const parts = await pool(ranges, 6, (r) => rpc('eth_getLogs', [{ address: CARDS, topics: [[TRANSFER.single, TRANSFER.batch], null, null, '0x' + word('0')], fromBlock: '0x' + r[0].toString(16), toBlock: '0x' + r[1].toString(16) }]));
  let cards = 0;
  const txs = new Set();
  [].concat.apply([], parts).forEach((l) => {
    if (l.removed) return;
    const d = l.data.replace(/^0x/, ''), at = (i) => parseInt(d.slice(i * 64, i * 64 + 64), 16);
    if (l.topics[0] === TRANSFER.single) cards += at(1);
    else { const vals = at(1) / 32, n = at(vals); for (let j = 0; j < n; j++) cards += at(vals + 1 + j); }
    txs.add(l.transactionHash);
  });
  return { cards, txs: txs.size };
}

// Cards.totalSupplyBatch(uint256[]) for many token ids
async function supplies(ids, block) { // read at the same block as the events, so the two always match
  const out = {};
  const batches = [];
  for (let i = 0; i < ids.length; i += 150) batches.push(ids.slice(i, i + 150));
  await pool(batches, 4, async (b) => {
    const data = '0x77954ac2' + word('20') + word(b.length.toString(16)) + b.map(word).join('');
    const res = (await rpc('eth_call', [{ to: CARDS, data }, '0x' + block.toString(16)])).replace(/^0x/, '');
    const n = parseInt(res.slice(64, 128), 16);
    if (n !== b.length) throw new Error('totalSupplyBatch returned ' + n + ' values for ' + b.length + ' ids');
    b.forEach((id, i) => { out[id] = parseInt(res.slice(128 + i * 64, 192 + i * 64), 16); });
  });
  return out;
}

async function talents() { // Motion's global creator leaderboard: ids, names, stars, scores
  const rows = [];
  for (let offset = 0, guard = 0; offset != null && guard < 10; guard++) {
    const j = await getJson(API + '/analytics/leaderboards/global?limit=100&offset=' + offset);
    (j.results || []).forEach((r) => rows.push(r));
    offset = j.pagination && j.pagination.nextOffset != null ? j.pagination.nextOffset : null;
  }
  await require('./_stars.js').freshen(rows); // the list's own stars can be 4 hours old
  return rows;
}

/* ---------- the count ---------- */
async function build(opts) {
  opts = opts || {};
  const [latestHex, tours, board] = await Promise.all([
    rpc('eth_blockNumber', []),
    getJson(API + '/tournaments/all'),
    talents()
  ]);
  // a few seconds behind the newest block: the RPC has several servers, and one that lags would return fewer events
  const latest = opts.to || parseInt(latestHex, 16) - BEHIND;
  const [logs, head, burned, bal] = await Promise.all([lineupLogs(latest, opts.from), rpc('eth_getBlockByNumber', ['0x' + latest.toString(16), false]),
    burnedSinceLaunch(latest).catch(() => null), balances(latest).catch(() => null)]);

  // 1. every lineup and its cards, then drop the ones that were replaced, cancelled or released
  const lineups = {}; // lineupId -> { tournament, owner, cards, stars, entries: [], end }
  const get = (id) => lineups[id] || (lineups[id] = { entries: [], end: null });
  logs.forEach((l) => {
    const t0 = l.topics[0], d = (l.data || '0x').replace(/^0x/, '');
    if (t0 === TOPIC.submitted) {
      const L = get(l.topics[1]);
      L.submitted = true; L.tournament = l.topics[2].toLowerCase(); L.owner = '0x' + l.topics[3].slice(26).toLowerCase();
      // data: lineupSlot, submissionNonce, lockedUntil, totalCards, totalStarScore, lineupHash, digest, signer
      L.lockedUntil = parseInt(d.slice(128, 192), 16); L.cards = parseInt(d.slice(192, 256), 16); L.stars = parseInt(d.slice(256, 320), 16);
    } else if (t0 === TOPIC.entry) {
      // topics: lineupId, tokenId, talentIdHash; data: amount, rarity, starScore
      get(l.topics[1]).entries.push({ token: '0x' + word(l.topics[2]), talent: l.topics[3].toLowerCase(),
        amount: parseInt(d.slice(0, 64), 16), rarity: parseInt(d.slice(64, 128), 16), stars: parseInt(d.slice(128, 192), 16) });
    } else if (t0 === TOPIC.superseded) get(l.topics[1]).end = 'superseded';
    else if (t0 === TOPIC.cancelled) get(l.topics[1]).end = 'cancelled';
    else if (t0 === TOPIC.released) get(l.topics[1]).end = 'released';
  });

  // 2. creators: Motion's list first, then anyone who shows up only on-chain
  const byHash = {};
  const people = board.map((r) => {
    const p = { id: r.talentId, name: r.talentName, stars: r.starScore != null ? r.starScore : null, rank: r.rank || null,
      score: r.score != null ? Math.round(r.score * 10) / 10 : null, supply: [0, 0, 0, 0], locked: [0, 0, 0, 0], picks: 0, lineupStars: null };
    byHash[talentHash(r.talentId)] = p;
    return p;
  });
  const person = (hash) => {
    if (!byHash[hash]) { const id = uuidOf(hash) || hash; byHash[hash] = { id, name: null, stars: null, rank: null, score: null, supply: [0, 0, 0, 0], locked: [0, 0, 0, 0], picks: 0, lineupStars: null }; people.push(byHash[hash]); }
    return byHash[hash];
  };

  // 3. token ids: every card version (CARD_VERSIONS) of every creator, plus any card that appears in a lineup
  const tokens = {}; // tokenId -> { hash, rarity }
  Object.keys(byHash).forEach((h) => { for (let r = 1; r <= 4; r++) for (const v of CARD_VERSIONS) tokens[tokenIdFor(h, r, v)] = { hash: h, rarity: r }; });

  // 4. tournaments and what is locked in each
  const tourById = {};
  const tourList = (Array.isArray(tours) ? tours : []).map((t) => {
    const o = { id: t.tournamentId.toLowerCase(), label: t.label, status: t.status, opensAt: t.lineupOpensAt, locksAt: t.lineupLocksAt,
      startsAt: t.startsAt, endsAt: t.endsAt, lineupSize: t.lineupSize, maxLineupsPerOwner: t.maxLineupsPerOwner, uniqueCreators: t.enforceUniqueTalents !== false,
      constraints: t.constraints || null, entryFee: t.entryFee, lineups: 0, owners: 0, replaced: 0, cancelled: 0, released: 0,
      cards: 0, byRarity: [0, 0, 0, 0], picks: {}, avgStars: null };
    if (t.freezeStars) o.freezeStars = true; // decks count the stars of one moment (step 9)
    tourById[o.id] = o;
    return o;
  });
  const owners = {};
  const lockedBy = {}; // wallet -> cards in its current lineups, per rarity
  const lockedNow = [0, 0, 0, 0];
  let starsSum = {};
  const deckPts = {}; // tournament -> each lineup's score at today's Motion Scores
  const decks = {}; // tournament -> [{ wallet, points, cards }] for the top 50
  Object.keys(lineups).forEach((id) => {
    const L = lineups[id];
    // a lineup and its cards are written in one transaction; if only part of it was read, count neither, so lineups and locked cards always match
    if (!L.submitted || L.entries.reduce((a, e) => a + e.amount, 0) !== L.cards) return;
    let T = tourById[L.tournament];
    if (!T) { // a tournament Motion's list no longer shows: count it only if it still holds cards
      if (L.end) return;
      T = tourById[L.tournament] = { id: L.tournament, label: null, status: 'unlisted', lineups: 0, owners: 0, replaced: 0, cancelled: 0, released: 0, cards: 0, byRarity: [0, 0, 0, 0], picks: {}, avgStars: null };
      tourList.push(T);
    }
    if (L.end === 'superseded') { T.replaced++; return; }
    if (L.end === 'cancelled') { T.cancelled++; return; }
    if (L.end === 'released') { T.released++; return; }
    T.lineups++;
    (owners[T.id] = owners[T.id] || {})[L.owner] = 1;
    (starsSum[T.id] = starsSum[T.id] || []).push(L.stars);
    const seen = {};
    let units = 0; // Motion Score in tenths × boost in halves, as integers (js/lineup.js adds up a deck the same way)
    const cards = [];
    L.entries.forEach((e) => {
      const who = person(e.talent);
      if (e.rarity >= 1 && e.rarity <= 4) {
        units += Math.round((who.score || 0) * 10) * Math.round(BOOST[e.rarity - 1] * 2) * e.amount;
        for (let k = 0; k < e.amount; k++) cards.push({ id: who.id, rarity: RARITY[e.rarity - 1], stars: e.stars });
      }
      const p = person(e.talent), r = e.rarity - 1;
      if (r < 0 || r > 3) return;
      if (!tokens[e.token]) tokens[e.token] = { hash: e.talent, rarity: e.rarity };
      p.locked[r] += e.amount; lockedNow[r] += e.amount;
      (lockedBy[L.owner] = lockedBy[L.owner] || [0, 0, 0, 0])[r] += e.amount;
      T.cards += e.amount; T.byRarity[r] += e.amount;
      if (!seen[e.talent]) { seen[e.talent] = 1; p.picks++; const k = p.id.slice(0, 8); T.picks[k] = (T.picks[k] || 0) + 1; } // T.picks: this tournament's own lineups
      if (p.lineupStars == null) p.lineupStars = e.stars; // stars Motion signed for this card at submission
    });
    const pts = Math.round(units / 2) / 10;
    (deckPts[T.id] = deckPts[T.id] || []).push(pts);
    (decks[T.id] = decks[T.id] || []).push({ wallet: L.owner, points: pts, cards });
  });
  tourList.forEach((T) => {
    T.owners = Object.keys(owners[T.id] || {}).length;
    const s = starsSum[T.id];
    T.avgStars = s && s.length ? Math.round(10 * s.reduce((a, b) => a + b, 0) / s.length) / 10 : null;
    // what the lineups would score on the creators' current Motion Scores (the global 7-day leaderboard).
    // Not the tournament's points: those come from Motion's tournament leaderboard once it starts (step 8).
    T.deckPoints = spread(deckPts[T.id]);
    // every lineup's score, best first (the page places a deck you build among them) and the 50 best in full
    const all = (decks[T.id] || []).sort((a, b) => b.points - a.points || a.wallet.localeCompare(b.wallet));
    T.points = all.map((d) => d.points);
    T.top = all.slice(0, 50).map((d) => Object.assign(d, { cards: d.cards.sort((a, b) => BOOST[RARITY.indexOf(b.rarity)] - BOOST[RARITY.indexOf(a.rarity)]) }));
    // from the lock until the tournament is over, every deck in short form (wallet, [creator, rarity 1-4]), for
    // api/tournament.js: Motion's own board stays empty for hours after the start, and the decks are final at the lock
    if (Date.now() >= Date.parse(T.locksAt) && T.status !== 'finalized') T.decks = all.map((d) => ({ wallet: d.wallet, points: d.points, cards: d.cards.map((c) => [c.id, RARITY.indexOf(c.rarity) + 1]) }));
  });

  // 5. supply of every card
  const sup = await supplies(Object.keys(tokens), latest);
  const supplyNow = [0, 0, 0, 0];
  Object.keys(tokens).forEach((id) => {
    const t = tokens[id], n = sup[id] || 0;
    person(t.hash).supply[t.rarity - 1] += n; supplyNow[t.rarity - 1] += n;
  });

  // 6. holders: wallets with at least one card, how many cards, which rarities, how many creators
  let holders = null;
  if (bal) {
    const list = [];
    Object.keys(bal).forEach((w) => {
      if (NOT_HOLDERS[w]) return;
      const h = { wallet: w, cards: 0, byRarity: [0, 0, 0, 0], creators: 0, locked: lockedBy[w] || [0, 0, 0, 0], official: w === OFFICIAL };
      const cr = {};
      Object.keys(bal[w]).forEach((tok) => {
        const v = bal[w][tok];
        if (v <= 0) return;
        h.cards += v;
        const t = tokens[tok];
        if (t) { h.byRarity[t.rarity - 1] += v; cr[t.hash] = 1; }
      });
      h.creators = Object.keys(cr).length;
      if (h.cards > 0) list.push(h);
    });
    list.sort((a, b) => b.cards - a.cards || a.wallet.localeCompare(b.wallet));
    const players = list.filter((h) => !h.official);
    const groups = [['1–6', 1, 6], ['7', 7, 7], ['8–14', 8, 14], ['15–30', 15, 30], ['31+', 31, Infinity]]
      .map(([label, lo, hi]) => ({ label, wallets: players.filter((h) => h.cards >= lo && h.cards <= hi).length }));
    holders = { count: list.length, players: players.length, groups, list: list.slice(0, 500) };
  }

  // 8. real Lineup Scores once the tournament runs: Motion's tournament leaderboard (public)
  await pool(tourList.filter((T) => T.label && Date.now() >= Date.parse(T.startsAt)), 2, async (T) => {
    try {
      const scores = [];
      let calc = null, asOf = null;
      for (let offset = 0, guard = 0; offset != null && guard < 20; guard++) {
        const j = await getJson(API + '/tournaments/' + T.id + '/user-leaderboard?limit=100&offset=' + offset);
        calc = j.calculationStatus || calc; asOf = j.asOf || asOf;
        (j.results || []).forEach((r) => { const v = lineupScore(r); if (v != null) scores.push(v); });
        offset = j.nextOffset != null ? j.nextOffset : j.pagination && j.pagination.nextOffset != null ? j.pagination.nextOffset : null;
      }
      // every score is 0 until Motion's first count, about 4 hours after the start
      T.livePoints = scores.some((v) => v > 0) ? Object.assign(spread(scores), { status: calc, asOf, top: scores.slice().sort((a, b) => b - a).slice(0, 200) }) : null;
    } catch (e) { T.livePoints = null; }
  });

  // 7. Motion's own entrant count, as a cross-check for the page
  await pool(tourList.filter((T) => T.label), 4, async (T) => {
    try { T.entrantsApi = (await getJson(API + '/tournaments/' + T.id + '/entrant-count')).entrantCount; } catch (e) { T.entrantsApi = null; }
    try { T.prizes = prizesOf(await getJson(API + '/tournaments/' + T.id)); } catch (e) { T.prizes = null; }
  });

  // 9. the frozen stars of the tournaments that aren't over: what decks are built with, instead of today's
  await pool((Array.isArray(tours) ? tours : []).filter((t) => t.freezeStars && t.frozenStarsAsOf > 0 && Date.parse(t.endsAt) > Date.now()), 1, async (t) => {
    const T = tourById[t.tournamentId.toLowerCase()];
    T.starsAt = new Date(t.frozenStarsAsOf * 1000).toISOString();
    try { T.stars = (await require('./_stars.js').frozen(t)).stars; } catch (e) { T.stars = null; } // the page says so and uses today's
  });

  return {
    asOf: new Date(parseInt(head.timestamp, 16) * 1000).toISOString(),
    block: latest,
    supply: supplyNow,
    burned: burned, // since launch; null if the burn count couldn't be read this time
    holders: holders, // null if the transfer history couldn't be read this time
    locked: lockedNow,
    rarities: RARITY,
    tournaments: tourList.sort((a, b) => Date.parse(a.startsAt || 0) - Date.parse(b.startsAt || 0)),
    creators: people.filter((p) => p.name || p.locked.some(Boolean)).map((p) => ({
      id: p.id, name: p.name, stars: p.stars, rank: p.rank, score: p.score, supply: p.supply, locked: p.locked, picks: p.picks, lineupStars: p.lineupStars
    })),
    source: { chain: 'Fluent mainnet', registry: REGISTRY, cards: CARDS, api: API }
  };
}

/* The answer the snapshot Action builds every 30 minutes (site/.github/scripts/motion-snapshot.js), kept in the repo's
 * "static" branch. Passed on as it is (a few ms of CPU instead of a full build) while it's under 45 minutes old and no
 * lineup was submitted, changed or released since its block; otherwise the function builds its own as before.
 * Card moves since then (holders, supply) show at the next Action run. */
const SAVED = 'https://raw.githubusercontent.com/Lazaniaaa/Motion-scout/static/locks.json';
async function savedAnswer() {
  try {
    const r = await fetch(SAVED, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const text = await r.text(), m = /^\{"asOf":"([^"]+)","block":(\d+)/.exec(text);
    if (!m || !(Date.now() - Date.parse(m[1]) < 45 * 60e3)) return null;
    const latest = parseInt(await rpc('eth_blockNumber', []), 16);
    return (await lineupLogs(latest, Number(m[2]) + 1)).length ? null : text;
  } catch (e) { return null; }
}

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const saved = await savedAnswer();
    if (saved) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=900, stale-if-error=86400');
      return res.status(200).send(saved);
    }
    const out = await build();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=900, stale-if-error=86400');
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
    res.status(503).json({ error: 'could not read the locks right now', detail: String(e && e.message || e).slice(0, 200) });
  }
};
module.exports.tokenKey = tokenKey;
module.exports._test = { keccak256, tokenIdFor, talentHash, uuidOf, build };
// card versions every catalog tries (a token id is a hash of creator, rarity and version). Only version 1 exists so far;
// a version that isn't tried here makes its cards unknown everywhere
const CARD_VERSIONS = [1, 2, 3];
module.exports.shared = { tokenIdFor, talentHash, talents, RARITY, getJson, prizesOf, CARD_VERSIONS }; // used by api/sales.js and api/tournament.js
