// Quotes a real swap on the live Jupiter API and runs every safety check on the real
// transaction. The account is a stub: nothing is signed or sent, and no RPC is called.
//
// Usage: node examples/live-quote.js [address]

import JupiterProtocolSolana from '../index.js'

const SOL = 'So11111111111111111111111111111111111111112'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

const owner = process.argv[2] ?? '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

const account = {
  getAddress: async () => owner,
  quoteSendTransaction: async () => ({ fee: 0n })
}

const protocol = new JupiterProtocolSolana(account)

for (const options of [
  { tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100_000_000n },
  { tokenIn: USDT, tokenOut: SOL, tokenInAmount: 5_000_000n },
  { tokenIn: SOL, tokenOut: USDT, tokenOutAmount: 1_000_000n }
]) {
  const quote = await protocol.quoteSwap(options)
  console.log(options.tokenInAmount ? 'exact in ' : 'exact out', quote.tokenInAmount, '->', quote.tokenOutAmount, 'checks passed')
}
