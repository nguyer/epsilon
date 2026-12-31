import { useEffect, useLayoutEffect, useState } from "react";
import { accountDisplayName } from "../access";
import { useCurrentUser } from "../auth";
import { t as tr } from "../i18n";
import { DevicesPanel, useDevicesPanel } from "../slides/DevicesPanel";
import { platform } from "../platform";
import { appStorage } from "../platform/preferences";
import { currentDeviceKind, deviceName } from "../DeviceName";
import { DeviceTrust } from "../slides/local-trust";
import type { State, SlidesBridge } from "../slides/LocalControl";
import { DevicesIcon, DeviceRow, SearchRadar } from "../slides/DeviceLabels";
import { TrackStatus } from "../slides/TrackStatus";
import type { TrackTime } from "../slides/track-time";
import type { ChartsPlayback } from "./charts-playback";
import "../slides/local-control.css";

const idle: State = { mode: "idle", hosts: [] };
type Props = { playback: ChartsPlayback; onSession: (session: State) => void };
export function MusicConnection({ playback, onSession }: Props) {
  const user = useCurrentUser();
  return user && platform.localSlides ? (
    <MusicMenu
      key={user.id}
      id={user.id}
      name={accountDisplayName(user)}
      bridge={platform.localSlides}
      playback={playback}
      onSession={onSession}
    />
  ) : null;
}
function MusicMenu({
  id,
  name,
  bridge,
  playback,
  onSession,
}: Props & {
  id: string;
  name: string;
  bridge: SlidesBridge;
}) {
  const view = useDevicesPanel("charts");
  const [state, setState] = useState<State>(idle);
  const [time, setTime] = useState<TrackTime>();
  const { open } = view;
  const [trust] = useState(
    () =>
      new DeviceTrust(
        appStorage(),
        id + ".music",
        deviceName,
        name,
        currentDeviceKind(),
      ),
  );
  const connected = state.mode === "remote";
  const busy = state.joinReport === "busy";
  function send(action: string, value?: unknown) {
    if (!busy)
      void bridge
        .send({ action, value })
        .catch(() => setState({ mode: "failed", hosts: [] }));
  }
  useLayoutEffect(() => {
    onSession(state);
  }, [onSession, state]);
  useLayoutEffect(() => () => onSession(idle), [onSession]);
  const remembered = trust.devices.some(
    (d) => d.key === state.device?.key && d.host === state.peer,
  );
  const engaged =
    open ||
    connected ||
    state.mode === "waiting" ||
    state.mode === "connecting";
  useEffect(() => {
    if (!engaged) return;
    let occupied = false;
    const off = bridge.subscribe(
      (event) => {
        if ("mode" in event) {
          occupied = event.joinReport === "busy";
          setState(event);
        }
      },
      trust,
      "music",
    );
    if (!occupied)
      void bridge
        .send({ action: trust.devices.some((d) => d.host) ? "auto" : "search" })
        .catch(() => setState({ mode: "failed", hosts: [] }));
    return () => {
      off();
      setState(idle);
    };
  }, [engaged, bridge, trust]);
  useEffect(() => {
    if (!connected || !state.musicRole) return;
    let last: TrackTime | undefined;
    function publish() {
      let next = playback.trackTime();
      if (!next && last && last.status !== "stopped" && last.status !== "ended")
        next = { ...last, at: Date.now(), position: 0, status: "stopped" };
      if (
        !next?.serviceId ||
        (last &&
          next.status === last.status &&
          next.trackId === last.trackId &&
          next.itemId === last.itemId &&
          next.position === last.position)
      )
        return;
      last = next;
      setTime(next);
      void bridge.send({ action: "trackTime", value: next });
    }
    publish();
    const off = playback.subscribe(publish);
    const timer = setInterval(publish, 250);
    return () => {
      off();
      clearInterval(timer);
      setTime(undefined);
    };
  }, [connected, state.musicRole, playback, bridge]);
  return (
    <DevicesPanel
      view={view}
      label={tr("Devices")}
      active={connected}

      icon={<DevicesIcon />}
    >
      <div className="local-control-body">
        <div className="local-page">
          <strong>
            {tr("Music")} · {tr("Charts")}
          </strong>
          {connected ? (
            <>
              <strong>{state.title}</strong>
              {state.device && <DeviceRow {...state.device} />}
              <strong>
                {state.musicRole ? tr("Music") : tr("Following Music")}
              </strong>
              <TrackStatus time={state.musicRole ? time : state.trackTime} />
              <button
                className="secondary"
                disabled={state.asking}
                onClick={() => send(remembered ? "forget" : "remember")}
              >
                {state.asking
                  ? tr("Waiting for approval")
                  : remembered
                    ? tr("Forget")
                    : tr("Remember this device")}
              </button>
              <button
                className="secondary local-leave"
                onClick={() => send("stop")}
              >
                {tr("Disconnect")}
              </button>
            </>
          ) : busy ? (
            <p>{tr("Disconnect from Slides before joining from Charts.")}</p>
          ) : state.mode === "search" ? (
            <section className="local-section">
              <strong>{tr("Available sessions")}</strong>
              <div className="local-group local-results">
                {!state.hosts.length && (
                  <div className="local-looking">
                    <SearchRadar />
                    {tr("Looking for presentations…")}
                  </div>
                )}
                {state.hosts.map((host) => {
                  const info = state.details?.[host];
                  return (
                    <button
                      className="secondary local-result"
                      key={host}
                      onClick={() => send("join", host)}
                    >
                      <DeviceRow
                        service={info?.title}
                        name={info?.device || tr("Unknown device")}
                        kind={info?.kind}
                        displayName={info?.username}
                      />
                    </button>
                  );
                })}
              </div>
            </section>
          ) : state.mode === "idle" ? (
            <button className="secondary" onClick={() => send("search")}>
              {tr("Available sessions")}
            </button>
          ) : (
            <>
              {state.mode === "failed" ? (
                <p>{tr("Unable to join the presentation.")}</p>
              ) : state.code ? (
                <>
                  <strong className="local-control-code">
                    {state.code.slice(0, 3)} {state.code.slice(3)}
                  </strong>
                  <p>
                    {tr(
                      "Compare this code on both screens. Approve only if they match.",
                    )}
                  </p>
                </>
              ) : (
                <SearchRadar />
              )}
              <button
                className="secondary"
                onClick={() => {
                  send("stop");
                  send("search");
                }}
              >
                {tr("Back")}
              </button>
            </>
          )}
        </div>
      </div>
    </DevicesPanel>
  );
}
