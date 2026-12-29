import {
  Children,
  isValidElement,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

type Row = { node: ReactElement; index: number };
const duration = 210;

// Retain removed rows just long enough to animate out. Inert rows cannot
// receive a second click, including while the host refreshes the roster.
export function DeviceMotion({
  children,
  step,
  active = true,
}: {
  children: ReactNode;
  step?: number;
  active?: boolean;
}) {
  const nodes = Children.toArray(children).filter(isValidElement);
  const previous = useRef({ nodes, step });
  const [exit, setExit] = useState<{ removed: Row[]; back: boolean } | null>(
    null,
  );
  const frame = useRef<HTMLDivElement>(null);
  const page = step !== undefined;
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { nodes, step };
    if (
      before.nodes.length === nodes.length &&
      nodes.every((node, i) => node.key === before.nodes[i].key)
    )
      return;
    if (
      !active ||
      !frame.current?.getClientRects().length ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      if (exit) setExit(null);
      return;
    }
    if (!page) {
      const rows = frame.current.querySelectorAll<HTMLElement>(
        ":scope > .local-row:not([inert])",
      );
      nodes.forEach((node, index) => {
        if (!before.nodes.some((old) => old.key === node.key)) {
          rows[index]?.animate(
            [
              { gridTemplateRows: "0fr", opacity: 0, translate: "0 -4px" },
              { gridTemplateRows: "1fr", opacity: 1, translate: "0 0" },
            ],
            { duration, easing: "ease-out" },
          );
        }
      });
    }
    const removed = before.nodes.flatMap((node, index) =>
      nodes.some((n) => n.key === node.key) ? [] : [{ node, index }],
    );
    if (removed.length)
      setExit({ removed, back: (before.step ?? 0) > (step ?? 0) });
  });
  useLayoutEffect(() => {
    if (!exit) return;
    const timer = setTimeout(() => setExit(null), duration);
    const el = frame.current;
    let height: Animation | undefined;
    if (page && el) {
      const from =
        el.querySelector<HTMLElement>(":scope > [inert]")?.offsetHeight;
      if (from)
        height = el.animate(
          [{ height: from + "px" }, { height: el.offsetHeight + "px" }],
          { duration, easing: "ease-out" },
        );
      el.closest(".local-control-body")?.parentElement?.scrollTo(0, 0);
    }
    return () => {
      clearTimeout(timer);
      height?.cancel();
    };
  }, [exit, page]);
  const rows = nodes.map((node) => ({ node, leaving: false }));
  for (const { index, node } of exit?.removed ?? []) {
    if (!nodes.some((n) => n.key === node.key))
      rows.splice(index, 0, { node, leaving: true });
  }
  return (
    <div
      ref={frame}
      className={page ? "local-pages" : "local-rows"}
      data-motion={exit ? (exit.back ? "back" : "forward") : undefined}
      style={{ "--local-duration": duration + "ms" } as React.CSSProperties}
    >
      {rows.map(({ node, leaving }) => (
        <div
          key={node.key}
          inert={leaving}
          className={page ? "local-pane" : "local-row"}
        >
          <div>{node}</div>
        </div>
      ))}
    </div>
  );
}
