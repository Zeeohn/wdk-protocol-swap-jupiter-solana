// Copyright 2026 Cairnbit
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
'use strict'

import { ProviderError, ProviderErrorReason, WdkError } from '@tetherto/wdk-wallet'
import {
  AccountRequiredError,
  MaximumFeeExceededError,
  SwapError,
  SwapErrorReason,
  SwapProtocol,
  UnsupportedOperationError,
  ValueError
} from '@tetherto/wdk-wallet/protocols'

import { isAddress } from '@solana/addresses'
import { getBase64Encoder } from '@solana/codecs-strings'
import { getCompiledTransactionMessageDecoder } from '@solana/transaction-messages'
import { getTransactionDecoder } from '@solana/transactions'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapProtocolConfig} SwapProtocolConfig */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapOptions} SwapOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapResult} SwapResult */

/**
 * @typedef {Object} JupiterProtocolSolanaConfig
 * @property {number | bigint} [swapMaxFee] - The maximum network fee (in lamports) a swap may cost.
 * @property {string} [apiUrl] - The base url of the Jupiter swap API (default: 'https://api.jup.ag/swap/v1').
 * @property {string} [apiKey] - An optional Jupiter API key, sent as the 'x-api-key' header.
 * @property {number} [slippageBps] - The maximum slippage, in basis points (default: 50).
 */

/**
 * @typedef {Object} JupiterSwapQuote
 * @property {bigint} fee - The network fee (in lamports).
 * @property {bigint} tokenInAmount - The amount of input tokens to sell (in base unit).
 * @property {bigint} tokenOutAmount - The amount of output tokens to buy (in base unit).
 */

const DEFAULT_API_URL = 'https://api.jup.ag/swap/v1'

const DEFAULT_SLIPPAGE_BPS = 50

const JUPITER_PROGRAM = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'

/**
 * The only programs a Jupiter swap transaction may call at its top level. Each DEX that a route
 * goes through is called by the Jupiter program itself, not by the transaction.
 */
const ALLOWED_PROGRAMS = new Set([
  JUPITER_PROGRAM,
  'ComputeBudget111111111111111111111111111111',
  '11111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
])

const QUOTE_MISMATCH = 'Jupiter quote does not match the requested swap.'

/**
 * Thrown when a Jupiter quote or swap transaction fails a safety check, so the protocol refuses to
 * sign it. The account never sees a transaction that fails these checks.
 */
export class JupiterVerificationError extends WdkError {
  /**
   * Creates a new Jupiter verification error.
   *
   * @param {string} message - The error's message.
   * @param {ErrorOptions} [options] - The error's options.
   */
  constructor (message, options) {
    super(message, options)

    this.name = 'JupiterVerificationError'
  }
}

export default class JupiterProtocolSolana extends SwapProtocol {
  /**
   * Creates a new interface to the Jupiter swap aggregator for Solana wallet accounts.
   *
   * The protocol uses only the public methods of the account (getAddress, quoteSendTransaction and
   * sendTransaction), so it also works with an account that a wdk-policies proxy governs.
   *
   * @overload
   * @param {IWalletAccountReadOnly} account - The read-only wallet account to use to interact with the protocol.
   * @param {JupiterProtocolSolanaConfig} [config] - The protocol configuration.
   */

  /**
   * Creates a new interface to the Jupiter swap aggregator for Solana wallet accounts.
   *
   * @overload
   * @param {IWalletAccount} account - The wallet account to use to interact with the protocol.
   * @param {JupiterProtocolSolanaConfig} [config] - The protocol configuration.
   */
  constructor (account, config = {}) {
    super(account, config)

    /**
     * The protocol configuration.
     *
     * @protected
     * @type {JupiterProtocolSolanaConfig}
     */
    this._config = config
  }

  /**
   * Swaps a pair of tokens.
   *
   * @param {SwapOptions} options - The swap's options.
   * @param {Pick<JupiterProtocolSolanaConfig, 'swapMaxFee'>} [config] - If set, overrides the 'swapMaxFee' option of the protocol configuration.
   * @returns {Promise<SwapResult>} The swap's result.
   * @throws {AccountRequiredError} If the account is read-only.
   * @throws {ValueError} If the swap options are not valid.
   * @throws {ProviderError} If the Jupiter API cannot be reached or fails.
   * @throws {JupiterVerificationError} If Jupiter returns a quote or a transaction that fails a safety check.
   * @throws {SwapError} If the quote cannot meet 'minAmountOut'.
   * @throws {MaximumFeeExceededError} If the network fee reaches the 'swapMaxFee' limit.
   */
  async swap (options, config) {
    if (typeof this._account.sendTransaction !== 'function') {
      throw new AccountRequiredError('The swap operation requires a non read-only account.')
    }

    const { swapMaxFee } = config ?? this._config

    const { transaction, tokenInAmount, tokenOutAmount } = await this._getSwapTransaction(options)

    if (swapMaxFee !== undefined) {
      const { fee } = await this._account.quoteSendTransaction(transaction)

      if (BigInt(fee) >= BigInt(swapMaxFee)) {
        throw new MaximumFeeExceededError('Exceeded maximum fee cost for swap operation.')
      }
    }

    const { hash, fee } = await this._account.sendTransaction(transaction)

    return { hash, fee: BigInt(fee), tokenInAmount, tokenOutAmount }
  }

  /**
   * Quotes the costs of a swap operation.
   *
   * @param {SwapOptions} options - The swap's options.
   * @returns {Promise<JupiterSwapQuote>} The swap's quote.
   * @throws {ValueError} If the swap options are not valid.
   * @throws {ProviderError} If the Jupiter API cannot be reached or fails.
   * @throws {JupiterVerificationError} If Jupiter returns a quote or a transaction that fails a safety check.
   * @throws {SwapError} If the quote cannot meet 'minAmountOut'.
   */
  async quoteSwap (options) {
    const { transaction, tokenInAmount, tokenOutAmount } = await this._getSwapTransaction(options)

    const { fee } = await this._account.quoteSendTransaction(transaction)

    return { fee: BigInt(fee), tokenInAmount, tokenOutAmount }
  }

  /**
   * Gets a Jupiter quote and swap transaction, and checks both against the request.
   *
   * @private
   * @param {SwapOptions} options - The swap's options.
   * @returns {Promise<{ transaction: string, tokenInAmount: bigint, tokenOutAmount: bigint }>} The checked base64 transaction and the quoted amounts.
   */
  async _getSwapTransaction (options) {
    const { tokenIn, tokenOut, to, minAmountOut } = options

    if (!isAddress(tokenIn) || !isAddress(tokenOut)) {
      throw new ValueError('The token mints must be valid Solana addresses.')
    }

    if (tokenIn === tokenOut) {
      throw new ValueError('The input and output tokens must be different.')
    }

    const exactIn = options.tokenInAmount !== undefined

    if (exactIn === (options.tokenOutAmount !== undefined)) {
      throw new ValueError("Exactly one of 'tokenInAmount' and 'tokenOutAmount' must be set.")
    }

    const amount = toPositiveBigInt(exactIn ? options.tokenInAmount : options.tokenOutAmount)

    if (amount === undefined) {
      throw new ValueError('The swap amount must be a positive integer.')
    }

    const owner = await this._account.getAddress()

    if (to !== undefined && to !== owner) {
      throw new UnsupportedOperationError("swap with a 'to' address other than the account")
    }

    const slippageBps = this._config.slippageBps ?? DEFAULT_SLIPPAGE_BPS

    const query = new URLSearchParams({
      inputMint: tokenIn,
      outputMint: tokenOut,
      amount: amount.toString(),
      swapMode: exactIn ? 'ExactIn' : 'ExactOut',
      slippageBps: String(slippageBps)
    })

    const quote = await this._request(`/quote?${query}`)

    const quoted = checkQuote(quote, { tokenIn, tokenOut, exactIn, amount, slippageBps })

    if (minAmountOut !== undefined) {
      const worstCaseOut = exactIn ? quoted.threshold : quoted.tokenOutAmount

      if (worstCaseOut < BigInt(minAmountOut)) {
        throw new SwapError('The swap cannot meet the minimum output amount.', {
          reason: SwapErrorReason.COULD_NOT_MET_THRESHOLD
        })
      }
    }

    const { swapTransaction } = await this._request('/swap', {
      quoteResponse: quote,
      userPublicKey: owner,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true
    })

    checkTransaction(swapTransaction, owner)

    return {
      transaction: swapTransaction,
      tokenInAmount: quoted.tokenInAmount,
      tokenOutAmount: quoted.tokenOutAmount
    }
  }

  /**
   * Calls the Jupiter swap API.
   *
   * @private
   * @param {string} path - The endpoint path and query.
   * @param {Object} [body] - If set, the request is a POST with this JSON body.
   * @returns {Promise<any>} The parsed JSON response.
   */
  async _request (path, body) {
    const baseUrl = (this._config.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, '')

    const headers = { accept: 'application/json' }

    if (this._config.apiKey) {
      headers['x-api-key'] = this._config.apiKey
    }

    const init = { headers }

    if (body !== undefined) {
      init.method = 'POST'
      headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }

    let response

    try {
      response = await fetch(`${baseUrl}${path}`, init)
    } catch (error) {
      throw new ProviderError('Could not reach the Jupiter API.', { reason: ProviderErrorReason.NETWORK_ERROR, cause: error })
    }

    let data

    try {
      data = await response.json()
    } catch (error) {
      if (response.ok) {
        throw new JupiterVerificationError('The Jupiter API returned a response that is not JSON.', { cause: error })
      }
    }

    if (!response.ok) {
      const message = `The Jupiter API returned an error (HTTP ${response.status}): ${data?.error ?? 'unknown error'}`

      if (response.status === 400) {
        throw new ValueError(message)
      }

      throw new ProviderError(message, { reason: providerErrorReason(response.status) })
    }

    return data
  }
}

/**
 * @param {number} status - An HTTP error status.
 * @returns {string} The matching provider error reason.
 */
function providerErrorReason (status) {
  switch (status) {
    case 401: return ProviderErrorReason.UNAUTHORIZED
    case 403: return ProviderErrorReason.FORBIDDEN
    case 408:
    case 504: return ProviderErrorReason.REQUEST_TIMEOUT
    default: return ProviderErrorReason.INTERNAL_SERVER_ERROR
  }
}

/**
 * @param {unknown} value
 * @returns {bigint | undefined} The value as a bigint, or undefined if it is not a positive integer.
 */
function toPositiveBigInt (value) {
  if (typeof value === 'bigint') {
    return value > 0n ? value : undefined
  }

  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return BigInt(value)
  }

  return undefined
}

/**
 * @param {unknown} value
 * @returns {bigint | undefined} The value as a bigint, or undefined if it is not a string of digits.
 */
function parseAmount (value) {
  return typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : undefined
}

/**
 * Checks that a Jupiter quote is for the swap that was requested.
 *
 * @param {any} quote - The Jupiter quote response.
 * @param {{ tokenIn: string, tokenOut: string, exactIn: boolean, amount: bigint, slippageBps: number }} request - The request.
 * @returns {{ tokenInAmount: bigint, tokenOutAmount: bigint, threshold: bigint }} The quoted amounts.
 */
function checkQuote (quote, { tokenIn, tokenOut, exactIn, amount, slippageBps }) {
  const tokenInAmount = parseAmount(quote?.inAmount)
  const tokenOutAmount = parseAmount(quote?.outAmount)
  const threshold = parseAmount(quote?.otherAmountThreshold)

  const platformFeeBps = Number(quote?.platformFee?.feeBps ?? 0)

  const matches =
    quote?.inputMint === tokenIn &&
    quote?.outputMint === tokenOut &&
    quote?.swapMode === (exactIn ? 'ExactIn' : 'ExactOut') &&
    tokenInAmount > 0n &&
    tokenOutAmount > 0n &&
    threshold !== undefined &&
    (exactIn ? tokenInAmount : tokenOutAmount) === amount &&
    Number(quote?.slippageBps) <= slippageBps &&
    platformFeeBps === 0

  if (!matches) {
    throw new JupiterVerificationError(QUOTE_MISMATCH)
  }

  return { tokenInAmount, tokenOutAmount, threshold }
}

/**
 * Checks that a Jupiter swap transaction is one the account can safely sign: the account pays the
 * fee and is the only signer, and the transaction calls the Jupiter program and nothing outside the
 * allowlist.
 *
 * @param {unknown} transaction - The base64 encoded transaction.
 * @param {string} owner - The address of the account.
 */
function checkTransaction (transaction, owner) {
  let message

  try {
    const bytes = getBase64Encoder().encode(transaction)
    const { messageBytes } = getTransactionDecoder().decode(bytes)
    message = getCompiledTransactionMessageDecoder().decode(messageBytes)
  } catch (error) {
    throw new JupiterVerificationError('Jupiter transaction is malformed.', { cause: error })
  }

  const { header, staticAccounts, instructions } = message

  if (!staticAccounts?.length || !instructions?.length) {
    throw new JupiterVerificationError('Jupiter transaction is malformed.')
  }

  if (staticAccounts[0] !== owner) {
    throw new JupiterVerificationError('Jupiter transaction fee payer does not match the account.')
  }

  if (header.numSignerAccounts !== 1) {
    throw new JupiterVerificationError('Jupiter transaction requires signers other than the account.')
  }

  let callsJupiter = false

  for (const { programAddressIndex } of instructions) {
    const program = staticAccounts[programAddressIndex]

    if (!ALLOWED_PROGRAMS.has(program)) {
      throw new JupiterVerificationError(`Jupiter transaction calls a program that is not allowed: ${program ?? `account #${programAddressIndex}`}.`)
    }

    callsJupiter ||= program === JUPITER_PROGRAM
  }

  if (!callsJupiter) {
    throw new JupiterVerificationError('Jupiter transaction does not call the Jupiter program.')
  }
}
