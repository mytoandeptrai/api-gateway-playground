import {
  INITIAL_STOCK,
  INITIAL_TURNS,
  PARTITIONS,
  PartitionState,
  partitionStock,
  userPartition,
} from './spin-state';

const user = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('partitioned spin inventory', () => {
  it('gives each user one partition and consumes at most ten turns', () => {
    const id = user(10);
    const state = new PartitionState(userPartition(id));
    for (let i = 1; i <= INITIAL_TURNS; i++) {
      expect(state.spin(id, String(i))).toEqual({
        outcome: 'awarded',
        version: i,
      });
    }
    expect(state.spin(id, 'additional')).toEqual({ outcome: 'no_turns' });
    expect(state.spin(id, '1')).toEqual({ outcome: 'awarded', version: 1 });
    expect(state.spin(user(11_000), 'unknown')).toEqual({
      outcome: 'unknown_user',
    });
  });

  it('conserves the global prize pool across partition-local allocations', () => {
    let awarded = 0;
    for (let partition = 0; partition < PARTITIONS; partition++) {
      const state = new PartitionState(partition);
      for (let i = 1; i <= partitionStock(partition); i++) {
        const id = user(i * PARTITIONS + partition);
        expect(userPartition(id)).toBe(partition);
        expect(state.spin(id, id).outcome).toBe('awarded');
        awarded++;
      }
      const id = user(999 * PARTITIONS + partition);
      expect(state.spin(id, id).outcome).toBe('sold_out');
    }
    expect(awarded).toBe(INITIAL_STOCK);
  });

  it('stages writes independently until the Kafka batch is accepted', () => {
    const id = user(10);
    const partition = userPartition(id);
    const committed = new PartitionState(partition);
    const draft = new PartitionState(partition, committed);
    expect(draft.spin(id, 'one')).toEqual({ outcome: 'awarded', version: 1 });
    expect(committed.spin(id, 'two')).toEqual({
      outcome: 'awarded',
      version: 1,
    });
    expect(draft.spin(id, 'three')).toEqual({ outcome: 'awarded', version: 2 });
  });
});
