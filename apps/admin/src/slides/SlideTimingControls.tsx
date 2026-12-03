import { t as tr } from "../i18n";
import type {
  DeckItem,
  Slide,
  SlideAudioActions,
  SlideTiming,
} from "@church/slides-model";

const defaultCountdown = {
  mode: "duration",
  seconds: 300,
  advance: false,
} as const;

export function SlideTimingControls({
  item,
  slides,
  selected,
  draft,
  disabled,
  change,
}: {
  item: DeckItem;
  slides: Slide[];
  selected?: Slide;
  draft: SlideAudioActions;
  disabled: boolean;
  change: (data: SlideAudioActions) => void;
}) {
  const stale = item.kind === "song" && draft.sourceHash !== item.sourceHash;
  const timing = !stale && draft.timing ? draft.timing : { slides: {} };
  const slideTiming = selected ? timing.slides[selected.id] : undefined;
  const countdown = slideTiming?.countdown;
  const loop = timing.loop;
  const first = slides.findIndex(({ id }) => id === loop?.first);
  const invalid =
    !!draft.timing &&
    (stale ||
      Object.keys(timing.slides).some(
        (id) => !slides.some((s) => s.id === id),
      ) ||
      (!!loop &&
        (first < 0 || slides.findIndex(({ id }) => id === loop.last) < first)));

  function changeTiming(next: SlideAudioActions["timing"]) {
    change({
      ...draft,
      ...(stale
        ? {
            startSlideId: undefined,
            stopSlideId: undefined,
            sourceHash: item.sourceHash,
          }
        : {}),
      timing: next,
    });
  }
  function changeSlide(next: SlideTiming) {
    if (!selected) return;
    const bySlide = { ...timing.slides };
    if (Object.values(next).every((value) => value === undefined))
      delete bySlide[selected.id];
    else bySlide[selected.id] = next;
    changeTiming({ ...timing, slides: bySlide });
  }
  const options = slides.map(({ id, text }, index) => (
    <option key={id} value={id}>
      {tr("Slide {v0}", { v0: index + 1 })}
      {text ? " · " + text.split("\n")[0].slice(0, 40) : ""}
    </option>
  ));
  return (
    <>
      <details className="editor-format format-section" open>
        <summary>{tr(countdown ? "Countdown" : "Timing")}</summary>
        <div className="format-section-body">
          {invalid && (
            <div role="status">
              <p>
                {tr(
                  "Some timing settings refer to slides that changed or were removed.",
                )}
              </p>
              <button
                type="button"
                className="secondary"
                disabled={disabled}
                onClick={() => changeTiming(undefined)}
              >
                {tr("Clear timing settings")}
              </button>
            </div>
          )}
          {selected &&
            (countdown ? (
              <>
                <label>
                  {tr("Countdown to")}
                  <select
                    value={countdown.mode}
                    disabled={disabled}
                    onChange={(event) =>
                      changeSlide({
                        countdown: {
                          ...countdown,
                          mode:
                            event.target.value === "service"
                              ? "service"
                              : "duration",
                        },
                      })
                    }
                  >
                    <option value="duration">{tr("Duration")}</option>
                    <option value="service">
                      {tr("Scheduled service start")}
                    </option>
                  </select>
                </label>
                {countdown.mode === "duration" && (
                  <Seconds
                    key={selected.id}
                    label={tr("Countdown duration (seconds)")}
                    value={countdown.seconds}
                    disabled={disabled}
                    change={(seconds) =>
                      changeSlide({ countdown: { ...countdown, seconds } })
                    }
                  />
                )}
                <label>
                  {tr("At zero")}
                  <select
                    value={countdown.advance ? "advance" : "hold"}
                    disabled={disabled}
                    onChange={(event) =>
                      changeSlide({
                        countdown: {
                          ...countdown,
                          advance: event.target.value === "advance",
                        },
                      })
                    }
                  >
                    <option value="hold">{tr("Hold")}</option>
                    <option value="advance">
                      {tr("Advance to next slide")}
                    </option>
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  {tr("Advance")}
                  <select
                    value={
                      slideTiming?.advanceSeconds === undefined
                        ? "manual"
                        : "delay"
                    }
                    disabled={disabled}
                    onChange={(event) =>
                      changeSlide({
                        ...slideTiming,
                        advanceSeconds:
                          event.target.value === "delay" ? 5 : undefined,
                      })
                    }
                  >
                    <option value="manual">
                      {tr("Manual / loop default")}
                    </option>
                    <option value="delay">{tr("After a delay")}</option>
                  </select>
                </label>
                {slideTiming?.advanceSeconds !== undefined && (
                  <Seconds
                    key={selected.id}
                    label={tr("Delay (seconds)")}
                    value={slideTiming.advanceSeconds}
                    disabled={disabled}
                    change={(advanceSeconds) =>
                      changeSlide({ ...slideTiming, advanceSeconds })
                    }
                  />
                )}
                {selected.media?.kind === "video" && (
                  <label>
                    {tr("When video ends")}
                    <select
                      value={slideTiming?.videoEnd ?? "hold"}
                      disabled={disabled}
                      onChange={(event) => {
                        const result = event.target.value;
                        changeSlide({
                          ...slideTiming,
                          videoEnd:
                            result === "advance" || result === "black"
                              ? result
                              : undefined,
                        });
                      }}
                    >
                      <option value="hold">{tr("Hold last frame")}</option>
                      <option value="advance">
                        {tr("Advance to next slide")}
                      </option>
                      <option value="black">{tr("Black screen")}</option>
                    </select>
                  </label>
                )}
              </>
            ))}
        </div>
      </details>
      {slides.length > 0 && (
        <details className="editor-format format-section" open={!!loop}>
          <summary>{tr("Slide loop")}</summary>
          <div className="format-section-body">
            <label className="format-toggle">
              <input
                type="checkbox"
                checked={!!loop}
                disabled={disabled}
                onChange={(event) =>
                  changeTiming({
                    ...timing,
                    loop: event.target.checked
                      ? {
                          first: selected?.id ?? slides[0].id,
                          last: slides.at(-1)!.id,
                          seconds: 5,
                        }
                      : undefined,
                  })
                }
              />
              {tr("Loop a range of slides")}
            </label>
            {loop && (
              <>
                <label>
                  {tr("First slide")}
                  <select
                    value={loop.first}
                    disabled={disabled}
                    onChange={(event) => {
                      const first = event.target.value;
                      const index = slides.findIndex(({ id }) => id === first);
                      const end = slides.findIndex(
                        ({ id }) => id === loop.last,
                      );
                      changeTiming({
                        ...timing,
                        loop: {
                          ...loop,
                          first,
                          last: end < index ? first : loop.last,
                        },
                      });
                    }}
                  >
                    {options}
                  </select>
                </label>
                <label>
                  {tr("Last slide")}
                  <select
                    value={loop.last}
                    disabled={disabled}
                    onChange={(event) =>
                      changeTiming({
                        ...timing,
                        loop: { ...loop, last: event.target.value },
                      })
                    }
                  >
                    {options.slice(Math.max(first, 0))}
                  </select>
                </label>
                <Seconds
                  label={tr("Default time per slide (seconds)")}
                  value={loop.seconds}
                  disabled={disabled}
                  change={(seconds) =>
                    changeTiming({ ...timing, loop: { ...loop, seconds } })
                  }
                />
              </>
            )}
          </div>
        </details>
      )}
    </>
  );
}

function Seconds({
  label,
  value,
  disabled,
  change,
}: {
  label: string;
  value: number;
  disabled: boolean;
  change: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={1}
        max={86400}
        step={1}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const seconds = event.target.valueAsNumber;
          if (Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400)
            change(seconds);
        }}
      />
    </label>
  );
}

export { defaultCountdown };
