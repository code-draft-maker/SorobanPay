export interface ChainEventIdentity {
  id?: string;
  txHash?: string;
  transactionHash?: string;
  index?: number;
  eventIndex?: number;
  ledger?: number;
}

export function deriveChainEventKey(event: ChainEventIdentity): string {
  const id = event.id?.trim();
  if (id) return `rpc:${id}`;

  const txHash = (event.txHash ?? event.transactionHash)?.trim();
  const eventIndex = event.eventIndex ?? event.index;
  if (txHash && eventIndex !== undefined) return `chain:${txHash}:${eventIndex}`;

  if (txHash && event.ledger !== undefined) return `chain:${txHash}:${event.ledger}`;
  throw new Error('Chain event identity is missing (event id or transaction hash)');
}
