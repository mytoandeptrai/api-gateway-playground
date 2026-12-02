import {
  isBenchmarkEnabled,
  runBenchmark,
} from "../../../../../scripts/benchmark/runner";
import type { BenchmarkEvent } from "../../../../../scripts/benchmark/runner";

export const runtime = "nodejs";

let running = false;

export async function POST(request: Request) {
  if (!isBenchmarkEnabled()) {
    return Response.json(
      { message: "Local benchmarks are disabled." },
      { status: 404 },
    );
  }
  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    !request.headers.get("content-type")?.startsWith("application/json")
  ) {
    return Response.json(
      { message: "Use the local dashboard to start a run." },
      { status: 403 },
    );
  }
  const body = await request.json().catch(() => null);
  const mode = body?.mode;
  if (mode !== "naive" && mode !== "optimized") {
    return Response.json(
      { message: "Unknown benchmark mode." },
      { status: 400 },
    );
  }
  if (running) {
    return Response.json(
      { message: "Another benchmark is running." },
      { status: 409 },
    );
  }
  running = true;
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  request.signal.addEventListener("abort", onAbort, { once: true });
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: BenchmarkEvent) => {
        if (!abort.signal.aborted)
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      try {
        const metrics = await runBenchmark(mode, send, abort.signal);
        send({ type: "done", metrics });
      } catch (error) {
        send({
          type: "error",
          message: error instanceof Error ? error.message : "Benchmark failed.",
        });
      } finally {
        running = false;
        request.signal.removeEventListener("abort", onAbort);
        if (!abort.signal.aborted) controller.close();
      }
    },
    cancel: onAbort,
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
    },
  });
}
