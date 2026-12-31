import type { TrackTime } from "../slides/track-time";
import { RehearsalEngine } from "../audio/engine";

type Selection = { serviceId: string; itemId?: string };
export type PlayingSong = {
  serviceId: string;
  itemId: string;
  title: string;
  arrangementId?: string;
  trackId?: string;
  musicalKey?: string;
};

/** Keep a single outgoing song connected to the same clock and outputs as the current one. */
export class ChartsPlayback {
  private selected: Selection | null = null;
  private context: AudioContext | undefined;
  private leases = 0;
  private tail: { player: RehearsalEngine; song: PlayingSong } | null = null;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.tail?.song ?? null;

  // The mounted song dock owns the engine. Changing the selected song only
  // changes which playing dock is controlled by the previous-track button.
  private prepared = new Map<RehearsalEngine, PlayingSong | undefined>();
  trackPrepared(player: RehearsalEngine, song?: PlayingSong) {
    this.prepared.set(player, song);
  }

  private source?: RehearsalEngine;
  trackTime(at = Date.now()): TrackTime | undefined {
    const active = this.selectedPlayer() ?? this.tail?.player;
    if (active) this.source = active;
    const engine = this.source;
    if (!engine) return;
    const song = this.prepared.get(engine);
    if (!song?.trackId || !song.arrangementId || !song.musicalKey) return;
    const position = Math.round(engine.timelinePosition * 1000);
    const duration = Math.round(engine.duration * 1000);
    return {
      serviceId: song.serviceId,
      itemId: song.itemId,
      title: song.title.slice(0, 200),
      arrangementId: song.arrangementId,
      trackId: song.trackId,
      musicalKey: song.musicalKey,
      at,
      position,
      duration,
      status: engine.buffering
        ? "buffering"
        : engine.playing
          ? "playing"
          : position >= duration
            ? "ended"
            : position === 0
              ? "stopped"
              : "paused",
    };
  }
  playingItem(serviceId: string, itemId: string) {
    for (const [player, song] of this.prepared) {
      if (
        song?.serviceId === serviceId &&
        song.itemId === itemId &&
        (player.transportPlaying || player.transportBuffering)
      )
        return { player, song };
    }
    return null;
  }

  selectedPlayer = () =>
    this.selected?.itemId
      ? (this.playingItem(this.selected.serviceId, this.selected.itemId)
          ?.player ?? null)
      : null;

  // Resolve against the dock being drawn, even before scroll snap commits selection.
  previousControls(
    serviceId: string,
    itemId: string,
    currentId: string | undefined,
  ) {
    const outgoing =
      currentId && currentId !== itemId
        ? this.playingItem(serviceId, currentId)
        : null;
    const other = outgoing ?? this.tail;
    if (
      !other ||
      other.song.serviceId !== serviceId ||
      other.song.itemId === itemId
    )
      return;
    return {
      title: other.song.title,
      stop: () => {
        other.player.stop();
        if (this.tail?.player === other.player) this.setTail(null);
        else this.transportChanged();
      },
    };
  }

  select(selection: Selection | null) {
    const previous = this.selected;
    const active = this.selectedPlayer();
    this.selected = selection;
    if (active !== this.selectedPlayer()) this.transportChanged();
    if (!selection?.itemId || previous?.serviceId !== selection.serviceId) {
      this.stopTail();
      return;
    }
    if (this.tail?.song.itemId === selection.itemId) this.setTail(null);
    if (previous.itemId && previous.itemId !== selection.itemId) {
      const leaving = this.playingItem(previous.serviceId, previous.itemId);
      if (leaving) {
        if (this.tail && this.tail.player !== leaving.player)
          this.tail.player.stop();
        this.setTail(leaving);
      }
    }
  }

  private setTail(next: typeof this.tail) {
    if (this.tail?.player === next?.player) return;
    this.tail = next;
    this.transportChanged();
  }
  createPlayer = () => {
    const player = new RehearsalEngine(this.context, () => {
      if (this.source === player) this.source = undefined;
      if (this.prepared.delete(player)) this.transportChanged();
      if (this.tail?.player === player) this.setTail(null);
      if (--this.leases !== 0) return;
      const context = this.context;
      this.context = undefined;
      void context?.close().catch(() => {});
    });
    this.context = player.outputContext;
    this.leases++;
    return player;
  };

  fadeAll(seconds: number, eased: boolean) {
    for (const player of this.prepared.keys())
      player.fadeAndStop(seconds, eased);
  }
  stopTail = () => {
    this.tail?.player.stop();
    this.setTail(null);
  };

  collectTail = () => {
    if (
      this.tail &&
      !this.tail.player.transportPlaying &&
      !this.tail.player.transportBuffering
    )
      this.setTail(null);
  };

  transportChanged = () => {
    for (const listener of this.listeners) listener();
  };
}
