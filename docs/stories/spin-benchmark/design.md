# Spin benchmark design

The API service owns both paths and the PostgreSQL read model. The naive path locks the pool and user rows in that order. For the optimized path the decision is to reserve non-transferable stock per user partition rather than introduce a globally contended counter: the eight quotas sum to exactly 500. A writer rebuilds from its ordered Kafka commands, publishes decisions before replying, and never uses PostgreSQL to decide a seeded spin. The asynchronous projector uses monotonically increasing user award versions to make replays idempotent.

See the [contract and operating limits](../../../scripts/benchmark/README.md).
