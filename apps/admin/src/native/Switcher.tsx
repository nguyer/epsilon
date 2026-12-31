import { createRoot } from "react-dom/client";
import { useEffect, useState, useRef } from "react";
import { translate } from "@church/i18n";
import { useControlFeedback } from "../useControlFeedback";
import { AppIcon } from "../AppIcon";
import "../page-slide-over.css";
import "./switcher.css";
import { sortedAccounts } from "./account-order";
import { NativeAccountToolbar } from "./NativeAccountToolbar";

type Entry = {
  id: string;
  name?: string;
  address: string;
  churchName?: string;
  photo?: string;
};
type State = {
  accounts: Entry[];
  current?: string;
  language?: string;
  appearance?: string;
  boundHost?: string;
  loginAddress?: string;
  error?: "address" | "unsupported" | "logout";
};
type Port = { postMessage(value: string): void };
const host = window as Window & {
  webkit?: { messageHandlers: { switcher: Port } };
  switcher?: Port & { onUpdate?: (callback: (model: State) => void) => void };
  updateAccounts?: (s: State) => void;
  switcherBack?: () => void;
};
function send(action: string, value?: string) {
  (host.webkit?.messageHandlers.switcher ?? host.switcher)?.postMessage(
    JSON.stringify({ action, value }),
  );
}

function Switcher({ model }: { model: State }) {
  useControlFeedback();
  const [adding, setAdding] = useState(
    !!model.loginAddress || !model.accounts.length,
  );
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    send("painted");
  }, []);
  useEffect(() => {
    if (adding) input.current?.focus({ preventScroll: true });
  }, [adding]);
  const defaultAddress = model.boundHost ?? "https://";
  const [address, setAddress] = useState(model.loginAddress ?? defaultAddress);
  const [confirm, setConfirm] = useState<Entry>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(model.error);
  const language = (model.language || navigator.language).startsWith("es")
    ? "es"
    : "en";
  const tr = (key: string) => translate(language, key);
  const listTitle = model.current
    ? tr("Switch accounts")
    : tr("Select account");
  const theme =
    model.appearance ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  useEffect(() => {
    document.documentElement.lang = language;
    setBusy(false);
    setConfirm(undefined);
    setError(model.error);
    if (!model.accounts.length) setAdding(true);
  }, [model, language]);
  function back() {
    if (busy) return;
    setError(undefined);
    if (confirm) setConfirm(undefined);
    else if (adding && model.accounts.length) setAdding(false);
    else send("back");
  }
  useEffect(() => {
    host.switcherBack = back;
    return () => {
      delete host.switcherBack;
    };
  });
  const warning = error && (
    <p role="alert">
      {error === "address"
        ? tr("Enter an HTTPS address without a path.")
        : error === "unsupported"
          ? tr(
              "Update Android System WebView to add another account on this server.",
            )
          : tr("Could not sign out. Check your connection and try again.")}
    </p>
  );
  return (
    <div className="platform-app picker" data-appearance={theme}>
      <div className="picker-screen" inert={adding}>
        <NativeAccountToolbar
          title={listTitle}
          label={tr("Back")}
          busy={busy}
          back={model.current ? back : undefined}
        />
        <section aria-label={listTitle}>
          {sortedAccounts(model.accounts, language).map((entry) => (
            <div className="profile-row" key={entry.id}>
              <button
                type="button"
                className="secondary profile-select"
                disabled={busy}
                onClick={() => send("select", entry.id)}
              >
                <span className="user-avatar">
                  {entry.photo?.startsWith("data:image/jpeg;base64,") ? (
                    <img src={entry.photo} alt="" />
                  ) : (
                    <AppIcon name="user" />
                  )}
                </span>
                <span className="identity">
                  <strong>{entry.name || tr("Sign in")}</strong>
                  <span title={entry.address}>
                    {entry.churchName || entry.address}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="secondary profile-exit"
                aria-label={
                  tr("Sign out") + " · " + (entry.name || entry.address)
                }
                title={tr("Sign out")}
                disabled={busy}
                onClick={() => setConfirm(entry)}
              >
                <AppIcon name="exit" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="secondary profile-add"
            onClick={() => {
              setError(undefined);
              setAddress(defaultAddress);
              setAdding(true);
            }}
          >
            <AppIcon name="add" />
            {tr("Add account")}
          </button>

          {!adding && warning}
        </section>
      </div>
      <div className="picker-screen page-slide-over" inert={!adding}>
        <NativeAccountToolbar
          title={tr("Add account")}
          label={tr("Back")}
          busy={busy}
          back={model.current || model.accounts.length ? back : undefined}
        />
        <section aria-label={tr("Add account")}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              send("connect", address.trim());
            }}
          >
            <label>
              {tr("Server address")}
              <input
                required
                ref={input}
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="off"
                inputMode="url"
                placeholder="https://example.org"
                readOnly={!!model.boundHost}
                value={address}
                onChange={(e) => {
                  // A pasted full URL can include the prefix already in the field.
                  setAddress(
                    e.target.value.replace(/^https:\/\/(?=https?:\/\/)/i, ""),
                  );
                  setError(undefined);
                }}
              />
            </label>
            <button disabled={busy}>
              {tr("Connect")}
              <AppIcon name="forward" />
            </button>
          </form>

          {adding && warning}
        </section>
      </div>
      {confirm && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          onCancel={(e) => {
            e.preventDefault();
            back();
          }}
        >
          <h2>{tr("Sign out?")}</h2>
          <strong>{confirm.name}</strong>
          <p>{confirm.churchName || confirm.address}</p>
          <div>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={back}
            >
              {tr("Cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                send("logout", confirm.id);
              }}
            >
              {tr("Sign out")}
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
const root = createRoot(document.getElementById("root")!);
host.updateAccounts = (model) => root.render(<Switcher model={model} />);
host.switcher?.onUpdate?.(host.updateAccounts);
send("ready");
