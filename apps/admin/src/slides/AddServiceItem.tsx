import { t as tr } from "../i18n";
import { useEffect, useState } from "react";
import type { Song } from "@church/music-model";
import type { ServiceItem, ServiceItemInput } from "@church/planning-model";
import { api } from "../api";
import { ItemForm } from "../ServiceItemForm";
import { Modal } from "./Modal";
export function AddServiceItem({
  cachedSongs,
  revision,
  value,
  template = false,
  busy,
  save,
  reload,
  close,
}: {
  cachedSongs?: Song[];
  revision: number;
  value?: ServiceItem;
  template?: boolean;
  busy: boolean;
  save: (item: ServiceItemInput, revision: number) => Promise<void>;
  reload: () => Promise<number>;
  close: () => void;
}) {
  const [songs, setSongs] = useState<Song[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [conflict, setConflict] = useState(false),
    [expected, setExpected] = useState(revision);
  useEffect(() => {
    if (cachedSongs) {
      setSongs(cachedSongs);
      setLoading(false);
      return;
    }
    let active = true;
    void api<Song[]>("/songs")
      .then((s) => {
        if (active) setSongs(s);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [cachedSongs]);
  return (
    <Modal
      title={tr(value ? "Edit service item" : "Add service item")}
      close={close}
      busy={busy}
    >
      {loading && <p role="status">{tr("Loading songs…")}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {conflict && (
        <button
          className="secondary"
          disabled={busy}
          onClick={async () => {
            try {
              setExpected(await reload());
              setError("");
              setConflict(false);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          {tr("Reload service")}
        </button>
      )}
      {!loading && (
        <ItemForm
          value={value}
          template={template}
          songs={songs}
          useCachedSongs={!!cachedSongs}
          busy={busy || conflict}
          save={async (item) => {
            setError("");
            try {
              await save(item, expected);
              return true;
            } catch (e) {
              setError((e as Error).message);
              setConflict((e as any).status === 409);
              return false;
            }
          }}
        />
      )}
    </Modal>
  );
}
