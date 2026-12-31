import { nativeOutput, useOutputScreen } from "./useOutputScreen";
import {
  confidenceOutput,
  type OutputState,
  type SlideOutput,
} from "@church/slides-model";
import { useRef, useState, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { t as tr } from "../i18n";
import { ConfidenceCanvas } from "./ConfidenceMonitor";
import { outputName } from "./OutputSettings";
import { PresentationAssets, type usePresentationMedia } from "./preparation";
import { SlideCanvas } from "./SlideCanvas";
import { SlidesIcon } from "./SlidesIcon";
import "./remote-output.css";

// The controller stays mounted for peer recovery and owns the shared media
// leases. A modal keeps its shortcuts and controls out of the projected view.
export function RemoteOutput({
  config,
  presentationAudio,
  frame,
  assets,
  exit,
  videoEnded,
}: {
  config?: SlideOutput;
  presentationAudio: boolean;
  frame: OutputState;
  assets: ReturnType<typeof usePresentationMedia>["assets"];
  exit: () => void;
  videoEnded: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  useOutputScreen(screen);
  const [visible, setVisible] = useState(false);
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);
  function reveal() {
    setVisible(true);
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setVisible(false), 3000);
  }
  function full() {
    setVisible(false);
    void screen.current?.requestFullscreen?.().catch(() => {});
  }
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    screen.current?.focus({ preventScroll: true });
    if (!nativeOutput) full();
    return () => {
      clearTimeout(hide.current);
      el.close();
    };
  }, []);
  const name = config ? outputName(config) : tr("Slide outputs");
  const audience = config?.kind === "audience" ? config : undefined;
  return createPortal(
    <dialog
      ref={dialog}
      className="remote-output"
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
    >
      <div
        ref={screen}
        tabIndex={-1}
        className={audience ? "audience-screen" : "confidence-screen"}
        style={{ backgroundColor: audience?.chromaKey }}
        data-controls={visible}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse") reveal();
        }}
        onClick={reveal}
      >
        <PresentationAssets.Provider value={assets}>
          {audience ? (
            <SlideCanvas
              {...frame}
              label={name}
              keyColor={audience.chromaKey}
              playMedia
              mutedMedia={!presentationAudio}
              onVideoEnded={videoEnded}
              videoStartedAt={frame.automation?.videoStartedAt}
              cueKey={
                frame.itemId +
                ":" +
                frame.slideId +
                ":" +
                (frame.media?.kind === "video"
                  ? (frame.timing?.id ?? frame.automation?.videoStartedAt ?? "")
                  : "")
              }
            />
          ) : config?.kind === "confidence" ? (
            <ConfidenceCanvas
              output={confidenceOutput(frame)}
              options={config}
            />
          ) : null}
          {!audience && presentationAudio && frame.media?.kind === "video" && (
            <div className="slide-output-video-relay" aria-hidden="true">
              <SlideCanvas
                {...frame}
                label=""
                playMedia
                onVideoEnded={videoEnded}
                cueKey={
                  frame.itemId + ":" + frame.slideId + ":" + frame.timing?.id
                }
              />
            </div>
          )}
        </PresentationAssets.Provider>
        <div
          className="remote-output-actions"
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={exit}>
            {tr("← Back to controller")}
          </button>
          {!nativeOutput && document.fullscreenEnabled && (
            <button
              type="button"
              aria-label={tr("Full screen")}
              title={tr("Full screen")}
              onClick={full}
            >
              <SlidesIcon name="fullscreen" />
            </button>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
