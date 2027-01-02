import { useSyncExternalStore } from "react";
import { useSyncStatus } from "./offline/PlanSync";
import { transferEvents, transferPercent } from "./offline/transfers";
import { UploadBar } from "./UploadProgress";
import { t as tr } from "./i18n";

function subscribe(change: () => void) {
  transferEvents.addEventListener("bytes", change);
  return () => transferEvents.removeEventListener("bytes", change);
}

export function SongUploadProgress({ id }: { id: string }) {
  const { uploads } = useSyncStatus();
  const transfer = uploads.items.find((t) => t.id === id);
  const live = useSyncExternalStore(subscribe, () => transferPercent(id));
  if (!transfer) return null;
  return (
    <UploadBar
      name={transfer.name}
      percent={live ?? Math.floor((100 * transfer.offset) / transfer.bytes)}
      status={
        transfer.error
          ? tr("Upload failed.")
          : live === undefined
            ? tr("Pending upload")
            : undefined
      }
    />
  );
}
