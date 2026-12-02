const autocannon = require("autocannon");
const { createHistogram, performance } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");

function apiOrigin() {
  const url = new URL(process.env.SPIN_API_URL || "http://127.0.0.1:3001");
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.protocol !== "http:"
  ) {
    throw new Error("SPIN_API_URL must be a loopback HTTP URL");
  }
  return url.origin;
}

function isBenchmarkEnabled() {
  return process.env.SPIN_BENCHMARK_ENABLED === "true";
}

async function api(path, options) {
  const response = await fetch(apiOrigin() + "/api/spin" + path, {
    ...options,
    signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok)
    throw new Error(`Spin API ${path} returned HTTP ${response.status}`);
  return (await response.json()).data;
}

function runOptions(mode) {
  const duration = Number(process.env.SPIN_BENCHMARK_SECONDS || 10);
  const targetRps =
    mode === "naive" ? 5_000 : Number(process.env.SPIN_OPTIMIZED_RPS || 5_000);
  if (!Number.isInteger(duration) || duration < 3 || duration > 60) {
    throw new Error("SPIN_BENCHMARK_SECONDS must be an integer from 3 to 60");
  }
  if (!Number.isInteger(targetRps) || targetRps < 5_000 || targetRps > 10_000) {
    throw new Error("SPIN_OPTIMIZED_RPS must be an integer from 5000 to 10000");
  }
  return { duration, targetRps, connections: 200 };
}

async function runBenchmark(mode, update = () => {}, signal) {
  if (mode !== "naive" && mode !== "optimized")
    throw new Error("Unknown spin mode");
  const { duration, targetRps, connections } = runOptions(mode);
  const { id: runId, userCount } = await api("/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  signal?.throwIfAborted();
  const bodies = Array.from({ length: userCount }, (_, i) =>
    JSON.stringify({
      runId,
      userId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    }),
  );
  const latency = createHistogram({ figures: 3 });
  const outcomes = { awarded: 0, sold_out: 0, no_turns: 0, unknown_user: 0 };
  const pool = { max: 0, peakActive: 0, peakWaiting: 0 };
  let nextUser = 0;
  let responses = 0;
  let serverErrors = 0;
  let clientErrors = 0;
  let transportErrors = 0;
  let timeouts = 0;
  let unexpectedResponses = 0;
  let previousResponses = 0;
  let previousTick = performance.now();
  let sampling = false;
  const started = performance.now();
  const snapshot = (rps) => ({
    mode,
    runId,
    targetRps,
    connections,
    rps,
    elapsedSeconds: (performance.now() - started) / 1_000,
    responses,
    serverErrors,
    clientErrors,
    timeouts,
    transportErrors,
    unexpectedResponses,
    errorRate:
      (serverErrors + transportErrors) /
      Math.max(1, responses + transportErrors),
    p50: latency.count ? latency.percentile(50) / 1_000 : null,
    p95: latency.count ? latency.percentile(95) / 1_000 : null,
    p99: latency.count ? latency.percentile(99) / 1_000 : null,
    pool: { ...pool },
    outcomes: { ...outcomes },
  });
  const samplePool = async () => {
    if (sampling) return;
    sampling = true;
    try {
      const { max, active, waiting } = await api("/pool");
      pool.max = max;
      pool.peakActive = Math.max(pool.peakActive, active);
      pool.peakWaiting = Math.max(pool.peakWaiting, waiting);
    } catch {
      // Retain the previous sample if the control request fails under load.
    } finally {
      sampling = false;
    }
  };
  await samplePool();
  const sampler = setInterval(() => void samplePool(), 250);
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      const instance = autocannon(
        {
          url: apiOrigin() + "/api/spin/" + mode,
          connections,
          pipelining: 1,
          duration,
          timeout: 6,
          overallRate: targetRps,
          requests: [
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              setupRequest(request) {
                request.body = bodies[nextUser++ % bodies.length];
                return request;
              },
              onResponse(status, body) {
                if (status !== 200) return;
                try {
                  const outcome = JSON.parse(body).data.outcome;
                  if (Object.hasOwn(outcomes, outcome)) outcomes[outcome]++;
                  else unexpectedResponses++;
                } catch {
                  unexpectedResponses++;
                }
              },
            },
          ],
        },
        (error, value) => {
          signal?.removeEventListener("abort", stop);
          if (error) reject(error);
          else resolve(value);
        },
      );
      const stop = () => instance.stop();
      signal?.addEventListener("abort", stop, { once: true });
      instance.on("response", (_client, status, _bytes, milliseconds) => {
        responses++;
        if (status >= 500) serverErrors++;
        else if (status !== 200) clientErrors++;
        latency.record(Math.max(1, Math.round(milliseconds * 1_000)));
      });
      instance.on("reqError", (error) => {
        transportErrors++;
        if (error.message === "request timed out") timeouts++;
      });
      instance.on("tick", () => {
        const now = performance.now();
        const rps =
          ((responses - previousResponses) * 1_000) /
          Math.max(1, now - previousTick);
        if (now - previousTick < 500) return;
        previousResponses = responses;
        previousTick = now;
        update({ type: "progress", metrics: snapshot(rps) });
      });
    });
  } finally {
    clearInterval(sampler);
  }
  signal?.throwIfAborted();
  const metrics = snapshot(responses / result.duration);
  metrics.elapsedSeconds = result.duration;
  update({ type: "checking", metrics });
  // Autocannon closes sockets at the duration boundary. Correlated replies
  // and the database projector can still be finishing commands already sent.
  let consistency;
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(500, undefined, { signal });
    consistency = await api("/runs/" + runId);
    if (consistency.remainingStock === 0) break;
  }
  const verified =
    consistency.consistent &&
    consistency.remainingStock === 0 &&
    consistency.awarded >= outcomes.awarded &&
    clientErrors === 0 &&
    unexpectedResponses === 0 &&
    pool.max > 0 &&
    latency.count > 0;
  return { ...metrics, consistency, verified };
}

async function runCli(mode) {
  try {
    const result = await runBenchmark(mode, (event) => {
      if (event.type !== "progress") return;
      const { rps, p95, pool } = event.metrics;
      console.error(
        `${mode}: ${rps.toFixed(0)} req/s, p95 ${p95?.toFixed(1) ?? "—"} ms, pool ${pool.peakActive}/${pool.max}, peak queued ${pool.peakWaiting}`,
      );
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.verified) process.exitCode = 1;
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

module.exports = { isBenchmarkEnabled, runBenchmark, runCli };
