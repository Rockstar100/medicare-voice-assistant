import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createSpeaker,
  describeMicError,
  describeSpeechError,
  speechErrorDisablesVoice,
  splitIntoChunks,
} from "../../lib/speech";

type FakeUtterance = {
  text: string;
  lang?: string;
  rate?: number;
  volume?: number;
  voice?: unknown;
  onstart?: () => void;
  onend?: () => void;
  onerror?: (event: { error: string }) => void;
};

function createFakeSynth() {
  const spoken: FakeUtterance[] = [];
  const listeners: Record<string, () => void> = {};
  let voices: { lang: string; localService: boolean; name: string }[] = [];
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    spoken,
    cancel: vi.fn(() => {
      synth.speaking = false;
      synth.pending = false;
    }),
    resume: vi.fn(() => {
      synth.paused = false;
    }),
    speak: vi.fn((utterance: FakeUtterance) => {
      spoken.push(utterance);
      synth.speaking = true;
    }),
    getVoices: () => voices,
    addEventListener: (name: string, fn: () => void) => {
      listeners[name] = fn;
    },
    setVoices(next: typeof voices) {
      voices = next;
      listeners["voiceschanged"]?.();
    },
  };
  return synth;
}

function setup() {
  const synth = createFakeSynth();
  const speaker = createSpeaker({
    getSynth: () => synth as unknown as SpeechSynthesis,
    makeUtterance: (text) => ({ text }) as unknown as SpeechSynthesisUtterance,
    restartDelayMs: 0,
  });
  return { synth, speaker };
}

describe("splitIntoChunks", () => {
  it("keeps short text as one chunk", () => {
    expect(splitIntoChunks("Hello there.")).toEqual(["Hello there."]);
  });

  it("splits on sentences and keeps every chunk short", () => {
    const text =
      "We are open Monday to Friday from 8 to 6. On Saturday we are open from 9 to 2. We are closed on Sunday and major holidays. Please call us for urgent needs.";
    const chunks = splitIntoChunks(text, 80);
    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((chunk) => expect(chunk.length).toBeLessThanOrEqual(80));
    expect(chunks.join(" ")).toBe(text);
  });

  it("breaks one very long sentence", () => {
    const long = "word ".repeat(100).trim() + ".";
    const chunks = splitIntoChunks(long, 60);
    chunks.forEach((chunk) => expect(chunk.length).toBeLessThanOrEqual(61));
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(long);
  });

  it("returns nothing for empty text", () => {
    expect(splitIntoChunks("   ")).toEqual([]);
  });
});

describe("createSpeaker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does not cancel when nothing is playing", () => {
    const { synth, speaker } = setup();
    speaker.speak("Hello there.");
    expect(synth.cancel).not.toHaveBeenCalled();
    expect(synth.spoken).toHaveLength(1);
  });

  it("only cancels when new speech replaces playing speech", async () => {
    const { synth, speaker } = setup();
    speaker.speak("First reply.");
    expect(synth.cancel).not.toHaveBeenCalled();
    speaker.speak("Second reply.");
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    expect(synth.spoken.map((u) => u.text)).toEqual(["First reply.", "Second reply."]);
  });

  it("speaks chunks in order and reports start and end once", () => {
    const { synth, speaker } = setup();
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const sentenceOne = `${"Our clinic is open on weekdays ".repeat(3).trim()}.`;
    const sentenceTwo = `${"Saturday hours are shorter ".repeat(3).trim()}.`;
    speaker.speak(`${sentenceOne} ${sentenceTwo}`, { onStart, onEnd });
    const first = synth.spoken[0];
    first.onstart?.();
    expect(onStart).toHaveBeenCalledTimes(1);
    first.onend?.();
    const second = synth.spoken[1];
    expect(second.text).toBe(sentenceTwo);
    second.onstart?.();
    second.onend?.();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("ignores the cancel error of replaced speech", async () => {
    const { synth, speaker } = setup();
    const onError = vi.fn();
    speaker.speak("First reply.", { onError });
    const first = synth.spoken[0];
    speaker.speak("Second reply.");
    first.onerror?.({ error: "canceled" });
    await vi.runAllTimersAsync();
    expect(onError).not.toHaveBeenCalled();
    expect(synth.spoken[1].text).toBe("Second reply.");
  });

  it("reports a real error such as not-allowed", () => {
    const { synth, speaker } = setup();
    const onError = vi.fn();
    const onEnd = vi.fn();
    speaker.speak("Hello there.", { onError, onEnd });
    synth.spoken[0].onerror?.({ error: "not-allowed" });
    expect(onError).toHaveBeenCalledWith("not-allowed");
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("picks an English voice once voices load later", () => {
    const { synth, speaker } = setup();
    speaker.prime();
    synth.setVoices([
      { lang: "fr-FR", localService: true, name: "fr" },
      { lang: "en-US", localService: true, name: "en" },
    ]);
    synth.speaking = false;
    speaker.speak("Hello there.");
    const utterance = synth.spoken[synth.spoken.length - 1];
    expect((utterance.voice as { name: string }).name).toBe("en");
  });

  it("primes with a silent utterance only once", () => {
    const { synth, speaker } = setup();
    speaker.prime();
    speaker.prime();
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(synth.spoken[0].volume).toBe(0);
  });

  it("does not cancel the priming utterance when the first reply arrives", () => {
    const { synth, speaker } = setup();
    speaker.prime();
    speaker.speak("Hello there.");
    expect(synth.cancel).not.toHaveBeenCalled();
  });

  it("cancel stops playing speech and reports the end", () => {
    const { synth, speaker } = setup();
    const onEnd = vi.fn();
    speaker.speak("Hello there.", { onEnd });
    speaker.cancel();
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("reports unsupported browsers", () => {
    const speaker = createSpeaker({ getSynth: () => null });
    const onError = vi.fn();
    expect(speaker.isSupported()).toBe(false);
    expect(speaker.speak("Hi there.", { onError })).toBe(false);
    expect(onError).toHaveBeenCalledWith("unsupported");
  });
});

describe("describeSpeechError", () => {
  it("explains a blocked or failed voice engine without raw codes", () => {
    expect(describeSpeechError("not-allowed")).toContain("Replay");
    for (const code of [
      "synthesis-failed",
      "synthesis-unavailable",
      "audio-hardware",
      "language-unavailable",
      "voice-unavailable",
    ]) {
      const message = describeSpeechError(code);
      expect(message).toContain("read the answers");
      expect(message).not.toContain(code);
      expect(speechErrorDisablesVoice(code)).toBe(true);
    }
  });

  it("keeps a one-off failure retryable", () => {
    expect(describeSpeechError("audio-busy")).toContain("Replay");
    expect(speechErrorDisablesVoice("audio-busy")).toBe(false);
    expect(speechErrorDisablesVoice("not-allowed")).toBe(false);
  });

  it("stays quiet when we stopped the speech ourselves", () => {
    expect(describeSpeechError("canceled")).toBeNull();
    expect(describeSpeechError("interrupted")).toBeNull();
  });
});

describe("describeMicError", () => {
  it("explains a blocked microphone and points to typing", () => {
    expect(describeMicError("not-allowed")).toBe(
      "Please allow microphone access in your browser, or type your question below."
    );
    expect(describeMicError("service-not-allowed")).toContain("allow microphone access");
  });

  it("covers the other common errors without raw error codes", () => {
    for (const code of ["audio-capture", "network", "language-not-supported", "something-new"]) {
      const message = describeMicError(code);
      expect(message).toBeTruthy();
      expect(message).toContain("type your question below");
      expect(message).not.toContain(code);
    }
  });

  it("stays quiet for silence and user-initiated stops", () => {
    expect(describeMicError("no-speech")).toBeNull();
    expect(describeMicError("aborted")).toBeNull();
  });
});

import { voiceScore } from "../../lib/speech";

it("ranks natural online voices above old desktop voices", () => {
  const natural = voiceScore({ name: "Microsoft Aria Online (Natural) - English (United States)", lang: "en-US" });
  const google = voiceScore({ name: "Google US English", lang: "en-US" });
  const old = voiceScore({ name: "Microsoft David Desktop - English (United States)", lang: "en-US", localService: true });
  expect(natural).toBeGreaterThan(google);
  expect(google).toBeGreaterThan(old);
});

it("prefers a friendly named voice and avoids novelty or desktop voices", () => {
  const plain = voiceScore({ name: "English", lang: "en-US" });
  expect(voiceScore({ name: "Samantha", lang: "en-US" })).toBeGreaterThan(plain);
  expect(voiceScore({ name: "Microsoft Mark - English (United States)", lang: "en-US" })).toBeLessThan(plain);
  expect(voiceScore({ name: "Bad News", lang: "en-US" })).toBeLessThan(plain);
});
