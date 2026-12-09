import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import postgres from "postgres";
import { Worker } from "node:worker_threads";
// A local S3 HTTP fixture exercises the production SDK, including prefix listing.
// Cloud IAM and admission injection are validated separately in the target cloud.
const s3 = new Worker(
  `
 const {parentPort}=require('node:worker_threads');
 const {createServer}=require('node:http');
 const objects=new Map();
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const key=decodeURIComponent(url.pathname.slice('/backup/'.length));
  if(req.method==='GET' && url.searchParams.has('list-type')) {
   const keys=[...objects.keys()].filter(k=>k.startsWith(url.searchParams.get('prefix')||'')).slice(0,1);
   res.setHeader('content-type','application/xml');
   res.end('<ListBucketResult><IsTruncated>false</IsTruncated>'+keys.map(k=>'<Contents><Key>'+k+'</Key><Size>'+objects.get(k).length+'</Size></Contents>').join('')+'</ListBucketResult>');return;
  }
  if(req.method==='PUT') { if(objects.has(key) && req.headers['if-none-match']==='*'){res.writeHead(412);res.end();return;} const parts=[];for await(const chunk of req)parts.push(chunk);objects.set(key,Buffer.concat(parts));res.setHeader('etag','"test"');res.end();return; }
  const body=objects.get(key);
  if(!body){res.writeHead(404);res.end();return;}
  res.setHeader('content-length',body.length);res.setHeader('content-type','audio/wav');res.end(req.method==='HEAD'?undefined:body);
 });
 server.listen(0,'127.0.0.1',()=>parentPort.postMessage('http://127.0.0.1:'+server.address().port));
`,
  { eval: true, execArgv: ["--input-type=commonjs"] },
);
const s3Endpoint = await new Promise((resolve, reject) => {
  s3.once("message", resolve);
  s3.once("error", reject);
});
const url = process.env.DATABASE_URL;
const target = new URL(url);
target.pathname = "/restored";
const source = postgres(url, { max: 1 });
const run = (
  command,
  databaseUrl = url,
  directory = "/backup/artifact",
  quiesced = true,
) =>
  execFileSync(
    process.execPath,
    [
      "dist/backup-cli.js",
      command,
      directory,
      ...(quiesced ? ["--quiesced"] : []),
    ],
    { env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: "utf8" },
  );
let restored;
try {
  execFileSync(process.execPath, ["dist/migrate.js"], { stdio: "inherit" });
  await source.unsafe("CREATE DATABASE restored");
  await mkdir("/media", { recursive: true });
  await mkdir("/backup", { recursive: true });
  const key = "12345678-1234-1234-1234-123456789abc";
  await writeFile("/media/" + key, "original media");
  const [pad] =
    await source`insert into pads(name) values('Recovery fixture') returning id`;
  await source`insert into resources(musical_key,pad_id,kind,name,storage_key,mime,bytes,deleted_at) values('C',${pad.id},'stem','Recoverable media',${key},'audio/wav',14,now())`;
  // PostgreSQL owns artwork and people photos; the dump must retain binary data too.
  await source.unsafe("CREATE TABLE recovery_binary (content bytea NOT NULL)");
  await source`insert into recovery_binary values(${Buffer.from([0, 255, 1, 128])})`;
  await assert.rejects(async () =>
    run("create", url, "/backup/refused", false),
  );
  assert.match(run("create"), /completed/);
  assert.match(run("verify", url, "/backup/artifact", false), /completed/);
  assert.throws(() => run("create")); // Existing artifact is never overwritten.
  const oldMedia = process.env.MEDIA_DIR;
  process.env.MEDIA_DIR = "/restored-media";
  assert.match(run("restore", target.href), /completed/);
  restored = postgres(target.href, { max: 1 });
  assert.equal(
    (await restored`select name from pads`)[0].name,
    "Recovery fixture",
  );
  assert.equal(
    (
      await restored`select storage_key from resources where deleted_at is not null`
    )[0].storage_key,
    key,
  );
  assert.deepEqual(
    (await restored`select content from recovery_binary`)[0].content,
    Buffer.from([0, 255, 1, 128]),
  );
  assert.equal(
    await readFile("/restored-media/" + key, "utf8"),
    "original media",
  );
  assert.throws(() => run("restore", target.href)); // Refuse occupied targets.
  process.env.MEDIA_DIR = oldMedia;
  await writeFile("/backup/artifact/media/" + key, "modified media");
  assert.throws(() => run("verify"));
  await source.unsafe("CREATE DATABASE s3restored");
  const s3Target = new URL(url);
  s3Target.pathname = "/s3restored";
  Object.assign(process.env, {
    MEDIA_STORAGE_DRIVER: "s3",
    S3_ENDPOINT: s3Endpoint,
    S3_REGION: "us-east-1",
    S3_BUCKET: "backup",
    S3_PREFIX: "source/",
    S3_FORCE_PATH_STYLE: "true",
    S3_ACCESS_KEY_ID: "fixture",
    S3_SECRET_ACCESS_KEY: "fixture-secret",
  });
  assert.equal(
    (
      await fetch(s3Endpoint + "/backup/source/" + key, {
        method: "PUT",
        body: "original media",
      })
    ).status,
    200,
  );
  assert.match(run("create", url, "/backup/s3-artifact"), /completed/);
  // A nonempty prefix is refused even if the database target is fresh.
  assert.throws(() => run("restore", s3Target.href, "/backup/s3-artifact"));
  process.env.S3_PREFIX = "restored/";
  assert.match(
    run("restore", s3Target.href, "/backup/s3-artifact"),
    /completed/,
  );
  assert.equal(
    await (await fetch(s3Endpoint + "/backup/restored/" + key)).text(),
    "original media",
  );
  const s3Database = postgres(s3Target.href, { max: 1 });
  try {
    assert.equal(
      (await s3Database`select count(*)::int as count from resources`)[0].count,
      1,
    );
  } finally {
    await s3Database.end();
  }
  console.log(
    "PostgreSQL snapshot, filesystem/S3 media including Trash, binary data, fresh restore, occupied-target and corruption refusal passed.",
  );
} finally {
  await source.end();
  await restored?.end();
  await s3.terminate();
}
