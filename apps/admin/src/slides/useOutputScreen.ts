import { useLayoutEffect } from "react";
import { platform } from "../platform";

export const nativeOutput =
  platform.host === "ios" || platform.host === "android";

// The output can be a dialog over the controller or a dedicated screen.
// Tie system UI visibility to the mounted view, independent of its media.
export function useOutputScreen() {
  useLayoutEffect(() => {
    if (!nativeOutput || !platform.video) return;
    const bridge = platform.video;
    const show = (visible: boolean) => {
      void bridge
        .postMessage({ action: "outputScreen", visible })
        .catch(() => {});
    };
    show(true);
    return () => show(false);
  }, []);
}
