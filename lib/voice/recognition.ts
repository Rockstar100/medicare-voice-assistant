export interface RecognitionLike {
  start: () => void;
  stop: () => void;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
}

/**
 * Creates the recognizer once. Later renders update handlers without stopping it.
 * Unmount is the only path that stops it.
 */
export function createRecognitionBinding(factory: () => RecognitionLike) {
  let recognition: RecognitionLike | null = null;
  let factoryCalls = 0;
  return {
    start(handlers: {
      onresult: (event: unknown) => void;
      onerror: (event: unknown) => void;
      onend: () => void;
    }) {
      if (!recognition) {
        recognition = factory();
        factoryCalls += 1;
      }
      recognition.onresult = handlers.onresult;
      recognition.onerror = handlers.onerror;
      recognition.onend = handlers.onend;
      return recognition;
    },
    stop() {
      recognition?.stop();
      recognition = null;
    },
    factoryCalls() {
      return factoryCalls;
    },
  };
}
