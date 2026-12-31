import "./output-screen.css";
import { useLayoutEffect, type RefObject } from "react";
import { platform } from "../platform";

export const nativeOutput =
  platform.host === "ios" || platform.host === "android";

// The output can be a dialog over the controller or a dedicated screen.
// Tie system UI visibility to the mounted view, independent of its media.
export function useOutputScreen(host: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const screen = host.current;
    if (!screen) return;
    let timer: ReturnType<typeof setTimeout>;
    const reveal = () => {
      clearTimeout(timer);
      screen.removeAttribute("data-cursor-idle");
      timer = setTimeout(
        () => screen.setAttribute("data-cursor-idle", ""),
        2000,
      );
    };
    reveal();
    screen.addEventListener("pointermove", reveal);
    screen.addEventListener("pointerenter", reveal);
    return () => {
      clearTimeout(timer);
      screen.removeEventListener("pointermove", reveal);
      screen.removeEventListener("pointerenter", reveal);
      screen.removeAttribute("data-cursor-idle");
    };
  }, [host]);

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
