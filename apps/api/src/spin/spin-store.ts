import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityTarget, ObjectLiteral } from 'typeorm';
import { PrizePool } from './prize-pool.entity';
import { UserBalance } from './user-balance.entity';
import {
  Decision,
  INITIAL_STOCK,
  INITIAL_TURNS,
  SpinMode,
  USER_COUNT,
  decide,
} from './spin-state';

export interface Award {
  runId: string;
  userId: string;
  version: number;
}

@Injectable()
export class SpinStore {
  constructor(private readonly db: DataSource) {}

  private table<T extends ObjectLiteral>(entity: EntityTarget<T>) {
    const { schema, tableName } = this.db.getMetadata(entity);
    return (schema ? [schema, tableName] : [tableName])
      .map((identifier) => this.db.driver.escape(identifier))
      .join('.');
  }

  async seed(mode: SpinMode) {
    const id = randomUUID();
    await this.db.transaction(async (tx) => {
      await tx.insert(PrizePool, {
        id,
        mode,
        name: 'Benchmark prize',
        remainingStock: INITIAL_STOCK,
        version: 0,
      });
      await tx.query(
        `INSERT INTO ${this.table(UserBalance)} ("runId", "userId", turns, balance, version)
         SELECT $1, ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, $2, 0, 0
         FROM generate_series(1, $3) AS i`,
        [id, INITIAL_TURNS, USER_COUNT],
      );
    });
    return {
      id,
      userCount: USER_COUNT,
      initialTurns: INITIAL_TURNS,
      initialStock: INITIAL_STOCK,
    };
  }

  async naive(runId: string, userId: string): Promise<Decision> {
    return this.db.transaction(async (tx) => {
      const pool = await tx.findOne(PrizePool, {
        where: { id: runId, mode: 'naive' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!pool) throw new NotFoundException('Naive spin run not found');
      const user = await tx.findOne(UserBalance, {
        where: { runId, userId },
        lock: { mode: 'pessimistic_write' },
      });
      const result = decide(pool.remainingStock, user?.turns);
      if (result.outcome === 'awarded' && user) {
        await tx.update(
          UserBalance,
          { runId, userId },
          {
            turns: user.turns - 1,
            balance: (BigInt(user.balance) + 1n).toString(),
            version: user.version + 1,
          },
        );
        await tx.update(PrizePool, runId, {
          remainingStock: pool.remainingStock - 1,
          version: pool.version + 1,
        });
      }
      return result;
    });
  }

  async requireOptimizedRun(id: string): Promise<void> {
    if (
      !(await this.db
        .getRepository(PrizePool)
        .existsBy({ id, mode: 'optimized' }))
    ) {
      throw new NotFoundException('Optimized spin run not found');
    }
  }

  async project(awards: Award[]): Promise<void> {
    if (awards.length === 0) return;
    await this.db.query(
      `WITH newest AS (
         SELECT "runId", "userId", max(version) AS version
         FROM jsonb_to_recordset($1::jsonb) AS results("runId" uuid, "userId" uuid, version integer)
         GROUP BY "runId", "userId"
       ), pending AS MATERIALIZED (
         SELECT users."runId", users."userId", users.version AS previous, newest.version
         FROM ${this.table(UserBalance)} AS users
         JOIN newest ON newest."runId" = users."runId" AND newest."userId" = users."userId"
         WHERE users.version < newest.version
         ORDER BY users."runId", users."userId"
         FOR UPDATE OF users
       ), applied AS (
         UPDATE ${this.table(UserBalance)} AS users
         SET turns = $2 - pending.version, balance = pending.version, version = pending.version
         FROM pending
         WHERE users."runId" = pending."runId" AND users."userId" = pending."userId"
         RETURNING users."runId", pending.version - pending.previous AS delta
       ), totals AS (
         SELECT "runId", sum(delta)::integer AS awarded FROM applied GROUP BY "runId"
       )
       UPDATE ${this.table(PrizePool)} AS pool
       SET "remainingStock" = pool."remainingStock" - totals.awarded,
           version = pool.version + totals.awarded
       FROM totals WHERE pool.id = totals."runId"`,
      [JSON.stringify(awards), INITIAL_TURNS],
    );
  }

  pool() {
    const pool = (
      this.db.driver as unknown as {
        master?: {
          totalCount: number;
          idleCount: number;
          waitingCount: number;
          options: { max: number };
        };
      }
    ).master;
    if (!pool)
      throw new ServiceUnavailableException('PostgreSQL pool is unavailable');
    return {
      max: pool.options.max,
      active: pool.totalCount - pool.idleCount,
      waiting: pool.waitingCount,
    };
  }

  async consistency(id: string) {
    const [row] = (await this.db.query(
      `SELECT pool."remainingStock" AS "remainingStock", pool.version AS "poolVersion",
              count(*)::int AS "users", count(*) FILTER (WHERE users.turns < 0)::int AS "negativeTurns",
              count(*) FILTER (WHERE users.turns + users.version <> $2 OR
                  users.balance <> users.version OR users.turns > $2)::int AS "invalidUsers",
              ($2 * count(*) - sum(users.turns))::int AS "consumedTurns",
              sum(users.balance)::int AS "awardedBalance"
       FROM ${this.table(PrizePool)} AS pool
       JOIN ${this.table(UserBalance)} AS users ON users."runId" = pool.id
       WHERE pool.id = $1 GROUP BY pool.id`,
      [id, INITIAL_TURNS],
    )) as Array<{
      remainingStock: number;
      poolVersion: number;
      users: number;
      negativeTurns: number;
      invalidUsers: number;
      consumedTurns: number;
      awardedBalance: number;
    }>;
    if (!row) throw new NotFoundException('Spin run not found');
    const awarded = INITIAL_STOCK - row.remainingStock;
    return {
      ...row,
      awarded,
      consistent:
        row.users === USER_COUNT &&
        row.negativeTurns === 0 &&
        row.invalidUsers === 0 &&
        awarded >= 0 &&
        awarded <= INITIAL_STOCK &&
        row.awardedBalance === awarded &&
        row.consumedTurns === awarded &&
        row.poolVersion === awarded,
    };
  }
}
