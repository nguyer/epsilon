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
}: {
  outputs: SlideOutput[];
  themes: Room["outputThemes"];
  output: OutputState;
  assets: ReturnType<typeof usePresentationMedia>["assets"];
  serviceId: string;
  shared?: boolean;
  controlKey: string;
  ready: boolean;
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
                      mutedMedia
                    />
                  ) : ready ? (
                    <ConfidenceCanvas output={confidence} options={config} />
                  ) : (
                    <SlideCanvas {...emptyOutput} label={name} />
                  )}
                  {ready && serviceId && (
                    <a
                      className="audience-popout"
                      href={
                        outputLink(serviceId, config, controlKey, theme) +
                        (shared ? "&shared=1" : "")
                      }
                      target="_blank"
                      rel="noreferrer"
                      aria-label={tr("Open {v0}", { v0: name })}
                      title={tr("Open {v0}", { v0: name })}
                    >
                      <SlidesIcon name="popout" />
                    </a>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {!primaryAudience && reportEnd && output.media?.kind === "video" && (
        <div className="slide-output-video-relay" aria-hidden="true">
          <SlideCanvas
            {...output}
            cueKey={cueKey}
            onVideoEnded={reportEnd}
            label=""
            playMedia
            mutedMedia
          />
        </div>
      )}
    </PresentationAssets.Provider>
  );
}
