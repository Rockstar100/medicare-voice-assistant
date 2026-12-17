/**
 * Browser text-to-speech helper.
 *
 * Handles the usual Web Speech API pitfalls:
 * - voices load asynchronously (empty until "voiceschanged" in Chrome)
 * - Chrome stops long utterances after roughly 15 seconds, so text is spoken
 *   sentence by sentence in short chunks
 * - speech must be unlocked by a user gesture, so prime() is called on the
 *   first click or keypress
 * - synth.cancel() is only called when something new actually replaces
 *   speech that is still playing, never as a precaution
 */

export interface SpeakEvents {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (reason: string) => void;
}

export interface SpeakerDeps {
  getSynth?: () => SpeechSynthesis | null;
  makeUtterance?: (text: string) => SpeechSynthesisUtterance;
  /** Delay before speaking right after a cancel; Chrome can drop speech otherwise. */
  restartDelayMs?: number;
}

export interface Speaker {
  isSupported(): boolean;
  prime(): void;
  speak(text: string, events?: SpeakEvents): boolean;
  cancel(): void;
}

const MAX_CHUNK_LENGTH = 160;

/** Split text into sentence-sized chunks that stay under MAX_CHUNK_LENGTH. */
export function splitIntoChunks(text: string, max = MAX_CHUNK_LENGTH): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];

  const sentences = clean.match(/[^.!?]+[.!?]*\s*/g) ?? [clean];
  const chunks: string[] = [];
  let current = "";

  const push = (piece: string) => {
    const trimmed = piece.trim();
    if (trimmed) chunks.push(trimmed);
  };

  for (const sentence of sentences) {
    if (sentence.length > max) {
      push(current);
      current = "";
      // Break a very long sentence on commas, then on spaces.
      let rest = sentence;
      while (rest.length > max) {
        let cut = rest.lastIndexOf(",", max);
        if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
        if (cut <= 0) cut = max;
        push(rest.slice(0, cut + 1));
        rest = rest.slice(cut + 1);
      }
      current = rest;
      continue;
    }
    if ((current + sentence).length > max) {
      push(current);
      current = sentence;
    } else {
      current += sentence;
    }
  }
  push(current);
  return chunks;
}

/**
 * Browsers ship very different voices. The online "Natural" and "Neural" ones sound close to a person,
 * the old desktop ones sound robotic, so rank them instead of taking the first English voice.
 */
export function voiceScore(v: { name: string; lang: string; localService?: boolean }): number {
  const name = v.name;
  let score = 0;
  if (/natural|neural|online/i.test(name)) score += 100;
  if (/premium|enhanced|siri/i.test(name)) score += 80;
  if (/google (us|uk) english/i.test(name)) score += 60;
  if (/\b(aria|jenny|sonia|libby|ava|emma|samantha|allison|zoe|serena|karen|moira)\b/i.test(name)) score += 25;
  if (/\b(david|mark|zira|hazel|george|fred|albert|ralph|junior|kathy|bad news|bells|whisper|trinoids|organ|cellos|boing|bubbles|deranged|hysterical|good news|superstar|wobble|jester)\b|espeak|compact/i.test(name)) score -= 60;
  if (v.lang === "en-US") score += 10;
  else if (v.lang === "en-GB" || v.lang === "en-AU" || v.lang === "en-CA") score += 5;
  if (v.localService) score += 2;
  return score;
}

export function createSpeaker(deps: SpeakerDeps = {}): Speaker {
  const getSynth =
    deps.getSynth ??
    (() =>
      typeof window !== "undefined" && "speechSynthesis" in window
        ? window.speechSynthesis
        : null);
  const makeUtterance =
    deps.makeUtterance ?? ((text: string) => new SpeechSynthesisUtterance(text));
  const restartDelayMs = deps.restartDelayMs ?? 60;

  let token = 0;
  let primed = false;
  let primeActive = false;
  let voicesBound = false;
  let voice: SpeechSynthesisVoice | null = null;
  let finishActive: (() => void) | null = null;

  function pickVoice() {
    const synth = getSynth();
    if (!synth) return;
    const voices = synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en"));
    if (voices.length === 0) return;
    // Highest score wins. Ties keep the browser's own order.
    voice = voices.reduce((best, next) => (voiceScore(next) > voiceScore(best) ? next : best));
  }

  function bindVoices() {
    if (voicesBound) return;
    const synth = getSynth();
    if (!synth) return;
    voicesBound = true;
    pickVoice();
    // Chrome returns an empty list until this event fires.
    if (typeof synth.addEventListener === "function") {
      synth.addEventListener("voiceschanged", pickVoice);
    } else {
      synth.onvoiceschanged = pickVoice;
    }
  }

  return {
    isSupported() {
      return getSynth() !== null;
    },

    prime() {
      if (primed) return;
      const synth = getSynth();
      if (!synth) return;
      primed = true;
      bindVoices();
      try {
        const utterance = makeUtterance(" ");
        utterance.volume = 0;
        primeActive = true;
        const done = () => {
          primeActive = false;
        };
        utterance.onend = done;
        utterance.onerror = done;
        synth.speak(utterance);
        // Never let a stuck priming utterance block cancel() for long.
        setTimeout(done, 1500);
      } catch {
        primeActive = false;
      }
    },

    speak(text, events = {}) {
      const synth = getSynth();
      const chunks = splitIntoChunks(text);
      if (!synth || chunks.length === 0) {
        events.onError?.("unsupported");
        return false;
      }
      bindVoices();

      // Close out whatever was playing before.
      if (finishActive) {
        const previous = finishActive;
        finishActive = null;
        previous();
      }

      const mine = ++token;
      // Only cancel when earlier speech is still playing or queued.
      const mustCancel = (synth.speaking || synth.pending) && !primeActive;
      if (mustCancel) synth.cancel();
      if (synth.paused) synth.resume();

      let index = 0;
      let started = false;
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        if (finishActive === finish) finishActive = null;
        events.onEnd?.();
      };
      finishActive = finish;

      const next = () => {
        if (mine !== token) return;
        if (index >= chunks.length) {
          finish();
          return;
        }
        const utterance = makeUtterance(chunks[index++]);
        utterance.lang = "en-US";
        utterance.rate = 1;
        utterance.pitch = 1;
        utterance.volume = 1;
        if (voice) utterance.voice = voice;
        utterance.onstart = () => {
          if (mine !== token || started) return;
          started = true;
          events.onStart?.();
        };
        utterance.onend = () => next();
        utterance.onerror = (event) => {
          if (mine !== token) return;
          const reason = (event as SpeechSynthesisErrorEvent).error || "error";
          if (reason === "canceled" || reason === "interrupted") return;
          token++;
          events.onError?.(reason);
          finish();
        };
        synth.speak(utterance);
      };

      if (mustCancel) {
        setTimeout(next, restartDelayMs);
      } else {
        next();
      }
      return true;
    },

    cancel() {
      const synth = getSynth();
      token++;
      if (synth && (synth.speaking || synth.pending)) {
        synth.cancel();
      }
      if (finishActive) {
        const previous = finishActive;
        finishActive = null;
        previous();
      }
    },
  };
}

/**
 * Turn a SpeechSynthesis error code into a message a patient can act on.
 * Returns null for codes that are not worth showing (we canceled or interrupted).
 */
export function describeSpeechError(code: string): string | null {
  switch (code) {
    case "canceled":
    case "interrupted":
      return null;
    case "not-allowed":
      return "Your browser blocked spoken replies. Click the Replay button on a reply to hear it.";
    case "synthesis-failed":
    case "synthesis-unavailable":
    case "audio-hardware":
    case "language-unavailable":
    case "voice-unavailable":
      return "Spoken replies could not play in this browser, so they are turned off. You can still read the answers.";
    default:
      return "Spoken replies could not play. You can still read the answer, or click Replay to try again.";
  }
}

/** Engine failures will not recover until the browser can speak, so voice replies turn off. */
export function speechErrorDisablesVoice(code: string): boolean {
  switch (code) {
    case "synthesis-failed":
    case "synthesis-unavailable":
    case "audio-hardware":
    case "language-unavailable":
    case "voice-unavailable":
      return true;
    default:
      return false;
  }
}

/**
 * Turn a SpeechRecognition error code into a message a patient can act on.
 * Returns null for codes that are not worth showing (silence, user stopped).
 */
export function describeMicError(code: string): string | null {
  switch (code) {
    case "no-speech":
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Please allow microphone access in your browser, or type your question below.";
    case "audio-capture":
      return "No microphone was found. Please check that one is connected, or type your question below.";
    case "network":
      return "Voice input needs an internet connection. Please try again, or type your question below.";
    case "language-not-supported":
      return "Voice input does not support this language. Please type your question below.";
    default:
      return "Voice input ran into a problem. Please try again, or type your question below.";
  }
}
