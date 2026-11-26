import { downloadService } from "./download";

type Job = { user: string; service: string };
const jobs = new Map<string, Job>();
let running = false;

self.onmessage = (event: MessageEvent<Job>) => {
  jobs.set(event.data.service, event.data);
  void prepareServices();
};
async function prepareServices() {
  if (running) return;
  running = true;
  try {
    for (const [id, job] of jobs) {
      jobs.delete(id);
      try {
        // Pin this job to the signed-in account even if the login cookie changes.
        const me = await fetch("/api/auth/me", {
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        if (!me.ok) continue;
        const account = await me.json();
        if (account.id !== job.user || typeof account.token !== "string")
          continue;
        const request: typeof fetch = (input, options) => {
          const headers = new Headers(options?.headers);
          headers.set("Authorization", "Bearer " + account.token);
          const timeout = AbortSignal.timeout(120000);
          return fetch(input, {
            ...options,
            credentials: "omit",
            priority: "low",
            headers,
            signal:
              options?.signal && AbortSignal.any
                ? AbortSignal.any([options.signal, timeout])
                : timeout,
          });
        };
        await downloadService(
          job.user,
          job.service,
          AbortSignal.timeout(600000),
          request,
        );
        self.postMessage({ service: job.service, saved: true });
      } catch {
        // Keep the previous complete snapshot. Opening the service again retries.
        self.postMessage({ service: job.service, saved: false });
      }
    }
  } finally {
    running = false;
  }
}
