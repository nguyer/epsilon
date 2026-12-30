import { pathToFileURL } from "node:url";
import { appendFileSync } from "node:fs";

// One monotonically increasing code for each tag, independent of runner or retry.
export function preview(tag) {
  const match =
    /^v(0|[1-9]\d?)\.(0|[1-9]\d?)\.(0|[1-9]\d?)-preview\.([1-9]\d{0,2})$/.exec(
      tag,
    );
  if (!match || match[0] !== tag)
    throw Error(
      "Expected vMAJOR.MINOR.PATCH-preview.N (0-99 per component, preview 1-999)",
    );
  const [, major, minor, patch, number] = match;
  const base = [major, minor, patch].join(".");
  return {
    version: tag.slice(1),
    base,
    number,
    windows: base + "." + number,
    code: ((+major * 100 + +minor) * 100 + +patch) * 1000 + +number,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const info = preview(process.argv[2]);
  const result = Object.entries(info)
    .map(([k, v]) => k + "=" + v + "\n")
    .join("");
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, result);
  else process.stdout.write(result);
}
