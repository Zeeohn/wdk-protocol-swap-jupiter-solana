import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals'

import { ProviderError, ProviderErrorReason } from '@tetherto/wdk-wallet'
import {
  AccountRequiredError,
  MaximumFeeExceededError,
  SwapError,
  SwapErrorReason,
  UnsupportedOperationError,
  ValueError
} from '@tetherto/wdk-wallet/protocols'

import JupiterProtocolSolana, { JupiterVerificationError } from '../index.js'

import { COMPUTE_BUDGET, JUPITER, OWNER, TOKEN, UNKNOWN_PROGRAM, buildTransaction } from './helpers.js'

const OTHER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const SOL = 'So11111111111111111111111111111111111111112'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

function quoteResponse (overrides = {}) {
  return {
    inputMint: SOL,
    inAmount: '100000000',
    outputMint: USDT,
    outAmount: '5403859',
    otherAmountThreshold: '5376840',
    swapMode: 'ExactIn',
    slippageBps: 50,
    platformFee: null,
    priceImpactPct: '0.0027',
    routePlan: [],
    ...overrides
  }
}

function jsonResponse (body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body)
  }
}

function mockJupiter ({ quote = quoteResponse(), swapTransaction = buildTransaction(), quoteStatus = 200 } = {}) {
  const fetchMock = jest.fn(async (url, init) => {
    if (String(url).includes('/quote')) return jsonResponse(quote, quoteStatus)
    if (String(url).includes('/swap')) return jsonResponse({ swapTransaction, lastValidBlockHeight: 100 })
    throw new Error(`Unexpected url ${url}`)
  })
  globalThis.fetch = fetchMock
  return fetchMock
}

function makeAccount ({ readOnly = false, fee = 5000n } = {}) {
  const account = {
    getAddress: jest.fn(async () => OWNER),
    quoteSendTransaction: jest.fn(async () => ({ fee }))
  }
  if (!readOnly) {
    account.sendTransaction = jest.fn(async () => ({ hash: 'sig123', fee }))
  }
  return account
}

async function expectVerificationError (promise, message) {
  const error = await promise.then(() => null, e => e)
  expect(error).toBeInstanceOf(JupiterVerificationError)
  expect(error.message).toBe(message)
}

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('JupiterProtocolSolana', () => {
  let account

  beforeEach(() => {
    account = makeAccount()
  })

  describe('quoteSwap', () => {
    test('quotes an exact-in swap and returns bigint amounts and the network fee', async () => {
      const fetchMock = mockJupiter()
      const protocol = new JupiterProtocolSolana(account)

      const result = await protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n })

      expect(result).toEqual({ fee: 5000n, tokenInAmount: 100000000n, tokenOutAmount: 5403859n })

      const quoteUrl = new URL(fetchMock.mock.calls[0][0])
      expect(quoteUrl.origin + quoteUrl.pathname).toBe('https://api.jup.ag/swap/v1/quote')
      expect(quoteUrl.searchParams.get('inputMint')).toBe(SOL)
      expect(quoteUrl.searchParams.get('outputMint')).toBe(USDT)
      expect(quoteUrl.searchParams.get('amount')).toBe('100000000')
      expect(quoteUrl.searchParams.get('swapMode')).toBe('ExactIn')
      expect(quoteUrl.searchParams.get('slippageBps')).toBe('50')

      const [swapUrl, swapInit] = fetchMock.mock.calls[1]
      expect(swapUrl).toBe('https://api.jup.ag/swap/v1/swap')
      const body = JSON.parse(swapInit.body)
      expect(body.userPublicKey).toBe(OWNER)
      expect(body.quoteResponse.outAmount).toBe('5403859')

      expect(account.quoteSendTransaction).toHaveBeenCalledWith(buildTransaction())
    })

    test('quotes an exact-out swap when tokenOutAmount is given', async () => {
      const fetchMock = mockJupiter({
        quote: quoteResponse({ swapMode: 'ExactOut', inAmount: '100500000', outAmount: '5403859', otherAmountThreshold: '101002500' })
      })
      const protocol = new JupiterProtocolSolana(account)

      const result = await protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenOutAmount: 5403859 })

      expect(result).toEqual({ fee: 5000n, tokenInAmount: 100500000n, tokenOutAmount: 5403859n })
      const quoteUrl = new URL(fetchMock.mock.calls[0][0])
      expect(quoteUrl.searchParams.get('swapMode')).toBe('ExactOut')
      expect(quoteUrl.searchParams.get('amount')).toBe('5403859')
    })

    test('uses the configured slippage, API url and API key', async () => {
      const fetchMock = mockJupiter({ quote: quoteResponse({ slippageBps: 10 }) })
      const protocol = new JupiterProtocolSolana(account, { slippageBps: 10, apiUrl: 'https://example.test/swap/v1/', apiKey: 'k-1' })

      await protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n })

      const [quoteUrl, quoteInit] = fetchMock.mock.calls[0]
      expect(String(quoteUrl).startsWith('https://example.test/swap/v1/quote?')).toBe(true)
      expect(new URL(quoteUrl).searchParams.get('slippageBps')).toBe('10')
      expect(quoteInit.headers['x-api-key']).toBe('k-1')
      expect(fetchMock.mock.calls[1][1].headers['x-api-key']).toBe('k-1')
    })

    test.each([
      ['no amount', { tokenIn: SOL, tokenOut: USDT }],
      ['both amounts', { tokenIn: SOL, tokenOut: USDT, tokenInAmount: 1n, tokenOutAmount: 1n }],
      ['a zero amount', { tokenIn: SOL, tokenOut: USDT, tokenInAmount: 0n }],
      ['a negative amount', { tokenIn: SOL, tokenOut: USDT, tokenInAmount: -5 }],
      ['a fractional amount', { tokenIn: SOL, tokenOut: USDT, tokenInAmount: 1.5 }],
      ['the same token twice', { tokenIn: SOL, tokenOut: SOL, tokenInAmount: 1n }],
      ['an invalid mint', { tokenIn: 'not-a-mint', tokenOut: USDT, tokenInAmount: 1n }]
    ])('rejects options with %s', async (_, options) => {
      const fetchMock = mockJupiter()
      const protocol = new JupiterProtocolSolana(account)

      await expect(protocol.quoteSwap(options)).rejects.toThrow(ValueError)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('rejects a recipient other than the account itself', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(account)

      await expect(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 1n, to: OTHER }))
        .rejects.toThrow(UnsupportedOperationError)
    })

    test('accepts the account itself as recipient', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(account)

      await expect(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n, to: OWNER }))
        .resolves.toMatchObject({ tokenOutAmount: 5403859n })
    })

    test('turns a rejected request into a ValueError with the API message', async () => {
      mockJupiter({ quote: { error: 'The token is not tradable', errorCode: 'TOKEN_NOT_TRADABLE' }, quoteStatus: 400 })
      const protocol = new JupiterProtocolSolana(account)

      const promise = protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n })
      await expect(promise).rejects.toThrow(ValueError)
      await expect(promise).rejects.toThrow('The token is not tradable')
    })

    test.each([
      [401, ProviderErrorReason.UNAUTHORIZED],
      [403, ProviderErrorReason.FORBIDDEN],
      [408, ProviderErrorReason.REQUEST_TIMEOUT],
      [504, ProviderErrorReason.REQUEST_TIMEOUT],
      [429, ProviderErrorReason.INTERNAL_SERVER_ERROR],
      [500, ProviderErrorReason.INTERNAL_SERVER_ERROR]
    ])('turns HTTP %i into a ProviderError with reason %s', async (status, reason) => {
      mockJupiter({ quote: { error: 'failed' }, quoteStatus: status })
      const protocol = new JupiterProtocolSolana(account)

      const promise = protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n })
      await expect(promise).rejects.toThrow(ProviderError)
      await expect(promise).rejects.toMatchObject({ reason })
    })

    test('turns a network failure into a ProviderError with reason NETWORK_ERROR', async () => {
      globalThis.fetch = jest.fn(async () => { throw new TypeError('fetch failed') })
      const protocol = new JupiterProtocolSolana(account)

      await expect(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }))
        .rejects.toMatchObject({ name: 'ProviderError', reason: ProviderErrorReason.NETWORK_ERROR })
    })

    test.each([
      ['a different input mint', { inputMint: OTHER }],
      ['a different output mint', { outputMint: OTHER }],
      ['a different swap mode', { swapMode: 'ExactOut' }],
      ['a different exact amount', { inAmount: '99999999' }],
      ['a zero output', { outAmount: '0' }],
      ['a non-numeric amount', { outAmount: 'abc' }],
      ['a wider slippage than requested', { slippageBps: 500 }],
      ['a platform fee', { platformFee: { amount: '100', feeBps: 20 } }]
    ])('rejects a Jupiter quote with %s', async (_, overrides) => {
      mockJupiter({ quote: quoteResponse(overrides) })
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), 'Jupiter quote does not match the requested swap.')
    })

    test('rejects a quote whose worst-case output is below minAmountOut', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(account)

      const promise = protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n, minAmountOut: 5400000n })

      await expect(promise).rejects.toThrow(SwapError)
      await expect(promise).rejects.toMatchObject({ reason: SwapErrorReason.COULD_NOT_MET_THRESHOLD })
    })

    test('accepts a quote whose worst-case output meets minAmountOut', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(account)

      await expect(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n, minAmountOut: 5376840n }))
        .resolves.toMatchObject({ tokenOutAmount: 5403859n })
    })

    test('rejects a transaction whose fee payer is not the account', async () => {
      mockJupiter({ swapTransaction: buildTransaction({ feePayer: OTHER }) })
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), 'Jupiter transaction fee payer does not match the account.')
    })

    test('rejects a transaction that calls a program outside the allowlist', async () => {
      mockJupiter({ swapTransaction: buildTransaction({ programs: [COMPUTE_BUDGET, JUPITER, UNKNOWN_PROGRAM] }) })
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), `Jupiter transaction calls a program that is not allowed: ${UNKNOWN_PROGRAM}.`)
    })

    test('rejects a transaction with no Jupiter instruction', async () => {
      mockJupiter({ swapTransaction: buildTransaction({ programs: [COMPUTE_BUDGET, TOKEN] }) })
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), 'Jupiter transaction does not call the Jupiter program.')
    })

    test('rejects a transaction that needs a second signer', async () => {
      mockJupiter({ swapTransaction: buildTransaction({ extraSigner: OTHER }) })
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), 'Jupiter transaction requires signers other than the account.')
    })

    test('rejects a malformed transaction', async () => {
      mockJupiter({ swapTransaction: 'AAAA' })
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), 'Jupiter transaction is malformed.')
    })

    test('rejects a transaction with no instructions', async () => {
      mockJupiter({ swapTransaction: buildTransaction({ programs: [] }) })
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), 'Jupiter transaction is malformed.')
    })

    test('rejects a successful response that is not JSON', async () => {
      globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <') } }))
      const protocol = new JupiterProtocolSolana(account)

      await expectVerificationError(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }), 'The Jupiter API returned a response that is not JSON.')
    })

    test('works with a read-only account', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(makeAccount({ readOnly: true }))

      await expect(protocol.quoteSwap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }))
        .resolves.toMatchObject({ fee: 5000n })
    })
  })

  describe('swap', () => {
    test('sends the verified transaction and returns its hash, fee and amounts', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(account)

      const result = await protocol.swap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n })

      expect(result).toEqual({ hash: 'sig123', fee: 5000n, tokenInAmount: 100000000n, tokenOutAmount: 5403859n })
      expect(account.sendTransaction).toHaveBeenCalledWith(buildTransaction())
    })

    test('throws AccountRequiredError for a read-only account', async () => {
      const fetchMock = mockJupiter()
      const protocol = new JupiterProtocolSolana(makeAccount({ readOnly: true }))

      await expect(protocol.swap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }))
        .rejects.toThrow(AccountRequiredError)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('does not send when the fee reaches swapMaxFee', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(account, { swapMaxFee: 5000n })

      await expect(protocol.swap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }))
        .rejects.toThrow(MaximumFeeExceededError)
      expect(account.sendTransaction).not.toHaveBeenCalled()
    })

    test('lets a per-call swapMaxFee override the protocol config', async () => {
      mockJupiter()
      const protocol = new JupiterProtocolSolana(account, { swapMaxFee: 1000n })

      await expect(protocol.swap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n }, { swapMaxFee: 10000n }))
        .resolves.toMatchObject({ hash: 'sig123' })
    })

    test('does not send when the quote check fails', async () => {
      mockJupiter({ quote: quoteResponse({ outputMint: OTHER }) })
      const protocol = new JupiterProtocolSolana(account)

      await expect(protocol.swap({ tokenIn: SOL, tokenOut: USDT, tokenInAmount: 100000000n })).rejects.toThrow()
      expect(account.sendTransaction).not.toHaveBeenCalled()
    })
  })
})
