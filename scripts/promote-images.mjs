import { readFile, appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
export function promotionArguments(image, tags, digests) {
  if (!/^ghcr\.io\/[a-z0-9._/-]+$/.test(image ?? ""))
    throw new Error("Invalid image repository");
  if (
    !tags.length ||
    tags.some(
      (tag) =>
        !tag.startsWith(image + ":") ||
        !/^[a-zA-Z0-9_.-]+$/.test(tag.slice(image.length + 1)),
    )
  )
    throw new Error("Invalid release tags");
  if (
    digests.length !== 2 ||
    digests.some((digest) => !/^sha256:[a-f0-9]{64}$/.test(digest))
  )
    throw new Error("Both tested architecture digests are required");
  return [
    "buildx",
    "imagetools",
    "create",
    ...tags.flatMap((tag) => ["--tag", tag]),
    ...digests.map((digest) => `${image}@${digest}`),
  ];
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const directory = resolve(process.argv[2]);
  const image = process.env.IMAGE_NAME;
  const tags = (process.env.IMAGE_TAGS ?? "")
    .split("\n")
    .map((tag) => tag.trim())
    .filter(Boolean);
  const digests = await Promise.all(
    ["amd64", "arm64"].map(async (arch) =>
      (await readFile(resolve(directory, `${arch}.txt`), "utf8")).trim(),
    ),
  );
  execFileSync("docker", promotionArguments(image, tags, digests), {
    stdio: "inherit",
  });
  const manifest = JSON.parse(
    execFileSync(
      "docker",
      [
        "buildx",
        "imagetools",
        "inspect",
        tags[0],
        "--format",
        "{{json .Manifest}}",
      ],
      { encoding: "utf8" },
    ),
  );
  if (!/^sha256:[0-9a-f]{64}$/.test(manifest.digest))
    throw Error("Missing published image digest");
  if (process.env.GITHUB_OUTPUT)
    await appendFile(
      process.env.GITHUB_OUTPUT,
      "digest=" + manifest.digest + "\n",
    );
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `Published tested image: \`${image}@${manifest.digest}\`\n\nTags:\n\n${tags.map((tag) => "- " + tag).join("\n")}\n`,
    );
}
