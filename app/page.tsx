"use client";

import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";
import { Mic, MicOff, Volume2, VolumeX } from "lucide-react";
import {
  createSpeaker,
  describeMicError,
  describeSpeechError,
  speechErrorDisablesVoice,
  type Speaker,
} from "@/lib/speech";
import { AppointmentCard, type AppointmentData } from "@/app/components/appointment-card";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  /** Set on the assistant message that offered or confirmed a booking. */
  appointment?: AppointmentData;
  offered?: boolean;
  /** True until this user turn is actually sent. */
  pending?: boolean;
  timestamp: Date;
}

interface ActionTaken {
  type: "appointment" | "proposal" | "transfer";
  data: Record<string, string>;
}

interface SpeechRecognitionEvent {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

interface SpeechRecognitionErrorEvent {
  error: string;
}

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

interface QueuedTurn {
  id: string;
  text: string;
}

function subscribeNever() {
  return () => {};
}

function hasSpeechRecognition(): boolean {
  const w = window as Window & {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

function providerLabel(provider?: string): string {
  if (provider === "openai") return "OpenAI";
  if (provider === "google") return "Google Gemini";
  return provider || "the clinic model";
}

const SAMPLE_QUESTIONS = [
  "What are your clinic hours?",
  "Do you accept insurance?",
  "I need to book an appointment",
];

export default function Home() {
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceRepliesOn, setVoiceRepliesOn] = useState(true);
  const [typedText, setTypedText] = useState("");
  // Firefox and some other browsers have no speech recognition; the server render assumes it exists.
  const micSupported = useSyncExternalStore(subscribeNever, hasSpeechRecognition, () => true);
  const [messages, setMessages] = useState<Message[]>([]);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [isTransferring, setIsTransferring] = useState(false);
  const [apiKeyStatus, setApiKeyStatus] = useState<{
    hasKey: boolean;
    provider?: string;
  } | null>(null);

  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const isListeningRef = useRef(isListening);
  const isProcessingRef = useRef(false);
  const historyRef = useRef<Message[]>([]);
  const queueRef = useRef<QueuedTurn[]>([]);
  const epochRef = useRef(0);
  const voiceRepliesRef = useRef(true);
  const isSpeakingRef = useRef(false);
  // Handlers live in refs so the one-time speech setup below never has to re-run.
  const handleUserSpeechRef = useRef<(transcript: string) => void>(() => {});
  const pumpRef = useRef<() => void>(() => {});
  const conversationRef = useRef<HTMLDivElement | null>(null);

  const publishHistory = useCallback((next: Message[]) => {
    historyRef.current = next;
    setMessages(next);
  }, []);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    voiceRepliesRef.current = voiceRepliesOn;
  }, [voiceRepliesOn]);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking;
  }, [isSpeaking]);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((data) => {
        if (data.hasApiKey) {
          setApiKeyStatus({ hasKey: true, provider: data.provider });
        } else {
          setApiKeyStatus({ hasKey: false });
          const problem = Array.isArray(data.problems) ? data.problems[0] : null;
          setError(
            typeof problem === "string"
              ? problem
              : "The assistant is not configured right now. Please try again later."
          );
        }
      })
      .catch(() => {
        setError("Failed to check API configuration");
      });
  }, []);

  const stopSpeaking = useCallback(() => {
    speakerRef.current?.cancel();
    setIsSpeaking(false);
  }, []);

  const speakText = useCallback((text: string) => {
    const speaker = speakerRef.current;
    if (!speaker || !speaker.isSupported()) {
      setError("Spoken replies are not available in this browser. You can still read the answers.");
      return;
    }
    speaker.speak(text, {
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
      onError: (reason) => {
        setIsSpeaking(false);
        const message = describeSpeechError(reason);
        if (!message) return;
        setError(message);
        if (speechErrorDisablesVoice(reason)) {
          setVoiceRepliesOn(false);
        }
      },
    });
  }, []);

  const toggleVoiceReplies = useCallback(() => {
    setVoiceRepliesOn((on) => {
      if (on) {
        speakerRef.current?.cancel();
        setIsSpeaking(false);
      }
      return !on;
    });
  }, []);

  const startListening = useCallback(() => {
    if (!recognitionRef.current) {
      setError("Voice input is not available in this browser. Please type your question below.");
      return;
    }

    if (isSpeakingRef.current) {
      stopSpeaking();
    }

    try {
      recognitionRef.current.start();
      setIsListening(true);
      setError(null);
    } catch {
      setError("Could not start voice input. Please try again, or type your question below.");
    }
  }, [stopSpeaking]);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
    setIsListening(false);
    setCurrentTranscript("");
  }, []);

  const pump = useCallback(async () => {
    if (isProcessingRef.current) return;
    const next = queueRef.current.shift();
    setQueuedCount(queueRef.current.length);
    if (!next) return;

    const epoch = epochRef.current;
    isProcessingRef.current = true;
    setIsProcessing(true);
    setError(null);

    const prior = historyRef.current
      .slice(0, historyRef.current.findIndex((message) => message.id === next.id))
      .slice(-20)
      .map((message) => ({ role: message.role, content: message.content }));

    publishHistory(
      historyRef.current.map((message) =>
        message.id === next.id ? { ...message, pending: false } : message
      )
    );

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: next.text,
          conversationHistory: prior,
        }),
      });
      const data = await response.json();
      if (epoch !== epochRef.current) return;

      if (!response.ok) {
        setError(
          data.isTransient
            ? data.error || "The service is temporarily busy. Please try again."
            : data.error || "Failed to process your request"
        );
        return;
      }

      const action = data.actionTaken as ActionTaken | null | undefined;
      const assistantMessage: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.response,
        sources: data.sources,
        appointment:
          action?.type === "appointment" || action?.type === "proposal"
            ? (action.data as unknown as AppointmentData)
            : undefined,
        offered: action?.type === "proposal",
        timestamp: new Date(),
      };
      const index = historyRef.current.findIndex((message) => message.id === next.id);
      const withReply = [...historyRef.current];
      withReply.splice(index + 1, 0, assistantMessage);
      publishHistory(withReply);

      if (voiceRepliesRef.current && queueRef.current.length === 0) {
        speakText(data.response);
      }
      if (action?.type === "transfer") {
        setIsTransferring(true);
      }
    } catch (requestError) {
      if (epoch !== epochRef.current) return;
      console.error("Error processing speech:", requestError);
      setError("Network error. Please check your connection and try again.");
    } finally {
      if (epoch === epochRef.current) {
        isProcessingRef.current = false;
        setIsProcessing(false);
        void pumpRef.current();
      }
    }
  }, [publishHistory, speakText]);

  useEffect(() => {
    pumpRef.current = () => {
      void pump();
    };
  }, [pump]);

  const handleUserSpeech = useCallback((transcript: string) => {
    const text = transcript.trim();
    if (!text) return;

    if (isSpeakingRef.current) {
      speakerRef.current?.cancel();
      setIsSpeaking(false);
    }

    const turn: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
      pending: true,
      timestamp: new Date(),
    };
    publishHistory([...historyRef.current, turn]);
    queueRef.current.push({ id: turn.id, text });
    setQueuedCount(queueRef.current.length);
    setCurrentTranscript("");
    void pumpRef.current();
  }, [publishHistory]);

  useEffect(() => {
    handleUserSpeechRef.current = handleUserSpeech;
  }, [handleUserSpeech]);

  // Keep the newest message (and its booking card) in view inside the chat panel.
  useEffect(() => {
    const panel = conversationRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [messages, isProcessing, currentTranscript, isTransferring, queuedCount]);

  // One-time speech setup. Nothing in here depends on state, so it never
  // re-runs and never cancels speech that is in progress.
  useEffect(() => {
    const speaker = createSpeaker();
    speakerRef.current = speaker;

    // Browsers only allow speech after a user gesture, so unlock it on the first one.
    const unlock = () => speaker.prime();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });

    const SpeechRecognitionConstructor =
      (window as Window & typeof globalThis & {
        SpeechRecognition?: new () => SpeechRecognition;
        webkitSpeechRecognition?: new () => SpeechRecognition;
      }).SpeechRecognition ||
      (window as Window & typeof globalThis & {
        webkitSpeechRecognition?: new () => SpeechRecognition;
      }).webkitSpeechRecognition;

    let recognition: SpeechRecognition | null = null;
    if (SpeechRecognitionConstructor) {
      recognition = new SpeechRecognitionConstructor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        let interimTranscript = "";
        let finalTranscript = "";

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += transcript + " ";
          } else {
            interimTranscript += transcript;
          }
        }

        if ((finalTranscript || interimTranscript) && isSpeakingRef.current) {
          speakerRef.current?.cancel();
          setIsSpeaking(false);
        }

        if (finalTranscript) {
          handleUserSpeechRef.current(finalTranscript.trim());
        } else {
          setCurrentTranscript(interimTranscript);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
        const message = describeMicError(event.error);
        if (message === null) {
          return;
        }
        setError(message);
        // Update the ref now so onend does not restart a recognizer that just failed.
        isListeningRef.current = false;
        setIsListening(false);
      };

      recognition.onend = () => {
        if (isListeningRef.current) {
          recognition?.start();
        }
      };

      recognitionRef.current = recognition;
    }

    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      recognition?.stop();
      speaker.cancel();
    };
  }, []);

  const submitTyped = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      const text = typedText.trim();
      if (!text) return;
      setTypedText("");
      handleUserSpeechRef.current(text);
    },
    [typedText]
  );

  const askSample = useCallback((question: string) => {
    handleUserSpeechRef.current(question);
  }, []);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  const endConversation = useCallback(() => {
    epochRef.current += 1;
    queueRef.current = [];
    isProcessingRef.current = false;
    publishHistory([]);
    setQueuedCount(0);
    setIsProcessing(false);
    setIsTransferring(false);
    setCurrentTranscript("");
    setTypedText("");
    setError(null);
    stopListening();
    stopSpeaking();
  }, [publishHistory, stopListening, stopSpeaking]);

  const statusText = isListening
    ? "Listening"
    : isSpeaking
      ? "Speaking"
      : isProcessing
        ? "Checking that"
        : queuedCount > 0
          ? "Waiting to send"
          : "Ready";

  return (
    <main className="min-h-screen bg-[#f4f1ea] px-4 py-6 text-stone-900 md:px-8 md:py-10">
      <a
        href="#conversation"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to conversation
      </a>
      <div className="mx-auto max-w-3xl">
        <header className="mb-6">
          <p className="text-sm font-medium text-stone-500">MediCare Clinic</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-950 md:text-4xl">
            MediCare Voice Assistant
          </h1>
          <p className="mt-2 max-w-xl text-base text-stone-600">
            Hi, I&apos;m Mira, MediCare&apos;s AI receptionist. I can help with hours, insurance
            questions, and appointment requests. I&apos;m not a doctor or a nurse.
          </p>
        </header>

        {error && (
          <div
            className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-800"
            role="alert"
          >
            <p className="text-sm">{error}</p>
            <button
              type="button"
              onClick={() => setError(null)}
              className="shrink-0 text-sm font-medium underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {isTransferring && (
          <div className="mb-4 rounded-lg border border-stone-300 bg-white px-4 py-3 text-stone-800">
            <h2 className="font-semibold">Staff help requested</h2>
            <p className="mt-1 text-sm">
              This screen cannot place a live phone transfer. In the clinic, the front desk would
              follow up. You can keep talking here.
            </p>
            <button
              type="button"
              onClick={() => setIsTransferring(false)}
              className="mt-2 text-sm font-medium text-stone-700 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {apiKeyStatus?.hasKey && (
          <p className="mb-4 text-sm text-stone-600" role="status">
            Model configured: {providerLabel(apiKeyStatus.provider)}. This screen has not tested
            that connection. Spoken replies play in this browser.
          </p>
        )}

        <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 px-4 py-3" aria-label="Conversation status">
            <StatusChip active={isListening} label="Listening" />
            <StatusChip active={isSpeaking} label="Speaking" live={isSpeaking} />
            <StatusChip active={isProcessing} label="Checking that" />
            <span className="ml-auto text-sm text-stone-500">{statusText}</span>
          </div>

          <div
            id="conversation"
            ref={conversationRef}
            className="h-96 overflow-y-auto space-y-4 bg-stone-50 p-4 md:p-6"
            role="log"
            aria-label="Conversation"
            aria-live="polite"
            aria-relevant="additions"
          >
            {messages.length === 0 ? (
              <div className="flex h-full items-center justify-center text-center text-stone-500">
                <div>
                  <p className="text-lg text-stone-800">How can I help?</p>
                  <p className="mt-2 text-sm">
                    Type a question, or use the microphone. For a medical emergency, call 911.
                  </p>
                </div>
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[80%] rounded-2xl px-4 py-3 ${
                      message.role === "user"
                        ? "bg-stone-800 text-white"
                        : "bg-white border border-gray-200 text-gray-900"
                    }`}
                  >
                    <p className="mb-1 text-sm opacity-70">
                      {message.role === "user" ? "You" : "Mira"}
                      {message.pending ? " (waiting to send)" : ""}
                    </p>
                    <p className="whitespace-pre-wrap">{message.content}</p>
                    {message.appointment && (
                      <AppointmentCard
                        appointment={message.appointment}
                        offered={message.offered}
                        onRequestChange={(text) => handleUserSpeechRef.current(text)}
                      />
                    )}
                    {message.role === "assistant" && (
                      <button
                        type="button"
                        onClick={() => speakText(message.content)}
                        aria-label="Replay this reply"
                        title={
                          voiceRepliesOn
                            ? "Listen to this reply again"
                            : "Listen to this reply (plays even though voice replies are off)"
                        }
                        className="mt-2 inline-flex items-center gap-1 text-xs text-stone-700 hover:text-stone-950"
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                        Replay
                      </button>
                    )}
                    {message.sources && message.sources.length > 0 && (
                      <div className="mt-2 border-t border-gray-200 pt-2">
                        <p className="mb-1 text-xs text-gray-500">Sources:</p>
                        <div className="flex flex-wrap gap-1">
                          {message.sources.map((source) => (
                            <span
                              key={source}
                              className="rounded bg-gray-100 px-2 py-1 text-xs text-gray-700"
                            >
                              {source}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}

            {currentTranscript && (
              <div className="flex justify-end" aria-live="polite">
                <div
                  className="max-w-[80%] rounded-2xl bg-stone-200 px-4 py-3 text-stone-800"
                  data-testid="live-caption"
                >
                  <p className="mb-1 text-sm">Live caption</p>
                  <p className="whitespace-pre-wrap">{currentTranscript}</p>
                </div>
              </div>
            )}

            {isProcessing && (
              <div className="flex justify-start" role="status">
                <div className="rounded-2xl border border-gray-200 bg-white px-4 py-3">
                  <span className="text-sm text-gray-600">Checking that for you.</span>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-stone-200 bg-white p-4 md:p-6">
            <form onSubmit={submitTyped} className="mb-4 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={typedText}
                onChange={(event) => setTypedText(event.target.value)}
                placeholder="Type your question here"
                aria-label="Type your question"
                maxLength={1000}
                autoComplete="off"
                enterKeyHint="send"
                className="w-full rounded-full border border-stone-300 px-5 py-3 text-stone-900 placeholder-stone-400 focus:outline-none focus:ring-2 focus:ring-stone-500"
              />
              <button
                type="submit"
                disabled={!typedText.trim()}
                className="rounded-full bg-stone-900 px-6 py-3 font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Send
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-center gap-3">
              {micSupported && (
                <button
                  type="button"
                  onClick={toggleListening}
                  aria-label={isListening ? "Stop listening" : "Start listening"}
                  aria-pressed={isListening}
                  disabled={!apiKeyStatus?.hasKey}
                  className={`flex h-16 w-16 items-center justify-center rounded-full text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-50 ${
                    isListening ? "bg-red-700 motion-safe:animate-pulse" : "bg-stone-900"
                  }`}
                >
                  {isListening ? (
                    <MicOff className="h-7 w-7" aria-hidden="true" />
                  ) : (
                    <Mic className="h-7 w-7" aria-hidden="true" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={toggleVoiceReplies}
                aria-pressed={voiceRepliesOn}
                aria-label={voiceRepliesOn ? "Turn spoken replies off" : "Turn spoken replies on"}
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium ${
                  voiceRepliesOn
                    ? "border-stone-300 bg-stone-50 text-stone-800"
                    : "border-stone-300 bg-stone-200 text-stone-600"
                }`}
              >
                {voiceRepliesOn ? (
                  <Volume2 className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-5 w-5" aria-hidden="true" />
                )}
                {voiceRepliesOn ? "Mute" : "Unmute"}
              </button>

              {isSpeaking && (
                <button
                  type="button"
                  onClick={stopSpeaking}
                  aria-label="Stop speaking"
                  className="inline-flex items-center gap-2 rounded-full bg-orange-700 px-4 py-2 text-sm font-medium text-white"
                >
                  <VolumeX className="h-5 w-5" aria-hidden="true" />
                  Stop speaking
                </button>
              )}

              <button
                type="button"
                onClick={endConversation}
                aria-label="End conversation"
                className="rounded-full border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700"
              >
                End conversation
              </button>
            </div>

            <p className="mt-4 text-center text-sm text-stone-600" role="status">
              {isListening
                ? "Listening. Click the microphone to stop."
                : isSpeaking
                  ? "Speaking. You can interrupt with Stop speaking, or by talking."
                  : micSupported
                    ? "Type a question, or click the microphone to speak."
                    : "Voice input is not supported in this browser. Type your question above."}
            </p>
          </div>
        </section>

        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <section className="rounded-xl border border-stone-200 bg-white p-4">
            <h2 className="mb-2 font-semibold text-stone-900">Try asking</h2>
            <ul className="space-y-2 text-sm">
              {SAMPLE_QUESTIONS.map((question) => (
                <li key={question}>
                  <button
                    type="button"
                    onClick={() => askSample(question)}
                    className="text-left text-stone-800 underline-offset-2 hover:underline"
                  >
                    {question}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-xl border border-stone-200 bg-white p-4">
            <h2 className="mb-2 font-semibold text-stone-900">During the call</h2>
            <ul className="space-y-1 text-sm text-stone-600">
              <li>Speak or type. A message sent while I&apos;m checking is kept and sent next.</li>
              <li>Mute turns spoken replies off. The transcript stays on screen.</li>
              <li>Stop speaking cuts off the current reply.</li>
            </ul>
          </section>
          <section className="rounded-xl border border-stone-200 bg-white p-4">
            <h2 className="mb-2 font-semibold text-stone-900">Please note</h2>
            <ul className="space-y-1 text-sm text-stone-600">
              <li>I only use the clinic&apos;s published information.</li>
              <li>For a medical emergency, call 911. Don&apos;t wait for this chat.</li>
              <li>I can request the front desk. I cannot place the phone call myself.</li>
            </ul>
          </section>
        </div>
      </div>
    </main>
  );
}

function StatusChip({
  active,
  label,
  live = false,
}: {
  active: boolean;
  label: string;
  live?: boolean;
}) {
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-medium ${
        active ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-500"
      }`}
    >
      {live && active && (
        <span
          className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-orange-300 motion-safe:animate-pulse"
          aria-hidden="true"
        />
      )}
      {label}
      <span className="sr-only">{active ? ", on" : ", off"}</span>
    </span>
  );
}
