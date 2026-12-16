export interface TurnQueue {
  push(text: string): void;
  pending(): number;
  drain(handler: (text: string) => Promise<void>): Promise<void>;
}

/** Keeps every completed utterance, including ones that arrive while work is running. */
export function createTurnQueue(): TurnQueue {
  const items: string[] = [];
  let running = false;

  const queue: TurnQueue = {
    push(text: string) {
      const trimmed = text.trim();
      if (!trimmed) return;
      items.push(trimmed);
    },
    pending() {
      return items.length;
    },
    async drain(handler) {
      if (running) return;
      running = true;
      try {
        while (items.length > 0) {
          const next = items.shift();
          if (next) await handler(next);
        }
      } finally {
        running = false;
      }
      if (items.length > 0) await queue.drain(handler);
    },
  };
  return queue;
}
