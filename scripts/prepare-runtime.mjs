import { cp, readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
const root = fileURLToPath(new URL("../", import.meta.url));
if (!process.argv[2]) throw new Error("Provide a new runtime output directory");
const target = resolve(process.argv[2]);
const mode = process.argv[3];
if (mode && !["--dependencies-only", "--assets-only"].includes(mode))
  throw new Error("Unknown packaging mode");
// Refuse existing destinations: this command never replaces a checkout or deployment.
if (mode !== "--assets-only") await mkdir(target);
const source = JSON.parse(
  await readFile(resolve(root, "apps/api/package.json"), "utf8"),
);
const lock = parse(await readFile(resolve(root, "pnpm-lock.yaml"), "utf8"));
const dependencies = Object.fromEntries(
  Object.entries(source.dependencies).filter(
    ([name]) => !name.startsWith("@church/"),
  ),
);
const lockedDependencies = Object.fromEntries(
  Object.keys(dependencies).map((name) => {
    const entry = lock.importers["apps/api"].dependencies[name];
    if (!entry || entry.version.startsWith("link:"))
      throw new Error(`Missing production lock entry: ${name}`);
    return [name, entry];
  }),
);
const manifest = {
  name: source.name,
  private: true,
  type: "module",
  scripts: {
    start: "node dist/server.js",
    migrate: "node dist/migrate.js",
    "bootstrap-admin": "node dist/bootstrap-admin.js",
  },
  dependencies,
};
// All third-party dependency snapshots and integrity hashes are retained unchanged.
// Only the importer changes, since bundled workspace code needs no runtime links.
lock.importers = { ".": { dependencies: lockedDependencies } };
if (mode === "--assets-only") {
  const existing = JSON.parse(
    await readFile(resolve(target, "package.json"), "utf8"),
  );
  if (JSON.stringify(existing) !== JSON.stringify(manifest))
    throw new Error(
      "Runtime dependency manifest changed; rebuild dependency stage",
    );
} else {
  await writeFile(
    resolve(target, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  await writeFile(resolve(target, "pnpm-lock.yaml"), stringify(lock));
}
if (mode !== "--dependencies-only") {
  await cp(resolve(root, "apps/api/dist"), resolve(target, "dist"), {
    recursive: true,
  });
  const migrationRoot = resolve(root, "packages/database/drizzle");
  await cp(migrationRoot, resolve(target, "drizzle"), {
    recursive: true,
    filter: (path) => {
      const entry = relative(migrationRoot, path).split(sep).join("/");
      return !entry.startsWith("meta/") || entry === "meta/_journal.json";
    },
  });
}
