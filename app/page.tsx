"use client";

import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";
import { Mic, MicOff, Phone, Volume2, VolumeX } from "lucide-react";
import { createSpeaker, describeMicError, type Speaker } from "@/lib/speech";

interface Message {
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  /** Set on the assistant message that confirmed a booking; shown inline under it. */
  appointment?: AppointmentData;
  timestamp: Date;
}

interface AppointmentData {
  patientName: string;
  date: string;
  time: string;
  reason: string;
  bookingId: string;
}

interface ActionTaken {
  type: "appointment" | "transfer";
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
  const [isTransferring, setIsTransferring] = useState(false);
  const [apiKeyStatus, setApiKeyStatus] = useState<{
    hasKey: boolean;
    provider?: string;
  } | null>(null);

  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const isListeningRef = useRef(isListening);
  const isProcessingRef = useRef(false);
  const messagesRef = useRef<Message[]>([]);
  const voiceRepliesRef = useRef(true);
  const isSpeakingRef = useRef(false);
  // Handlers live in refs so the one-time speech setup below never has to re-run.
  const handleUserSpeechRef = useRef<(transcript: string) => void>(() => {});
  const conversationRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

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
          setError("The assistant is not configured right now. Please try again later.");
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
        if (reason === "not-allowed") {
          setError("Your browser blocked spoken replies. Click the Replay button on a reply to hear it.");
        } else {
          console.error("Speech synthesis error:", reason);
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
    } catch (error) {
      console.error("Error starting recognition:", error);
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

  const handleUserSpeech = useCallback(
    async (transcript: string) => {
      if (!transcript.trim() || isProcessingRef.current) return;

      isProcessingRef.current = true;
      setIsProcessing(true);
      setCurrentTranscript("");
      setError(null); // Clear previous errors

      const userMessage: Message = {
        role: "user",
        content: transcript,
        timestamp: new Date(),
      };
      const history = messagesRef.current;
      setMessages((prev) => [...prev, userMessage]);

      try {
        // Send conversation history (last 10 turns = 20 messages)
        const conversationHistory = history.slice(-20).map((msg) => ({
          role: msg.role,
          content: msg.content,
        }));

        const response = await fetch("/api/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: transcript,
            conversationHistory,
          }),
        });

        const data = await response.json();

        if (!response.ok) {
          // Handle transient vs permanent errors differently
          if (data.isTransient) {
            setError(data.error || "The service is temporarily busy. Please try again.");
          } else {
            setError(data.error || "Failed to process your request");
          }
          return;
        }

        const action = data.actionTaken as ActionTaken | null | undefined;
        const assistantMessage: Message = {
          role: "assistant",
          content: data.response,
          sources: data.sources,
          appointment:
            action?.type === "appointment"
              ? (action.data as unknown as AppointmentData)
              : undefined,
          timestamp: new Date(),
        };
        setMessages((prev) => [...prev, assistantMessage]);

        if (voiceRepliesRef.current) {
          speakText(data.response);
        }

        if (action?.type === "transfer") {
          setIsTransferring(true);
        }
      } catch (error) {
        console.error("Error processing speech:", error);
        setError("Network error. Please check your connection and try again.");
      } finally {
        isProcessingRef.current = false;
        setIsProcessing(false);
      }
    },
    [speakText]
  );

  useEffect(() => {
    handleUserSpeechRef.current = handleUserSpeech;
  }, [handleUserSpeech]);

  // Keep the newest message (and its booking card) in view inside the chat panel.
  useEffect(() => {
    const panel = conversationRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [messages, isProcessing, currentTranscript, isTransferring]);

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
        console.error("Speech recognition error:", event.error);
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
      if (!text || isProcessingRef.current) return;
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

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4 md:p-8">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-3 mb-4">
            <Phone className="w-10 h-10 text-indigo-600" />
            <h1 className="text-4xl font-bold text-gray-900">
              MediCare Voice Assistant
            </h1>
          </div>
          <p className="text-gray-600 text-lg">
            Healthcare receptionist you can talk to or type to.
          </p>
        </div>

        {/* Error Display */}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-6">
            <p className="font-semibold">Service Notice</p>
            <p className="text-sm mt-1">{error}</p>
          </div>
        )}

        {/* Transfer State */}
        {isTransferring && (
          <div className="bg-blue-50 border border-blue-200 text-blue-800 px-6 py-4 rounded-lg mb-6">
            <h3 className="font-semibold mb-1">🔄 Transferring to Front Desk</h3>
            <p className="text-sm">Please hold while we connect you to a staff member...</p>
          </div>
        )}

        {/* API Key Status */}
        {apiKeyStatus?.hasKey && apiKeyStatus.provider && (
          <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-lg mb-6">
            <p className="text-sm">
              ✓ Connected to {apiKeyStatus.provider === "openai" ? "OpenAI" : "Google Gemini"}
            </p>
          </div>
        )}

        {/* Main Interface */}
        <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
          {/* Conversation Display */}
          <div ref={conversationRef} className="h-96 overflow-y-auto p-6 space-y-4 bg-gray-50">
            {messages.length === 0 ? (
              <div className="flex items-center justify-center h-full text-gray-400">
                <div className="text-center">
                  <Mic className="w-16 h-16 mx-auto mb-4 opacity-50" />
                  <p className="text-lg">Start a conversation</p>
                  <p className="text-sm mt-2">
                    Try asking: &ldquo;What are your clinic hours?&rdquo;
                  </p>
                </div>
              </div>
            ) : (
              messages.map((message, index) => (
                <div
                  key={index}
                  className={`flex ${
                    message.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  <div
                    className={`max-w-[80%] rounded-2xl px-4 py-3 ${
                      message.role === "user"
                        ? "bg-indigo-600 text-white"
                        : "bg-white border border-gray-200 text-gray-900"
                    }`}
                  >
                    <p className="text-sm mb-1 opacity-70">
                      {message.role === "user" ? "You" : "MediCare Assistant"}
                    </p>
                    <p className="whitespace-pre-wrap">{message.content}</p>
                    {message.appointment && (
                      <div
                        className="mt-3 bg-green-50 border border-green-200 text-green-900 px-4 py-3 rounded-lg"
                        data-testid="appointment-card"
                      >
                        <h3 className="font-semibold mb-2">✅ Appointment Confirmed</h3>
                        <div className="space-y-1 text-sm">
                          <p>
                            <strong>Patient:</strong> {message.appointment.patientName}
                          </p>
                          <p>
                            <strong>Date:</strong>{" "}
                            {new Date(
                              message.appointment.date + "T" + message.appointment.time
                            ).toLocaleDateString("en-US", {
                              weekday: "long",
                              year: "numeric",
                              month: "long",
                              day: "numeric",
                            })}
                          </p>
                          <p>
                            <strong>Time:</strong>{" "}
                            {new Date(
                              message.appointment.date + "T" + message.appointment.time
                            ).toLocaleTimeString("en-US", {
                              hour: "numeric",
                              minute: "2-digit",
                              hour12: true,
                            })}
                          </p>
                          <p>
                            <strong>Reason:</strong> {message.appointment.reason}
                          </p>
                          <p className="pt-2 border-t border-green-300">
                            <strong>Confirmation Number:</strong>{" "}
                            <span className="font-mono text-base">
                              {message.appointment.bookingId}
                            </span>
                          </p>
                        </div>
                      </div>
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
                        className="mt-2 inline-flex items-center gap-1 text-xs text-indigo-700 hover:text-indigo-900"
                      >
                        <Volume2 className="w-4 h-4" />
                        Replay
                      </button>
                    )}
                    {message.sources && message.sources.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-gray-200">
                        <p className="text-xs text-gray-500 mb-1">Sources:</p>
                        <div className="flex flex-wrap gap-1">
                          {message.sources.map((source, idx) => (
                            <span
                              key={idx}
                              className="text-xs bg-gray-100 text-gray-700 px-2 py-1 rounded"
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

            {/* Current transcript (interim) */}
            {currentTranscript && (
              <div className="flex justify-end">
                <div className="max-w-[80%] rounded-2xl px-4 py-3 bg-indigo-200 text-indigo-900 opacity-70">
                  <p className="text-sm mb-1">You (speaking...)</p>
                  <p className="whitespace-pre-wrap">{currentTranscript}</p>
                </div>
              </div>
            )}

            {/* Processing indicator */}
            {isProcessing && (
              <div className="flex justify-start">
                <div className="bg-white border border-gray-200 rounded-2xl px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="flex gap-1">
                      <div className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce"></div>
                      <div
                        className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce"
                        style={{ animationDelay: "0.1s" }}
                      ></div>
                      <div
                        className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce"
                        style={{ animationDelay: "0.2s" }}
                      ></div>
                    </div>
                    <span className="text-sm text-gray-600">Thinking...</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="bg-white border-t border-gray-200 p-6">
            <form onSubmit={submitTyped} className="flex gap-2 mb-6">
              <input
                type="text"
                value={typedText}
                onChange={(event) => setTypedText(event.target.value)}
                placeholder="Type your question here"
                aria-label="Type your question"
                maxLength={1000}
                autoComplete="off"
                disabled={isProcessing}
                className="flex-1 rounded-full border border-gray-300 px-5 py-3 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-100"
              />
              <button
                type="submit"
                disabled={isProcessing || !typedText.trim()}
                className="rounded-full bg-indigo-600 px-6 py-3 font-medium text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Send
              </button>
            </form>
            <div className="flex items-center justify-center gap-4">
              {/* Mic Button */}
              {micSupported && (
              <button
                onClick={toggleListening}
                aria-label={isListening ? "Stop listening" : "Start listening"}
                disabled={isProcessing || !apiKeyStatus?.hasKey}
                className={`w-20 h-20 rounded-full flex items-center justify-center transition-all transform hover:scale-110 disabled:opacity-50 disabled:cursor-not-allowed ${
                  isListening
                    ? "bg-red-500 hover:bg-red-600 shadow-lg shadow-red-500/50 animate-pulse"
                    : "bg-indigo-600 hover:bg-indigo-700 shadow-lg shadow-indigo-500/50"
                }`}
              >
                {isListening ? (
                  <MicOff className="w-10 h-10 text-white" />
                ) : (
                  <Mic className="w-10 h-10 text-white" />
                )}
              </button>
              )}

              {/* Spoken replies on/off */}
              <button
                type="button"
                onClick={toggleVoiceReplies}
                aria-pressed={voiceRepliesOn}
                aria-label={voiceRepliesOn ? "Turn spoken replies off" : "Turn spoken replies on"}
                className={`flex items-center gap-2 px-4 py-2 rounded-full border text-sm font-medium transition-colors ${
                  voiceRepliesOn
                    ? "bg-indigo-50 border-indigo-300 text-indigo-700 hover:bg-indigo-100"
                    : "bg-gray-100 border-gray-300 text-gray-600 hover:bg-gray-200"
                }`}
              >
                {voiceRepliesOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
                Voice replies: {voiceRepliesOn ? "On" : "Off"}
              </button>

              {/* Stop Speaking Button */}
              {isSpeaking && (
                <button
                  onClick={stopSpeaking}
                  aria-label="Stop speaking"
                  className="w-16 h-16 rounded-full bg-orange-500 hover:bg-orange-600 flex items-center justify-center transition-all shadow-lg"
                >
                  <VolumeX className="w-8 h-8 text-white" />
                </button>
              )}
            </div>

            <div className="text-center mt-4">
              <p className="text-sm text-gray-600">
                {isListening ? (
                  <span className="text-red-600 font-semibold">
                    Listening... Click to stop
                  </span>
                ) : isSpeaking ? (
                  <span className="text-orange-600 font-semibold">
                    Speaking... You can interrupt anytime
                  </span>
                ) : micSupported ? (
                  "Type a question above, or click the microphone to speak"
                ) : (
                  "Voice input is not supported in this browser. Type your question above."
                )}
              </p>
            </div>
          </div>
        </div>

        {/* Info Cards */}
        <div className="grid md:grid-cols-3 gap-4 mt-8">
          <div className="bg-white rounded-lg shadow p-4">
            <h3 className="font-semibold text-gray-900 mb-2">
              Sample Questions
            </h3>
            <ul className="text-sm text-gray-600 space-y-1">
              {[
                "What are your clinic hours?",
                "Do you accept insurance?",
                "I need to book an appointment",
              ].map((question) => (
                <li key={question}>
                  <button
                    type="button"
                    onClick={() => askSample(question)}
                    disabled={isProcessing}
                    className="text-left text-indigo-700 hover:underline disabled:opacity-50"
                  >
                    {question}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-white rounded-lg shadow p-4">
            <h3 className="font-semibold text-gray-900 mb-2">
              Features
            </h3>
            <ul className="text-sm text-gray-600 space-y-1">
              <li>Speak or type your questions</li>
              <li>RAG-powered responses</li>
              <li>Interrupt anytime (barge-in)</li>
            </ul>
          </div>
          <div className="bg-white rounded-lg shadow p-4">
            <h3 className="font-semibold text-gray-900 mb-2">
              Capabilities
            </h3>
            <ul className="text-sm text-gray-600 space-y-1">
              <li>Answer clinic FAQs</li>
              <li>Book appointments</li>
              <li>Transfer to human staff</li>
            </ul>
          </div>
        </div>
      </div>
    </main>
  );
}
