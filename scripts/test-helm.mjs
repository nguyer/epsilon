import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { parseAllDocuments } from "yaml";
const helm = process.env.HELM ?? "helm";
const base = [
  "template",
  "church",
  "charts/epsilon",
  "--set",
  "database.existingSecret=database",
];
function render(...args) {
  return parseAllDocuments(
    execFileSync(helm, [...base, ...args], { encoding: "utf8" }),
  )
    .map((d) => {
      assert.deepEqual(d.errors, []);
      return d.toJS();
    })
    .filter(Boolean);
}
const docs = render();
const deployment = docs.find((d) => d.kind === "Deployment");
assert.equal(deployment.spec.replicas, 1);
assert.equal(deployment.spec.strategy.type, "Recreate");
const pod = deployment.spec.template.spec,
  app = pod.containers[0];
assert.equal(pod.automountServiceAccountToken, false);
assert.equal(pod.securityContext.runAsNonRoot, true);
assert.equal(app.securityContext.readOnlyRootFilesystem, true);
assert.equal(app.readinessProbe.httpGet.path, "/api/ready");
assert.equal(app.livenessProbe.httpGet.path, "/api/health");
assert.equal(
  app.env.find((e) => e.name === "DATABASE_URL").valueFrom.secretKeyRef.name,
  "database",
);
assert.equal(
  app.env.find((e) => e.name === "DISABLE_PUBLIC_REGISTRATION").value,
  "true",
);
assert.ok(
  docs.find((d) => d.kind === "PersistentVolumeClaim").metadata.annotations[
    "helm.sh/resource-policy"
  ],
);
const migration = docs.find((d) => d.kind === "Job");
assert.equal(
  migration.metadata.annotations["helm.sh/hook"],
  "pre-install,pre-upgrade",
);
assert.equal(migration.spec.template.spec.volumes.length, 1); // Hooks never depend on a not-yet-created PVC.
const configured = render(
  "--set",
  "bootstrap.existingSecret=admin",
  "--set",
  "ingress.enabled=true",
  "--set",
  "ingress.host=church.example.org",
  "--set",
  "media.existingClaim=existing",
  "--set",
  "image.digest=sha256:0123456789",
);
assert.equal(configured.filter((d) => d.kind === "Job").length, 2);
const bootstrap = configured.find(
  (d) => d.kind === "Job" && d.metadata.name.endsWith("-bootstrap"),
);
assert.ok(
  Number(bootstrap.metadata.annotations["helm.sh/hook-weight"]) >
    Number(migration.metadata.annotations["helm.sh/hook-weight"]),
);
assert.equal(
  configured.some((d) => d.kind === "PersistentVolumeClaim"),
  false,
);
assert.equal(
  configured.find((d) => d.kind === "Ingress").spec.rules[0].host,
  "church.example.org",
);
assert.match(
  configured.find((d) => d.kind === "Deployment").spec.template.spec
    .containers[0].image,
  /@sha256:/,
);
for (const args of [
  ["--set", "replicaCount=2"],
  ["--set", "database.poolMax=0"],
  ["--set", "ingress.enabled=true"],
])
  assert.notEqual(spawnSync(helm, [...base, ...args]).status, 0);
assert.notEqual(
  spawnSync(helm, ["template", "church", "charts/epsilon"]).status,
  0,
);
const s3 = render(
  "--set",
  "storage.driver=s3",
  "--set",
  "storage.existingSecret=s3",
  "--set",
  "storage.s3.region=us-east-1",
  "--set",
  "storage.s3.bucket=church",
  "--set",
  "storage.quotaBytes=1000",
);
const s3env = s3.find((d) => d.kind === "Deployment").spec.template.spec
  .containers[0].env;
assert.equal(
  s3env.find((e) => e.name === "S3_SECRET_ACCESS_KEY").valueFrom.secretKeyRef
    .name,
  "s3",
);
assert.equal(s3env.find((e) => e.name === "MEDIA_QUOTA_BYTES").value, "1000");
assert.notEqual(
  spawnSync(helm, [...base, "--set", "storage.driver=s3"]).status,
  0,
);
console.log(
  "Helm deployment, secrets, hooks, persistence, ingress, and invalid configuration checks passed.",
);

const identity = render(
  "--set",
  "storage.driver=s3",
  "--set",
  "storage.credentials=default",
  "--set",
  "storage.s3.region=us-east-1",
  "--set",
  "storage.s3.bucket=church",
  "--set",
  "serviceAccount.create=false",
  "--set",
  "serviceAccount.name=church-identity",
  "--set",
  "media.type=ephemeral",
);
const identityPod = identity.find((d) => d.kind === "Deployment").spec.template
  .spec;
assert.equal(identityPod.serviceAccountName, "church-identity");
assert.equal(identityPod.automountServiceAccountToken, false);
assert.ok(
  !identityPod.containers[0].env.some((e) => e.name === "S3_SECRET_ACCESS_KEY"),
);
assert.equal(
  identity.some(
    (d) => d.kind === "ServiceAccount" || d.kind === "PersistentVolumeClaim",
  ),
  false,
);
assert.equal(
  identityPod.volumes.find((v) => v.name === "media").emptyDir.sizeLimit,
  "1Gi",
);
assert.equal(
  docs.find((d) => d.kind === "ServiceAccount").automountServiceAccountToken,
  false,
);
assert.notEqual(
  spawnSync(helm, [...base, "--set", "media.type=ephemeral"]).status,
  0,
);
console.log(
  "Workload identity, static credentials, and safe ephemeral cache checks passed.",
);

assert.equal(pod.terminationGracePeriodSeconds, 60);
assert.equal(app.env.find((e) => e.name === "SHUTDOWN_DELAY_MS").value, "5000");
for (const setting of [
  "shutdown.delaySeconds=-1",
  "shutdown.timeoutSeconds=0",
  "shutdown.gracePeriodSeconds=30",
  "shutdown.delaySeconds=601",
])
  assert.notEqual(spawnSync(helm, [...base, "--set", setting]).status, 0);
console.log("Shutdown deadlines and grace period validation passed.");
