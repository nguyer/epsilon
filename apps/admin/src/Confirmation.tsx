import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Modal, ModalPresence } from "./slides/Modal";
import { t as tr } from "./i18n";

const ConfirmationContext = createContext<
  (message: string) => Promise<boolean>
>(async (message) => window.confirm(message));

export function useConfirmation() {
  return useContext(ConfirmationContext);
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const resolve = useRef<((confirmed: boolean) => void) | null>(null);
  const [request, setRequest] = useState<{
    message: string;
    host: Element;
  } | null>(null);

  function ask(message: string) {
    if (resolve.current) return Promise.resolve(false);
    // An active presentation can remain mounted in an inert background workspace.
    const active = document.activeElement?.closest(
      ".slides-app, .platform-app, .epsilon-shell",
    );
    const host =
      (active && !active.closest("[inert]") ? active : null) ??
      Array.from(
        document.querySelectorAll(
          ".slides-app[data-appearance], .platform-app[data-appearance], .epsilon-shell",
        ),
      ).find((node) => !node.closest("[inert]")) ??
      document.body;
    return new Promise<boolean>((answer) => {
      resolve.current = answer;
      setRequest({ message, host });
    });
  }

  function respond(confirmed: boolean) {
    const answer = resolve.current;
    resolve.current = null;
    setRequest(null);
    answer?.(confirmed);
  }

  return (
    <ConfirmationContext.Provider value={ask}>
      {children}
      <ModalPresence>
        {request &&
          createPortal(
            <Modal title={request.message} close={() => respond(false)} alert>
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary"
                  autoFocus
                  onClick={() => respond(false)}
                >
                  {tr("Cancel")}
                </button>
                <button type="button" onClick={() => respond(true)}>
                  {tr("Confirm")}
                </button>
              </div>
            </Modal>,
            request.host,
          )}
      </ModalPresence>
    </ConfirmationContext.Provider>
  );
}
