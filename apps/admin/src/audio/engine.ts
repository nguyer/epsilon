import {
  rehearsalMixInput,
  type Resource,
  type RehearsalMix,
  type OutputRoute,
} from "@church/music-model";
export type { OutputRoute } from "@church/music-model";
type PlaybackNavigator = { audioSession?: { type: string } };
export function requestPlaybackSession(
  device: PlaybackNavigator = typeof navigator === "undefined"
    ? {}
    : (navigator as unknown as PlaybackNavigator),
) {
  try {
    if (device.audioSession) device.audioSession.type = "playback";
  } catch {
    /* Unsupported session control must not prevent playback. */
  }
}
type Track = {
  buffer: AudioBuffer;
  gain: GainNode;
  splitter: ChannelSplitterNode;
  mono: GainNode;
};
/** All sources share one local audio clock, start time and seek offset. */
export class RehearsalEngine {
  private context: AudioContext;
  private tones = new Set<{ source: OscillatorNode; gain: GainNode }>();
  private master: GainNode;
  private merger: ChannelMergerNode;
  readonly outputChannels: number;
  private tracks = new Map<string, Track>();
  private sources: AudioBufferSourceNode[] = [];
  private offset = 0;
  private startedAt = 0;
  private command = 0;
  private disposed = false;
  playing = false;
  duration = 0;
  constructor(context?: AudioContext) {
    requestPlaybackSession();
    this.context = context ?? new AudioContext({ latencyHint: "playback" });
    context = this.context;
    const destination = context.destination;
    const available = Math.max(
      1,
      Math.min(
        32,
        destination.maxChannelCount || destination.channelCount || 2,
      ),
    );
    try {
      destination.channelCount = available;
    } catch {
      /* Use the channel count the browser accepts. */
    }
    this.outputChannels = Math.max(
      1,
      Math.min(available, destination.channelCount),
    );
    destination.channelInterpretation = "discrete";
    this.merger = context.createChannelMerger(this.outputChannels);
    this.master = context.createGain();
    this.master.channelCount = this.outputChannels;
    this.master.channelCountMode = "explicit";
    this.master.channelInterpretation = "discrete";
    this.master.gain.value = 0.5;
    this.merger.connect(this.master);
    this.master.connect(context.destination);
  }
  async load(
    resources: Resource[],
    signal: AbortSignal,
    progress: (count: number) => void,
  ) {
    if (
      resources.length > 32 ||
      resources.reduce((sum, r) => sum + r.bytes, 0) > 250 * 1024 * 1024
    )
      throw new Error(
        "Rehearsal supports up to 32 stems and 250 MB of source files per arrangement.",
      );
    let memory = 0;
    for (const resource of resources) {
      signal.throwIfAborted();
      const response = await fetch(`/api/resources/${resource.id}`, {
        signal,
        cache: "no-store",
      });
      if (!response.ok)
        throw new Error(
          `Could not download ${resource.name}. Reload the song and try again.`,
        );
      let buffer: AudioBuffer;
      try {
        buffer = await this.context.decodeAudioData(
          await response.arrayBuffer(),
        );
      } catch (error) {
        signal.throwIfAborted();
        throw new Error(
          `Cannot decode ${resource.name}. Try a WAV or MP3 export supported by your browser.`,
          { cause: error },
        );
      }
      signal.throwIfAborted();
      if (this.disposed) throw new Error("Player closed");
      memory += buffer.length * buffer.numberOfChannels * 4;
      if (memory > 512 * 1024 * 1024)
        throw new Error(
          "Decoded stems exceed the 512 MB rehearsal memory limit. Use shorter or mono exports.",
        );
      const gain = this.context.createGain();
      gain.channelCount = 2;
      gain.channelCountMode = "explicit";
      gain.channelInterpretation = "speakers";
      const splitter = this.context.createChannelSplitter(2);
      const mono = this.context.createGain();
      mono.channelCount = 1;
      mono.channelCountMode = "explicit";
      mono.channelInterpretation = "speakers";
      gain.connect(splitter);
      gain.connect(mono);
      this.tracks.set(resource.id, { buffer, gain, splitter, mono });
      this.setRoute(
        resource.id,
        this.outputChannels >= 2
          ? { kind: "stereo", firstChannel: 0 }
          : { kind: "mono", channel: 0 },
      );
      this.duration = Math.max(this.duration, buffer.duration);
      progress(this.tracks.size);
    }
    if (!this.duration) throw new Error("No playable audio found");
  }
  get position() {
    return Math.min(
      this.duration,
      this.playing
        ? this.offset + Math.max(0, this.context.currentTime - this.startedAt)
        : this.offset,
    );
  }
  async play() {
    if (this.playing || !this.duration || this.disposed) return;
    if (
      this.context.destination.channelCount !== this.outputChannels ||
      (this.context.destination.maxChannelCount > 0 &&
        this.context.destination.maxChannelCount < this.outputChannels)
    )
      throw new Error(
        "Audio outputs changed. Close the player, connect your interface, then load stems again.",
      );
    const command = ++this.command;
    this.stopTones();
    requestPlaybackSession();
    await this.context.resume();
    if (command !== this.command || this.disposed) return;
    if (this.context.state !== "running")
      throw new Error("Audio is suspended. Tap Play again to enable audio.");
    if (this.offset >= this.duration) this.offset = 0;
    const when = this.context.currentTime + 0.08;
    this.startedAt = when;
    this.playing = true;
    try {
      for (const track of this.tracks.values()) {
        if (this.offset >= track.buffer.duration) continue;
        const source = this.context.createBufferSource();
        source.buffer = track.buffer;
        source.connect(track.gain);
        source.onended = () => {
          source.disconnect();
          if (
            command === this.command &&
            track.buffer.duration === this.duration
          ) {
            this.offset = this.duration;
            this.playing = false;
          }
        };
        this.sources.push(source);
        source.start(when, this.offset);
      }
    } catch (error) {
      this.pause();
      throw error;
    }
  }
  pause() {
    this.stopTones();
    this.offset = this.position;
    this.playing = false;
    ++this.command;
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.sources = [];
  }
  stop() {
    this.pause();
    this.offset = 0;
  }
  async seek(seconds: number) {
    const wasPlaying = this.playing;
    this.pause();
    this.offset = Math.max(0, Math.min(this.duration, seconds));
    if (wasPlaying && this.offset < this.duration) await this.play();
  }
  setTrack(id: string, volume: number, muted: boolean) {
    this.tracks
      .get(id)
      ?.gain.gain.setTargetAtTime(
        muted ? 0 : Math.max(0, Math.min(1, volume)),
        this.context.currentTime,
        0.01,
      );
  }
  setRoute(id: string, route: OutputRoute) {
    if (this.playing)
      throw new Error("Pause playback before changing output routing.");
    const first = route.kind === "mono" ? route.channel : route.firstChannel;
    const last = first + (route.kind === "stereo" ? 1 : 0);
    if (!Number.isInteger(first) || first < 0 || last >= this.outputChannels)
      throw new Error(
        "That output is not exposed by this browser and interface.",
      );
    const track = this.tracks.get(id);
    if (!track) throw new Error("Stem not loaded");
    track.splitter.disconnect();
    track.mono.disconnect();
    if (route.kind === "mono") track.mono.connect(this.merger, 0, first);
    else {
      track.splitter.connect(this.merger, 0, first);
      track.splitter.connect(this.merger, 1, first + 1);
    }
  }
  applyMix(input: RehearsalMix) {
    // Fail closed: stop first, then validate the entire snapshot before rewiring any track.
    this.stop();
    const mix = rehearsalMixInput.parse(input);
    const ids = Object.keys(mix.tracks);
    if (
      ids.length !== this.tracks.size ||
      ids.some((id) => !this.tracks.has(id))
    )
      throw new Error(
        "The preset stem list has changed. Review its routing before applying.",
      );
    for (const track of Object.values(mix.tracks)) {
      const first =
        track.route.kind === "mono"
          ? track.route.channel
          : track.route.firstChannel;
      if (
        first + (track.route.kind === "stereo" ? 1 : 0) >=
        this.outputChannels
      )
        throw new Error(
          "The preset uses an unavailable output. Adjust its routing before applying.",
        );
    }
    for (const [id, track] of Object.entries(mix.tracks)) {
      this.setRoute(id, track.route);
      this.setTrack(id, track.volume, track.muted);
    }
    this.setMaster(mix.master);
  }
  setMaster(volume: number) {
    this.master.gain.setTargetAtTime(
      Math.max(0, Math.min(1, volume)),
      this.context.currentTime,
      0.01,
    );
  }
  get audioStatus() {
    const session =
      typeof navigator === "undefined"
        ? undefined
        : (navigator as unknown as PlaybackNavigator).audioSession;
    return `${this.context.state} · ${this.context.sampleRate} Hz · session ${session?.type ?? "browser default"}`;
  }
  private stopTones() {
    for (const tone of this.tones) {
      tone.source.stop();
      tone.source.disconnect();
      tone.gain.disconnect();
    }
    this.tones.clear();
  }
  async testOutput(channel: number) {
    if (this.disposed || this.playing)
      throw new Error("Stop playback before testing outputs.");
    if (
      !Number.isInteger(channel) ||
      channel < 0 ||
      channel >= this.outputChannels
    )
      throw new Error("Output unavailable");
    const command = ++this.command;
    requestPlaybackSession();
    await this.context.resume();
    if (command !== this.command || this.disposed) return;
    if (this.context.state !== "running")
      throw new Error("Audio is suspended. Tap the test button again.");
    this.stopTones();
    const source = this.context.createOscillator(),
      gain = this.context.createGain();
    const now = this.context.currentTime;
    source.frequency.value = 440;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.04, now + 0.02);
    gain.gain.setValueAtTime(0.04, now + 0.35);
    gain.gain.linearRampToValueAtTime(0, now + 0.4);
    source.connect(gain);
    gain.connect(this.merger, 0, channel);
    const tone = { source, gain };
    this.tones.add(tone);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      this.tones.delete(tone);
    };
    source.start(now);
    source.stop(now + 0.45);
  }
  dispose() {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.tracks.forEach((track) => {
      track.gain.disconnect();
      track.splitter.disconnect();
      track.mono.disconnect();
    });
    this.tracks.clear();
    this.master.disconnect();
    this.merger.disconnect();
    void this.context.close().catch(() => {});
  }
}
