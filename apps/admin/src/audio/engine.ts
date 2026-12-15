import { t as tr } from "../i18n";
import { fadeToSilence, restoreCueGain } from "./cue-fade";
import {
  padCrossfadeIn,
  padEnvelope,
  padEnvelopeValue,
  type PadEnvelope,
} from "./pad-envelope";
import { connectWavChunk } from "./chunk-playback";
import {
  rehearsalMixInput,
  outputRouteInput,
  decibelsToGain,
  maxMixerGain,
  type Resource,
  type RehearsalMix,
  type OutputRoute,
} from "@church/music-model";
import { playbackRoute, routeValue } from "./routing";
import { audioCache } from "./range-cache";
import { isWav, streamTiming } from "./preparation";
import { openWav, wavBuffer, type WavInfo, type WavChunk } from "./wav";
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
  buffer?: AudioBuffer;
  wav?: WavInfo;
  resource: Resource;
  duration: number;
  fader: GainNode;
  gate: GainNode;
  muted: boolean;
  splitter: ChannelSplitterNode;
  mono: GainNode;
};
type LevelMeter = {
  source: GainNode;
  splitter: ChannelSplitterNode;
  channels: { analyser: AnalyserNode; samples: Float32Array<ArrayBuffer> }[];
};
/** All sources share one local audio clock, start time and seek offset. */
export class RehearsalEngine {
  private context: AudioContext;
  private tones = new Set<{ source: OscillatorNode; gain: GainNode }>();
  private meters = new Map<string, LevelMeter>();
  private master: GainNode;
  private readonly cueGain: GainNode;
  private masterVolume = 0.5;
  private arrangementLevelDb = 0;
  private merger: ChannelMergerNode;
  outputChannels: number;
  initialMaxChannels: number;
  private preferredRoutes = new Map<string, OutputRoute>();
  private tracks = new Map<string, Track>();
  private soloTracks = new Set<string>();
  private sources: AudioBufferSourceNode[] = [];
  private sourceEnvelopes = new Map<AudioBufferSourceNode, GainNode>();
  private offset = 0;
  private startedAt = 0;
  private command = 0;
  private disposed = false;
  private looping = false;
  private loopEnvelope?: PadEnvelope;
  playing = false;
  duration = 0;
  buffering = false;
  runtimeError = "";
  private streamAbort: AbortController | null = null;
  private streamTimer: ReturnType<typeof setInterval> | null = null;
  private streamPending = false;
  private queuedUntil = 0;
  private streamWindow = 12;
  private startupWindow = 12;
  private chunkSeconds = 2;
  private prepared: {
    offset: number;
    chunks: { start: number; end: number; buffers: Map<string, WavChunk> }[];
  } | null = null;
  get outputContext() {
    return this.context;
  }
  get streaming() {
    return [...this.tracks.values()].some((track) => !!track.wav);
  }
  get bufferedUntil() {
    return this.streaming ? this.queuedUntil : this.duration;
  }
  private clearStreamTimer() {
    if (this.streamTimer !== null) clearInterval(this.streamTimer);
    this.streamTimer = null;
  }

  constructor(
    context?: AudioContext,
    private readonly releaseContext?: () => void,
  ) {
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
    this.initialMaxChannels = available;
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
    this.cueGain = context.createGain();
    this.cueGain.channelCountMode = "max";
    this.cueGain.channelInterpretation = "discrete";
    this.master.connect(this.cueGain);
    this.cueGain.connect(destination);
  }
  async load(
    resources: Resource[],
    signal: AbortSignal,
    progress: (count: number) => void,
    looping?: { cacheOnly?: boolean },
  ) {
    const loop = looping !== undefined;
    this.looping = loop;
    if (resources.length > 32)
      throw new Error(tr("Playback supports up to 32 stems per arrangement."));
    if (
      resources
        .filter((r) => loop || !isWav(r))
        .reduce((sum, r) => sum + r.bytes, 0) >
      250 * 1024 * 1024
    )
      throw new Error(
        tr(
          loop
            ? "Pad parts exceed the 250 MB loading limit."
            : "Compressed audio exceeds the 250 MB loading limit. Use PCM WAV stems for large arrangements.",
        ),
      );
    const decodedBudget = !loop && resources.some(isWav) ? 128 : 512;
    const wavs = loop ? [] : resources.filter(isWav),
      headers = new Map<string, WavInfo>();
    let nextHeader = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, wavs.length) }, async () => {
        while (nextHeader < wavs.length) {
          const resource = wavs[nextHeader++];
          signal.throwIfAborted();
          headers.set(resource.id, await openWav(resource, signal));
        }
      }),
    );
    let memory = 0;
    for (const resource of resources) {
      signal.throwIfAborted();
      let buffer: AudioBuffer | undefined, wav: WavInfo | undefined;
      if (!loop && isWav(resource)) wav = headers.get(resource.id)!;
      else {
        try {
          buffer = await this.context.decodeAudioData(
            await audioCache.range(
              resource,
              0,
              resource.bytes - 1,
              signal,
              "playback",
              looping?.cacheOnly,
            ),
          );
        } catch (error) {
          signal.throwIfAborted();
          throw new Error(
            tr("Cannot decode {v0}. Try a PCM WAV export.", {
              v0: resource.name,
            }),
            { cause: error },
          );
        }
        memory += buffer.length * buffer.numberOfChannels * 4;
        if (memory > decodedBudget * 1024 * 1024)
          throw new Error(
            tr(
              loop
                ? "Decoded pad audio exceeds the {v0} MB loading budget."
                : "Decoded compressed audio exceeds the {v0} MB loading budget. Use PCM WAV stems for large arrangements.",
              { v0: decodedBudget },
            ),
          );
      }
      signal.throwIfAborted();
      if (this.disposed) throw new Error(tr("Player closed"));
      const duration = wav?.duration ?? buffer!.duration;
      const fader = this.context.createGain();
      fader.channelCount = 2;
      fader.channelCountMode = "explicit";
      fader.channelInterpretation = "speakers";
      const gate = this.context.createGain();
      fader.connect(gate);
      const splitter = this.context.createChannelSplitter(2);
      const mono = this.context.createGain();
      mono.channelCount = 1;
      mono.channelCountMode = "explicit";
      mono.channelInterpretation = "speakers";
      gate.connect(splitter);
      gate.connect(mono);
      this.tracks.set(resource.id, {
        buffer,
        wav,
        resource,
        duration,
        fader,
        gate,
        muted: false,
        splitter,
        mono,
      });
      this.setRoute(
        resource.id,
        this.outputChannels >= 2
          ? { kind: "stereo", firstChannel: 0 }
          : { kind: "mono", channel: 0 },
      );
      this.duration = Math.max(this.duration, duration);
      progress(this.tracks.size);
    }
    if (!this.duration) throw new Error(tr("No playable audio found"));
    if (loop) {
      // Every layer repeats on the same sample. Short exports get silence to
      // the end of the longest layer, so they cannot drift on later repeats.
      const tracks = [...this.tracks.values()];
      const length = Math.max(...tracks.map(({ buffer }) => buffer!.length));
      if (
        tracks.reduce(
          (bytes, { buffer }) => bytes + length * buffer!.numberOfChannels * 4,
          0,
        ) >
        decodedBudget * 1024 * 1024
      )
        throw new Error(
          tr("Decoded pad audio exceeds the {v0} MB loading budget.", {
            v0: decodedBudget,
          }),
        );
      for (const track of tracks) {
        const buffer = track.buffer!;
        if (buffer.length === length) continue;
        const padded = this.context.createBuffer(
          buffer.numberOfChannels,
          length,
          buffer.sampleRate,
        );
        for (let channel = 0; channel < buffer.numberOfChannels; channel++)
          padded.copyToChannel(buffer.getChannelData(channel), channel);
        track.buffer = padded;
        track.duration = padded.duration;
      }
      return;
    }
    const bytesPerSecond = [...this.tracks.values()].reduce(
      (sum, track) =>
        sum + (track.wav ? track.wav.sampleRate * track.wav.channels * 4 : 0),
      0,
    );
    const timing = streamTiming(bytesPerSecond);
    this.chunkSeconds = timing.chunk;
    this.streamWindow = timing.window;
    // A complete local copy needs less startup runway than an internet stream.
    const saved = (await audioCache.status()).files;
    const local = resources
      .filter(isWav)
      .every((resource) =>
        saved.some(
          (file) =>
            file.id === resource.id &&
            file.bytes === resource.bytes &&
            file.savedBytes === resource.bytes &&
            file.savedBlocks === file.blocks,
        ),
      );
    this.startupWindow = local
      ? Math.min(timing.window, Math.max(4, timing.chunk * 2))
      : timing.window;
    if (this.streaming) {
      const chunks = await this.prepareWindow(0, signal);
      signal.throwIfAborted();
      if (this.disposed) throw new Error(tr("Player closed"));
      this.prepared = { offset: 0, chunks };
    }
  }
  get position() {
    return Math.min(
      this.duration,
      this.playing
        ? this.offset + Math.max(0, this.context.currentTime - this.startedAt)
        : this.offset,
    );
  }
  async play(loopCue?: {
    seconds: number;
    eased: boolean;
    hasOutgoingPad?: () => boolean;
    started?: (when: number) => void;
  }) {
    if (this.playing || this.buffering || !this.duration || this.disposed)
      return;
    const command = ++this.command;
    this.runtimeError = "";
    this.stopTones();
    requestPlaybackSession();
    await this.context.resume();
    if (command !== this.command || this.disposed) return;
    if (this.context.state !== "running")
      throw new Error(
        tr("Audio is suspended. Tap Play again to enable audio."),
      );
    this.refreshOutputChannels();
    if (!loopCue) restoreCueGain(this.cueGain.gain, this.context.currentTime);
    if (this.offset >= this.duration) this.offset = 0;
    if (this.streaming) {
      await this.playStream(command);
      return;
    }
    const when = this.context.currentTime + 0.08;
    this.startedAt = when;
    this.playing = true;
    try {
      if (loopCue) {
        const { seconds, eased, hasOutgoingPad } = loopCue;
        this.setLoopEnvelope(
          hasOutgoingPad?.()
            ? padCrossfadeIn(when, seconds, eased)
            : padEnvelope(0, 1, when, seconds, eased),
        );
      }
      this.startBufferedTracks(when, command);
      loopCue?.started?.(when);
    } catch (error) {
      this.pause();
      throw error;
    }
  }
  private startBufferedTracks(when: number, command: number) {
    for (const track of this.tracks.values()) {
      if (track.wav || this.offset >= track.duration) continue;
      const source = this.context.createBufferSource();
      source.buffer = track.buffer!;
      source.loop = this.looping;
      source.connect(track.fader);
      source.onended = () => {
        source.disconnect();
        if (command === this.command && track.duration === this.duration) {
          this.offset = this.duration;
          this.playing = false;
          this.clearStreamTimer();
          this.streamAbort?.abort();
        }
      };
      this.sources.push(source);
      source.start(when, this.offset);
    }
  }
  pause() {
    this.stopTones();
    this.offset = this.position;
    this.playing = false;
    this.buffering = false;
    ++this.command;
    this.clearStreamTimer();
    this.streamAbort?.abort();
    this.streamAbort = null;
    this.streamPending = false;
    this.queuedUntil = this.offset;
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
      this.sourceEnvelopes.get(source)?.disconnect();
    }
    this.sourceEnvelopes.clear();
    this.sources = [];
  }
  private setLoopEnvelope(envelope: PadEnvelope) {
    const { gain } = this.cueGain;
    this.loopEnvelope = envelope;
    gain.setValueAtTime(envelope.from, envelope.at);
    for (const { when, value } of envelope.points)
      if (when > envelope.at) gain.linearRampToValueAtTime(value, when);
  }
  releaseLoop(
    seconds: number,
    eased: boolean,
    dispose: () => void,
    at = this.context.currentTime,
  ) {
    if (!this.playing || !this.sources.length) {
      dispose();
      return;
    }
    // A stop during fade-in must begin at the current level.
    const now = this.context.currentTime;
    const from = this.loopEnvelope
      ? padEnvelopeValue(this.loopEnvelope, at)
      : 1;
    const { gain } = this.cueGain;
    const current = this.loopEnvelope
      ? padEnvelopeValue(this.loopEnvelope, now)
      : 1;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
    if (at > now && seconds) gain.linearRampToValueAtTime(from, at);
    this.setLoopEnvelope(padEnvelope(from, 0, at, seconds, eased));
    for (const source of this.sources) source.stop(at + seconds);
    this.sources[0].onended = () => {
      this.playing = false;
      dispose();
    };
  }
  fadeForCue(seconds: number) {
    if (!this.playing || !seconds) return null;
    return fadeToSilence(this.cueGain.gain, this.context.currentTime, seconds);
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
  private async prepareChunk(start: number, end: number, signal: AbortSignal) {
    const entries = [...this.tracks.entries()].filter(
      ([, track]) => track.wav && start < track.duration,
    );
    const buffers = new Map<string, WavChunk>();
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, entries.length) }, async () => {
        while (next < entries.length) {
          signal.throwIfAborted();
          const [id, track] = entries[next++];
          const buffer = await wavBuffer(
            this.context,
            track.resource,
            track.wav!,
            start,
            Math.min(end, track.duration),
            signal,
          );
          if (buffer) buffers.set(id, buffer);
        }
      }),
    );
    return buffers;
  }
  private scheduleChunk(
    buffers: Map<string, WavChunk>,
    start: number,
    end: number,
    when: number,
    command: number,
  ) {
    for (const [id, track] of this.tracks) {
      if (!track.wav || start >= track.duration) continue;
      const chunk = buffers.get(id);
      if (!chunk)
        throw new Error(
          tr("Audio is missing for {v0}.", { v0: track.resource.name }),
        );
      const scheduled = connectWavChunk(
        this.context,
        chunk,
        start,
        Math.min(end, track.duration),
        when,
        this.offset,
        track.duration,
        track.fader,
      );
      const source = scheduled.source;
      this.sourceEnvelopes.set(source, scheduled.envelope);
      source.onended = () => {
        source.disconnect();
        this.sourceEnvelopes.get(source)?.disconnect();
        this.sourceEnvelopes.delete(source);
        const index = this.sources.indexOf(source);
        if (index >= 0) this.sources.splice(index, 1);
        if (
          command === this.command &&
          end >= this.duration &&
          track.duration === this.duration
        ) {
          this.offset = this.duration;
          this.playing = false;
          this.clearStreamTimer();
          this.streamAbort?.abort();
        }
      };
      this.sources.push(source);
      source.start(scheduled.readWhen);
    }
    this.queuedUntil = end;
  }
  private async prepareWindow(offset: number, signal: AbortSignal) {
    const prepared: {
      start: number;
      end: number;
      buffers: Map<string, WavChunk>;
    }[] = [];
    for (
      let start = offset;
      start < Math.min(this.duration, offset + this.startupWindow);
      start += this.chunkSeconds
    ) {
      const end = Math.min(this.duration, start + this.chunkSeconds);
      prepared.push({
        start,
        end,
        buffers: await this.prepareChunk(start, end, signal),
      });
    }
    return prepared;
  }
  private async playStream(command: number) {
    this.buffering = true;
    const controller = new AbortController();
    this.streamAbort = controller;
    try {
      const warmed = this.prepared;
      this.prepared = null;
      const prepared =
        warmed?.offset === this.offset
          ? warmed.chunks
          : await this.prepareWindow(this.offset, controller.signal);
      if (command !== this.command || this.disposed) return;
      this.startedAt = this.context.currentTime + 0.15;
      this.playing = true;
      this.buffering = false;
      this.startBufferedTracks(this.startedAt, command);
      for (const chunk of prepared)
        this.scheduleChunk(
          chunk.buffers,
          chunk.start,
          chunk.end,
          this.startedAt + (chunk.start - this.offset),
          command,
        );
      this.streamTimer = setInterval(
        () => this.streamTick(command, controller),
        250,
      );
    } catch (error) {
      if (command !== this.command || this.disposed) return;
      this.pause();
      throw error;
    }
  }
  private streamTick(command: number, controller: AbortController) {
    if (command !== this.command || !this.playing) return;
    const remaining = this.queuedUntil - this.position;
    if (this.queuedUntil < this.duration && remaining < 0.12) {
      const resumeAt = Math.min(this.position, this.queuedUntil);
      this.pause();
      this.offset = resumeAt;
      this.runtimeError = tr(
        "Playback stopped because the audio buffer ran out. Check the connection and press Play to buffer and resume all stems together.",
      );
      return;
    }
    if (
      this.streamPending ||
      this.queuedUntil >= this.duration ||
      remaining >= this.streamWindow - this.chunkSeconds
    )
      return;
    this.streamPending = true;
    const start = this.queuedUntil,
      end = Math.min(this.duration, start + this.chunkSeconds);
    void this.prepareChunk(start, end, controller.signal)
      .then((buffers) => {
        if (command !== this.command || !this.playing) return;
        const when = this.startedAt + (start - this.offset);
        if (when < this.context.currentTime + 0.05)
          throw new Error(
            tr("Audio arrived too late for synchronized playback."),
          );
        this.scheduleChunk(buffers, start, end, when, command);
      })
      .catch((error) => {
        if (command !== this.command || this.disposed) return;
        this.pause();
        this.runtimeError = tr(
          "Playback stopped: {v0} Press Play to buffer and resume all stems together.",
          { v0: (error as Error).message },
        );
      })
      .finally(() => {
        if (command === this.command) this.streamPending = false;
      });
  }
  setTrack(id: string, volume: number, muted: boolean) {
    const track = this.tracks.get(id);
    if (!track) return;
    const level = Math.max(
      0,
      Math.min(maxMixerGain, Number.isFinite(volume) ? volume : 0),
    );
    track.fader.gain.setTargetAtTime(level, this.context.currentTime, 0.01);
    track.muted = muted;
    this.updateTrackGate(id, track);
  }
  setSoloTracks(ids: Iterable<string>) {
    this.soloTracks = new Set([...ids].filter((id) => this.tracks.has(id)));
    for (const [id, track] of this.tracks) this.updateTrackGate(id, track);
  }
  isTrackMuted(id: string) {
    return (
      this.tracks.get(id)?.muted === true ||
      (this.soloTracks.size > 0 && !this.soloTracks.has(id))
    );
  }
  private updateTrackGate(id: string, track: Track) {
    track.gate.gain.setTargetAtTime(
      this.isTrackMuted(id) ? 0 : 1,
      this.context.currentTime,
      0.01,
    );
  }
  setRoute(id: string, route: OutputRoute) {
    if (!this.looping && (this.playing || this.buffering))
      throw new Error(tr("Pause playback before changing output routing."));
    this.connectRoute(id, route);
  }
  private connectRoute(id: string, route: OutputRoute) {
    const first = route.kind === "mono" ? route.channel : route.firstChannel;
    const last = first + (route.kind === "stereo" ? 1 : 0);
    if (!Number.isInteger(first) || first < 0 || last >= this.outputChannels)
      throw new Error(
        tr("That output is not exposed by this browser and interface."),
      );
    const track = this.tracks.get(id);
    if (!track) throw new Error(tr("Stem not loaded"));
    this.preferredRoutes.set(id, route);
    track.splitter.disconnect();
    track.mono.disconnect();
    if (route.kind === "mono") track.mono.connect(this.merger, 0, first);
    else {
      track.splitter.connect(this.merger, 0, first);
      track.splitter.connect(this.merger, 1, first + 1);
    }
  }
  setPreferredRoute(id: string, input: OutputRoute) {
    const preferred = outputRouteInput.parse(input);
    this.setRoute(id, playbackRoute(preferred, this.outputChannels));
    this.preferredRoutes.set(id, preferred);
  }
  /** A saved default can reroute an existing stem without stopping its sources. */
  updateDefaultRoute(id: string, preferred: OutputRoute) {
    const previous = this.preferredRoutes.get(id);
    const active = playbackRoute(preferred, this.outputChannels);
    if (
      !previous ||
      routeValue(active) !==
        routeValue(playbackRoute(previous, this.outputChannels))
    )
      this.connectRoute(id, active);
    this.preferredRoutes.set(id, preferred);
  }
  /** Rebuild the actual bus when this context exposes a different channel count.
   * Called again after resume because Safari may report stereo until audio unlocks. */
  refreshOutputChannels() {
    if (this.playing || this.buffering)
      throw new Error(tr("Pause playback before changing output routing."));
    if (this.disposed || this.context.state === "closed") return false;
    const destination = this.context.destination;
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
      /* Use the accepted count. */
    }
    const accepted = Math.max(1, Math.min(available, destination.channelCount));
    this.initialMaxChannels = available;
    if (accepted === this.outputChannels) return false;
    const metering = this.meters.size > 0;
    this.setMetering(false);
    for (const track of this.tracks.values()) {
      track.splitter.disconnect();
      track.mono.disconnect();
    }
    this.merger.disconnect();
    this.merger = this.context.createChannelMerger(accepted);
    this.master.channelCount = accepted;
    this.merger.connect(this.master);
    this.outputChannels = accepted;
    for (const id of this.tracks.keys())
      this.setPreferredRoute(
        id,
        this.preferredRoutes.get(id) ?? { kind: "stereo", firstChannel: 0 },
      );
    if (metering) this.setMetering(true);
    return true;
  }
  applyMix(input: RehearsalMix, preferredRoutes?: Record<string, OutputRoute>) {
    // Fail closed: stop first, then validate the entire snapshot before rewiring any track.
    this.stop();
    const mix = rehearsalMixInput.parse(input);
    const ids = Object.keys(mix.tracks);
    if (
      ids.length !== this.tracks.size ||
      ids.some((id) => !this.tracks.has(id))
    )
      throw new Error(
        tr(
          "The saved mix stem list has changed. Review its routing before applying.",
        ),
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
          tr(
            "The saved mix uses an unavailable output. Adjust its routing before applying.",
          ),
        );
    }
    for (const [id, track] of Object.entries(mix.tracks)) {
      this.setPreferredRoute(id, preferredRoutes?.[id] ?? track.route);
      this.setTrack(id, track.volume, track.muted);
    }
    this.setMaster(mix.master);
  }
  setArrangementLevel(db: number) {
    if (!Number.isFinite(db) || db < -24 || db > 12)
      throw new Error(tr("Arrangement level must be between -24 and +12 dB."));
    this.arrangementLevelDb = db;
    this.setMaster(this.masterVolume);
  }
  setMaster(volume: number) {
    this.masterVolume = Math.max(
      0,
      Math.min(maxMixerGain, Number.isFinite(volume) ? volume : 0),
    );
    this.master.gain.setTargetAtTime(
      this.masterVolume * decibelsToGain(this.arrangementLevelDb),
      this.context.currentTime,
      0.01,
    );
  }
  setMetering(enabled: boolean) {
    if (!enabled || this.disposed) {
      for (const meter of this.meters.values()) {
        meter.source.disconnect(meter.splitter);
        meter.splitter.disconnect();
        for (const channel of meter.channels) channel.analyser.disconnect();
      }
      this.meters.clear();
      return;
    }
    if (this.meters.size) return;
    const attach = (id: string, source: GainNode, channels: number) => {
      const splitter = this.context.createChannelSplitter(channels);
      source.connect(splitter);
      const readers = Array.from({ length: channels }, (_, index) => {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 1024;
        analyser.channelCount = 1;
        analyser.channelCountMode = "explicit";
        analyser.channelInterpretation = "discrete";
        splitter.connect(analyser, index, 0);
        return { analyser, samples: new Float32Array(analyser.fftSize) };
      });
      this.meters.set(id, { source, splitter, channels: readers });
    };
    for (const [id, track] of this.tracks) attach(id, track.fader, 2);
    attach("master", this.master, this.outputChannels);
  }
  /** Sample peak across all channels, after the fader and before stem mute. */
  meterPeak(id = "master") {
    if (!this.playing || this.context.state !== "running") return 0;
    let peak = 0;
    for (const channel of this.meters.get(id)?.channels ?? []) {
      channel.analyser.getFloatTimeDomainData(channel.samples);
      for (const sample of channel.samples)
        peak = Math.max(peak, Math.abs(sample));
    }
    return peak;
  }
  get audioStatus() {
    const session =
      typeof navigator === "undefined"
        ? undefined
        : (navigator as unknown as PlaybackNavigator).audioSession;
    return `${this.context.state} · ${this.context.sampleRate} Hz · session ${session?.type ?? tr("browser default")}`;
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
    if (this.disposed || this.playing || this.buffering)
      throw new Error(tr("Stop playback before testing outputs."));
    if (
      !Number.isInteger(channel) ||
      channel < 0 ||
      channel >= this.outputChannels
    )
      throw new Error(tr("Output unavailable"));
    const command = ++this.command;
    requestPlaybackSession();
    await this.context.resume();
    if (command !== this.command || this.disposed) return;
    if (this.context.state !== "running")
      throw new Error(tr("Audio is suspended. Tap the test button again."));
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
    this.prepared = null;
    this.setMetering(false);
    this.tracks.forEach((track) => {
      track.fader.disconnect();
      track.gate.disconnect();
      track.splitter.disconnect();
      track.mono.disconnect();
    });
    this.tracks.clear();
    this.preferredRoutes.clear();
    this.master.disconnect();
    this.cueGain.disconnect();
    this.merger.disconnect();
    if (this.releaseContext) this.releaseContext();
    else void this.context.close().catch(() => {});
  }
}
