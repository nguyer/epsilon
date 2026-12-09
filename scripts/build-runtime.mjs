import { readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
// Bundle workspace code (and translation JSON), retaining normal Node dependency
// resolution for third-party packages that use dynamic imports or filesystem assets.
const result = await build({
  absWorkingDir: root,
  entryPoints: {
    server: "apps/api/src/server.ts",
    migrate: "packages/database/src/migrate.ts",
    "bootstrap-admin": "apps/api/src/bootstrap-admin.ts",
    "backup-cli": "apps/api/src/backup-cli.ts",
  },
  outdir: "apps/api/dist",
  bundle: true,
  metafile: true,
  packages: "external",
  platform: "node",
  target: "node24",
  format: "esm",
  minifySyntax: true,
  sourcemap: false,
  logLevel: "info",
  plugins: [
    {
      name: "workspace-source",
      setup(builder) {
        builder.onResolve({ filter: /^@church\// }, ({ path }) => {
          const name = path.slice("@church/".length);
          if (!/^[a-z0-9-]+$/.test(name))
            throw new Error(`Unsupported workspace import: ${path}`);
          return { path: resolve(root, "packages", name, "src/index.ts") };
        });
      },
    },
  ],
});

const manifest = JSON.parse(
  await readFile(resolve(root, "apps/api/package.json"), "utf8"),
);
for (const output of Object.values(result.metafile.outputs)) {
  for (const dependency of output.imports.filter(
    (dependency) => dependency.external,
  )) {
    if (
      dependency.path.startsWith("node:") ||
      builtinModules.includes(dependency.path)
    )
      continue;
    const name = dependency.path
      .split("/")
      .slice(0, dependency.path.startsWith("@") ? 2 : 1)
      .join("/");
    if (!manifest.dependencies[name] || name.startsWith("@church/"))
      throw new Error(
        `Bundle requires an undeclared production dependency: ${name}`,
      );
  }
}
