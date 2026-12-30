import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { preview } from "./preview-version.mjs";

test("preview tags map consistently to native version fields", () => {
  assert.deepEqual(preview("v0.1.0-preview.1"), {
    version: "0.1.0-preview.1",
    number: "1",
    base: "0.1.0",
    windows: "0.1.0.1",
    code: 100001,
  });
  const codes = [
    "v0.0.0-preview.1",
    "v0.0.0-preview.999",
    "v0.0.1-preview.1",
    "v0.99.99-preview.999",
    "v1.0.0-preview.1",
    "v99.99.99-preview.999",
  ].map((t) => preview(t).code);
  assert.ok(codes.every((n, i) => n < 2100000000 && (!i || n > codes[i - 1])));
  for (const tag of [
    "main",
    "v1.2.3",
    "v1.2.3-preview.0",
    "v1.2.3-preview.01",
    "v1.2.3-preview.1000",
    "v1.2.3-preview.1\n",
    "v1.100.3-preview.1",
    "v1.2.3-preview.1+meta",
  ])
    assert.throws(() => preview(tag));
});
test("publication requires server promotion and every client, manual runs cannot publish", async () => {
  const workflow = async (name) =>
    parse(await readFile(".github/workflows/" + name + ".yml", "utf8"));
  const checks = await workflow("ci");
  const tagged = await workflow("preview");
  const { jobs } = tagged;
  const ipad = await workflow("ipad");
  for (const [job, via] of [
    [jobs.android, [[checks.jobs.preview, tagged]]],
    [
      ipad.jobs.testflight,
      [
        [checks.jobs.preview, tagged],
        [jobs.ios, ipad],
      ],
    ],
  ]) {
    for (const step of job.steps)
      for (const expr of Object.values(step.env ?? {})) {
        for (const [, name] of expr.matchAll(/secrets\.(\w+)/g)) {
          for (const [caller, called] of via) {
            assert.equal(caller.secrets[name], "${{ secrets." + name + " }}");
            assert.ok(called.on.workflow_call.secrets[name]);
          }
        }
      }
  }
  assert.ok(checks.jobs.preview.needs.includes("publish"));
  assert.match(checks.jobs.preview.if, /refs\/tags\/v/);
  assert.deepEqual(jobs.release.needs, [
    "version",
    "windows",
    "android",
    "ios",
  ]);
  assert.match(jobs.release.if, /github.event_name == 'push'/);
  const final = jobs.release.steps.at(-1).run;
  for (const flag of ["--verify-tag", "--prerelease", "--latest=false"])
    assert.ok(final.includes(flag));
  assert.equal(
    jobs.release.steps.filter((s) => s.uses?.startsWith("actions/attest@"))
      .length,
    2,
  );
  assert.equal(
    jobs.android.steps.find((s) => s.env?.STORE_BASE64).if,
    "github.event_name == 'push'",
  );
  assert.match(jobs.ios.with.testflight, /github.event_name == 'push'/);
});
