/* Reads the Motion cards a wallet holds: MS.wallet.read('0x…', block) -> Promise of [{ id, rarity, n }]; block: at that block, else now.
 * The browser asks the Fluent blockchain itself (Cards.balanceOfBatch, a read-only call), so the address goes to
 * Fluent's public RPC and nowhere else: not to Motion Scout's server, and it isn't saved.
 * Cards locked in a lineup stay in the wallet, so they count too. */
(function () {
  'use strict';
  var MS = window.MotionScout = window.MotionScout || {};
  var host = location.hostname;
  var TOKENS = /\.vercel\.app$/.test(host) || host === 'localhost' ? '/api/tokens' : 'https://motion-scout.vercel.app/api/tokens';
  var RPC = 'https://rpc.fluent.xyz', CARDS = '0xbA02b13aEA8930af9F49d1dAD8c3aC2615FF6778';
  var RAR = ['common', 'rare', 'epic', 'legendary'], BATCH = 150, list = null;

  function word(v) { v = String(v).replace(/^0x/, '').toLowerCase(); while (v.length < 64) v = '0' + v; return v; }
  function json(url, init) {
    var ctl = window.AbortController ? new AbortController() : null, t = setTimeout(function () { if (ctl) ctl.abort(); }, 20000);
    return (window.MotionScout.apiFetch || fetch)(url, Object.assign({ signal: ctl ? ctl.signal : undefined }, init)).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) { clearTimeout(t); return j; }, function (e) { clearTimeout(t); throw e; });
  }
  function cards() { // every card: [{ id, rarity, token }]
    if (list) return Promise.resolve(list);
    return json(TOKENS).then(function (j) {
      var out = [];
      Object.keys(j.tokens).forEach(function (id) { j.tokens[id].forEach(function (tok, i) { out.push({ id: id, rarity: RAR[i], token: tok }); }); });
      return (list = out);
    });
  }
  function balances(addr, part, at) { // balanceOfBatch(address[], uint256[])
    var n = part.length, hex = word(n.toString(16));
    var data = '0x4e1273f4' + word('40') + word((64 + 32 * (n + 1)).toString(16)) + hex + part.map(function () { return word(addr); }).join('') + hex + part.map(function (c) { return word(c.token); }).join('');
    return json(RPC, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: CARDS, data: data }, at] }) }).then(function (j) {
      var d = String(j.result || '').replace(/^0x/, '');
      if (j.error || parseInt(d.slice(64, 128), 16) !== n) throw new Error('unexpected answer from the blockchain');
      return part.map(function (c, i) { return { id: c.id, rarity: c.rarity, n: parseInt(d.slice(128 + i * 64, 192 + i * 64), 16) }; });
    });
  }
  MS.wallet = {
    valid: function (a) { return /^0x[0-9a-fA-F]{40}$/.test(a); },
    read: function (addr, block) {
      return cards().then(function (all) {
        var parts = [];
        for (var i = 0; i < all.length; i += BATCH) parts.push(balances(addr, all.slice(i, i + BATCH), block > 0 ? '0x' + block.toString(16) : 'latest'));
        return Promise.all(parts);
      }).then(function (got) { return [].concat.apply([], got).filter(function (c) { return c.n > 0; }); });
    }
  };
})();
