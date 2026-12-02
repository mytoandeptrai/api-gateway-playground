import type { Metadata } from "next";
import { BenchmarkDashboard } from "./benchmark-dashboard";

export const metadata: Metadata = {
  title: "Spin Concurrency Benchmark",
  description:
    "Compare PostgreSQL row locks with a partitioned Kafka single writer.",
};

export default function BenchmarkPage() {
  return <BenchmarkDashboard />;
}
