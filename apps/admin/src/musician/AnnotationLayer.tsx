import { t as tr } from "../i18n";
import { useRef, useState, type PointerEvent } from "react";
import { notesKey, readNotes, writeNotes, type Mark } from "./annotations";
export type Tool = "turn" | "text" | "pen" | "highlight";
export function AnnotationLayer({
  pageKey,
  showControls = true,
  tool,
  text,
  color,
  penOnly,
}: {
  pageKey: string;
  showControls?: boolean;
  tool: Tool;
  text: string;
  color: string;
  penOnly: boolean;
}) {
  const [initial] = useState(() => {
    try {
      return { marks: readNotes(localStorage, pageKey), error: "" };
    } catch {
      return {
        marks: [] as Mark[],
        error: tr(
          "Saved annotations could not be read. They have been preserved. Export browser data before clearing storage.",
        ),
      };
    }
  });
  const [marks, setMarks] = useState(initial.marks),
    [draft, setDraft] = useState<Mark | null>(null),
    [error, setError] = useState(initial.error);
  const saved = useRef<string | null | undefined>(undefined);
  if (saved.current === undefined) {
    try {
      saved.current = localStorage.getItem(notesKey(pageKey));
    } catch {
      saved.current = null;
    }
  }
  const stroke = useRef<{
    id: number;
    mark: Extract<Mark, { points: unknown }>;
  } | null>(null);
  function point(e: PointerEvent<SVGSVGElement>): [number, number] {
    const box = e.currentTarget.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)),
      Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)),
    ];
  }
  function save(next: Mark[]) {
    setMarks(next);
    try {
      if (localStorage.getItem(notesKey(pageKey)) !== saved.current)
        throw new Error(
          tr(
            "Another tab changed this page. Export your notes and reopen the page before editing.",
          ),
        );
      writeNotes(localStorage, pageKey, next);
      saved.current = localStorage.getItem(notesKey(pageKey));
      setMarks(next);
      setError("");
    } catch (e) {
      setError(
        (e as Error).message +
          tr(
            " Annotations were not saved. Storage may be full or unavailable. Export your notes before leaving this page.",
          ),
      );
    }
  }
  function begin(e: PointerEvent<SVGSVGElement>) {
    if (
      tool === "turn" ||
      initial.error ||
      stroke.current ||
      !e.isPrimary ||
      e.button !== 0
    )
      return;
    if (tool !== "text" && penOnly && e.pointerType === "touch") return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "text") {
      if (text.trim())
        save([
          ...marks,
          {
            kind: "text",
            at: point(e),
            text: text.trim().slice(0, 300),
            color,
          },
        ]);
      return;
    }
    const mark = { kind: tool, points: [point(e)], color } as Extract<
      Mark,
      { points: unknown }
    >;
    stroke.current = { id: e.pointerId, mark };
    setDraft(mark);
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const current = stroke.current;
    if (!current || current.id !== e.pointerId) return;
    e.stopPropagation();
    if (current.mark.points.length < 5000) current.mark.points.push(point(e));
    setDraft({ ...current.mark, points: [...current.mark.points] });
  }
  function end(e: PointerEvent<SVGSVGElement>) {
    if (stroke.current?.id !== e.pointerId) return;
    e.stopPropagation();
    const current = stroke.current;
    stroke.current = null;
    setDraft(null);
    save([...marks, current.mark]);
  }
  const display = [...marks, ...(draft ? [draft] : [])];
  return (
    <>
      <svg
        className={`annotation-layer ${tool === "turn" ? "turn" : "editing"}`}
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-label={tr("Music annotations")}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={() => {
          stroke.current = null;
          setDraft(null);
        }}
      >
        {display.map((m, i) =>
          m.kind === "text" ? (
            <text
              key={i}
              x={m.at[0] * 1000}
              y={m.at[1] * 1000}
              fill={m.color}
              fontSize="20"
              fontFamily="sans-serif"
            >
              {m.text}
            </text>
          ) : (
            <polyline
              key={i}
              points={m.points
                .map((p) => `${p[0] * 1000},${p[1] * 1000}`)
                .join(" ")}
              fill="none"
              stroke={m.color}
              strokeWidth={m.kind === "highlight" ? 24 : 2.5}
              opacity={m.kind === "highlight" ? 0.3 : 1}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ),
        )}
      </svg>
      {showControls && (
        <div className="annotation-actions">
          <button
            disabled={!marks.length || !!initial.error}
            onClick={() => save(marks.slice(0, -1))}
          >
            {tr("Undo last mark")}
          </button>
          <button
            onClick={() => {
              const blob = new Blob(
                [
                  JSON.stringify(
                    { pageKey, ...{ version: 1, marks } },
                    null,
                    2,
                  ),
                ],
                { type: "application/json" },
              );
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "music-annotations.json";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            {tr("Export page notes")}
          </button>
          {error && <span role="alert">{error}</span>}
        </div>
      )}
    </>
  );
}
