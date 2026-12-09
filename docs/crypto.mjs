export async function cryptoWallet(network, address, upstream) {
  if (network === 'btc' && /^(bc1[a-z0-9]{11,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address)) {
    const url = 'https://blockstream.info/api/address/' + address;
    const [info, history] = await Promise.all([upstream(url), upstream(url + '/txs')]);
    return {
      unit: 'BTC', balance: (info.chain_stats.funded_txo_sum - info.chain_stats.spent_txo_sum) / 1e8,
      source: 'Blockstream', transactions: history.slice(0, 15).map(tx => ({
        id: tx.txid, date: tx.status.block_time ? new Date(tx.status.block_time * 1000).toISOString() : null,
        status: tx.status.confirmed ? 'Confirmed' : 'Pending',
        amount: (tx.vout.reduce((sum, output) => sum + (output.scriptpubkey_address === address ? output.value : 0), 0)
          - tx.vin.reduce((sum, input) => sum + (input.prevout?.scriptpubkey_address === address ? input.prevout.value : 0), 0)) / 1e8,
        link: 'https://blockstream.info/tx/' + tx.txid,
      })),
    };
  }
  if (network === 'eth' && /^0x[0-9a-f]{40}$/i.test(address)) {
    const url = 'https://eth.blockscout.com/api/v2/addresses/' + address;
    const [info, history] = await Promise.all([upstream(url), upstream(url + '/transactions')]);
    const target = address.toLowerCase();
    return {
      unit: 'ETH', balance: Number(info.coin_balance ?? 0) / 1e18, source: 'Blockscout',
      transactions: history.items.slice(0, 15).map(tx => ({
        id: tx.hash, date: tx.timestamp,
        status: tx.status === 'ok' ? 'Successful' : tx.status === 'error' ? 'Failed' : 'Pending',
        amount: Number(tx.value) / 1e18 * (tx.from?.hash.toLowerCase() === target ? -1 : 1),
        link: 'https://eth.blockscout.com/tx/' + tx.hash,
      })),
    };
  }
  throw Object.assign(new Error('Enter a valid public address for this network.'), { status: 400 });
}
