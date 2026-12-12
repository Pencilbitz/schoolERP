'use client';

import { Mic, Square } from '@/components/icon-set';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';

/** Preferred `MediaRecorder` MIME types, most-specific first — the browser picks the first it supports. */
const PREFERRED_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];

function pickMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

function extensionFor(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'm4a';
  if (mimeType.includes('ogg')) return 'ogg';
  return 'webm';
}

/**
 * Press to record, press again to stop — hands the recorded clip back through
 * the exact same `pendingFile` state the paperclip attaches a file through
 * (`ChatThread`'s `onFileSelected`), so there is no second send path to keep
 * in sync with the first. `MediaRecorder`'s own output MIME differs by
 * browser (webm on Chromium, mp4 on Safari); the bucket and the send schema
 * (0123) allow-list every common one rather than picking a single format.
 */
export function VoiceRecorderButton({ onRecorded }: { onRecorded: (file: File) => void }) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (timerRef.current) window.clearInterval(timerRef.current);
    },
    [],
  );

  async function start() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Voice notes are not supported in this browser.');
      return;
    }
    const mimeType = pickMimeType();
    if (!mimeType) {
      toast.error('Voice notes are not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        // `mimeType` here may carry a codec parameter (e.g.
        // "audio/webm;codecs=opus") that `MediaRecorder` needs to pick an
        // encoder but the send schema's MIME allow-list (a plain enum) does
        // not — the file's own `type` has to be the bare container type.
        const baseMimeType = mimeType.split(';')[0];
        const blob = new Blob(chunksRef.current, { type: baseMimeType });
        const file = new File([blob], `voice-note-${Date.now()}.${extensionFor(mimeType)}`, { type: baseMimeType });
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        onRecorded(file);
      };
      recorder.start();
      recorderRef.current = recorder;
      setSeconds(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch {
      toast.error('Microphone access was denied.');
    }
  }

  function stop() {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  if (recording) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return (
      <Button
        type="button"
        variant="destructive"
        size="icon"
        onClick={stop}
        aria-label={`Stop recording (${mins}:${secs.toString().padStart(2, '0')})`}
        className="relative"
      >
        <Square className="size-3.5" aria-hidden />
        <span className="absolute -top-5 right-0 text-[0.6875rem] font-medium whitespace-nowrap text-foreground">
          {mins}:{secs.toString().padStart(2, '0')}
        </span>
      </Button>
    );
  }

  return (
    <Button type="button" variant="ghost" size="icon" onClick={start} aria-label="Record a voice note">
      <Mic className="size-4" aria-hidden />
    </Button>
  );
}
