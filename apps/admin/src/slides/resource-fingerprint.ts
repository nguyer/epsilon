// The final chained digest identifies all bytes, independent of the file name.
// Keep metadata attached to the exact immutable Blob supplied by the cache.
export const blockSize = 1024 * 1024;
export async function checksum(prefix: string, bytes: Uint8Array) {
  const input = new Uint8Array(prefix.length + bytes.length);
  input.set(new TextEncoder().encode(prefix));
  input.set(bytes, prefix.length);
  const hash = await crypto.subtle.digest("SHA-256", input);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
export async function fingerprintChunk(prefix: string, chunk: ArrayBuffer) {
  for (let i = 0; i < chunk.byteLength; i += blockSize) {
    prefix = await checksum(
      prefix,
      new Uint8Array(chunk, i, Math.min(blockSize, chunk.byteLength - i)),
    );
  }
  return prefix;
}
type Metadata = {
  digest?: string;
  save?: (digest: string) => Promise<unknown>;
};
const records = new WeakMap<Blob, Metadata>();
export function trackFingerprint(blob: Blob, metadata: Metadata) {
  records.set(blob, metadata);
}
export function fingerprint(blob?: Blob) {
  return blob && records.get(blob)?.digest;
}
export function learned(blob: Blob, digest: string) {
  const record = records.get(blob);
  if (record?.digest === digest) return;
  records.set(blob, { digest });
  void record?.save?.(digest).catch(() => {});
}
