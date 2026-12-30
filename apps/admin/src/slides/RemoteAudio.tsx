import { useEffect, useId, useState } from "react";
import { t as tr } from "../i18n";
import { AppIcon } from "../AppIcon";
import { FadeControl, PlaybackBar } from "../PlaybackBar";
import { MixerChannelName } from "../MixerChannelName";
import { VolumeFader } from "../VolumeFader";
import { RouteOptions } from "../AudioPartRouting";
import { ChartMixerTabs, TrackSelector } from "../musician/ChartMixerTabs";
import { audioState, type AudioAction, type DeskState } from "./audio-desk";
import type { ServiceChannel } from "./service-channel";

export function RemoteAudio({
  channel,
  name,
}: {
  channel: ServiceChannel;
  name?: string;
}) {
  const [state, set] = useState<DeskState>();
  const [expanded, expand] = useState(false);
  const [tab, choose] = useState<"track" | "pad">("track");
  const mixerId = useId();
  useEffect(() => {
    set(undefined);
    function receive(event: Event) {
      const result = audioState.safeParse((event as CustomEvent).detail);
      if (result.success) set(result.data);
    }
    channel.addEventListener("audio", receive);
    return () => channel.removeEventListener("audio", receive);
  }, [channel]);
  useEffect(() => {
    const subscriber = {};
    const subscribe = () => channel.requestMixer(subscriber, expanded);
    subscribe();
    const heartbeat = setInterval(subscribe, 3000);
    return () => {
      clearInterval(heartbeat);
      channel.requestMixer(subscriber, false);
    };
  }, [channel, expanded]);
  if (!state?.bar || !channel.editable) return null;
  const bar = state.bar;
  const device = name ?? state.device;
  const send = (action: AudioAction) =>
    channel.sendAudio(JSON.stringify({ token: state.token, action }));
  const current = tab === "pad" && state.pads ? "pad" : "track";
  const bank = state[current];
  const pads = state.pads;
  return (
    <div className="slides-audio-dock">
      <footer
        className="slides-audio musician-audio"
        aria-label={tr("Audio playback")}
      >
        <span className="slides-playlist-position">
          {device ? tr("Audio on {v0}", { v0: device }) : tr("Audio on host")}
          {state.title ? " · " + state.title : ""}
        </span>
        <section
          className={"player musician-player" + (expanded ? " expanded" : "")}
        >
          <div className="player-mixer-viewport" id={mixerId} inert={!expanded}>
            <div className="player-mixer-panel">
              <ChartMixerTabs
                tab={current}
                choose={choose}
                trackSelector={
                  state.source && (
                    <TrackSelector
                      {...state.source}
                      choose={(id) =>
                        send({ type: "select", bank: "track", id })
                      }
                    />
                  )
                }
                selector={
                  pads && (
                    <select
                      aria-label={tr("Pad")}
                      value={pads.selected}
                      onChange={(e) =>
                        send({
                          type: "select",
                          bank: "pad",
                          id: e.target.value,
                        })
                      }
                    >
                      {pads.choices.map((c) => (
                        <option key={c.id} value={c.id} disabled={c.disabled}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )
                }
              />
              {bank && (
                <div
                  className={
                    "mixer-console" + (current === "pad" ? " pad-mixer" : "")
                  }
                >
                  {[false, true].map((master) => {
                    const strips = bank.channels
                      .filter((c) => (c.id === "master") === master)
                      .map((c) => {
                        const mix = (
                          change: Extract<
                            AudioAction,
                            { type: "mix" }
                          >["change"],
                        ) =>
                          send({
                            type: "mix",
                            bank: current,
                            id: c.id,
                            change,
                          });
                        const mute = (
                          <button
                            type="button"
                            className="mixer-mute"
                            aria-label={tr("Mute {v0}", { v0: c.name })}
                            aria-pressed={c.muted}
                            onClick={() => mix({ muted: !c.muted })}
                          >
                            {master ? tr("MUTE") : tr("M")}
                          </button>
                        );
                        return (
                          <div
                            className={
                              "mixer-track" + (master ? " mixer-master" : "")
                            }
                            key={c.id}
                          >
                            <MixerChannelName name={c.name} />
                            <VolumeFader
                              name={c.name}
                              gain={c.volume}
                              active={expanded}
                              getLevel={() => c.level}
                              getMuted={() => !!c.silent}
                              onChange={(volume) => mix({ volume })}
                            />
                            {master ? (
                              <>
                                {current === "track" ? (
                                  <button
                                    className="mixer-master-output mixer-reconnect secondary"
                                    type="button"
                                    title={tr("Reconnect audio")}
                                    aria-label={tr("Reconnect audio")}
                                    onClick={() => send({ type: "reconnect" })}
                                  >
                                    <AppIcon name="reload" />
                                  </button>
                                ) : (
                                  <span className="mixer-master-output" />
                                )}
                                {mute}
                              </>
                            ) : (
                              <>
                                <label className="output-route">
                                  <span aria-hidden="true">
                                    {c.output}
                                    <AppIcon name="chevronDown" />
                                  </span>
                                  <select
                                    aria-label={tr("{v0} output", {
                                      v0: c.name,
                                    })}
                                    value={c.route}
                                    disabled={bank.locked}
                                    onChange={(e) =>
                                      mix({ route: e.target.value })
                                    }
                                  >
                                    {current === "track" && (
                                      <option value="default">
                                        {tr("Default")}
                                      </option>
                                    )}
                                    <RouteOptions channels={bank.outputs} />
                                  </select>
                                </label>
                                <div className="mixer-channel-buttons">
                                  <button
                                    className="mixer-solo"
                                    type="button"
                                    aria-label={tr("Solo channel {v0}", {
                                      v0: c.name,
                                    })}
                                    aria-pressed={c.solo}
                                    onClick={() => mix({ solo: !c.solo })}
                                  >
                                    {tr("S")}
                                  </button>
                                  {mute}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      });
                    return master ? (
                      strips
                    ) : (
                      <div className="mixer" key="parts">
                        {strips}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          <FadeControl.Provider
            value={{
              start: () => send({ type: "fade" }),
              fading: bar.fading,
              active: bar.active,
            }}
          >
            <PlaybackBar
              dock
              {...bar}
              audioNotice={bar.notice}
              togglePlayback={() =>
                send({ type: bar.playing ? "pause" : "play" })
              }
              stopPlayback={() => send({ type: "stop" })}
              seek={(seconds) => send({ type: "seek", seconds })}
              padActive={state.padActive}
              padButton={
                state.padReady !== undefined && (
                  <button
                    type="button"
                    className="secondary chart-pad-toggle"
                    data-transport="pad"
                    aria-label={tr("Toggle pad playback")}
                    aria-pressed={state.padActive}
                    data-fading={state.padFading}
                    disabled={!state.padReady}
                    onClick={() => send({ type: "padToggle" })}
                  >
                    <AppIcon name="pianoKeys" />
                  </button>
                )
              }
              mixerAvailable={bar.mixer}
              expanded={expanded}
              toggleMixer={() => expand((v) => !v)}
              mixerId={mixerId}
            />
          </FadeControl.Provider>
        </section>
      </footer>
    </div>
  );
}
