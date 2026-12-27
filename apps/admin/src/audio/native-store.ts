import { checksum } from "../offline/integrity";
import {
  fileKey,
  listFiles,
  removeFile,
  exclusive,
  collection,
  readAttachment,
  type Attachment,
} from "../platform/files";
import type { AudioStore, SavedAudio } from "./device-store";
import type { AudioGroup } from "./groups";
type FileEntry = {
  info: SavedAudio;
  attachments: Record<string, Attachment & { checksum?: number }>;
};
// Each file has its own manifest. Streaming a block must never deserialize the entire audio library.
const manifest = (digest: string) => collection<FileEntry>("audio", digest);
const records = async (key: string) => manifest(await fileKey(key));
let recovered = false;
async function eachFile(visit: (entry: FileEntry) => boolean | void) {
  const keys = await listFiles("audio");
  const referenced = new Set<string>();
  for (const digest of keys.filter((k) => k.length === 64)) {
    await manifest(digest)((rows) => {
      for (const [key, entry] of rows) {
        if (visit(entry)) rows.delete(key);
        else if (!recovered)
          for (const block of Object.values(entry.attachments))
            referenced.add(block.file);
      }
    });
  }
  if (!recovered) {
    for (const key of keys)
      if (key.length === 32 && !referenced.has(key))
        await removeFile("audio", key);
    recovered = true;
  }
}
type Block = { file: string; key: string; data: ArrayBuffer };

export class NativeAudioStore implements AudioStore {
  async get(key: string) {
    return (await records(key.slice(0, key.lastIndexOf(":"))))(async (rows) => {
      const block = rows.get(key.slice(0, key.lastIndexOf(":")))?.attachments[
        key
      ];
      if (!block) return null;
      const data = await (await readAttachment("audio", block)).arrayBuffer();
      return block.checksum === undefined || checksum(data) === block.checksum
        ? data
        : null;
    });
  }
  async blockKeys(file: string) {
    return (await records(file))(
      (rows) => new Set(Object.keys(rows.get(file)?.attachments ?? {})),
    );
  }
  put(block: Block, file: SavedAudio) {
    return this.write([block], file, true);
  }
  putBatch(blocks: Block[], file: SavedAudio) {
    return this.write(blocks, file, false);
  }
  private write(blocks: Block[], file: SavedAudio, replace: boolean) {
    return exclusive("audio-edit", async () =>
      (await records(file.key))(async (rows, attach) => {
        const previous = rows.get(file.key);
        const attachments = previous?.attachments ?? {};
        let savedBytes = previous?.info.savedBytes ?? 0;
        for (const block of blocks) {
          const old = attachments[block.key];
          if (old && !replace) continue;
          attachments[block.key] = {
            ...(await attach(new Blob([block.data]))),
            checksum: checksum(block.data),
          };
          savedBytes += block.data.byteLength - (old?.size ?? 0);
        }
        rows.set(file.key, {
          attachments,
          info: {
            ...file,
            automaticAt: previous?.info.automaticAt,
            group: file.group ?? previous?.info.group,
            downloaded: previous?.info.downloaded ?? false,
            savedBlocks: Object.keys(attachments).length,
            savedBytes,
          },
        });
        return true;
      }),
    ).catch(() => false);
  }
  async markDownloaded(key: string, automatic = false) {
    return (await records(key))((rows) => {
      const file = rows.get(key)?.info;
      if (
        !file ||
        file.savedBlocks !== file.blocks ||
        file.savedBytes !== file.bytes
      )
        return false;
      if (
        !automatic ||
        file.downloaded === false ||
        file.automaticAt !== undefined
      )
        file.automaticAt = automatic ? Date.now() : undefined;
      file.downloaded = true;
      return true;
    });
  }
  files(user: string) {
    return exclusive("audio-edit", async () => {
      const result: SavedAudio[] = [];
      await eachFile(({ info }) => {
        if (info.user === user) result.push(info);
      });
      return result;
    });
  }
  rememberGroups(user: string, groups: Map<string, AudioGroup>) {
    return exclusive("audio-edit", () =>
      eachFile(({ info }) => {
        if (info.user === user && groups.has(info.id))
          info.group = groups.get(info.id);
      }),
    );
  }
  clear(user: string, ids?: readonly string[], olderThan?: number) {
    return exclusive("audio-edit", () =>
      eachFile(
        ({ info }) =>
          info.user === user &&
          (olderThan === undefined ||
            (info.automaticAt ?? Infinity) < olderThan) &&
          (!ids || ids.includes(info.id)),
      ),
    );
  }
}
