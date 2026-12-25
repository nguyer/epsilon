import { AppIcon } from "../AppIcon";
import "./account-toolbar.css";

export function NativeAccountToolbar({
  title,
  label,
  back,
  busy,
}: {
  title: string;
  label: string;
  back?: () => void;
  busy: boolean;
}) {
  return (
    <header className="native-account-toolbar">
      {back && (
        <button
          type="button"
          className="secondary toolbar-icon-button"
          disabled={busy}
          aria-label={label}
          title={label}
          onClick={back}
        >
          <AppIcon name="back" />
        </button>
      )}
      <h1>{title}</h1>
    </header>
  );
}
