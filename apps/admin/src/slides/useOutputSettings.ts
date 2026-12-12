import { useMemo } from "react";
import { outputFromLink, type SlideOutput } from "./output-settings";

export function useOutputFromLink<Kind extends SlideOutput["kind"]>(
  kind: Kind,
  outputs: SlideOutput[] | undefined,
) {
  const hash = location.hash;
  const output = useMemo(
    () => outputFromLink(hash, outputs, kind),
    [hash, outputs, kind],
  );
  return output?.kind === kind
    ? (output as Extract<SlideOutput, { kind: Kind }>)
    : undefined;
}
