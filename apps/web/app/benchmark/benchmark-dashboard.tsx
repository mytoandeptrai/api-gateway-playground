"use client";

import { BarChart3, Database, GitBranch, Play } from "lucide-react";
import { useState } from "react";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import type {
  BenchmarkEvent,
  Metrics,
  Mode,
  Result,
} from "../../../../scripts/benchmark/runner";

const variants = {
  naive: {
    title: "Naive DB locking",
    description:
      "Every request holds a connection while it locks the shared prize row and the user balance.",
    icon: Database,
  },
  optimized: {
    title: "LMAX single writer via Kafka",
    description:
      "Partition-local state handles spins in memory; PostgreSQL receives batches of winners asynchronously.",
    icon: GitBranch,
  },
};

type Run = {
  metrics?: Metrics;
  result?: Result;
  status: string;
  error?: string;
};
const empty: Run = { status: "Ready" };
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const milliseconds = (value: number | null | undefined) =>
  value == null ? "—" : `${value.toFixed(1)} ms`;

export function BenchmarkDashboard() {
  const [active, setActive] = useState<Mode>();
  const [runs, setRuns] = useState<Record<Mode, Run>>({
    naive: empty,
    optimized: empty,
  });

  async function run(mode: Mode) {
    setActive(mode);
    const update = (next: Run) =>
      setRuns((current) => ({ ...current, [mode]: next }));
    update({ status: "Seeding" });
    try {
      const response = await fetch("/api/benchmark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message ?? `HTTP ${response.status}`);
      }
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let rest = "";
      let completed = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (rest + value).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          const event: BenchmarkEvent = JSON.parse(line);
          if (event.type === "error") throw new Error(event.message);
          if (event.type === "done") {
            completed = true;
            update({
              status: event.metrics.verified ? "Verified" : "Check failed",
              metrics: event.metrics,
              result: event.metrics,
            });
          } else {
            update({
              status:
                event.type === "checking" ? "Checking database" : "Running",
              metrics: event.metrics,
            });
          }
        }
      }
      if (!completed)
        throw new Error("The benchmark stream ended before a result arrived.");
    } catch (error) {
      update({
        status: "Failed",
        error: error instanceof Error ? error.message : "Benchmark failed.",
      });
    } finally {
      setActive(undefined);
    }
  }

  return (
    <main className="min-h-screen bg-background">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-12 md:py-16">
        <header className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <BarChart3 className="size-4" aria-hidden /> API Gateway Playground
          </p>
          <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
            Spin concurrency benchmark
          </h1>
          <p className="max-w-2xl text-muted-foreground">
            Same workload, two approaches. Each run starts with 10,000 users,
            ten turns per user, and 500 prizes. Run the tests one at a time so
            they don&apos;t compete for resources.
          </p>
        </header>
        <div className="grid gap-5 md:grid-cols-2">
          {(Object.keys(variants) as Mode[]).map((mode) => {
            const { icon: Icon, title, description } = variants[mode];
            const { metrics, status, result, error } = runs[mode];
            const activeConnections = metrics?.pool.peakActive;
            const max = metrics?.pool.max;
            const saturation =
              max && activeConnections != null
                ? `${activeConnections}/${max} (${Math.round((100 * activeConnections) / max)}%)`
                : "—";
            return (
              <Card key={mode}>
                <CardHeader>
                  <div className="mb-2 flex items-center justify-between">
                    <Icon
                      className="size-5 text-muted-foreground"
                      aria-hidden
                    />
                    <Badge
                      variant={result?.verified ? "default" : "secondary"}
                      role="status"
                    >
                      {status}
                    </Badge>
                  </div>
                  <CardTitle className="text-xl">{title}</CardTitle>
                  <CardDescription>{description}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="rounded-lg bg-muted/50 p-4">
                    <p className="text-sm text-muted-foreground">Throughput</p>
                    <p className="text-3xl font-semibold tabular-nums">
                      {metrics ? number.format(metrics.rps) : "—"}{" "}
                      <span className="text-sm font-normal text-muted-foreground">
                        req/s
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      200 connections ·{" "}
                      {number.format(metrics?.targetRps ?? 5_000)} req/s target
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <Metric
                      title="Latency p50"
                      value={milliseconds(metrics?.p50)}
                    />
                    <Metric
                      title="Latency p95"
                      value={milliseconds(metrics?.p95)}
                    />
                    <Metric
                      title="Latency p99"
                      value={milliseconds(metrics?.p99)}
                    />
                    <Metric title="Peak DB connections" value={saturation} />
                    <Metric
                      title="Peak DB waiters"
                      value={metrics?.pool.peakWaiting ?? "—"}
                    />
                    <Metric
                      title="5xx / timeouts"
                      value={
                        metrics
                          ? `${metrics.serverErrors} / ${metrics.timeouts}`
                          : "—"
                      }
                    />
                    <Metric
                      title="5xx + transport error rate"
                      value={
                        metrics
                          ? `${(metrics.errorRate * 100).toFixed(2)}%`
                          : "—"
                      }
                    />
                    <Metric
                      title="Awards in PostgreSQL"
                      value={
                        result ? `${result.consistency.awarded} / 500` : "—"
                      }
                    />
                  </dl>
                  {result && (
                    <p className="text-sm text-muted-foreground">
                      {number.format(result.outcomes.sold_out)} sold-out
                      responses ·{" "}
                      {result.consistency.consistent
                        ? "Stock and turns reconcile"
                        : "Stock and turns do not reconcile"}
                    </p>
                  )}
                  {error && (
                    <p role="alert" className="text-sm text-destructive">
                      {error}
                    </p>
                  )}
                  <Button
                    type="button"
                    onClick={() => void run(mode)}
                    disabled={active !== undefined}
                  >
                    <Play className="size-4" aria-hidden /> Run {mode} benchmark
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
        <section className="space-y-3 border-t pt-6 text-sm leading-relaxed text-muted-foreground">
          <h2 className="text-lg font-semibold text-foreground">
            Why a single writer changes the bottleneck
          </h2>
          <p>
            The naive endpoint serializes requests at a PostgreSQL row lock.
            Adding more clients does not make that lock release faster; it can
            leave connections occupied and requests waiting for a pool slot. The
            optimized endpoint routes each user to one Kafka partition and
            reserves a share of the 500 prizes for that partition. One writer
            per partition can therefore decide spins without coordinating with
            other writers or locking PostgreSQL. It appends outcomes in batches
            before replying, and a separate consumer applies successful outcomes
            to the database.
          </p>
          <p>
            The stock is small, so most requests in a full run receive a
            sold-out decision. Throughput counts those responses; it does not
            represent prizes awarded per second.
          </p>
          <p>
            Inspired by Tuan Le&apos;s{" "}
            <a
              href="https://view-link.cx/RJVT3TL0cLG"
              className="font-medium text-foreground underline underline-offset-4"
            >
              #1 - Một triệu người, chỉ một người được đi qua.
            </a>
          </p>
        </section>
      </div>
    </main>
  );
}

function Metric({ title, value }: { title: string; value: number | string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{title}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}
