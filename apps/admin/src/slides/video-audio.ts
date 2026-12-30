// Read container headers only. In particular, skip mdat even when a large
// QuickTime file puts the movie metadata after the entire video stream.
export async function hasSoundtrack(blob: Blob) {
  if (blob.type.startsWith("video/webm")) return webmSoundtrack(blob);
  if (!/^video\/(mp4|quicktime|x-m4v)/i.test(blob.type)) return false;
  let remaining = 512;
  async function scan(
    start: number,
    end: number,
    path: string[],
  ): Promise<boolean> {
    for (let offset = start; offset + 8 <= end && remaining-- > 0;) {
      const bytes = new Uint8Array(
        await blob.slice(offset, offset + 24).arrayBuffer(),
      );
      const view = new DataView(bytes.buffer);
      const word = (i: number) =>
        String.fromCharCode(...bytes.subarray(i, i + 4));
      const header = view.getUint32(0) === 1 ? 16 : 8;
      const length =
        header === 16
          ? Number(view.getBigUint64(8))
          : view.getUint32(0) || end - offset;
      if (length < header || offset + length > end) return false;
      if (word(4) === path[0]) {
        if (path.length === 1) {
          if (length >= header + 12) {
            const type = new Uint8Array(
              await blob
                .slice(offset + header + 8, offset + header + 12)
                .arrayBuffer(),
            );
            return String.fromCharCode(...type) === "soun";
          }
        } else if (await scan(offset + header, offset + length, path.slice(1)))
          return true;
      }
      offset += length;
    }
    return false;
  }
  return scan(0, blob.size, ["moov", "trak", "mdia", "hdlr"]);
}

// Look only in Segment / Tracks / TrackEntry, never in compressed frame
// payloads. The first Cluster can be many megabytes long.
async function webmSoundtrack(blob: Blob) {
  let budget = 256;
  async function scan(
    start: number,
    end: number,
    path: number[],
  ): Promise<boolean> {
    for (let pos = start; pos < end && budget-- > 0;) {
      const bytes = new Uint8Array(
        await blob.slice(pos, pos + 17).arrayBuffer(),
      );
      let offset = 0;
      function vint(id = false) {
        const first = bytes[offset++];
        if (!first) return;
        const width = Math.clz32(first) - 23;
        if (offset + width - 1 > bytes.length || width > (id ? 4 : 8)) return;
        let value = id ? first : first & (255 >> width);
        let unknown = !id && value === 255 >> width;
        for (let i = 1; i < width; i++) {
          const b = bytes[offset++];
          unknown = unknown && b === 255;
          value = value * 256 + b;
        }
        return unknown ? end - pos - offset : value;
      }
      const id = vint(true),
        size = vint();
      if (id === undefined || size === undefined || pos + offset + size > end)
        return false;
      pos += offset;
      if (id === path[0]) {
        if (path.length === 1) {
          if (size === 1 && bytes[offset] === 2) return true;
        } else if (await scan(pos, pos + size, path.slice(1))) return true;
      }
      pos += size;
    }
    return false;
  }
  return scan(0, blob.size, [0x18538067, 0x1654ae6b, 0xae, 0x83]);
}
