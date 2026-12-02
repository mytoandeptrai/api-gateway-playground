# Spin benchmark validation

- Unit: existing API Jest suite covers per-user turn limits, partition quotas, duplicate winners, and isolated batch staging.
- Integration: run the seeded naive and optimized scripts against Compose PostgreSQL, Redis, and Kafka. Assert stock conservation, no negative turns, and award balance reconciliation.
- UI: run the dashboard buttons on the local browser and verify the final cards and DB reconciliation.
- Build and test: run `pnpm build` and `pnpm -r --if-present --no-bail test --runInBand`. [Recorded evidence](../../../scripts/benchmark/RESULTS.md) separates baseline failures from the new suite.
