# wdk-protocol-swap-jupiter-solana

A token swap module for [WDK](https://docs.wallet.tether.io) that swaps SPL tokens on Solana through the [Jupiter](https://jup.ag) aggregator.

The module implements the WDK `SwapProtocol` interface, the same one the Velora EVM module uses. A WDK app on Solana gets `quoteSwap()` and `swap()` with the same options and results as on EVM.

## Why this module

1. **It checks Jupiter's answer before the wallet signs.** Jupiter builds the transaction. The module decodes it and refuses to pass it to the wallet unless all of these are true:
   - The quote is for the requested mints, mode and amount.
   - The slippage is no wider than requested, and there is no platform fee.
   - The account pays the fee and is the only signer.
   - The transaction calls the Jupiter v6 program, and its only other top-level programs are ComputeBudget, System, Token, Token-2022 and Associated Token Account.
2. **It works under `wdk-policies`.** The module uses only public account methods: `getAddress`, `quoteSendTransaction` and `sendTransaction`. You can register it with `account.registerProtocol` on a governed account. The policy engine then evaluates the `swap` call and the `sendTransaction` call the swap makes, and a policy condition receives the exact Jupiter transaction. The published Velora, Aave and USDT0 modules read `account._config`. A governed app must register them with `wdk.registerProtocol`, and then their internal sends skip policy checks.
3. **It runs on Node.js and Bare.** `bare.js` loads `bare-wdk-runtime`, which supplies `fetch`.

## Install

The package is not on npm yet. Install it from GitHub:

```bash
npm install github:Zeeohn/wdk-protocol-swap-jupiter-solana @tetherto/wdk-wallet-solana
```

## Use

```javascript
import WDK from '@tetherto/wdk'
import WalletManagerSolana from '@tetherto/wdk-wallet-solana'
import JupiterProtocolSolana from 'wdk-protocol-swap-jupiter-solana'

const wdk = new WDK(seedPhrase)
  .registerWallet('solana', WalletManagerSolana, { provider: 'https://api.mainnet-beta.solana.com' })

const account = await wdk.getAccount('solana', 0)

account.registerProtocol('jupiter', JupiterProtocolSolana, {
  slippageBps: 50,
  swapMaxFee: 100_000n
})

const jupiter = account.getSwapProtocol('jupiter')

const SOL = 'So11111111111111111111111111111111111111112'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

// Sell exactly 0.1 SOL.
const quote = await jupiter.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100_000_000n })

// Buy exactly 1 USDT, and refuse if the network fee is 100,000 lamports or more.
const result = await jupiter.swap({ tokenIn: SOL, tokenOut: USDT, tokenOutAmount: 1_000_000n })
```

`quoteSwap` returns `{ fee, tokenInAmount, tokenOutAmount }` as bigints. `swap` also returns the transaction `hash`. `fee` is the network fee in lamports.

Set `minAmountOut` to refuse a quote whose worst-case output, after slippage, is below that amount.

### With a policy

```javascript
import WdkPolicies from '@tetherto/wdk-policies'

new WdkPolicies().attach(wdk, 'solana').register({
  id: 'treasury-swaps',
  name: 'Swaps into USDT only',
  scope: 'project',
  rules: [
    { name: 'usdt-only', operation: 'swap', action: 'ALLOW', conditions: [({ args }) => args[0].tokenOut === USDT] },
    { name: 'sends', operation: 'sendTransaction', action: 'ALLOW', conditions: [({ args }) => myTransactionCheck(args[0])] }
  ]
})
```

`args[0]` of `sendTransaction` is the base64 Jupiter transaction that the module has already checked.

## Configuration

| Option | Default | Meaning |
|---|---|---|
| `swapMaxFee` | none | `swap` throws `MaximumFeeExceededError` if the network fee reaches this value, in lamports. `swap(options, { swapMaxFee })` overrides it for one call. |
| `slippageBps` | `50` | The maximum slippage, in basis points. The module refuses a quote with a wider slippage. |
| `apiUrl` | `https://api.jup.ag/swap/v1` | The Jupiter swap API. |
| `apiKey` | none | A Jupiter API key, sent as the `x-api-key` header. |

## Errors

| Error | When |
|---|---|
| `ValueError` | The options are not valid, or Jupiter rejects the request (HTTP 400, for example a token that is not tradable). |
| `UnsupportedOperationError` | `to` is set to an address other than the account. |
| `AccountRequiredError` | `swap` is called with a read-only account. |
| `SwapError` (`COULD_NOT_MET_THRESHOLD`) | The worst-case output is below `minAmountOut`. |
| `MaximumFeeExceededError` | The network fee reaches `swapMaxFee`. |
| `ProviderError` | Jupiter cannot be reached (`NETWORK_ERROR`) or returns HTTP 401, 403, 408, 429 or 5xx. |
| `JupiterVerificationError` | The quote or the transaction fails a check in "Why this module". Nothing reaches the wallet. |

## Limits

- The output goes to the account itself. A different `to` address is not supported yet.
- The module does not check what the Jupiter program does inside a route. It trusts the Jupiter v6 program and checks everything around it.

## Develop

```bash
npm install
npm test               # unit tests and the wdk-policies integration test
npm run lint
npm run build:types
node examples/live-quote.js   # live Jupiter quotes, checks only, nothing is signed
```

## License

Apache-2.0
