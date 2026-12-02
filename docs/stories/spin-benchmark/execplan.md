# Spin benchmark plan

This high-risk story touches a data model, Kafka, a public request shape, and a new verification path. Keep it local-only and make the migration additive. Seed one immutable mode per run; implement the locking baseline and Kafka writer/projector; expose the same runner in the CLI and web; record build, test, and measured outcomes. No existing business records or service routes change.
