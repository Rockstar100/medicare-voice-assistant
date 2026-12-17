/** Plays studio-voice audio from /api/voice/speak. Any failure returns false so the caller can use browser speech. */

export interface StudioEvents {
  onStart?: () => void;
  onEnd?: () => void;
}

export interface StudioPlayer {
  play(text: string, events?: StudioEvents): Promise<boolean>;
  cancel(): void;
}

export function createStudioPlayer(): StudioPlayer {
  let token = 0;
  let audio: HTMLAudioElement | null = null;
  let url: string | null = null;
  let controller: AbortController | null = null;

  function release() {
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio = null;
    }
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  }

  return {
    async play(text, events = {}) {
      const mine = ++token;
      controller?.abort();
      release();
      controller = new AbortController();
      try {
        const response = await fetch("/api/voice/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
          signal: controller.signal,
        });
        if (!response.ok) return false;
        const blob = await response.blob();
        if (mine !== token) return true; // A newer reply or an interruption replaced this one.
        url = URL.createObjectURL(blob);
        const element = new Audio(url);
        audio = element;
        await new Promise<void>((resolve, reject) => {
          element.onended = () => resolve();
          element.onerror = () => reject(new Error("playback failed"));
          element.play().then(() => {
            if (mine === token) events.onStart?.();
          }, reject);
        });
        if (mine === token) {
          release();
          events.onEnd?.();
        }
        return true;
      } catch (error) {
        if (mine !== token || (error as Error).name === "AbortError") return true;
        release();
        return false;
      }
    },
    cancel() {
      token += 1;
      controller?.abort();
      release();
    },
  };
}
