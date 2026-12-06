/* Vercel function: the token id of every card (GET /api/tokens): { tokens: { <creator id>: [common, rare, epic, legendary] } }.
 * js/wallet.js uses it to read a wallet's cards straight from the blockchain, in the visitor's browser,
 * so wallet addresses never reach this server. The list only changes when Motion adds a creator.
 */
'use strict';
const { tokenIdFor, talentHash, talents } = require('./locks.js').shared;

module.exports = async function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const tokens = {};
    (await talents()).forEach((t) => { if (t.talentId) tokens[t.talentId] = [1, 2, 3, 4].map((r) => tokenIdFor(talentHash(t.talentId), r, 1)); });
    if (!Object.keys(tokens).length) throw new Error('no creators');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400');
    res.status(200).json({ tokens });
  } catch (e) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
    res.status(503).json({ error: 'could not read the card list right now' });
  }
};
