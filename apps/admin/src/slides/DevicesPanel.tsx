import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { PanelToolbar } from "../SettingsView";
import { useSidebar } from "../Sidebar";
import { ActionPopover } from "../SidebarItemMenu";
import { t as tr } from "../i18n";
export function useDevicesPanel(app: "charts" | "slides") {
  const key = app + "Devices";
  const phone = useSidebar()?.small ?? false;
  const trigger = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  function panel() {
    return trigger.current?.popoverTargetElement as HTMLElement | null;
  }
  const [open, setOpen] = useState(false);
  function closePanel() {
    if (!phone) {
      panel()?.hidePopover();
      return;
    }
    if (history.state?.[key]) history.back();
    else setOpen(false);
  }
  function openPhone() {
    if (!history.state?.[key])
      history.pushState({ ...history.state, [key]: true }, "");
    setOpen(true);
  }
  useLayoutEffect(() => {
    if (!phone) {
      if (history.state?.[key]) history.back();
      return;
    }
    setLayer(
      trigger.current?.closest<HTMLElement>(
        app === "slides" ? ".slides-console" : ".musician-app",
      ) ?? null,
    );
    const sync = () => setOpen(!!history.state?.[key]);
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [phone]);
  useLayoutEffect(() => {
    if (!phone || !open || !layer) return;
    const root =
      app === "slides"
        ? trigger.current?.closest<HTMLElement>(".slides-controller")
        : layer.querySelector<HTMLElement>(".charts-layout");
    const container = scroll.current;
    const wasInert = root?.inert ?? false;
    if (root) root.inert = true;
    back.current?.focus({ preventScroll: true });
    function escape(e: KeyboardEvent) {
      if (
        e.key === "Escape" &&
        !document.querySelector("[popover]:popover-open")
      ) {
        e.preventDefault();
        closePanel();
      }
    }
    window.addEventListener("keydown", escape);
    return () => {
      container
        ?.querySelectorAll<HTMLElement>("[popover]:popover-open")
        .forEach((menu) => menu.hidePopover());
      if (root) root.inert = wasInert;
      window.removeEventListener("keydown", escape);
      trigger.current?.focus({ preventScroll: true });
    };
  }, [phone, open, layer]);
  useEffect(() => {
    if (phone) return;
    const menu = panel();
    const reset = () => {
      setOpen(!!menu?.matches(":popover-open"));
    };
    reset();
    menu?.addEventListener("toggle", reset);
    return () => menu?.removeEventListener("toggle", reset);
  }, [phone]);
  return {
    app,
    phone,
    open,
    closePanel,
    openPhone,
    panel,
    scroll,
    trigger,
    layer,
    back,
  };
}
export function DevicesPanel({
  view,
  label,
  active,
  buttonClass = "toolbar-icon-button local-control-toggle",
  icon,
  children: content,
}: {
  view: ReturnType<typeof useDevicesPanel>;
  label: string;
  active: boolean;
  buttonClass?: string;
  icon: React.ReactElement;
  children: ReactNode;
}) {
  const {
    app,
    phone,
    open,
    closePanel,
    openPhone,
    scroll,
    trigger,
    layer,
    back,
  } = view;
  if (!phone)
    return (
      <ActionPopover
        label={label}
        triggerRef={trigger}
        active={active}
        className={buttonClass}
        icon={icon}
      >
        {content}
      </ActionPopover>
    );
  return (
    <>
      <button
        type="button"
        className={"secondary " + buttonClass}
        ref={trigger}
        aria-label={label}
        title={label}
        aria-pressed={active}
        aria-expanded={open}
        onClick={openPhone}
      >
        {icon}
      </button>
      {layer &&
        createPortal(
          <div className="app-settings-layer">
            <section
              className="app-settings-view local-devices-screen"
              data-open={open}
              inert={!open}
              aria-hidden={!open}
              aria-label={tr("Devices")}
            >
              <PanelToolbar
                app={app}
                title={tr("Devices")}
                label={
                  app === "slides" ? tr("Back to Slides") : tr("Back to Charts")
                }
                back={closePanel}
                buttonRef={back}
              />
              <div ref={scroll} className="app-settings-scroll">
                {content}
              </div>
            </section>
          </div>,
          layer,
        )}
    </>
  );
}
