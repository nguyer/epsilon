import { useEffect } from "react";
import { trackControlPress } from "./control-press";
import { trackInputModality } from "./input-modality";

export function useControlFeedback() {
  useEffect(
    () =>
      trackInputModality(document, (value) => {
        document.documentElement.dataset.inputModality = value;
      }),
    [],
  );
  useEffect(() => trackControlPress(document), []);
}
