import { useEffect, useRef, useState } from "react";
import { t as tr } from "../i18n";
import type { AudioBridge } from "../platform";
import { z } from "zod";

const outputs = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    channels: z.number().int().min(0).max(32),
    rate: z.number().int().nonnegative(),
  }),
);
type Device = z.infer<typeof outputs>[number];

export function AudioDiagnostics({ bridge }: { bridge: AudioBridge }) {
  const [devices, setDevices] = useState<Device[]>();
  const [error, setError] = useState(false);
  const [test, setTest] = useState<{
    id: string;
    channel: number;
    state: "busy" | "failed" | "done";
  }>();
  const version = useRef(0);
  function stop() {
    version.current++;
    setTest(undefined);
    void bridge.postMessage({ action: "stop" }).catch(() => {});
  }
  useEffect(() => {
    let closed = false,
      loading = false;
    async function refresh() {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const next = outputs.parse(
          await bridge.postMessage({ action: "list" }),
        );
        if (closed) return;
        setError(false);
        setDevices((prev) =>
          JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
        );
        setTest((prev) =>
          next.some((d) => d.id === prev?.id) ? prev : undefined,
        );
      } catch {
        if (!closed) setError(true);
      } finally {
        loading = false;
      }
    }
    function visible() {
      if (document.hidden) stop();
      else void refresh();
    }
    void refresh();
    const timer = setInterval(refresh, 2000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      closed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      stop();
    };
  }, [bridge]);
  async function play(id: string, channel: number) {
    const current = ++version.current;
    setTest({ id, channel, state: "busy" });
    try {
      await bridge.postMessage({ action: "test", device: id, channel });
      if (current === version.current) setTest({ id, channel, state: "done" });
    } catch {
      if (current === version.current)
        setTest({ id, channel, state: "failed" });
    }
  }
  const busy = test?.state === "busy";
  return (
    <section className="app-settings-group usb-diagnostics">
      <h2>{tr("USB audio diagnostics")}</h2>
      {error ? (
        <p role="alert">{tr("Could not read USB outputs.")}</p>
      ) : devices && !devices.length ? (
        <p>{tr("Connect a USB audio interface to test its outputs.")}</p>
      ) : (
        devices && (
          <>
            <p className="muted">
              {tr(
                "Lower the volume before testing. Tap an output to play a short tone.",
              )}
            </p>
            {devices.map((d) => (
              <div key={d.id}>
                <strong>{d.name}</strong>
                {d.channels && d.rate ? (
                  <>
                    <p>
                      {tr("{v0} outputs · {v1} Hz", {
                        v0: d.channels,
                        v1: d.rate,
                      })}
                    </p>
                    <div className="usb-test-grid">
                      {Array.from({ length: d.channels }, (_, i) => {
                        const playing =
                          busy && test.id === d.id && test.channel === i + 1;
                        return (
                          <button
                            key={i}
                            type="button"
                            className="secondary"
                            disabled={busy && !playing}
                            aria-label={
                              playing
                                ? tr("Stop")
                                : tr("Output {v0}", { v0: i + 1 })
                            }
                            onClick={() =>
                              playing ? stop() : void play(d.id, i + 1)
                            }
                          >
                            {playing ? tr("Stop") : i + 1}
                          </button>
                        );
                      })}
                    </div>
                    <p role="status">
                      {test?.id === d.id &&
                        (test.state === "failed"
                          ? tr(
                              "Could not route the test tone to this USB output.",
                            )
                          : busy
                            ? tr("Testing output {v0}…", { v0: test.channel })
                            : tr("Last test · Output {v0}", {
                                v0: test.channel,
                              }))}
                    </p>
                  </>
                ) : (
                  <p>
                    {tr("The device did not report a usable output format.")}
                  </p>
                )}
              </div>
            ))}
          </>
        )
      )}
    </section>
  );
}
