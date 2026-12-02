export const USER_COUNT = 10_000;
export const INITIAL_TURNS = 10;
export const INITIAL_STOCK = 500;
export const PARTITIONS = 8;
export const BATCH_SIZE = 100;

export type SpinMode = 'naive' | 'optimized';
export type Decision =
  | { outcome: 'awarded'; version: number }
  | { outcome: 'sold_out' | 'no_turns' | 'unknown_user' };

export function userNumber(userId: string): number | undefined {
  const match = /^00000000-0000-4000-8000-(\d{12})$/.exec(userId);
  const value = Number(match?.[1]);
  return value >= 1 && value <= USER_COUNT ? value : undefined;
}

export function userPartition(userId: string): number {
  return (userNumber(userId) ?? 0) % PARTITIONS;
}

export function partitionStock(partition: number): number {
  return (
    Math.floor(INITIAL_STOCK / PARTITIONS) +
    Number(partition < INITIAL_STOCK % PARTITIONS)
  );
}

export function decide(stock: number, turns: number | undefined): Decision {
  if (turns === undefined) return { outcome: 'unknown_user' };
  if (stock === 0) return { outcome: 'sold_out' };
  if (turns === 0) return { outcome: 'no_turns' };
  return { outcome: 'awarded', version: INITIAL_TURNS - turns + 1 };
}

export class PartitionState {
  private remaining: number;
  private readonly versions: Map<string, number>;
  private readonly winners: Map<string, number>;

  constructor(partition: number, current?: PartitionState) {
    this.remaining = current?.remaining ?? partitionStock(partition);
    this.versions = new Map(current?.versions);
    this.winners = new Map(current?.winners);
  }

  spin(userId: string, requestId: string): Decision {
    const previous = this.winners.get(requestId);
    if (previous !== undefined)
      return { outcome: 'awarded', version: previous };
    const turns =
      userNumber(userId) === undefined
        ? undefined
        : INITIAL_TURNS - (this.versions.get(userId) ?? 0);
    const result = decide(this.remaining, turns);
    if (result.outcome === 'awarded') {
      this.versions.set(userId, result.version);
      this.winners.set(requestId, result.version);
      if (--this.remaining === 0) this.versions.clear();
    }
    return result;
  }
}
