import { useEffect, useRef, useState } from "react";
import { t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import { createUploadBatch, type UploadBatch } from "./upload-batch";
import "./upload-progress.css";

export function UploadBar({
  name,
  percent,
  status,
}: {
  name: string;
  percent?: number;
  status?: string;
}) {
  return (
    <div className="upload-meter">
      <div>
        <span title={name}>{name}</span>
        <small>
          {status ??
            (percent === undefined
              ? tr("Preparing…")
              : percent === 100
                ? tr("Saving…")
                : percent + "%")}
        </small>
      </div>
      <progress
        aria-label={tr("Uploading") + " " + name}
        max={100}
        value={percent}
      />
    </div>
  );
}

export function useUploadBatch() {
  const [batch, set] = useState<UploadBatch>();
  return {
    batch,
    begin: (files: File[]) => createUploadBatch(files, set),
    clear: () => set(undefined),
  };
}

export function UploadPlaceholders({
  batch,
  layout,
}: {
  batch?: UploadBatch;
  layout: "slide" | "gallery" | "list";
}) {
  const active = useRef<HTMLDivElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [batch?.index]);
  if (!batch) return null;
  return (
    <>
      {batch.names.map((name, i) => {
        if (name === null) return null;
        const cancel = batch.cancel &&
          (i > batch.index || (i === batch.index && batch.percent !== 100)) && (
            <button
              className="upload-cancel"
              type="button"
              title={tr("Cancel upload")}
              aria-label={tr("Cancel upload") + " " + name}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                batch.cancel?.(i);
              }}
            >
              <AppIcon name="close" />
            </button>
          );
        const ref = i === batch.index ? active : undefined;
        const meter = (
          <UploadBar
            name={name}
            percent={
              i === batch.index ? batch.percent : i < batch.index ? 100 : 0
            }
            status={
              i > batch.index
                ? tr("Pending upload")
                : i < batch.index
                  ? tr("Ready")
                  : undefined
            }
          />
        );
        return layout === "slide" ? (
          <div key={i} ref={ref} className="upload-slide slide-tile">
            <div className="slide-canvas">{meter}</div>
            <span>
              {i < batch.index
                ? tr("Ready")
                : i > batch.index
                  ? tr("Pending upload")
                  : tr("Uploading…")}
            </span>
            {cancel}
          </div>
        ) : (
          <div key={i} ref={ref} className={"upload-slot upload-" + layout}>
            {meter}
            {cancel}
          </div>
        );
      })}
    </>
  );
}
