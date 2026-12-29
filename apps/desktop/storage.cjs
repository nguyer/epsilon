const fs = require("node:fs/promises");
const path = require("node:path");

const chunk = 384 * 1024;
const areas = new Set([
  "audio",
  "assets",
  "services",
  "practice",
  "slides",
  "prefs",
]);
const validKey = (key) =>
  typeof key === "string" && /^(?:index|identity|[a-f0-9]{32,64})$/.test(key);

async function execute(root, { action, store, key, offset = 0, data, last }) {
  if (!areas.has(store)) throw new Error("Invalid storage area");
  if (action === "network" || action === "background") return null;
  const dir = path.join(root, store);
  await fs.mkdir(dir, { recursive: true });
  if (action === "available") {
    const { bavail, bsize } = await fs.statfs(dir);
    return bavail * bsize;
  }
  if (action === "list" || action === "usage") {
    const names = (await fs.readdir(dir)).filter(validKey);
    if (action === "list") return names;
    let total = 0;
    for (const name of names)
      total += (await fs.stat(path.join(dir, name))).size;
    return total;
  }
  if (!validKey(key) || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error("Invalid storage key or offset");
  const file = path.join(dir, key);
  const temp = file + ".part";
  if (action === "remove") {
    await fs.rm(temp, { force: true });
    return fs.rm(file, { force: true });
  }
  if (action === "read") {
    const handle = await fs.open(file, "r").catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!handle) return null;
    try {
      const { size } = await handle.stat();
      if (offset > size) throw new Error("Invalid read offset");
      const bytes = Buffer.alloc(Math.min(chunk, size - offset));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
      return { size, data: bytes.subarray(0, bytesRead).toString("base64") };
    } finally {
      await handle.close();
    }
  }
  if (
    action !== "write" ||
    typeof data !== "string" ||
    data.length > (chunk * 4) / 3 ||
    typeof last !== "boolean"
  )
    throw new Error("Invalid write");
  const handle = await fs.open(temp, offset === 0 ? "w" : "r+");
  try {
    if ((await handle.stat()).size !== offset)
      throw new Error("Invalid write offset");
    const bytes = Buffer.from(data, "base64");
    const { bytesWritten } = await handle.write(bytes, 0, bytes.length, offset);
    if (bytesWritten !== bytes.length) throw new Error("Incomplete write");
  } finally {
    await handle.close();
  }
  if (last) await fs.rename(temp, file);
}

function storage(root) {
  let pending = Promise.resolve();
  return (message) => {
    const result = pending.then(() => execute(root, message));
    pending = result.catch(() => {});
    return result;
  };
}

function serverAddress(value) {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value.includes("://") ? value : "https://" + value);
    if (
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return;
    if (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
      return url.origin;
  } catch {}
}
module.exports = { storage, serverAddress };
