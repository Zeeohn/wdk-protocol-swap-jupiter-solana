/**
 * Thrown when a Jupiter quote or swap transaction fails a safety check, so the protocol refuses to
 * sign it. The account never sees a transaction that fails these checks.
 */
export class JupiterVerificationError extends WdkError {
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
    constructor(account: IWalletAccountReadOnly, config?: JupiterProtocolSolanaConfig);
    /**
     * Creates a new interface to the Jupiter swap aggregator for Solana wallet accounts.
     *
     * @overload
     * @param {IWalletAccount} account - The wallet account to use to interact with the protocol.
     * @param {JupiterProtocolSolanaConfig} [config] - The protocol configuration.
     */
    constructor(account: IWalletAccount, config?: JupiterProtocolSolanaConfig);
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
    swap(options: SwapOptions, config?: Pick<JupiterProtocolSolanaConfig, "swapMaxFee">): Promise<SwapResult>;
    /**
     * Gets a Jupiter quote and swap transaction, and checks both against the request.
     *
     * @private
     * @param {SwapOptions} options - The swap's options.
     * @returns {Promise<{ transaction: string, tokenInAmount: bigint, tokenOutAmount: bigint }>} The checked base64 transaction and the quoted amounts.
     */
    private _getSwapTransaction;
    /**
     * Calls the Jupiter swap API.
     *
     * @private
     * @param {string} path - The endpoint path and query.
     * @param {Object} [body] - If set, the request is a POST with this JSON body.
     * @returns {Promise<any>} The parsed JSON response.
     */
    private _request;
}
export type IWalletAccountReadOnly = import("@tetherto/wdk-wallet").IWalletAccountReadOnly;
export type IWalletAccount = import("@tetherto/wdk-wallet").IWalletAccount;
export type SwapProtocolConfig = import("@tetherto/wdk-wallet/protocols").SwapProtocolConfig;
export type SwapOptions = import("@tetherto/wdk-wallet/protocols").SwapOptions;
export type SwapResult = import("@tetherto/wdk-wallet/protocols").SwapResult;
export type JupiterProtocolSolanaConfig = {
    /**
     * - The maximum network fee (in lamports) a swap may cost.
     */
    swapMaxFee?: number | bigint;
    /**
     * - The base url of the Jupiter swap API (default: 'https://api.jup.ag/swap/v1').
     */
    apiUrl?: string;
    /**
     * - An optional Jupiter API key, sent as the 'x-api-key' header.
     */
    apiKey?: string;
    /**
     * - The maximum slippage, in basis points (default: 50).
     */
    slippageBps?: number;
};
export type JupiterSwapQuote = {
    /**
     * - The network fee (in lamports).
     */
    fee: bigint;
    /**
     * - The amount of input tokens to sell (in base unit).
     */
    tokenInAmount: bigint;
    /**
     * - The amount of output tokens to buy (in base unit).
     */
    tokenOutAmount: bigint;
};
import { WdkError } from '@tetherto/wdk-wallet';
import { SwapProtocol } from '@tetherto/wdk-wallet/protocols';
