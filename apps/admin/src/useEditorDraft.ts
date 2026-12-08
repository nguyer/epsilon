import { useLayoutEffect, useReducer, useRef } from "react";
import { EditorDraft } from "./editor-draft";
export function useEditorDraft<T extends object>(
  identity: string,
  incoming: T,
) {
  const model = useRef<EditorDraft<T> | null>(null);
  if (!model.current) model.current = new EditorDraft(identity, incoming);
  const draft = model.current;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    if (draft.receive(identity, incoming)) redraw();
  });
  return {
    draft: draft.value,
    changed: () => draft.changed,
    setDraft: (value: T) => {
      draft.edit(value);
      redraw();
    },
    saved: (value: Partial<T>) => {
      draft.saved(value);
      redraw();
    },
    discard: () => {
      draft.discard();
      redraw();
    },
  };
}
