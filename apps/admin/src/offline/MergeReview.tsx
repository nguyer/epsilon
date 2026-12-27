import { useState } from "react";
import { t as tr } from "../i18n";
import type { Review, Decision } from "./merge";
export function MergeReview({
  review,
  done,
}: {
  review: Review;
  done: () => void;
}) {
  const [answers, setAnswers] = useState<Decision[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  return (
    <div className="sync-review">
      {review.differences.map((d, i) => {
        const option = (choice: Decision, text: string) => (
          <button
            type="button"
            className="secondary"
            disabled={saving}
            aria-pressed={answers[i] === choice}
            onClick={() =>
              setAnswers((old) => {
                const next = [...old];
                next[i] = choice;
                return next;
              })
            }
          >
            {text}
          </button>
        );
        return (
          <fieldset key={i}>
            <legend>{d.label}</legend>
            <div className="sync-comparison">
              <div>
                <strong>{tr("On this device")}</strong>
                <p>{d.local}</p>
                {option("local", tr("Keep my changes"))}
              </div>
              <div>
                <strong>{tr("Server copy")}</strong>
                <p>{d.server}</p>
                {option("server", tr("Use server changes"))}
              </div>
            </div>
            {d.both && option("both", tr("Keep both"))}
          </fieldset>
        );
      })}
      {error && (
        <p role="alert">
          {tr(
            "The draft changed or could not be saved. Retry sync and review again.",
          )}
        </p>
      )}
      <button
        type="button"
        disabled={saving || review.differences.some((_, i) => !answers[i])}
        onClick={async () => {
          setSaving(true);
          setError(false);
          try {
            await review.apply(answers);
            done();
          } catch {
            setError(true);
            setSaving(false);
          }
        }}
      >
        {tr("Apply decisions")}
      </button>
    </div>
  );
}
