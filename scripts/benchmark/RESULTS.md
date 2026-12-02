# Spin benchmark results

One sequential local CLI pair on Ubuntu/Linux x86-64 (8 logical CPUs), Node 20.20.2, and PostgreSQL 16 plus a single Kafka KRaft broker from Docker Compose. The load generator, API, and containers shared the host. Each variant used a new 10,000-user fixture, 200 connections, one in-flight request per connection, a 10-second window, and the same 5,000 req/s cap.

| Metric | PostgreSQL row locks | Kafka single writer |
| --- | ---: | ---: |
| Observed responses/s | 589.94 | 1,953.37 |
| Completed responses | 5,923 | 19,690 |
| p50 latency | 304.13 ms | 98.50 ms |
| p95 latency | 515.84 ms | 155.52 ms |
| p99 latency | 757.76 ms | 205.70 ms |
| 5xx / client timeouts | 0 / 0 | 0 / 0 |
| 5xx + transport error rate | 0% | 0% |
| Peak in-use DB connections | 20/20 | 1/20 |
| Peak DB pool waiters | 180 | 0 |
| Sold-out responses | 5,423 | 19,190 |
| Projected awards / remaining stock | 500 / 0 | 500 / 0 |
| Users with negative turns or invalid balance | 0 | 0 |
| Inventory reconciliation | Verified | Verified |

The optimized path returned 3.31× as many responses per second and kept the PostgreSQL pool out of saturation. The baseline exhausted all available pool slots and queued callers, but this run did **not** reach the timeouts or 5xx seen in a larger overload scenario. Neither path reached the configured rate cap. Most spins were sold out, so these figures are not an awards-per-second claim or a production capacity estimate.

## Verification

- PostgreSQL, Redis, and Kafka all reported `healthy` under the existing Compose configuration. Bringing up every optional service via bare `docker compose up -d` was blocked by the MinIO image pull; the benchmark used the relevant Compose services.
- The TypeORM migration completed. An optimized API restart preserved an existing user's turn history: the next spin returned award version 2, and the database reconciled two awards and 498 prizes remaining.
- A separate browser run verified both dashboard buttons, live metrics, and final reconciliation. It displayed 639 vs. 2,672 responses/s and verified 500 projected awards for each path.
- `pnpm build`: five build tasks successful. The existing file-dropzone lint warnings remain.
- `pnpm --filter api test --runInBand src/spin/spin-state.spec.ts`: 3 passed.
- `pnpm -r --if-present --no-bail test --runInBand`: four pre-existing `app.controller.spec.ts` failures, one in each NestJS app. In the base branch those untouched tests also expect `"Hello World!"` while the untouched services return `{"message":"Hello World from NestJS!"}`.
