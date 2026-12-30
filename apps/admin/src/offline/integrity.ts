// Accidental disk corruption, not authentication. Process large blobs in
// bounded slices so checking a background never allocates a second full video.
export function checksum(buffer: ArrayBuffer, hash = 2166136261) {
  const data = new Uint8Array(buffer);
  for (let i = 0; i < data.length; i++)
    hash = Math.imul(hash ^ data[i], 16777619);
  return hash >>> 0;
}
export async function blobChecksum(
  blob: Blob,
  signal?: AbortSignal,
  visit?: (data: ArrayBuffer) => Promise<void>,
) {
  const chunk = 4 * 1024 * 1024;
  let sum = 2166136261;
  for (let i = 0; i < blob.size; i += chunk) {
    signal?.throwIfAborted();
    const data = await blob.slice(i, i + chunk).arrayBuffer();
    sum = checksum(data, sum);
    if (visit) await visit(data);
  }
  return sum;
}
