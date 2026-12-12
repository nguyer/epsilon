import type { useOutputAutosave } from "./useOutputAutosave";
import {
  maxConfidencePreviewLines,
  type SlideTheme,
} from "@church/slides-model";
import { AppIcon } from "../AppIcon";
import { t as tr } from "../i18n";
import { newOutput, type SlideOutput } from "./output-settings";

export function outputName(output: SlideOutput) {
  return (
    output.name.trim() ||
    tr(output.kind === "audience" ? "Live view" : "Confidence Monitor")
  );
}

type OutputThemeChoice = Pick<SlideTheme, "id" | "name">;

export function OutputSettings({
  editor,
  canEdit,
  offline,
}: {
  editor: ReturnType<typeof useOutputAutosave>;
  canEdit: boolean;
  offline: boolean;
}) {
  const { catalog, type, outputs, status, loadError, switching, change } =
    editor;
  if (offline) return <p>{tr("Connect to change service type outputs.")}</p>;

  return (
    <div className="slide-output-settings">
      <label>
        {tr("Service type")}
        <select
          value={type?.id ?? ""}
          disabled={switching || !catalog}
          onChange={(event) =>
            void editor.selectType(event.currentTarget.value)
          }
        >
          <option value="">{tr("Choose a service type")}</option>
          {catalog?.types.map(({ id, name }) => (
            <option value={id} key={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {loadError && (
        <p className="error" role="alert">
          {loadError}
        </p>
      )}
      {type ? (
        <>
          <OutputFields
            outputs={outputs}
            themes={catalog?.themes ?? []}
            change={change}
            disabled={!canEdit || switching}
          />
          {canEdit && (
            <div className="slide-output-actions">
              <div className="slide-output-add">
                <button
                  type="button"
                  className="secondary"
                  disabled={switching}
                  onClick={() => change([...outputs, newOutput("audience")])}
                >
                  <AppIcon name="add" />
                  <span>{tr("Live output")}</span>
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={switching}
                  onClick={() => change([...outputs, newOutput("confidence")])}
                >
                  <AppIcon name="add" />
                  <span>{tr("Confidence monitor")}</span>
                </button>
              </div>
              <div className="slide-output-save">
                <span
                  className={status.message ? "error" : "muted"}
                  role={status.message ? "alert" : "status"}
                >
                  {status.message ??
                    tr(
                      status.state === "saving"
                        ? "Saving…"
                        : status.state === "pending"
                          ? "Changes pending"
                          : "Saved",
                    )}
                </span>
                {(status.state === "conflict" || status.state === "error") && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={switching}
                    onClick={() => void editor.reload()}
                  >
                    {tr("Reload saved version")}
                  </button>
                )}
                {status.state === "error" && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={switching}
                    onClick={() => void editor.retry()}
                  >
                    {tr("Retry saving")}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        <p>{tr("Services without a type use the standard outputs.")}</p>
      )}
    </div>
  );
}

function OutputFields({
  outputs,
  themes,
  change,
  disabled,
}: {
  outputs: SlideOutput[];
  themes: OutputThemeChoice[];
  change: (value: SlideOutput[]) => void;
  disabled: boolean;
}) {
  function update(output: SlideOutput) {
    change(outputs.map((entry) => (entry.id === output.id ? output : entry)));
  }

  return (
    <div className="slide-output-settings">
      {outputs.map((output) => (
        <fieldset
          className="slide-output-settings-card"
          key={output.id}
          disabled={disabled}
        >
          <legend>{outputName(output)}</legend>
          <label>
            {tr("Name")}
            <input
              value={output.name}
              maxLength={80}
              placeholder={outputName({ ...output, name: "" })}
              onChange={(event) =>
                update({ ...output, name: event.currentTarget.value })
              }
            />
          </label>
          {output.kind === "audience" ? (
            <>
              <label>
                {tr("Theme")}
                <select
                  value={
                    themes.some(({ id }) => id === output.themeId)
                      ? output.themeId
                      : ""
                  }
                  onChange={(event) =>
                    update({
                      ...output,
                      themeId: event.currentTarget.value || undefined,
                    })
                  }
                >
                  <option value="">{tr("Follow service item")}</option>
                  {themes.map(({ id, name }) => (
                    <option value={id} key={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="app-setting-check">
                <input
                  type="checkbox"
                  checked={output.muted}
                  onChange={(event) =>
                    update({ ...output, muted: event.currentTarget.checked })
                  }
                />
                {tr("Mute slide videos")}
              </label>
              <label className="app-setting-check">
                <input
                  type="checkbox"
                  checked={!!output.chromaKey}
                  onChange={(event) =>
                    update({
                      ...output,
                      chromaKey: event.currentTarget.checked
                        ? "#00ff00"
                        : undefined,
                    })
                  }
                />
                {tr("Chroma key background")}
              </label>
              {output.chromaKey && (
                <label className="slide-output-color">
                  {tr("Key color")}
                  <input
                    type="color"
                    value={output.chromaKey}
                    onChange={(event) =>
                      update({
                        ...output,
                        chromaKey: event.currentTarget.value,
                      })
                    }
                  />
                </label>
              )}
            </>
          ) : (
            <>
              {(
                [
                  ["showChords", "Show chords"],
                  ["showNextLine", "Show next slide preview"],
                  ["showClock", "Show clock"],
                  ["showTimer", "Show service item timer"],
                ] as const
              ).map(([key, label]) => (
                <label className="app-setting-check" key={key}>
                  <input
                    type="checkbox"
                    checked={output[key]}
                    onChange={(event) =>
                      update({ ...output, [key]: event.currentTarget.checked })
                    }
                  />
                  {tr(label)}
                </label>
              ))}
              <label>
                {tr("Next slide preview lines")}
                <select
                  value={output.nextLineCount ?? 1}
                  disabled={!output.showNextLine}
                  onChange={(event) =>
                    update({
                      ...output,
                      nextLineCount: Number(event.currentTarget.value),
                    })
                  }
                >
                  {Array.from(
                    { length: maxConfidencePreviewLines },
                    (_, index) => (
                      <option key={index + 1} value={index + 1}>
                        {index + 1}
                      </option>
                    ),
                  )}
                </select>
              </label>
            </>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => change(outputs.filter(({ id }) => id !== output.id))}
          >
            {tr("Remove output")}
          </button>
        </fieldset>
      ))}
    </div>
  );
}
