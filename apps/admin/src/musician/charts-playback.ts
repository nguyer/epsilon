import { RehearsalEngine } from "../audio/engine";

type Selection = { serviceId: string; itemId?: string };
export type PlayingSong = { serviceId: string; itemId: string; title: string };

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

  select(selection: Selection | null) {
    this.selected = selection;
    if (this.tail && this.tail.song.serviceId !== selection?.serviceId)
      this.stopTail();
  }

  private current?: RehearsalEngine;
  trackPrepared(player: RehearsalEngine) {
    this.current = player;
  }
  previewPlayer = () => {
    if (!this.current || this.tail?.player.playing)
      throw new Error("No idle player");
    return this.current;
  };

  createPlayer = () => {
    const player = new RehearsalEngine(this.context, () => {
      if (--this.leases !== 0) return;
      const context = this.context;
      this.context = undefined;
      void context?.close().catch(() => {});
    });
    this.context = player.outputContext;
    this.leases++;
    return player;
  };

  retire(player: RehearsalEngine, song: PlayingSong) {
    if (this.current === player) this.current = undefined;
    const selected = this.selected;
    if (
      !player.playing ||
      selected?.serviceId !== song.serviceId ||
      !selected.itemId ||
      song.itemId === selected.itemId
    ) {
      player.dispose();
      return;
    }
    this.tail?.player.dispose();
    player.setMetering(false);
    this.tail = { player, song };
    this.notify();
  }

  stopTail = () => {
    if (!this.tail) return;
    const { player } = this.tail;
    this.tail = null;
    player.dispose();
    this.notify();
  };

  collectTail = () => {
    if (this.tail && !this.tail.player.playing) this.stopTail();
  };

  restartIfPlaying(itemId: string) {
    if (this.tail?.song.itemId === itemId) this.stopTail();
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }
}
