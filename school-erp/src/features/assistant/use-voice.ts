'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * Talking to the assistant, and being answered out loud.
 *
 * ── Why the browser does this and not a server ─────────────────────────────
 * Dictation and speech are both in the platform: `SpeechRecognition` turns a
 * microphone into text, `speechSynthesis` reads text back. Neither leaves the
 * device, neither needs a key, and neither costs anything per minute — which
 * matters for the people this is actually for. A parent on a phone in a queue
 * outside the school office asking "has the bus fee been paid" is the case, and
 * a server round trip for audio would add both a bill and a wait.
 *
 * ── What is not supported, and how that is handled ─────────────────────────
 * `SpeechRecognition` is in Chrome, Edge, Safari and the Android and iOS
 * browsers; Firefox has never shipped it. So support is DETECTED and the mic
 * button is simply not rendered where it would not work — never rendered and
 * then silently dead, which is how a feature gets reported as broken rather
 * than as absent. `speechSynthesis` is everywhere.
 *
 * ── Why `en-IN` ───────────────────────────────────────────────────────────
 * It is the recogniser's language and the voice's accent. The product's readers
 * are in India, and `en-US` mishears Indian names and the word "lakh" badly
 * enough to make dictation useless for exactly the questions people ask here.
 */

/* ── The platform types, written out ───────────────────────────────────────
   `SpeechRecognition` is not in TypeScript's DOM library (it is still a draft
   spec), and `webkitSpeechRecognition` never will be. Declaring the shape used
   here keeps the file type-checked rather than casting it away. */

interface SpeechAlternative {
  transcript: string;
}

interface SpeechResult {
  readonly length: number;
  isFinal: boolean;
  [index: number]: SpeechAlternative;
}

interface SpeechResultList {
  readonly length: number;
  [index: number]: SpeechResult;
}

interface SpeechEvent {
  resultIndex: number;
  results: SpeechResultList;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type RecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const LANG = 'en-IN';

const SPEECH_PREF = 'assistant-speech';

/* ── Capability, read without an effect ────────────────────────────────────
   "Does this browser have the API" is a question with a different answer on
   the server (no) and in the browser (maybe), which is the exact problem
   `useSyncExternalStore` exists for: a client snapshot, a server snapshot, and
   no subscription because the answer never changes within a session. Written
   this way rather than as `useState` + `useEffect` because setting state
   synchronously inside an effect is a cascading render, and the React compiler
   is right to refuse it. */
const NEVER_CHANGES = () => () => {};

function hasRecognition(): boolean {
  return recognitionCtor() !== null;
}

function hasSynthesis(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

const NOT_ON_THE_SERVER = () => false;

/* ── The spoken-answers preference ─────────────────────────────────────────
   Also an external store, for the same reason and one more: two panels in two
   tabs should agree, and a store with a notify step gives that for nothing. */
const prefListeners = new Set<() => void>();

function subscribePref(listener: () => void): () => void {
  prefListeners.add(listener);
  return () => prefListeners.delete(listener);
}

function readPref(): boolean {
  try {
    return window.localStorage.getItem(SPEECH_PREF) === '1';
  } catch {
    /* Private browsing. Off is the safe default. */
    return false;
  }
}

function writePref(next: boolean): void {
  try {
    window.localStorage.setItem(SPEECH_PREF, next ? '1' : '0');
  } catch {
    /* Nothing to remember it in; the session still honours the toggle. */
  }
  for (const listener of prefListeners) listener();
}

export interface Dictation {
  /** False on Firefox, and on any browser without the API. */
  supported: boolean;
  listening: boolean;
  /** What has been heard so far this session, final parts plus the live guess. */
  heard: string;
  start: () => void;
  stop: () => void;
}

/**
 * The mic.
 *
 * `continuous` with `interimResults` so the composer fills in as the person
 * speaks rather than after they stop — the difference between dictation that
 * feels like typing and dictation that feels like a submission. The finished
 * parts are accumulated separately from the live guess, because the recogniser
 * revises the guess continuously and appending it blindly produces a sentence
 * with every word three times.
 */
export function useDictation(onHeard: (text: string) => void): Dictation {
  const supported = useSyncExternalStore(NEVER_CHANGES, hasRecognition, NOT_ON_THE_SERVER);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');

  const engine = useRef<SpeechRecognitionLike | null>(null);
  const settled = useRef('');

  /* The callback is reached through a ref so starting the recogniser does not
     depend on a prop identity the composer re-creates on every keystroke —
     assigned in an effect, because a ref written during render is a value React
     is entitled to have already read. */
  const report = useRef(onHeard);
  useEffect(() => {
    report.current = onHeard;
  }, [onHeard]);

  useEffect(
    () => () => {
      engine.current?.abort();
      engine.current = null;
    },
    [],
  );

  const stop = useCallback(() => {
    engine.current?.stop();
    setListening(false);
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;

    engine.current?.abort();
    settled.current = '';
    setHeard('');

    const engineInstance = new Ctor();
    engineInstance.lang = LANG;
    engineInstance.continuous = true;
    engineInstance.interimResults = true;

    engineInstance.onresult = (event) => {
      let live = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) settled.current += text;
        else live += text;
      }
      const whole = `${settled.current}${live}`.trim();
      setHeard(whole);
      report.current(whole);
    };

    engineInstance.onerror = (event) => {
      /* `no-speech` and `aborted` are ordinary: somebody opened the mic and
         said nothing, or closed the panel. Only a real fault is worth a line. */
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        console.warn('[assistant] dictation error:', event.error);
      }
      setListening(false);
    };

    engineInstance.onend = () => setListening(false);

    engine.current = engineInstance;

    try {
      engineInstance.start();
      setListening(true);
    } catch {
      /* Already started — the API throws rather than ignoring a second call. */
    }
  }, []);

  return { supported, listening, heard, start, stop };
}

export interface Speech {
  supported: boolean;
  /** Whether the reader has asked for answers to be read aloud. */
  on: boolean;
  setOn: (on: boolean) => void;
  speaking: boolean;
  speak: (text: string) => void;
  stop: () => void;
}

/**
 * Reading the answer back.
 *
 * Off by default and remembered per browser: an assistant that starts talking
 * in a staff room is a feature nobody switches on twice. The preference is in
 * `localStorage` rather than on the profile because it is about the DEVICE —
 * the same person wants it on their phone in the car and off at the front desk.
 */
export function useSpeech(): Speech {
  const supported = useSyncExternalStore(NEVER_CHANGES, hasSynthesis, NOT_ON_THE_SERVER);
  const on = useSyncExternalStore(subscribePref, readPref, NOT_ON_THE_SERVER);
  const [speaking, setSpeaking] = useState(false);

  const setOn = useCallback((next: boolean) => {
    writePref(next);
    // Switching it off stops whatever is mid-sentence. Leaving it talking
    // after the toggle went quiet is the one behaviour nobody forgives.
    if (!next && hasSynthesis()) window.speechSynthesis.cancel();
  }, []);

  const stop = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const trimmed = text.trim();
      if (!trimmed) return;

      window.speechSynthesis.cancel();

      /*
        Spoken, not read out character by character. Rupee amounts and the few
        markdown marks the answer carries are the two things a synthesiser gets
        audibly wrong — "₹1,23,450" becomes a string of digits and "**" becomes
        a pause with a stammer in it.
      */
      const spoken = trimmed
        .replace(/\*\*/g, '')
        .replace(/₹\s?([\d,]+)/g, (_match, amount: string) => `${amount.replace(/,/g, '')} rupees`)
        .slice(0, 3_000);

      const utterance = new SpeechSynthesisUtterance(spoken);
      utterance.lang = LANG;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);

      setSpeaking(true);
      window.speechSynthesis.speak(utterance);
    },
    [],
  );

  return { supported, on, setOn, speaking, speak, stop };
}
