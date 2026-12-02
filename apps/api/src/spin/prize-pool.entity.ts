import { Column, Entity, PrimaryColumn } from 'typeorm';
import { SpinMode } from './spin-state';

@Entity('spin_prize_pool')
export class PrizePool {
  @PrimaryColumn('uuid')
  id: string;

  @Column('varchar')
  name: string;

  @Column('varchar')
  mode: SpinMode;

  @Column('integer')
  remainingStock: number;

  @Column('integer')
  version: number;
}
