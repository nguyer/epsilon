import { budgetClient } from "./budget-port";
let budget: ReturnType<typeof budgetClient> | undefined;
import { useStoragePort } from "../platform/files";
import { downloadService } from "./download";

type Job = { user: string; service: string };
const jobs = new Map<string, Job>();
let running = false;
let active: { service: string; controller: AbortController } | undefined;

self.onmessage = (event: MessageEvent<Job & { cancel?: boolean }>) => {
  if ("budget" in event.data) {
    budget = budgetClient(event.data.budget as MessagePort);
    return;
  }
  if ("storage" in event.data)
    return useStoragePort(event.data.storage as MessagePort);
  if (event.data.cancel) {
    jobs.delete(event.data.service);
    if (active?.service === event.data.service) active.controller.abort();
    return;
  }
  jobs.set(event.data.service, event.data);
  void prepareServices();
};
async function prepareServices() {
  if (running) return;
  running = true;
  try {
    for (const [id, job] of jobs) {
      jobs.delete(id);
      const controller = new AbortController();
      active = { service: id, controller };
      try {
        // Pin this job to the signed-in account even if the login cookie changes.
        const me = await fetch("/api/auth/me", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(10000),
          ]),
        });
        if (!me.ok) throw new Error();
        const account = await me.json();
        if (account.id !== job.user || typeof account.token !== "string")
          throw new Error();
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
          AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]),
          request,
          undefined,
          (progress) => self.postMessage({ service: job.service, progress }),
          undefined,
          undefined,
          budget,
        );
        self.postMessage({ service: job.service, saved: true });
      } catch {
        // Keep the previous complete snapshot. Opening the service again retries.
        if (!controller.signal.aborted)
          self.postMessage({ service: job.service, saved: false });
      } finally {
        active = undefined;
      }
    }
  } finally {
    running = false;
  }
}
