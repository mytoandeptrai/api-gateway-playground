import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class SpinBenchmark1780000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    const options = queryRunner.connection.options;
    const schema = 'schema' in options ? options.schema : undefined;
    await queryRunner.createTable(
      new Table({
        schema,
        name: 'spin_prize_pool',
        columns: [
          { name: 'id', type: 'uuid', isPrimary: true },
          { name: 'name', type: 'varchar' },
          { name: 'mode', type: 'varchar' },
          { name: 'remainingStock', type: 'integer' },
          { name: 'version', type: 'integer' },
        ],
      }),
      true,
    );
    await queryRunner.createTable(
      new Table({
        schema,
        name: 'spin_user_balance',
        columns: [
          { name: 'runId', type: 'uuid', isPrimary: true },
          { name: 'userId', type: 'uuid', isPrimary: true },
          { name: 'turns', type: 'integer' },
          { name: 'balance', type: 'bigint' },
          { name: 'version', type: 'integer' },
        ],
      }),
      true,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const options = queryRunner.connection.options;
    const schema = 'schema' in options ? options.schema : undefined;
    for (const name of ['spin_user_balance', 'spin_prize_pool']) {
      await queryRunner.dropTable(new Table({ schema, name }));
    }
  }
}
