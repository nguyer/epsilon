import { useConfirmation } from "../Confirmation";
import { useState } from "react";
import { t as tr } from "../i18n";

export function ClearCachedServicesButton({
  clear,
  disabled = false,
}: {
  clear: () => Promise<number | void>;
  disabled?: boolean;
}) {
  const confirmAction = useConfirmation();
  const [busy, setBusy] = useState(false);
  const [retained, setRetained] = useState(false);
  const [failed, setFailed] = useState(false);

  async function clearServices() {
    if (!(await confirmAction(tr("Clear cached services from this device?"))))
      return;
    setBusy(true);
    setRetained(false);
    setFailed(false);
    try {
      setRetained(!!(await clear()));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={disabled || busy}
        onClick={() => void clearServices()}
      >
        {tr("Clear cached services")}
      </button>
      {retained && (
        <p role="status">
          {tr("Services with unsynced transpose changes were kept.")}
        </p>
      )}
      {failed && <p role="alert">{tr("Could not clear cached services.")}</p>}
    </>
  );
}
