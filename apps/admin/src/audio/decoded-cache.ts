/** Decoded samples are a bounded, disposable acceleration of the source cache. */
export class DecodedAudioCache {
  private entries = new Map<string, AudioBuffer>();
  private bytes = 0;
  constructor(private limit = 48 * 1024 * 1024) {}
  get(key: string) {
    const buffer = this.entries.get(key);
    if (buffer) {
      this.entries.delete(key);
      this.entries.set(key, buffer);
    }
    return buffer;
  }
  put(key: string, buffer: AudioBuffer) {
    const old = this.entries.get(key);
    if (old) this.bytes -= old.length * old.numberOfChannels * 4;
    this.entries.delete(key);
    const bytes = buffer.length * buffer.numberOfChannels * 4;
    if (bytes <= this.limit) {
      this.entries.set(key, buffer);
      this.bytes += bytes;
    }
    while (this.bytes > this.limit && this.entries.size) {
      const first = this.entries.keys().next().value!,
        value = this.entries.get(first)!;
      this.bytes -= value.length * value.numberOfChannels * 4;
      this.entries.delete(first);
    }
  }
  clear() {
    this.entries.clear();
    this.bytes = 0;
  }
}
export const decodedAudio = new DecodedAudioCache();
