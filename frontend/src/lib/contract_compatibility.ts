import {
  Contract,
  scValToNative,
  SorobanRpc,
  TransactionBuilder,
  BASE_FEE,
} from '@stellar/stellar-sdk';

export const SUPPORTED_CONTRACT_SCHEMA_VERSION = 1;

export type ContractSchemaStatus =
  | { status: 'compatible'; schemaVersion: number }
  | { status: 'incompatible'; schemaVersion: number }
  | { status: 'unverified' };

export function classifyContractSchemaVersion(
  version: unknown,
): ContractSchemaStatus {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    return { status: 'unverified' };
  }

  return version === SUPPORTED_CONTRACT_SCHEMA_VERSION
    ? { status: 'compatible', schemaVersion: version }
    : { status: 'incompatible', schemaVersion: version };
}

export async function checkContractSchemaCompatibility(
  server: SorobanRpc.Server,
  account: Awaited<ReturnType<SorobanRpc.Server['getAccount']>>,
  contractId: string,
  networkPassphrase: string,
): Promise<ContractSchemaStatus> {
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(new Contract(contractId).call('get_schema_version'))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if (!SorobanRpc.Api.isSimulationSuccess(result) || !result.result?.retval) {
    return { status: 'unverified' };
  }

  return classifyContractSchemaVersion(scValToNative(result.result.retval));
}

export async function requireCompatibleContractSchema(
  server: SorobanRpc.Server,
  account: Awaited<ReturnType<SorobanRpc.Server['getAccount']>>,
  contractId: string,
  networkPassphrase: string,
): Promise<void> {
  const compatibility = await checkContractSchemaCompatibility(
    server,
    account,
    contractId,
    networkPassphrase,
  );

  if (compatibility.status === 'compatible') return;

  if (compatibility.status === 'incompatible') {
    throw new Error(
      `The configured SorobanPay contract uses schema ${compatibility.schemaVersion}; ` +
        `this frontend supports schema ${SUPPORTED_CONTRACT_SCHEMA_VERSION}. ` +
        'Update NEXT_PUBLIC_CONTRACT_ID to a compatible deployment or deploy a compatible contract.',
    );
  }

  throw new Error(
    'Could not verify the configured SorobanPay contract schema. Check the contract ID, network, and RPC configuration, then retry.',
  );
}
