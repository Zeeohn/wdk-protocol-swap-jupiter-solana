import { address } from '@solana/addresses'
import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash
} from '@solana/transaction-messages'
import { compileTransaction, getBase64EncodedWireTransaction } from '@solana/transactions'

export const OWNER = '7Np41oeYqPefeNQEHSv1UDhYrehxin3NStELsSKCT4K2'

export const JUPITER = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'
export const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111'
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const UNKNOWN_PROGRAM = 'BPFLoaderUpgradeab1e11111111111111111111111'

const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N'

export function buildTransaction ({ feePayer = OWNER, programs = [COMPUTE_BUDGET, ATA, JUPITER, TOKEN], extraSigner } = {}) {
  const instructions = programs.map(program => ({
    programAddress: address(program),
    accounts: extraSigner ? [{ address: address(extraSigner), role: 3 }] : [],
    data: new Uint8Array([1, 2, 3])
  }))

  let message = createTransactionMessage({ version: 0 })
  message = setTransactionMessageFeePayer(address(feePayer), message)
  message = setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH, lastValidBlockHeight: 100n }, message)
  message = appendTransactionMessageInstructions(instructions, message)

  return getBase64EncodedWireTransaction(compileTransaction(message))
}
