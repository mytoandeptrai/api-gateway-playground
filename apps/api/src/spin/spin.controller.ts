import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsIn, IsUUID } from 'class-validator';
import type { Request } from 'express';
import { SpinKafka } from './spin-kafka';
import type { SpinMode } from './spin-state';
import { SpinStore } from './spin-store';

class SeedSpinDto {
  @IsIn(['naive', 'optimized'])
  mode: SpinMode;
}

class SpinDto {
  @IsUUID()
  runId: string;

  @IsUUID()
  userId: string;
}

@Injectable()
class LocalBenchmark implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const { remoteAddress } = context
      .switchToHttp()
      .getRequest<Request>().socket;
    if (
      this.config.get<string>('SPIN_BENCHMARK_ENABLED') !== 'true' ||
      !['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(remoteAddress ?? '')
    ) {
      throw new NotFoundException();
    }
    return true;
  }
}

@Controller('api/spin')
@UseGuards(LocalBenchmark)
export class SpinController {
  constructor(
    private readonly store: SpinStore,
    private readonly kafka: SpinKafka,
  ) {}

  @Post('runs')
  async seed(@Body() { mode }: SeedSpinDto) {
    const run = await this.store.seed(mode);
    if (mode === 'optimized') this.kafka.registerRun(run.id);
    return run;
  }

  @Post('naive')
  @HttpCode(200)
  naive(@Body() input: SpinDto) {
    return this.store.naive(
      input.runId.toLowerCase(),
      input.userId.toLowerCase(),
    );
  }

  @Post('optimized')
  @HttpCode(200)
  optimized(@Body() input: SpinDto) {
    return this.kafka.spin(
      input.runId.toLowerCase(),
      input.userId.toLowerCase(),
    );
  }

  @Get('pool')
  pool() {
    return this.store.pool();
  }

  @Get('runs/:id')
  consistency(@Param('id', ParseUUIDPipe) id: string) {
    return this.store.consistency(id);
  }
}
