import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PrizePool } from './prize-pool.entity';
import { SpinController } from './spin.controller';
import { SpinKafka } from './spin-kafka';
import { SpinStore } from './spin-store';
import { UserBalance } from './user-balance.entity';

@Module({
  imports: [TypeOrmModule.forFeature([PrizePool, UserBalance])],
  controllers: [SpinController],
  providers: [SpinKafka, SpinStore],
})
export class SpinModule {}
