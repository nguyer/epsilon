import { useEffect, useRef, useState } from "react";
import { t as tr } from "../i18n";
import type { AudioBridge } from "../platform";
import { previewWavMix } from "../audio/usb-preview";
import type { RehearsalEngine } from "../audio/engine";
import { z } from "zod";

const outputs = z.array(
  z.object({
    id: z.string(),
    preview: z.boolean().optional(),
    name: z.string(),
    channels: z.number().int().min(0).max(32),
    rate: z.number().int().nonnegative(),
  }),
);
function testReport(value: unknown) {
  const result = z
    .object({
      peaks: z.array(z.number().min(0).max(1)).min(1).max(32),
      volume: z.number().min(0).max(1),
    })
    .safeParse(value);
  if (!result.success) return;
  const { peaks, volume } = result.data;
  const levels = peaks
    .map(
      (peak, i) =>
        i +
        1 +
        " · " +
        (peak > 0 ? Math.round(20 * Math.log10(peak)) : "−∞") +
        " dBFS",
    )
    .join(" / ");
  return tr("Mix peaks by output: {v0} · System volume: {v1}%", {
    v0: levels,
    v1: Math.round(volume * 100),
  });
}

type Device = z.infer<typeof outputs>[number];

export function AudioDiagnostics({
  bridge,
  preview,
}: {
  bridge: AudioBridge;
  preview?: () => RehearsalEngine;
}) {
  const [devices, setDevices] = useState<Device[]>();
  const [error, setError] = useState(false);
  const [test, setTest] = useState<{
    id: string;
    channel: number;
    report?: string;
    state: "busy" | "failed" | "done";
  }>();
  const controller = useRef<{
    request: AbortController;
    device: Device;
  } | null>(null);
  const version = useRef(0);
  function stop() {
    controller.current?.request.abort();
    controller.current = null;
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
        const active = controller.current?.device;
        if (
          active &&
          !next.some(
            (d) =>
              d.id === active.id &&
              d.channels === active.channels &&
              d.rate === active.rate,
          )
        )
          stop();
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
      const result = await bridge.postMessage({
        action: "test",
        device: id,
        channel,
      });
      if (current === version.current)
        setTest({ id, channel, state: "done", report: testReport(result) });
    } catch {
      if (current === version.current)
        setTest({ id, channel, state: "failed" });
    }
  }
  async function playPreview(device: Device) {
    if (!preview) return;
    const current = ++version.current;
    const request = new AbortController();
    controller.current = { request, device };
    setTest({ id: device.id, channel: 0, state: "busy" });
    try {
      const result = await previewWavMix(
        bridge,
        device,
        preview(),
        request.signal,
      );
      if (current === version.current) {
        controller.current = null;
        const report = testReport(result);
        setTest(
          report
            ? { id: device.id, channel: 0, state: "done", report }
            : undefined,
        );
      }
    } catch {
      if (current === version.current) {
        stop();
        setTest({ id: device.id, channel: 0, state: "failed" });
      }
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
                    {preview && d.preview && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={
                          busy && (test.id !== d.id || test.channel !== 0)
                        }
                        onClick={() => (busy ? stop() : void playPreview(d))}
                      >
                        {busy && test.id === d.id && test.channel === 0
                          ? tr("Stop")
                          : tr("Preview WAV mix from playhead (3 s)")}
                      </button>
                    )}
                    <p role="status">
                      {test?.id === d.id &&
                        (test.channel === 0
                          ? test.state === "done"
                            ? null
                            : busy
                              ? tr("Previewing WAV mix…")
                              : tr(
                                  "Pause playback and check the WAV mix, volume and USB routes.",
                                )
                          : test.state === "failed"
                            ? tr(
                                "Could not route the test tone to this USB output.",
                              )
                            : busy
                              ? tr("Testing output {v0}…", { v0: test.channel })
                              : tr("Last test · Output {v0}", {
                                  v0: test.channel,
                                }))}
                      {test?.id === d.id && test.report && (
                        <span style={{ display: "block" }}>{test.report}</span>
                      )}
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
