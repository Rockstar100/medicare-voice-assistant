export interface Playback {
  generation: number;
  cancel: () => void;
}

/** A new utterance invalidates audio that has not finished. */
export function interruptPlayback(playback: Playback): number {
  playback.generation += 1;
  playback.cancel();
  return playback.generation;
}

export function mayPlay(playback: Playback, generation: number): boolean {
  return playback.generation === generation;
}
