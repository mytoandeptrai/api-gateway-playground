import { QueryRunner, Table } from 'typeorm';
import { SpinBenchmark1780000000000 } from './migrations/1780000000000-SpinBenchmark';

describe('SpinBenchmark migration', () => {
  it('skips synchronized tables and still creates a missing table', async () => {
    const existing = new Set(['spin_prize_pool']);
    const createTable = jest.fn(async (table: Table, ifNotExist?: boolean) => {
      expect(table.schema).toBe('benchmark');
      if (existing.has(table.name) && !ifNotExist) {
        throw new Error(`Table already exists: ${table.name}`);
      }
      existing.add(table.name);
    });
    const runner = {
      connection: { options: { schema: 'benchmark' } },
      createTable,
    } as unknown as QueryRunner;
    const migration = new SpinBenchmark1780000000000();

    await migration.up(runner);
    await migration.up(runner);

    expect(existing).toEqual(new Set(['spin_prize_pool', 'spin_user_balance']));
  });
});
