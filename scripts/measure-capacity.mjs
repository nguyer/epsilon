import { performance } from "node:perf_hooks";
const [url] = process.argv.slice(2);
if (!url || !process.env.CAPACITY_TOKEN)
  throw new Error(
    "Usage: CAPACITY_TOKEN=... node scripts/measure-capacity.mjs https://test-instance.example/api/songs",
  );
const target = new URL(url);
if (
  !["http:", "https:"].includes(target.protocol) ||
  target.username ||
  target.password
)
  throw new Error("Use an HTTP URL without embedded credentials");
const concurrency = Number(process.env.CAPACITY_CONCURRENCY ?? 5);
const duration = Number(process.env.CAPACITY_SECONDS ?? 30);
if (
  !Number.isInteger(concurrency) ||
  concurrency < 1 ||
  concurrency > 100 ||
  !Number.isInteger(duration) ||
  duration < 1 ||
  duration > 300
)
  throw new Error("Concurrency must be 1–100 and duration 1–300 seconds");
const headers = { Authorization: `Bearer ${process.env.CAPACITY_TOKEN}` };
async function metrics() {
  try {
    const response = await fetch(new URL("/api/operations", target), {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    return response.ok ? await response.json() : undefined;
  } catch {
    return undefined;
  }
}
const before = await metrics();
const latencies = [];
const statuses = {};
let started = 0,
  failures = 0;
const begin = performance.now(),
  deadline = begin + duration * 1000;
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (performance.now() < deadline && started < 100000) {
      started++;
      const start = performance.now();
      try {
        const response = await fetch(target, {
          headers,
          signal: AbortSignal.timeout(15000),
          redirect: "error",
        });
        await response.arrayBuffer();
        statuses[response.status] = (statuses[response.status] ?? 0) + 1;
        if (!response.ok) failures++;
      } catch {
        failures++;
        statuses.network = (statuses.network ?? 0) + 1;
      }
      latencies.push(performance.now() - start);
    }
  }),
);
const seconds = (performance.now() - begin) / 1000;
latencies.sort((a, b) => a - b);
const percentile = (fraction) =>
  latencies[Math.max(0, Math.ceil(latencies.length * fraction) - 1)] ?? 0;
console.log(
  JSON.stringify(
    {
      concurrency,
      seconds,
      requests: started,
      failures,
      statuses,
      requestsPerSecond: started / seconds,
      latencyMs: {
        p50: percentile(0.5),
        p95: percentile(0.95),
        max: latencies.at(-1) ?? 0,
      },
      before,
      after: await metrics(),
    },
    null,
    2,
  ),
);
if (failures) process.exitCode = 1;
