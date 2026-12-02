# Spin concurrency benchmark

Each run seeds 10,000 synthetic users with ten turns and zero balance, and a pool of 500 prizes. A win consumes one turn and one prize and increments the user's balance by one. A sold-out decision does not consume a turn.

## Run locally

From the repository root, using Node 20 and pnpm 10.11.0:

```sh
pnpm install
cp apps/api/.env.example apps/api/.env.local   # then set SPIN_BENCHMARK_ENABLED=true
cp apps/web/.env.example apps/web/.env.local   # then set SPIN_BENCHMARK_ENABLED=true
docker compose -f docker/docker-compose.yml up -d postgres redis kafka
pnpm --filter api build
pnpm --filter api exec node ./node_modules/typeorm/cli.js -d dist/database/data-source.js migration:run
pnpm --filter api start:prod
```

The API and its migration CLI read `apps/api/.env.local`, then `apps/api/.env`. Next.js reads `apps/web/.env.local`. The CLI runners need no env file; set `SPIN_API_URL` only if the API is not on `http://127.0.0.1:3001`.

This uses PostgreSQL on 1111, Redis on 1112, and Kafka KRaft on 1115. Run TypeORM against the compiled data source to avoid the existing `ts-node` workspace TypeScript resolution issue. If Kafka reports that its fresh bind mount is not writable, give the local `docker/volumes/kafka_data` directory to UID/GID 1000 (the image's `appuser`) and restart Kafka.

Run the CLI tests **sequentially** from another shell:

```sh
pnpm benchmark:naive
pnpm benchmark:optimized
# Optional: increase the optimized load cap after the same-cap comparison.
SPIN_OPTIMIZED_RPS=10000 pnpm benchmark:optimized
```

Or start the dashboard:

```sh
pnpm --filter web build
pnpm --filter web start --hostname 127.0.0.1
```

Open [http://127.0.0.1:3000/benchmark](http://127.0.0.1:3000/benchmark). The browser streams incremental metrics from the same Autocannon runner as the CLI. Benchmark APIs are disabled by default and intended for loopback use only, not a public deployment.

## How the paths differ

- `POST /api/spin/runs` with `{ "mode": "naive" }` or `{ "mode": "optimized" }` creates a freshly seeded, isolated run. Each spin takes `{ "runId": "...", "userId": "..." }`. Seeded UUIDs have the form `00000000-0000-4000-8000-000000000001` through `00000000-0000-4000-8000-000000010000`.
- `POST /api/spin/naive` locks the prize row and user row with `SELECT … FOR UPDATE` inside one transaction. It still locks them on sold-out requests so the benchmark continues to exercise contention.
- `POST /api/spin/optimized` appends a correlated command to `spin-requests`. The user ID selects one of eight partitions. Partitions 0–3 own 63 prizes each; partitions 4–7 own 62 each. Stock does not move between partitions, so a skewed workload can sell out one partition while others hold unused stock. Each writer applies spins serially for its partition in chunks of up to 100 available messages. It appends its decisions to `spin-results` before responding, without a per-spin database transaction.
- The projector bulk-updates PostgreSQL asynchronously. It applies absolute user award versions and updates the pool only by newly applied award deltas, so replay cannot consume inventory twice. Writers rebuild from the start of the retained command log; the read model is not their authority. The demo retains history and accumulates DB runs. To clear benchmark state, reset both topics and benchmark tables together in a disposable local environment.

## How to read the numbers

Both tests default to 200 HTTP connections, a 10-second window, and a 5,000 req/s Autocannon cap. Set `SPIN_BENCHMARK_SECONDS` (3–60) to change duration, `SPIN_OPTIMIZED_RPS` (5,000–10,000) to change the optimized cap, or `SPIN_API_URL` to override the loopback API origin. A cap is not an achieved rate: one in-flight request per connection means latency can prevent the driver from reaching it.

The runner measures observed HTTP responses/s, completed-response p50/p95/p99, 5xx/client timeouts, 5xx plus transport error rate, and peak active/waiting pool samples taken every 250 ms. Most HTTP 200 responses are sold-out decisions; throughput is not awards/s. After load ends the runner waits up to ten seconds, checks all seeded users, and reconciles consumed turns, balance, and awarded stock. It exits nonzero if stock does not sell out, invariants fail, or required measurement data is missing.

See [measured results](RESULTS.md) and Tuan Le's [#1 - Một triệu người, chỉ một người được đi qua.](https://view-link.cx/RJVT3TL0cLG).
