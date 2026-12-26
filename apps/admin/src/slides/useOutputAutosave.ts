import { useEffect, useRef, useState } from "react";
import type { ServiceType } from "@church/planning-model";
import {
  defaultOutputs,
  outputsInput,
  type SlideOutput,
  type SlideTheme,
} from "@church/slides-model";
import { api } from "../api";
import { AutoSave, type SaveStatus } from "./autosave";

type OutputServiceType = ServiceType & { slideOutputs?: SlideOutput[] | null };
type OutputCatalog = {
  types: OutputServiceType[];
  themes: Pick<SlideTheme, "id" | "name">[];
};

const savedStatus: SaveStatus = { state: "saved" };
const savedOutputs = (type?: OutputServiceType) =>
  outputsInput.safeParse(type?.slideOutputs).data ?? defaultOutputs;

export function useOutputAutosave(
  visible: boolean,
  offline: boolean,
  activeTypeId?: string | null,
) {
  const [catalog, setCatalog] = useState<OutputCatalog>();
  const [loadError, setLoadError] = useState("");
  const [typeId, setTypeId] = useState<string>();
  const [draft, setDraft] = useState<{ id: string; outputs: SlideOutput[] }>();
  const [switching, setSwitching] = useState(false);
  const [status, setStatus] = useState<SaveStatus>(savedStatus);
  const writer = useRef<{ id: string; save: AutoSave<SlideOutput[]> }>(null);
  const type = catalog?.types.find(({ id }) => id === (typeId ?? activeTypeId));

  function acceptCatalog(next: OutputCatalog) {
    setCatalog((current) => ({
      ...next,
      types: next.types.map((incoming) => {
        const previous = current?.types.find(({ id }) => id === incoming.id);
        return previous && previous.revision > incoming.revision
          ? previous
          : incoming;
      }),
    }));
  }

  useEffect(() => {
    if (offline) return;
    if (!visible) {
      void writer.current?.save.flush();
      return;
    }
    const request = new AbortController();
    setLoadError("");
    void api<OutputCatalog>("/service-types", "GET", undefined, request.signal)
      .then(acceptCatalog)
      .catch((error: Error) => {
        if (!request.signal.aborted) setLoadError(error.message);
      });
    return () => request.abort();
  }, [visible, offline]);

  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (writer.current?.save.pending || writer.current?.save.writing)
        event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      const save = writer.current?.save;
      if (save) void save.flush().finally(() => save.dispose());
    };
  }, []);

  const hasChanges = () =>
    !!(writer.current?.save.pending || writer.current?.save.writing);
  const flush = () =>
    hasChanges() ? writer.current!.save.flush() : Promise.resolve(true);

  function resetWriter() {
    writer.current?.save.dispose();
    writer.current = null;
    setDraft(undefined);
    setStatus(savedStatus);
  }

  async function selectType(id: string) {
    setSwitching(true);
    try {
      if (!(await flush())) return;
      resetWriter();
      setTypeId(id);
    } finally {
      setSwitching(false);
    }
  }

  function change(outputs: SlideOutput[]) {
    if (!type) return;
    if (
      !writer.current ||
      (!hasChanges() &&
        (writer.current.id !== type.id ||
          writer.current.save.revision !== type.revision))
    ) {
      const { id } = type;
      resetWriter();
      writer.current = {
        id,
        save: new AutoSave<SlideOutput[]>(
          type.revision,
          savedOutputs(type),
          async (data, revision) => {
            const updated = await api<OutputServiceType>(
              `/service-types/${id}/slide-outputs`,
              "PUT",
              { revision, outputs: data },
            );
            setCatalog(
              (current) =>
                current && {
                  ...current,
                  types: current.types.map((entry) =>
                    entry.id === id && entry.revision < updated.revision
                      ? updated
                      : entry,
                  ),
                },
            );
            return updated;
          },
          (next) => {
            setStatus(next);
            if (next.state === "saved") setDraft(undefined);
          },
        ),
      };
    }
    setTypeId(type.id);
    setDraft({ id: type.id, outputs });
    writer.current.save.change(outputs);
  }

  async function reload() {
    setSwitching(true);
    setLoadError("");
    try {
      acceptCatalog(await api<OutputCatalog>("/service-types"));
      resetWriter();
    } catch (error) {
      setLoadError((error as Error).message);
    } finally {
      setSwitching(false);
    }
  }

  return {
    catalog,
    type,
    outputs:
      draft?.id === type?.id && draft ? draft.outputs : savedOutputs(type),
    status,
    loadError,
    switching,
    hasChanges,
    flush,
    selectType,
    change,
    reload,
    retry: () => writer.current?.save.retry(),
  };
}
