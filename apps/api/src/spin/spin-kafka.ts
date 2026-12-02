import {
  GatewayTimeoutException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  Consumer,
  EachBatchPayload,
  Kafka,
  logLevel,
  Message,
  Producer,
} from 'kafkajs';
import {
  BATCH_SIZE,
  Decision,
  PARTITIONS,
  PartitionState,
  userPartition,
} from './spin-state';
import { Award, SpinStore } from './spin-store';

const REQUESTS = 'spin-requests';
const RESULTS = 'spin-results';
const MAX_PENDING = 4_000;

interface Command {
  requestId: string;
  runId: string;
  userId: string;
}

type Result = Command & Decision;
type Awaiting = {
  resolve: (decision: Decision) => void;
  reject: (reason: Error) => void;
};

@Injectable()
export class SpinKafka
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(SpinKafka.name);
  private readonly pending = new Map<string, Awaiting>();
  private readonly validRuns = new Map<string, Promise<void>>();
  private readonly partitions = new Map<
    number,
    { offset: bigint; runs: Map<string, PartitionState> }
  >();
  private consumers: Consumer[] = [];
  private producer?: Producer;
  private queue: Command[] = [];
  private scheduled?: NodeJS.Timeout;
  private sending = false;
  private ready = false;

  constructor(
    private readonly config: ConfigService,
    private readonly store: SpinStore,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>('SPIN_BENCHMARK_ENABLED') !== 'true') return;

    const kafka = new Kafka({
      brokers: this.config
        .get<string>('KAFKA_BROKERS', 'localhost:1115')
        .split(','),
      clientId: 'spin-benchmark',
      logLevel: logLevel.ERROR,
    });
    const admin = kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        topics: [
          {
            topic: REQUESTS,
            numPartitions: PARTITIONS,
            replicationFactor: 1,
            configEntries: [
              { name: 'retention.ms', value: '-1' },
              { name: 'retention.bytes', value: '-1' },
            ],
          },
          { topic: RESULTS, numPartitions: PARTITIONS, replicationFactor: 1 },
        ],
      });
      const metadata = await admin.fetchTopicMetadata({
        topics: [REQUESTS, RESULTS],
      });
      if (
        metadata.topics.some((topic) => topic.partitions.length !== PARTITIONS)
      ) {
        throw new Error(`Spin topics must each have ${PARTITIONS} partitions`);
      }
    } finally {
      await admin.disconnect();
    }

    this.producer = kafka.producer({ allowAutoTopicCreation: false });
    await this.producer.connect();
    const consumerOptions = {
      allowAutoTopicCreation: false,
      minBytes: 1,
      maxWaitTimeInMs: 20,
    };
    const writer = kafka.consumer({
      ...consumerOptions,
      groupId: 'spin-single-writers',
    });
    const projector = kafka.consumer({
      ...consumerOptions,
      groupId: 'spin-db-projector',
    });
    // Each API instance must see all replies, not just the partitions it owns.
    const replies = kafka.consumer({
      ...consumerOptions,
      groupId: `spin-replies-${randomUUID()}`,
    });
    this.consumers = [writer, projector, replies];
    await Promise.all(this.consumers.map((consumer) => consumer.connect()));
    await Promise.all([
      writer.subscribe({ topic: REQUESTS, fromBeginning: true }),
      projector.subscribe({ topic: RESULTS, fromBeginning: true }),
      replies.subscribe({ topic: RESULTS, fromBeginning: true }),
    ]);
    await Promise.all([
      writer.run({
        // An owner replays its immutable command partition from the seed after a rebalance.
        autoCommit: false,
        eachBatchAutoResolve: false,
        partitionsConsumedConcurrently: PARTITIONS,
        eachBatch: (batch) => this.write(batch),
      }),
      projector.run({
        eachBatch: async ({ batch, heartbeat }) => {
          for (let i = 0; i < batch.messages.length; i += BATCH_SIZE) {
            const awards: Award[] = [];
            for (const message of batch.messages.slice(i, i + BATCH_SIZE)) {
              const event = this.result(message);
              if (event.outcome === 'awarded') awards.push(event);
            }
            await this.store.project(awards);
            await heartbeat();
          }
        },
      }),
      replies.run({
        eachBatch: async ({ batch, heartbeat }) => {
          for (const message of batch.messages) {
            const event = this.result(message);
            this.pending
              .get(event.requestId)
              ?.resolve(
                event.outcome === 'awarded'
                  ? { outcome: event.outcome, version: event.version }
                  : { outcome: event.outcome },
              );
          }
          await heartbeat();
        },
      }),
    ]);
    this.ready = true;
  }

  async onApplicationShutdown(): Promise<void> {
    this.ready = false;
    clearTimeout(this.scheduled);
    this.queue = [];
    for (const request of this.pending.values())
      request.reject(new ServiceUnavailableException());
    await Promise.all(this.consumers.map((consumer) => consumer.disconnect()));
    await this.producer?.disconnect();
  }

  registerRun(runId: string): void {
    this.cacheRun(runId, Promise.resolve());
  }

  async spin(runId: string, userId: string): Promise<Decision> {
    if (!this.ready || this.pending.size >= MAX_PENDING) {
      throw new ServiceUnavailableException(
        'Spin event ingress is unavailable or full',
      );
    }
    const validated =
      this.validRuns.get(runId) ??
      this.cacheRun(runId, this.store.requireOptimizedRun(runId));
    await validated;
    const requestId = randomUUID();
    let timer: NodeJS.Timeout;
    try {
      return await new Promise<Decision>((resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new GatewayTimeoutException(
                'Spin outcome did not arrive in time',
              ),
            ),
          5_000,
        );
        this.pending.set(requestId, { resolve, reject });
        this.queue.push({ requestId, runId, userId });
        this.scheduled ??= setTimeout(() => {
          this.scheduled = undefined;
          void this.flush();
        }, 2);
      });
    } finally {
      clearTimeout(timer);
      this.pending.delete(requestId);
    }
  }

  private cacheRun(runId: string, validation: Promise<void>) {
    if (this.validRuns.size >= 512) {
      const oldest = this.validRuns.keys().next().value;
      if (oldest !== undefined) this.validRuns.delete(oldest);
    }
    this.validRuns.set(runId, validation);
    void validation.catch(() => {
      if (this.validRuns.get(runId) === validation)
        this.validRuns.delete(runId);
    });
    return validation;
  }

  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.ready && this.queue.length > 0) {
        const commands = this.queue
          .splice(0, BATCH_SIZE)
          .filter(({ requestId }) => this.pending.has(requestId));
        if (commands.length === 0) continue;
        try {
          await this.producer!.send({
            topic: REQUESTS,
            messages: commands.map((command) => ({
              key: command.userId,
              partition: userPartition(command.userId),
              value: JSON.stringify(command),
            })),
          });
        } catch (error) {
          this.logger.error('Could not append the spin request batch', error);
          for (const { requestId } of commands) {
            this.pending
              .get(requestId)
              ?.reject(
                new ServiceUnavailableException('Kafka request append failed'),
              );
          }
        }
      }
    } finally {
      this.sending = false;
    }
  }

  private async write({
    batch,
    resolveOffset,
    heartbeat,
    isRunning,
    isStale,
  }: EachBatchPayload): Promise<void> {
    const partition = batch.partition;
    let state = this.partitions.get(partition);
    if (!state || batch.firstOffset() === '0') {
      state = { offset: -1n, runs: new Map() };
      this.partitions.set(partition, state);
    }
    for (let i = 0; i < batch.messages.length; i += BATCH_SIZE) {
      if (!isRunning() || isStale()) return;
      const slice = batch.messages.slice(i, i + BATCH_SIZE);
      const changes = new Map<string, PartitionState>();
      const results: Message[] = [];
      for (const message of slice) {
        if (BigInt(message.offset) <= state.offset) continue;
        const command = JSON.parse(message.value!.toString()) as Command;
        let run = changes.get(command.runId);
        if (!run) {
          run = new PartitionState(partition, state.runs.get(command.runId));
          changes.set(command.runId, run);
        }
        const outcome = run.spin(command.userId, command.requestId);
        results.push({
          key: command.requestId,
          partition,
          value: JSON.stringify({ ...command, ...outcome }),
        });
      }
      if (results.length > 0) {
        await this.producer!.send({ topic: RESULTS, messages: results });
        for (const [id, run] of changes) state.runs.set(id, run);
        state.offset = BigInt(slice[slice.length - 1]!.offset);
      }
      resolveOffset(slice[slice.length - 1]!.offset);
      await heartbeat();
    }
  }

  private result(message: Message): Result {
    return JSON.parse(message.value!.toString()) as Result;
  }
}
