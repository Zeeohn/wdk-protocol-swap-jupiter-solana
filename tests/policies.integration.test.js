// Runs the protocol inside the real WDK, the real Solana wallet and the real wdk-policies engine.
// The seed phrase is random per run. A DENY rule stops every send, so nothing is signed for the
// network, and the unreachable RPC url is never called.

import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals'

import WDK from '@tetherto/wdk'
import WdkPolicies, { PolicyViolationError } from '@tetherto/wdk-policies'
import WalletManagerSolana from '@tetherto/wdk-wallet-solana'

import JupiterProtocolSolana from '../index.js'

import { buildTransaction } from './helpers.js'

const SOL = 'So11111111111111111111111111111111111111112'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
const SCAM = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

const originalFetch = globalThis.fetch

function mockJupiter (owner) {
  const fetchMock = jest.fn(async (url) => {
    const body = String(url).includes('/quote')
      ? {
          inputMint: SOL,
          inAmount: '100000000',
          outputMint: USDT,
          outAmount: '5403859',
          otherAmountThreshold: '5376840',
          swapMode: 'ExactIn',
          slippageBps: 50,
          platformFee: null,
          routePlan: []
        }
      : { swapTransaction: buildTransaction({ feePayer: owner }) }

    return { ok: true, status: 200, json: async () => body }
  })

  globalThis.fetch = fetchMock

  return fetchMock
}

describe('JupiterProtocolSolana under wdk-policies', () => {
  let wdk, seenSends

  beforeEach(() => {
    seenSends = []

    wdk = new WDK(WDK.getRandomSeedPhrase())
      .registerWallet('solana', WalletManagerSolana, { provider: 'http://127.0.0.1:9' })

    new WdkPolicies().attach(wdk, 'solana').register({
      id: 'swap-guard',
      name: 'Allow swaps into USDT only, hold every send for review',
      scope: 'project',
      rules: [
        {
          name: 'allow-swaps-into-usdt',
          operation: 'swap',
          action: 'ALLOW',
          conditions: [({ args }) => args[0].tokenOut === USDT]
        },
        {
          name: 'hold-sends',
          operation: 'sendTransaction',
          action: 'DENY',
          conditions: [({ args }) => { seenSends.push(args[0]); return true }]
        }
      ]
    })
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    wdk.dispose()
  })

  test('registers on a governed account and the policy sees the exact Jupiter transaction', async () => {
    const account = await wdk.getAccount('solana', 0)
    const owner = await account.getAddress()
    const fetchMock = mockJupiter(owner)

    account.registerProtocol('jupiter', JupiterProtocolSolana)
    const jupiter = account.getSwapProtocol('jupiter')

    const error = await jupiter.swap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }).then(() => null, e => e)

    expect(error).toBeInstanceOf(PolicyViolationError)
    expect(error.ruleName).toBe('hold-sends')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(seenSends).toEqual([buildTransaction({ feePayer: owner })])
  })

  test('a swap rule blocks a swap before Jupiter is called', async () => {
    const account = await wdk.getAccount('solana', 0)
    const fetchMock = mockJupiter(await account.getAddress())

    account.registerProtocol('jupiter', JupiterProtocolSolana)
    const jupiter = account.getSwapProtocol('jupiter')

    await expect(jupiter.swap({ tokenIn: SOL, tokenOut: SCAM, tokenInAmount: 100000000n }))
      .rejects.toThrow(PolicyViolationError)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(seenSends).toEqual([])
  })
})
