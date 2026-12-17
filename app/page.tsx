"use client";

import { FormEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic, MicOff, PhoneOff, Square } from "lucide-react";
import { describeMicError, describeSpeechError, speechErrorDisablesVoice, createSpeaker, type Speaker } from "@/lib/speech";
import { createRecognitionBinding, type RecognitionLike } from "@/lib/voice/recognition";
import { createTurnQueue } from "@/lib/voice/turn-queue";
import { interruptPlayback, mayPlay, type Playback } from "@/lib/voice/playback";
import { commentaryEvent, handleLiveEvent } from "@/lib/voice/live-events";
import { AccountBar } from "@/app/components/account-bar";
import { visitLabel } from "@/lib/clinic/catalog";
import { normalizeBookingTime } from "@/lib/booking/clock";
import { spokenOpening } from "@/lib/voice/say";
import { createStudioPlayer, type StudioPlayer } from "@/lib/voice/studio-player";

interface Card {
  kind: string;
  id: string;
  summary: string;
  date?: string;
  time?: string;
  doctor?: string;
  patientName?: string;
  visitType?: string;
  status: string;
}

interface Line {
  role: "user" | "assistant";
  content: string;
  sources?: { sourceId: string; excerpt: string }[];
  card?: Card | null;
}

interface Visit {
  appointmentId: string;
  date: string;
  time: string;
  patientName: string;
  visitType?: string;
  doctorName?: string;
}

interface Health {
  chat?: { provider?: string; model?: string; label?: string; status?: string; message?: string };
  voice?: { provider?: string; label?: string; naturalVoice?: boolean; studioVoice?: boolean; message?: string };
  booking?: { status?: string };
  costEstimate?: string;
  demo?: boolean;
}

function subscribe() {
  return () => {};
}

function setupCopy(health: Health | null) {
  const chat =
    health?.chat?.status === "not_configured"
      ? "Chat is off until a clinic key is saved."
      : health?.chat?.provider
        ? `Replies are written by ${health.chat.provider}${health.chat.model ? ` (${health.chat.model})` : ""}.`
        : health?.chat?.message || health?.chat?.label || "Checking chat.";
  const voice = health?.voice?.naturalVoice
    ? "Natural voice is saved. A live call has not been proven from this page."
    : health?.voice?.studioVoice
      ? "Spoken replies use a natural studio voice, with browser speech as the backup."
      : health?.voice?.provider === "browser" || !health?.voice?.provider
      ? "Spoken replies use this browser, in English."
      : health.voice.message || health.voice.label || "Checking voice.";
  const booking =
    health?.booking?.status === "not_configured"
      ? "Visits cannot be saved until scheduling storage is on."
      : "Scheduling storage is on, so a visit can be saved.";
  return { chat, voice, booking };
}

function browserSpeech(): boolean {
  const w = window as Window & { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export default function Home() {
  const micSupported = useSyncExternalStore(subscribe, browserSpeech, () => false);
  const [lines, setLines] = useState<Line[]>([]);
  const [draftText, setDraftText] = useState("");
  const [caption, setCaption] = useState("");
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [task, setTask] = useState<string | null>(null);
  const [connection, setConnection] = useState("Not started");
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const detailsRef = useRef({ name: "", date: "", time: "" });
  const sentTimeRef = useRef("");
  const speakerRef = useRef<Speaker | null>(null);
  const studioRef = useRef<StudioPlayer | null>(null);
  const studioFailedRef = useRef(false);
  const healthRef = useRef<Health | null>(null);
  const playbackRef = useRef<Playback>({ generation: 0, cancel: () => undefined });
  const queueRef = useRef(createTurnQueue());
  const bindingRef = useRef(createRecognitionBinding(() => createBrowserRecognition()));
  const listeningRef = useRef(false);
  const handlersRef = useRef<(text: string) => void>(() => {});
  const panelRef = useRef<HTMLDivElement | null>(null);
  const liveRef = useRef<{ close: () => void } | null>(null);
  const voiceRepliesRef = useRef(true);

  const loadVisits = useCallback(() => {
    fetch("/api/bookings?mine=1")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { bookings?: Visit[] } | null) => setVisits(data?.bookings ?? []))
      .catch(() => setVisits([]));
  }, []);

  useEffect(() => {
    loadVisits();
  }, [loadVisits]);

  useEffect(() => {
    fetch("/api/health")
      .then((response) => response.json())
      .then((data: Health) => {
        setHealth(data);
        healthRef.current = data;
        setConnection(data.voice?.naturalVoice ? "Natural voice available" : "Browser speech fallback");
      })
      .catch(() => setError("The assistant status could not be loaded."));
  }, []);

  useEffect(() => {
    const speaker = createSpeaker();
    speakerRef.current = speaker;
    const studio = createStudioPlayer();
    studioRef.current = studio;
    playbackRef.current.cancel = () => {
      speaker.cancel();
      studio.cancel();
      setSpeaking(false);
    };
    const unlock = () => speaker.prime();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      bindingRef.current.stop();
      speaker.cancel();
      studio.cancel();
      liveRef.current?.close();
    };
  }, []);

  useEffect(() => {
    detailsRef.current = { name, date, time };
  }, [name, date, time]);

  useEffect(() => {
    panelRef.current?.scrollTo({ top: panelRef.current.scrollHeight });
  }, [lines, caption, task]);

  useEffect(() => {
    const clock = normalizeBookingTime(time);
    const key = clock.time ?? (clock.ambiguous ? `ask:${clock.ambiguous}` : "");
    if (!key) {
      if (!time.trim()) sentTimeRef.current = "";
      return;
    }
    if (key === sentTimeRef.current) return;
    const handle = window.setTimeout(() => {
      if (sentTimeRef.current === key) return;
      sentTimeRef.current = key;
      handlersRef.current(time.trim());
    }, 600);
    return () => window.clearTimeout(handle);
  }, [time]);

  const speak = useCallback((text: string) => {
    if (!voiceRepliesRef.current) return;
    const generation = playbackRef.current.generation;
    const speaker = speakerRef.current;
    const studio = studioRef.current;
    const browserSpeak = () => {
      if (!mayPlay(playbackRef.current, generation)) return;
      if (!speaker?.isSupported()) {
        setError("Spoken replies are not available in this browser. You can still read the answers.");
        return;
      }
      speaker.speak(text, {
        onStart: () => {
          if (mayPlay(playbackRef.current, generation)) setSpeaking(true);
        },
        onEnd: () => {
          if (mayPlay(playbackRef.current, generation)) setSpeaking(false);
        },
        onError: (reason) => {
          setSpeaking(false);
          const message = describeSpeechError(reason);
          if (!message) return;
          setError(message);
          if (speechErrorDisablesVoice(reason)) voiceRepliesRef.current = false;
        },
      });
    };

    if (healthRef.current?.voice?.studioVoice && studio && !studioFailedRef.current) {
      void studio
        .play(text, {
          onStart: () => {
            if (mayPlay(playbackRef.current, generation)) setSpeaking(true);
          },
          onEnd: () => {
            if (mayPlay(playbackRef.current, generation)) setSpeaking(false);
          },
        })
        .then((played) => {
          if (played) return;
          // One failure turns the studio voice off for this visit, so replies stay quick.
          studioFailedRef.current = true;
          browserSpeak();
        });
      return;
    }
    browserSpeak();
  }, []);

  const sendText = useCallback(
    async (text: string) => {
      const started = performance.now();
      setTask("One moment");
      setLines((current) => [...current, { role: "user", content: text }]);
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            channel: health?.voice?.naturalVoice ? "live" : "text",
            details: detailsRef.current,
          }),
        });
        const data = await response.json();
        if (!response.ok) {
          setError(data.error || "Please try again.");
          return;
        }
        const line: Line = { role: "assistant", content: data.response, sources: data.sources, card: data.card };
        setLines((current) => [...current, line]);
        if (data.card) setCard(data.card);
        if (data.draft) {
          if (data.draft.time) sentTimeRef.current = data.draft.time;
          setName(data.draft.patientName || "");
          setDate(data.draft.date || "");
          setTime((current) => {
            const server = data.draft.time || "";
            if (!current.trim() || current.trim() === server) return server;
            const local = normalizeBookingTime(current);
            return local.time === server ? server : current;
          });
        }
        speak(data.response);
        if (data.card?.status === "booked") loadVisits();
        const latency = Math.round(performance.now() - started);
        void fetch("/api/metrics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "tool_latency_ms", value: latency }),
        });
      } catch {
        setError("Network error. You can type your question and try again.");
      } finally {
        setTask(null);
      }
    },
    [health, speak, loadVisits]
  );

  useEffect(() => {
    handlersRef.current = (text: string) => {
      interruptPlayback(playbackRef.current);
      setSpeaking(false);
      const queue = queueRef.current;
      queue.push(text);
      void queue.drain(sendText);
    };
  }, [sendText]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const text = draftText.trim();
    if (!text) return;
    setDraftText("");
    handlersRef.current(text);
  };

  const startBrowser = () => {
    const recognition = bindingRef.current.start({
      onresult: (event) => {
        const result = event as { resultIndex: number; results: SpeechRecognitionResultList };
        let finalText = "";
        let interim = "";
        for (let index = result.resultIndex; index < result.results.length; index += 1) {
          const piece = result.results[index][0].transcript;
          if (result.results[index].isFinal) finalText += piece;
          else interim += piece;
        }
        if (finalText.trim()) handlersRef.current(finalText.trim());
        else setCaption(interim);
      },
      onerror: (event) => {
        const code = (event as { error?: string }).error || "error";
        const message = describeMicError(code);
        if (message) setError(message);
        if (code === "not-allowed" || code === "audio-capture") {
          listeningRef.current = false;
          setListening(false);
          setConnection("Microphone unavailable. Type instead.");
        }
      },
      onend: () => {
        if (listeningRef.current) {
          try {
            recognition?.start();
          } catch {
            setListening(false);
          }
        }
      },
    });
    try {
      recognition?.start();
      listeningRef.current = true;
      setListening(true);
      setConnection("Browser speech fallback");
      setError(null);
    } catch {
      setError("Voice input did not start. You can type instead.");
    }
  };

  const startCall = async () => {
    setError(null);
    if (health?.voice?.naturalVoice && typeof navigator.mediaDevices?.getUserMedia === "function") {
      setConnection("Connecting natural voice");
      try {
        await connectLive({
          onEvent: (event) => {
            const handled = handleLiveEvent(event);
            if (handled.type === "transcript" && handled.final) handlersRef.current(handled.text);
            if (handled.type === "transcript" && !handled.final) setCaption(handled.text);
            if (handled.type === "delegate") {
              void fetch("/api/voice/delegate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ delegationId: handled.delegationId }),
              })
                .then((response) => response.json())
                .then((data) => {
                  if (data.event) {
                    const channel = (liveRef.current as { send?: (event: unknown) => void } | null)?.send;
                    channel?.(commentaryEvent(handled.delegationId, data.commentary, data.event.event_id));
                  }
                  if (data.card) setCard(data.card);
                });
            }
          },
          hold: (session) => {
            liveRef.current = session;
          },
        });
        setConnection("Natural voice connected");
        setListening(true);
        return;
      } catch {
        setConnection("Natural voice unavailable. Browser speech fallback.");
      }
    }
    if (micSupported) startBrowser();
    else setConnection("Microphone unavailable. Type instead.");
  };

  const endCall = () => {
    listeningRef.current = false;
    bindingRef.current.stop();
    bindingRef.current = createRecognitionBinding(() => createBrowserRecognition());
    liveRef.current?.close();
    liveRef.current = null;
    interruptPlayback(playbackRef.current);
    setListening(false);
    setSpeaking(false);
    setCaption("");
    setConnection("Call ended");
  };

  const saveDraft = (event: FormEvent) => {
    event.preventDefault();
    const text = time.trim() || (name.trim() ? `my name is ${name.trim()}` : date.trim());
    if (!text) return;
    handlersRef.current(text);
  };

  const showDraft = Boolean(card || name || date || time);
  const setup = setupCopy(health);

  return (
    <main className="min-h-screen bg-[#f3efe6] text-stone-900">
      <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col px-4 py-6 md:py-10">
        <AccountBar />
        <p className="text-sm text-stone-500">
          Fictional clinic demo. Not for real patients. This product is not HIPAA compliant.
        </p>
        <header className="mt-4">
          <p className="text-sm font-medium tracking-wide text-teal-900">MediCare Clinic</p>
          <h1 className="mt-1 text-4xl font-semibold tracking-tight text-stone-950">Reception</h1>
          <p className="mt-2 max-w-xl text-base text-stone-600">
            Mira is the clinic&apos;s AI receptionist. She can take questions about hours, insurance,
            and appointments. She is not a doctor or a nurse.
          </p>
        </header>

        <p className="mt-4 flex flex-wrap gap-2 text-sm" aria-live="polite">
          <span className="rounded-full bg-white px-3 py-1 text-stone-700 ring-1 ring-stone-200">{connection}</span>
          {task && <span className="rounded-full bg-white px-3 py-1 text-stone-700 ring-1 ring-stone-200">{task}</span>}
          {listening && <span className="rounded-full bg-teal-800 px-3 py-1 text-white">Listening</span>}
          {speaking && <span className="rounded-full bg-teal-800 px-3 py-1 text-white">Speaking</span>}
        </p>

        <details className="mt-3 text-sm text-stone-600">
          <summary className="cursor-pointer">What this clinic can do</summary>
          <div className="mt-2 space-y-1">
            <p>{setup.chat}</p>
            <p>{setup.voice}</p>
            <p>{setup.booking}</p>
            {health?.costEstimate && <p>{health.costEstimate}</p>}
          </div>
        </details>

        <section className="mt-4 flex h-[32rem] flex-col overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-sm">
          <div ref={panelRef} className="flex-1 space-y-4 overflow-y-auto bg-[#faf8f4] p-4 md:p-6" aria-live="polite">
            {lines.map((line, index) => (
              <article key={`${line.role}-${index}`} className={line.role === "user" ? "ml-10 text-right" : "mr-10 text-left"}>
                <p className="mb-1 text-xs font-medium text-stone-500">{line.role === "user" ? "You" : "Mira"}</p>
                <p className={`inline-block rounded-2xl px-4 py-3 text-left whitespace-pre-wrap ${
                  line.role === "user" ? "bg-stone-800 text-white" : "bg-white text-stone-900 ring-1 ring-stone-200"
                }`}>{line.content}</p>
              </article>
            ))}
            {caption && <p className="text-sm text-stone-500">Hearing: {caption}</p>}
          </div>

          <form onSubmit={onSubmit} className="flex gap-2 border-t border-stone-200 p-3">
            <label className="sr-only" htmlFor="typed">Type your message</label>
            <input
              id="typed"
              className="min-h-12 flex-1 rounded-full border border-stone-300 bg-white px-4 py-3"
              value={draftText}
              onChange={(event) => setDraftText(event.target.value)}
              placeholder="Type a question, or use the microphone"
              maxLength={1000}
              autoComplete="off"
            />
            <button className="rounded-full bg-teal-800 px-5 py-3 font-medium text-white disabled:opacity-40" type="submit" disabled={!draftText.trim()}>
              Send
            </button>
          </form>
        </section>

        {error && <p className="mt-3 text-sm text-red-800" role="alert">{error}</p>}

        {card && (
          <section
            className={`mt-4 rounded-2xl border p-4 ${
              card.status === "booked"
                ? "border-teal-200 bg-teal-50 text-teal-950"
                : "border-amber-200 bg-amber-50 text-amber-950"
            }`}
            aria-live="polite"
          >
            <h2 className="font-semibold">
              {card.status === "booked" ? "Booked" : card.kind === "handoff" ? "Callback request" : "Offer, not booked yet"}
            </h2>
            {card.date && card.time ? (
              <p className="mt-1">{spokenOpening(card.date, card.time, card.doctor)}</p>
            ) : (
              <p className="mt-1">{card.summary}</p>
            )}
            {card.patientName && <p className="mt-2">{card.patientName}{visitLabel(card.visitType) ? ` · ${visitLabel(card.visitType)}` : ""}</p>}
            {card.status === "booked" && (
              <a className="mt-3 inline-block font-medium underline" href={`/api/appointments/${card.id}/calendar`}>
                Download calendar invitation
              </a>
            )}
          </section>
        )}

        {visits.length > 0 && (
          <section className="mt-4 rounded-2xl border border-stone-200 bg-white p-4" aria-live="polite">
            <h2 className="font-semibold">Your visits</h2>
            <p className="mt-1 text-sm text-stone-600">Change asks for a new day. Cancel asks you to confirm before anything is removed.</p>
            <ul className="mt-2 space-y-3">
              {visits.map((visit) => (
                <li key={visit.appointmentId}>
                  <p>{spokenOpening(visit.date, visit.time, visit.doctorName)}</p>
                  <p className="text-sm text-stone-600">
                    {visit.patientName}
                    {visitLabel(visit.visitType) ? ` · ${visitLabel(visit.visitType)}` : ""}
                  </p>
                  <div className="mt-1 flex gap-2">
                    <button type="button" className="rounded-full border border-stone-300 px-3 py-1 text-sm" onClick={() => handlersRef.current(`change my appointment ${visit.appointmentId}`)}>
                      Change
                    </button>
                    <button type="button" className="rounded-full border border-stone-300 px-3 py-1 text-sm" onClick={() => handlersRef.current(`cancel my appointment ${visit.appointmentId}`)}>
                      Cancel
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {showDraft && (
          <form onSubmit={saveDraft} className="mt-4 grid gap-2 rounded-2xl border border-stone-200 bg-white p-4 sm:grid-cols-4">
            <label className="text-sm">Name
              <input className="mt-1 w-full rounded-lg border border-stone-300 px-2 py-2" value={name} onChange={(event) => setName(event.target.value)} aria-label="Patient name" />
            </label>
            <label className="text-sm">Date
              <input className="mt-1 w-full rounded-lg border border-stone-300 px-2 py-2" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Appointment date" />
            </label>
            <label className="text-sm">Time
              <input className="mt-1 w-full rounded-lg border border-stone-300 px-2 py-2" value={time} onChange={(event) => setTime(event.target.value)} aria-label="Appointment time" placeholder="11:00" />
            </label>
            <button className="self-end rounded-full bg-stone-900 px-3 py-2 text-sm text-white" type="submit">Update details</button>
          </form>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="min-h-11 rounded-full bg-teal-800 px-4 text-white" onClick={startCall} aria-label="Start conversation">
            <Mic className="mr-2 inline h-4 w-4" aria-hidden /> Start
          </button>
          <button type="button" className="min-h-11 rounded-full border border-stone-300 bg-white px-4" onClick={() => {
            setMuted((value) => {
              const next = !value;
              const tracks = (liveRef.current as { tracks?: MediaStreamTrack[] } | null)?.tracks;
              tracks?.forEach((track) => { track.enabled = !next; });
              if (next) {
                listeningRef.current = false;
                bindingRef.current.stop();
                setListening(false);
              }
              return next;
            });
          }} aria-pressed={muted} aria-label={muted ? "Unmute microphone" : "Mute microphone"}>
            {muted ? <MicOff className="inline h-4 w-4" aria-hidden /> : <Mic className="inline h-4 w-4" aria-hidden />} Mute
          </button>
          <button type="button" className="min-h-11 rounded-full border border-stone-300 bg-white px-4" onClick={() => {
            const last = [...lines].reverse().find((line) => line.role === "assistant");
            if (!last) return;
            voiceRepliesRef.current = true;
            speak(last.content);
          }} aria-label="Replay last reply">
            Replay
          </button>
          <button type="button" className="min-h-11 rounded-full border border-stone-300 bg-white px-4" onClick={() => interruptPlayback(playbackRef.current)} aria-label="Stop speaking">
            <Square className="inline h-4 w-4" aria-hidden /> Stop speaking
          </button>
          <button type="button" className="min-h-11 rounded-full border border-stone-300 bg-white px-4" onClick={endCall} aria-label="End call">
            <PhoneOff className="inline h-4 w-4" aria-hidden /> End
          </button>
        </div>
      </div>
    </main>
  );
}

function createBrowserRecognition(): RecognitionLike {
  const w = window as Window & {
    SpeechRecognition?: new () => RecognitionLike & { continuous: boolean; interimResults: boolean; lang: string };
    webkitSpeechRecognition?: new () => RecognitionLike & { continuous: boolean; interimResults: boolean; lang: string };
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    return { start() {}, stop() {}, onresult: null, onerror: null, onend: null };
  }
  const recognition = new Ctor();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "en-US";
  return recognition;
}

async function connectLive(options: {
  onEvent: (event: unknown) => void;
  hold: (session: { close: () => void; send: (event: unknown) => void; tracks: MediaStreamTrack[] }) => void;
}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const pc = new RTCPeerConnection();
  const channel = pc.createDataChannel("oai-events");
  stream.getTracks().forEach((track) => pc.addTrack(track, stream));
  const audio = new Audio();
  audio.autoplay = true;
  pc.ontrack = (event) => {
    audio.srcObject = event.streams[0];
    void audio.play().catch(() => undefined);
  };
  channel.onmessage = (event) => {
    try {
      options.onEvent(JSON.parse(event.data));
    } catch {
      options.onEvent(null);
    }
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await new Promise<void>((resolve) => {
    if (pc.iceGatheringState === "complete") resolve();
    else pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") resolve();
    });
  });
  const response = await fetch("/api/voice/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sdp: pc.localDescription?.sdp }),
  });
  const data = await response.json();
  if (!response.ok || typeof data.sdp !== "string") {
    stream.getTracks().forEach((track) => track.stop());
    pc.close();
    throw new Error(data.error || "Live session failed");
  }
  await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
  options.hold({
    tracks: stream.getTracks(),
    send: (event) => channel.readyState === "open" && channel.send(JSON.stringify(event)),
    close: () => {
      stream.getTracks().forEach((track) => track.stop());
      channel.close();
      pc.close();
      audio.srcObject = null;
    },
  });
}
