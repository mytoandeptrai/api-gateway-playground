import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('spin_user_balance')
export class UserBalance {
  @PrimaryColumn('uuid')
  runId: string;

  @PrimaryColumn('uuid')
  userId: string;

  @Column('integer')
  turns: number;

  @Column('bigint')
  balance: string;

  @Column('integer')
  version: number;
}
