import {
  confidenceOutput,
  type OutputState,
  type Room,
} from "@church/slides-model";
import { t as tr } from "../i18n";
import { ConfidenceCanvas } from "./ConfidenceMonitor";
import { outputName } from "./OutputSettings";
import { audienceFrame, outputLink, type SlideOutput } from "./output-settings";
import { PresentationAssets, type usePresentationMedia } from "./preparation";
import { SlideCanvas } from "./SlideCanvas";
import { SlidesIcon } from "./SlidesIcon";
import { emptyOutput } from "./offline-presentation";

export function OutputPreviews({
  outputs,
  themes,
  output,
  assets,
  serviceId,
  shared,
  controlKey,
  ready,
  videoEnded,
  presentationAudio,
  showHere,
}: {
  outputs: SlideOutput[];
  themes: Room["outputThemes"];
  output: OutputState;
  assets: ReturnType<typeof usePresentationMedia>["assets"];
  serviceId: string;
  shared?: boolean;
  controlKey: string;
  ready: boolean;
  presentationAudio?: boolean;
  showHere?: (id: string) => void;
  videoEnded: (startedAt: number) => void;
}) {
  const confidence = confidenceOutput(output);
  const videoStartedAt = output.automation?.videoStartedAt;
  const primaryAudience = outputs.find(({ kind }) => kind === "audience");
  const reportEnd =
    videoStartedAt === undefined ? undefined : () => videoEnded(videoStartedAt);
  const cueKey = `${output.itemId}:${output.slideId}:${output.media?.kind === "video" ? (output.timing?.id ?? videoStartedAt ?? "") : ""}`;

  return (
    <PresentationAssets.Provider value={assets}>
      {outputs.length > 0 && (
        <div
          className={`slide-output-previews ${outputs.length > 2 ? "slide-output-grid" : ""}`}
        >
          {outputs.map((config) => {
            const name = outputName(config);
            const label = tr("Open {v0}", { v0: name });
            const popout = {
              className: "audience-popout",
              "aria-label": label,
              title: label,
            };
            const theme =
              config.kind === "audience" && config.themeId
                ? themes?.[config.themeId]
                : undefined;
            return (
              <section key={config.id} className="slide-output-tile">
                <h2
                  className={
                    config.kind === "audience"
                      ? "live-label"
                      : "confidence-preview-label"
                  }
                  title={name}
                >
                  <span>{name}</span>
                </h2>
                <div className="live-preview">
                  {config.kind === "audience" ? (
                    <SlideCanvas
                      {...audienceFrame(output, config, theme)}
                      cueKey={cueKey}
                      keyColor={config.chromaKey}
                      onVideoEnded={
                        config === primaryAudience ? reportEnd : undefined
                      }
                      label={name}
                      playMedia
                      mutedMedia={
                        !presentationAudio || config !== primaryAudience
                      }
                    />
                  ) : ready ? (
                    <ConfidenceCanvas
                      frame={output}
                      videoEnded={
                        !primaryAudience && config === outputs[0]
                          ? reportEnd
                          : undefined
                      }
                      output={confidence}
                      options={config}
                    />
                  ) : (
                    <SlideCanvas {...emptyOutput} label={name} />
                  )}
                  {ready &&
                    serviceId &&
                    (showHere ? (
                      <button
                        type="button"
                        {...popout}
                        onClick={() => showHere(config.id)}
                      >
                        <SlidesIcon name="popout" />
                      </button>
                    ) : (
                      <a
                        {...popout}
                        href={
                          outputLink(serviceId, config, controlKey, theme) +
                          (shared ? "&shared=1" : "")
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        <SlidesIcon name="popout" />
                      </a>
                    ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {!outputs.length && output.media?.kind === "video" && (
        <div className="slide-output-video-relay" aria-hidden="true">
          <SlideCanvas
            {...output}
            cueKey={cueKey}
            onVideoEnded={reportEnd}
            label=""
            playMedia
            mutedMedia={!presentationAudio}
          />
        </div>
      )}
    </PresentationAssets.Provider>
  );
}
