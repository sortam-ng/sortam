/**
 * Stellar wallet integration — Freighter + fallback instructions
 */

import {
  isConnected,
  getAddress,
  signTransaction,
  getNetwork,
} from '@stellar/freighter-api';
import {
  Contract,
  Networks,
  SorobanRpc,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  Address,
  scValToNative,
} from '@stellar/stellar-sdk';

const SOROBAN_RPC = process.env.NEXT_PUBLIC_SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';
const CONTRACT_ID = process.env.NEXT_PUBLIC_CONTRACT_ID ?? '';
const STELLAR_NETWORK = process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'testnet';

const networkPassphrase =
  STELLAR_NETWORK === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;

const server = new SorobanRpc.Server(SOROBAN_RPC);

// ─── Wallet connection ────────────────────────────────────────────────────────

export async function checkFreighterInstalled(): Promise<boolean> {
  try {
    const connected = await isConnected();
    return connected.isConnected;
  } catch {
    return false;
  }
}

export async function connectWallet(): Promise<string> {
  const installed = await checkFreighterInstalled();
  if (!installed) {
    throw new Error('Freighter wallet not installed. Visit https://freighter.app');
  }
  const addressResult = await getAddress();
  if (addressResult.error) {
    throw new Error(addressResult.error);
  }
  return addressResult.address;
}

export async function getWalletAddress(): Promise<string | null> {
  try {
    const result = await getAddress();
    return result.error ? null : result.address;
  } catch {
    return null;
  }
}

// ─── USDC balance ─────────────────────────────────────────────────────────────

export async function getUsdcBalance(
  walletAddress: string,
  usdcTokenAddress: string
): Promise<number> {
  try {
    const contract = new Contract(usdcTokenAddress);
    const account = await server.getAccount(walletAddress);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase,
    })
      .addOperation(
        contract.call('balance', new Address(walletAddress).toScVal())
      )
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(sim)) return 0;

    const raw = scValToNative(sim.result!.retval) as bigint;
    // USDC has 7 decimal places on Stellar
    return Number(raw) / 10_000_000;
  } catch {
    return 0;
  }
}

// ─── Initiate payment ─────────────────────────────────────────────────────────

export interface InitiatePaymentParams {
  paymentId: string;
  walletAddress: string;
  usdcAmount: number;      // human readable, e.g. 0.65
  billType: string;
  billRef: string;
  billAmountNgn: number;   // NGN kobo (multiply by 100)
}

export async function initiatePayment(
  params: InitiatePaymentParams
): Promise<string> {
  const {
    paymentId, walletAddress, usdcAmount,
    billType, billRef, billAmountNgn,
  } = params;

  // Convert to stroops (7 decimal places)
  const usdcStroops = BigInt(Math.round(usdcAmount * 10_000_000));
  const ngnKobo = BigInt(Math.round(billAmountNgn * 100));

  const account = await server.getAccount(walletAddress);
  const contract = new Contract(CONTRACT_ID);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      contract.call(
        'initiate_payment',
        nativeToScVal(paymentId, { type: 'string' }),
        new Address(walletAddress).toScVal(),
        nativeToScVal(usdcStroops, { type: 'i128' }),
        nativeToScVal(billType, { type: 'string' }),
        nativeToScVal(billRef, { type: 'string' }),
        nativeToScVal(ngnKobo, { type: 'i128' })
      )
    )
    .setTimeout(30)
    .build();

  // Simulate to get fee
  const sim = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed: ${sim.error}`);
  }

  const prepared = SorobanRpc.assembleTransaction(tx, sim).build();
  const xdrToSign = prepared.toXDR();

  // Sign with Freighter
  const signed = await signTransaction(xdrToSign, {
    networkPassphrase,
    address: walletAddress,
  });

  if (signed.error) throw new Error(signed.error);

  // Submit
  const { TransactionBuilder: TB } = await import('@stellar/stellar-sdk');
  const signedTx = TB.fromXDR(signed.signedTxXdr, networkPassphrase);
  const result = await server.sendTransaction(signedTx as any);

  if (result.status === 'ERROR') {
    throw new Error(`Transaction failed: ${JSON.stringify(result.errorResult)}`);
  }

  return result.hash;
}
