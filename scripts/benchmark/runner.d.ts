export type Mode = "naive" | "optimized";

export interface Metrics {
  mode: Mode;
  runId: string;
  targetRps: number;
  connections: number;
  rps: number;
  elapsedSeconds: number;
  responses: number;
  serverErrors: number;
  clientErrors: number;
  timeouts: number;
  transportErrors: number;
  unexpectedResponses: number;
  errorRate: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  pool: { max: number; peakActive: number; peakWaiting: number };
  outcomes: {
    awarded: number;
    sold_out: number;
    no_turns: number;
    unknown_user: number;
  };
}

export interface Result extends Metrics {
  consistency: { consistent: boolean; awarded: number; remainingStock: number };
  verified: boolean;
}

export type BenchmarkEvent =
  | { type: "progress" | "checking"; metrics: Metrics }
  | { type: "done"; metrics: Result }
  | { type: "error"; message: string };

export function runBenchmark(
  mode: Mode,
  update?: (event: BenchmarkEvent) => void,
  signal?: AbortSignal,
): Promise<Result>;

export function isBenchmarkEnabled(): boolean;
