import { outputDelay } from "./output-clock";
import { setPerforming } from "../offline/verification";
import {
  NativeDecoder,
  compressedKind,
  supportsNativeDecode,
} from "./native-decoder";
import { nativeDevice, NativeVoice } from "./native-stream";
import { t as tr } from "../i18n";
import { afterCueFade, fadeToSilence, restoreCueGain } from "./cue-fade";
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
import { audioStorageId, audioCache, type AudioPriority } from "./range-cache";
import { decodedAudio } from "./decoded-cache";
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
  decoder?: NativeDecoder;
  resource: Resource;
  duration: number;
  level: number;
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
type PadPlaybackCue = {
  seconds: number;
  eased: boolean;
  hasOutgoingPad?: () => boolean;
  started?: (when: number) => void;
  failed?: (error: string) => void;
};
type StreamChunk = {
  start: number;
  end: number;
  buffers: Map<string, WavChunk>;
};
/** All sources share one local audio clock, start time and seek offset. */
export class RehearsalEngine {
  private device?: Awaited<ReturnType<typeof nativeDevice>>;
  private voice?: NativeVoice;
  private decoders = new Map<string, NativeDecoder>();
  get nativeOutput() {
    return !!this.device;
  }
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
  private cancelLoopRelease?: () => void;
  private streamCacheOnly = false;
  private running = false;
  private starting = false;
  get playing() {
    return this.running;
  }
  set playing(value: boolean) {
    this.running = value;
    setPerforming(this, value || this.starting);
  }
  duration = 0;
  get buffering() {
    return this.starting;
  }
  set buffering(value: boolean) {
    this.starting = value;
    setPerforming(this, value || this.running);
  }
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
    chunks: StreamChunk[];
  } | null = null;
  get outputContext() {
    return this.context;
  }
  get streaming() {
    return [...this.tracks.values()].some(
      (track) => !!track.wav || !!track.decoder,
    );
  }
  get bufferedUntil() {
    return (
      this.voice?.buffered ??
      (this.streaming ? this.queuedUntil : this.duration)
    );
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
    looping?: {
      cacheOnly?: boolean;
      priority?: AudioPriority;
      maxDecodedMiB?: number;
    },
  ) {
    this.device = await nativeDevice();
    signal.throwIfAborted();
    if (this.device) this.refreshOutputChannels();
    const loop = looping !== undefined;
    this.looping = loop;
    if (resources.length > 32)
      throw new Error(tr("Playback supports up to 32 stems per arrangement."));
    this.streamCacheOnly = looping?.cacheOnly ?? false;
    const priority = looping?.priority ?? "playback";
    const wavs = resources.filter(isWav);
    const candidates = resources.filter((r) => !isWav(r) && compressedKind(r));
    if (this.device && candidates.length && (await supportsNativeDecode())) {
      let index = 0;
      await Promise.all(
        Array.from({ length: Math.min(4, candidates.length) }, async () => {
          while (index < candidates.length) {
            signal.throwIfAborted();
            if (this.disposed) return;
            const resource = candidates[index++];
            const decoder = new NativeDecoder(resource, this.streamCacheOnly);
            this.decoders.set(resource.id, decoder);
            try {
              await decoder.open(signal, priority);
            } catch {
              this.decoders.delete(resource.id);
              signal.throwIfAborted();
              // Unsupported variants (for example ALAC) can use the browser decoder.
            }
          }
        }),
      );
    }
    const headers = new Map<string, WavInfo>();
    if (!loop || this.decoders.size || wavs.length === resources.length) {
      let nextHeader = 0;
      try {
        const scans = await Promise.allSettled(
          Array.from({ length: Math.min(4, wavs.length) }, async () => {
            while (nextHeader < wavs.length) {
              const resource = wavs[nextHeader++];
              signal.throwIfAborted();
              headers.set(
                resource.id,
                await openWav(resource, signal, priority, this.streamCacheOnly),
              );
            }
          }),
        );
        const failure = scans.find((scan) => scan.status === "rejected");
        if (failure) throw failure.reason;
      } catch (error) {
        if (!loop) throw error;
        signal.throwIfAborted();
        headers.clear();
      }
      // Native looping is cheaper for clips short enough to fit in one chunk.
      if (
        loop &&
        !this.decoders.size &&
        ![...headers.values()].some(({ duration }) => duration >= 1)
      )
        headers.clear();
    }
    if (
      resources
        .filter(({ id }) => !headers.has(id) && !this.decoders.has(id))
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
    const decodedBudget =
      looping?.maxDecodedMiB ?? (!loop && headers.size > 0 ? 128 : 512);
    let memory = 0;
    for (const resource of resources) {
      signal.throwIfAborted();
      const wav = headers.get(resource.id);
      let buffer: AudioBuffer | undefined;
      const decoder = this.decoders.get(resource.id);
      if (!wav && !decoder) {
        try {
          const namespace = audioCache.namespace;
          const cacheKey = loop
            ? `${namespace}:pad:${audioStorageId(resource)}:${resource.bytes}:${this.context.sampleRate}`
            : undefined;
          buffer = cacheKey ? decodedAudio.get(cacheKey) : undefined;
          if (!buffer) {
            buffer = await this.context.decodeAudioData(
              await audioCache.range(
                resource,
                0,
                resource.bytes - 1,
                signal,
                looping?.priority ?? "playback",
                looping?.cacheOnly,
              ),
            );
            signal.throwIfAborted();
            if (cacheKey && namespace === audioCache.namespace)
              decodedAudio.put(cacheKey, buffer);
          }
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
      const duration = wav?.duration ?? decoder?.duration ?? buffer!.duration;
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
        decoder,
        resource,
        duration,
        fader,
        gate,
        level: 1,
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
    if (loop && !this.streaming) {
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
    const bytesPerSecond = [...this.tracks.values()].reduce((sum, track) => {
      const source = track.wav ?? track.decoder;
      return sum + (source ? source.sampleRate * source.channels * 4 : 0);
    }, 0);
    const timing = streamTiming(bytesPerSecond);
    this.chunkSeconds = timing.chunk;
    this.streamWindow = timing.window;
    // A complete local copy needs less startup runway than an internet stream.
    const saved = loop ? [] : (await audioCache.status()).files;
    const local = resources
      .filter(isWav)
      .every((resource) =>
        saved.some(
          (file) =>
            file.id === audioStorageId(resource) &&
            file.bytes === resource.bytes &&
            file.savedBytes === resource.bytes &&
            file.savedBlocks === file.blocks,
        ),
      );
    this.startupWindow =
      local || loop || this.decoders.size
        ? Math.min(timing.window, Math.max(4, timing.chunk * 2))
        : timing.window;
    if (this.streaming) {
      const chunks = await this.prepareWindow(0, signal, priority);
      signal.throwIfAborted();
      if (this.disposed) throw new Error(tr("Player closed"));
      this.prepared = { offset: 0, chunks };
    }
  }
  private get streamPosition() {
    return (
      this.offset +
      (this.playing
        ? Math.max(0, this.context.currentTime - this.startedAt)
        : 0)
    );
  }
  get position() {
    if (this.voice)
      return this.looping
        ? this.voice.position % this.duration
        : Math.min(this.duration, this.voice.position);
    return this.looping && this.duration
      ? this.streamPosition % this.duration
      : Math.min(this.duration, this.streamPosition);
  }
  // Include scheduled silence in the shared clock. A position of -0.1 means
  // that the first sample is scheduled 100 ms in the future.
  get scheduledFrom() {
    return this.playing &&
      !this.voice &&
      this.context.currentTime < this.startedAt
      ? this.offset
      : undefined;
  }
  get timelinePosition() {
    if (!this.playing) return this.position;
    const elapsed = this.voice
      ? this.voice.timelinePosition - (this.context.outputLatency || 0)
      : this.offset +
        this.context.currentTime -
        this.startedAt -
        outputDelay(this.context);
    return this.looping && this.duration ? elapsed % this.duration : elapsed;
  }
  steer(error: number) {
    if (!this.voice) return false;
    this.voice.steer(error);
    return true;
  }
  async alignPlayback(
    position: number,
    playing: boolean,
    cue?: PadPlaybackCue,
    from = 0,
  ) {
    this.pause();
    if (!playing) {
      this.offset = Math.min(this.duration, Math.max(0, position));
      return;
    }
    const latency = this.device
      ? this.context.outputLatency || 0
      : outputDelay(this.context);
    const runway = this.device ? 0.18 : 0.06;
    const lead = Math.max(
      runway,
      Math.min(from, position + 1) - position - latency,
    );
    const offset = Math.max(0, position + lead + latency);
    this.offset =
      this.looping && this.duration
        ? offset % this.duration
        : Math.min(this.duration, offset);
    if (this.offset >= this.duration) return;
    await this.play(cue, undefined, performance.now() + lead * 1000);
  }
  async play(loopCue?: PadPlaybackCue, lead?: number, deadline?: number) {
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
    if (this.device) {
      const next = await nativeDevice();
      if (command !== this.command || this.disposed) return;
      if (!next) throw new Error(tr("Output unavailable"));
      this.device = next;
    }
    this.refreshOutputChannels();
    if (!loopCue) restoreCueGain(this.cueGain.gain, this.context.currentTime);
    if (this.offset >= this.duration) this.offset = 0;
    if (this.device) return this.playNative(command, loopCue, deadline);
    if (this.streaming) {
      await this.playStream(command, loopCue, lead, deadline);
      return;
    }
    const when =
      this.context.currentTime +
      (deadline === undefined
        ? (lead ?? 0.08)
        : Math.max(0.01, (deadline - performance.now()) / 1000));
    this.startedAt = when;
    this.playing = true;
    try {
      this.startLoopFade(when, loopCue);
      this.startBufferedTracks(when, command);
      loopCue?.started?.(when);
    } catch (error) {
      this.pause();
      throw error;
    }
  }
  private nativeMix() {
    return [
      this.masterVolume * decibelsToGain(this.arrangementLevelDb),
      ...Array.from(this.tracks, ([id, track]) => {
        const route = playbackRoute(
          this.preferredRoutes.get(id) ?? { kind: "stereo", firstChannel: 0 },
          this.outputChannels,
        );
        return [
          track.level,
          Number(!this.isTrackMuted(id)),
          route.kind === "mono" ? route.channel : route.firstChannel,
          route.kind === "mono" ? 1 : 2,
        ];
      }).flat(),
    ];
  }

  private async playNative(
    command: number,
    cue?: PadPlaybackCue,
    deadline?: number,
  ) {
    this.buffering = true;
    const device = this.device!;
    const tracks = Array.from(this.tracks);
    const initial =
      this.prepared?.offset === this.offset ? this.prepared.chunks : [];
    // Keep the same network runway as browser playback. The native ring is
    // intentionally smaller than the decoded, sliding WAV window.
    const pending: Promise<StreamChunk>[] = initial.map((chunk) =>
      Promise.resolve(chunk),
    );
    let next = initial.at(-1)?.end ?? this.offset;
    let warming = false;
    let failed = false;
    const warm = async (signal: AbortSignal, from: number) => {
      if (warming || !this.streaming || failed) return;
      warming = true;
      try {
        while (
          !signal.aborted &&
          next < from + this.streamWindow &&
          (this.looping || next < this.duration)
        ) {
          const read = this.prepareChunk(next, signal);
          pending.push(read);
          next = (await read).end;
        }
      } catch {
        failed = true;
      } finally {
        warming = false;
      }
    };
    if (!this.looping) this.prepared = null;
    const voice = new NativeVoice({
      device,
      count: tracks.length,
      offset: this.offset,
      duration: this.duration,
      loop: this.looping,
      mix: () => this.nativeMix(),
      read: async (start, signal) => {
        void warm(signal, start);
        const chunk = await (pending.shift() ??
          this.prepareChunk(start, signal));
        signal.throwIfAborted();
        void warm(signal, chunk.end);
        const local = this.chunkBounds(chunk.start).start;
        return {
          start: chunk.start,
          end: chunk.end,
          inputs: tracks.map(([id, track]) =>
            track.buffer
              ? { buffer: track.buffer, offset: local }
              : chunk.buffers.get(id),
          ),
        };
      },
      ended: (failed, reason) => {
        if (command !== this.command) return;
        this.pause();
        if (failed) {
          this.runtimeError =
            reason ||
            tr(
              "Playback stopped because the audio buffer ran out. Check the connection and press Play to buffer and resume all stems together.",
            );
          cue?.failed?.(this.runtimeError);
        } else this.offset = this.duration;
      },
    });
    this.voice = voice;
    try {
      const envelope = cue
        ? cue.hasOutgoingPad?.()
          ? padCrossfadeIn(0, cue.seconds, cue.eased)
          : padEnvelope(0, 1, 0, cue.seconds, cue.eased)
        : undefined;
      await voice.start(envelope, deadline);
      if (command !== this.command) return;
      this.startedAt = this.context.currentTime;
      this.playing = true;
      this.buffering = false;
      cue?.started?.(this.startedAt);
    } catch (error) {
      if (command !== this.command) return;
      this.pause();
      if (error instanceof Error && error.message) throw error;
      throw new Error(tr("Could not start audio playback."), { cause: error });
    }
  }

  private startLoopFade(when: number, cue?: PadPlaybackCue) {
    if (!cue) return;
    const { seconds, eased } = cue;
    this.setLoopEnvelope(
      cue.hasOutgoingPad?.()
        ? padCrossfadeIn(when, seconds, eased)
        : padEnvelope(0, 1, when, seconds, eased),
    );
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
  // A seek replaces the audio voice, but the transport still represents playback.
  private resumingSeek?: symbol;
  get transportPlaying() {
    return this.playing || !!this.resumingSeek;
  }
  get transportBuffering() {
    return this.buffering && !this.resumingSeek;
  }
  private cancelManualFade?: () => void;
  fadeAndStop(seconds: number, eased: boolean) {
    if (!this.transportPlaying && !this.buffering) return;
    const end = this.fadeForCue(seconds, eased);
    if (end === null) {
      this.stop();
      return;
    }
    this.cancelManualFade?.();
    this.cancelManualFade = afterCueFade(this.context, end, () => this.stop());
  }
  pause() {
    this.cancelManualFade?.();
    this.cancelManualFade = undefined;
    this.resumingSeek = undefined;
    this.stopTones();
    this.cancelLoopRelease?.();
    this.cancelLoopRelease = undefined;
    this.offset = this.position;
    this.voice?.stop();
    this.voice = undefined;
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
    if (this.voice && this.playing) {
      this.voice.fade(padEnvelope(1, 0, 0, seconds, eased));
      this.cancelLoopRelease = afterCueFade(this.context, at + seconds, () => {
        this.pause();
        dispose();
      });
      return;
    }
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
    if (this.streaming) {
      // A chunk may end during the fade. Keep queuing until the bus is silent.
      this.cancelLoopRelease = afterCueFade(this.context, at + seconds, () => {
        this.pause();
        dispose();
      });
      return;
    }
    for (const source of this.sources) source.stop(at + seconds);
    this.sources[0].onended = () => {
      this.playing = false;
      dispose();
    };
  }
  fadeForCue(seconds: number, eased = false) {
    if (!this.playing || !seconds) return null;
    if (this.voice) {
      this.voice.fade(padEnvelope(1, 0, 0, seconds, eased));
      return this.context.currentTime + seconds;
    }
    return fadeToSilence(
      this.cueGain.gain,
      this.context.currentTime,
      seconds,
      eased,
    );
  }
  stop() {
    this.pause();
    this.offset = 0;
  }
  async seek(seconds: number) {
    const wasPlaying = this.transportPlaying;
    this.pause();
    this.offset = Math.max(0, Math.min(this.duration, seconds));
    if (!wasPlaying || this.offset >= this.duration) return;
    const token = Symbol();
    this.resumingSeek = token;
    try {
      await this.play();
    } finally {
      if (this.resumingSeek === token) this.resumingSeek = undefined;
    }
  }
  private chunkBounds(timelineStart: number) {
    if (!this.looping)
      return {
        cycle: 0,
        start: timelineStart,
        end: Math.min(this.duration, timelineStart + this.chunkSeconds),
      };
    const cycle = Math.floor((timelineStart + 1e-8) / this.duration);
    const position = timelineStart - cycle * this.duration;
    const start = position < 1e-8 ? 0 : position;
    // Equal chunks avoid a very short final fragment at the loop boundary.
    const slice = this.duration / Math.ceil(this.duration / this.chunkSeconds);
    const end = start + slice;
    return {
      cycle,
      start,
      end: end > this.duration - 1e-8 ? this.duration : end,
    };
  }
  private wrapsTrack(track: Track) {
    return (
      this.looping &&
      track.wav &&
      Math.abs(track.duration - this.duration) < 0.5 / track.wav.sampleRate
    );
  }
  private async prepareChunk(
    timelineStart: number,
    signal: AbortSignal,
    priority: AudioPriority = "playback",
  ): Promise<StreamChunk> {
    const { cycle, start, end } = this.chunkBounds(timelineStart);
    const entries = [...this.tracks.entries()].filter(
      ([, track]) => (track.wav || track.decoder) && start < track.duration,
    );
    const buffers = new Map<string, WavChunk>();
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, entries.length) }, async () => {
        while (next < entries.length) {
          signal.throwIfAborted();
          const [id, track] = entries[next++];
          const wrap = this.wrapsTrack(track);
          const buffer = track.decoder
            ? await track.decoder.read(
                this.context,
                start,
                Math.min(end, track.duration),
                signal,
                priority,
              )
            : await wavBuffer(
                this.context,
                track.resource,
                track.wav!,
                start,
                Math.min(end, track.duration),
                signal,
                priority,
                {
                  cacheOnly: this.streamCacheOnly,
                  wrapStart: !!wrap && cycle > 0 && start === 0,
                  wrapEnd: !!wrap && end >= this.duration,
                },
              );
          if (buffer) buffers.set(id, buffer);
        }
      }),
    );
    return { start: timelineStart, end: cycle * this.duration + end, buffers };
  }
  private scheduleChunk(chunk: StreamChunk, command: number) {
    const { cycle, start, end } = this.chunkBounds(chunk.start);
    const when = this.startedAt + (chunk.start - this.offset);
    for (const [id, track] of this.tracks) {
      if (!track.wav || start >= track.duration) continue;
      const samples = chunk.buffers.get(id);
      // A short final per-stem fragment may round to zero source samples.
      if (
        !samples &&
        Math.round(start * track.wav.sampleRate) >= track.wav.frames
      )
        continue;
      if (!samples)
        throw new Error(
          tr("Audio is missing for {v0}.", { v0: track.resource.name }),
        );
      const wrap = this.wrapsTrack(track);
      const scheduled = connectWavChunk(
        this.context,
        samples,
        start,
        Math.min(end, track.duration),
        when,
        cycle === 0 ? this.offset : wrap ? -1 : 0,
        wrap ? Infinity : track.duration,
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
          !this.looping &&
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
    this.queuedUntil = chunk.end;
  }
  private async prepareWindow(
    offset: number,
    signal: AbortSignal,
    priority: AudioPriority = "playback",
  ) {
    const prepared: StreamChunk[] = [];
    const limit = this.looping
      ? offset + this.startupWindow
      : Math.min(this.duration, offset + this.startupWindow);
    for (let start = offset; start < limit;) {
      const chunk = await this.prepareChunk(start, signal, priority);
      prepared.push(chunk);
      start = chunk.end;
    }
    return prepared;
  }
  private async playStream(
    command: number,
    cue?: PadPlaybackCue,
    lead?: number,
    deadline?: number,
  ) {
    this.buffering = true;
    const controller = new AbortController();
    this.streamAbort = controller;
    try {
      const warmed = this.prepared;
      if (!this.looping) this.prepared = null;
      const prepared =
        warmed?.offset === this.offset
          ? warmed.chunks
          : await this.prepareWindow(this.offset, controller.signal);
      if (command !== this.command || this.disposed) return;
      this.startedAt =
        this.context.currentTime +
        (deadline === undefined
          ? (lead ?? 0.15)
          : Math.max(0.01, (deadline - performance.now()) / 1000));
      this.playing = true;
      this.buffering = false;
      this.startLoopFade(this.startedAt, cue);
      this.startBufferedTracks(this.startedAt, command);
      for (const chunk of prepared) this.scheduleChunk(chunk, command);
      this.streamTimer = setInterval(
        () => this.streamTick(command, controller, cue),
        250,
      );
      cue?.started?.(this.startedAt);
    } catch (error) {
      if (command !== this.command || this.disposed) return;
      this.pause();
      throw error;
    }
  }
  private streamTick(
    command: number,
    controller: AbortController,
    cue?: PadPlaybackCue,
  ) {
    if (command !== this.command || !this.playing) return;
    const remaining = this.queuedUntil - this.streamPosition;
    const needsChunks = this.looping || this.queuedUntil < this.duration;
    if (needsChunks && remaining < 0.12) {
      const resumeAt = Math.min(this.position, this.queuedUntil);
      this.pause();
      this.offset = resumeAt;
      this.runtimeError = tr(
        "Playback stopped because the audio buffer ran out. Check the connection and press Play to buffer and resume all stems together.",
      );
      cue?.failed?.(this.runtimeError);
      return;
    }
    if (
      this.streamPending ||
      !needsChunks ||
      remaining >= this.streamWindow - this.chunkSeconds
    )
      return;
    this.streamPending = true;
    void this.prepareChunk(this.queuedUntil, controller.signal)
      .then((chunk) => {
        if (command !== this.command || !this.playing) return;
        const when = this.startedAt + (chunk.start - this.offset);
        if (when < this.context.currentTime + 0.05)
          throw new Error(
            tr("Audio arrived too late for synchronized playback."),
          );
        this.scheduleChunk(chunk, command);
      })
      .catch((error) => {
        if (command !== this.command || !this.playing) return;
        this.pause();
        this.runtimeError = tr(
          "Playback stopped: {v0} Press Play to buffer and resume all stems together.",
          { v0: (error as Error).message },
        );
        cue?.failed?.(this.runtimeError);
      })
      .finally(() => {
        if (command !== this.command) return;
        this.streamPending = false;
        if (this.looping) this.streamTick(command, controller, cue);
      });
  }
  previewSnapshot() {
    if (this.disposed || this.playing || this.buffering || !this.duration)
      throw new Error("Pause before previewing");
    const master = this.masterVolume * decibelsToGain(this.arrangementLevelDb);
    return {
      position: this.position,
      cacheOnly: this.streamCacheOnly,
      stems: Array.from(this.tracks, ([id, track]) => ({
        resource: track.resource,
        wav: track.wav,
        route: this.preferredRoutes.get(id),
        gain: this.isTrackMuted(id) ? 0 : master * track.level,
      })).filter((stem) => stem.gain > 0),
    };
  }
  setTrack(id: string, volume: number, muted: boolean) {
    const track = this.tracks.get(id);
    if (!track) return;
    const level = Math.max(
      0,
      Math.min(maxMixerGain, Number.isFinite(volume) ? volume : 0),
    );
    track.level = level;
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
    this.voice?.update();
    track.gate.gain.setTargetAtTime(
      this.isTrackMuted(id) ? 0 : 1,
      this.context.currentTime,
      0.01,
    );
  }
  setRoute(id: string, route: OutputRoute) {
    if (!this.device && !this.looping && (this.playing || this.buffering))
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
    this.voice?.update();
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
    const accepted =
      this.device?.outputs ??
      Math.max(1, Math.min(available, destination.channelCount));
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
    this.voice?.update();
    this.master.gain.setTargetAtTime(
      this.masterVolume * decibelsToGain(this.arrangementLevelDb),
      this.context.currentTime,
      0.01,
    );
  }
  setMetering(enabled: boolean) {
    if (!enabled || this.disposed || this.device) {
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
    if (this.voice) {
      if (id === "master") return this.voice.peak(-1);
      const index = [...this.tracks.keys()].indexOf(id);
      return index < 0 ? 0 : this.voice.peak(index);
    }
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
    for (const decoder of this.decoders.values()) decoder.close();
    this.decoders.clear();
    this.tracks.clear();
    this.preferredRoutes.clear();
    this.master.disconnect();
    this.cueGain.disconnect();
    this.merger.disconnect();
    if (this.releaseContext) this.releaseContext();
    else void this.context.close().catch(() => {});
  }
}
