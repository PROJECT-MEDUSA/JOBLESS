/**
 * Optional voice input for Paper Twin.
 *
 * records a short mic clip, turns it into a data URL, and asks the local AI
 * gateway to transcribe it. Nothing starts until the caller invokes
 * `recordVoice` from a user gesture (click/hold), and every browser API is
 * feature-gated so the rest of the app keeps working when this layer is absent.
 */
import { aiRequest } from './client';
import { clampText } from './types';

export interface AiVoiceResult {
  text: string;
  aiUsed: boolean;
  error?: string;
}

/* --- module-level handles so a UI can stop an in-flight recording --------- */
let activeRecorder: MediaRecorder | null = null;
let streamRef: MediaStream | null = null;
let audioCtxRef: AudioContext | null = null;
let sourceRef: MediaStreamAudioSourceNode | null = null;
let analyserRef: AnalyserNode | null = null;
let rafId: number | null = null;
let levelCallback: ((level: number) => void) | null = null;
let levelData: Uint8Array<ArrayBuffer> | null = null;

function describe(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'unknown error';
}

/** Capability check only — never prompts for permission. */
export function voiceSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof navigator.mediaDevices !== 'undefined' &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof aiRequest === 'function'
  );
}

/** Honest, short privacy hint for the voice button / tooltip. */
export function voiceHint(): string {
  return 'Audio goes to the local AI gateway, then OpenAI; nothing is stored.';
}

/** Idempotent manual stop for "hold to talk" / cancel buttons. */
export function stopVoiceRecording(): void {
  const rec = activeRecorder;
  if (rec && rec.state === 'recording') {
    try {
      rec.stop();
    } catch {
      /* already stopped */
    }
  }
}

/* --- level metering ------------------------------------------------------- */
function teardownLevels(): void {
  if (
    rafId !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelAnimationFrame === 'function'
  ) {
    window.cancelAnimationFrame(rafId);
  }
  rafId = null;
  levelCallback = null;
  levelData = null;
  if (sourceRef) {
    try {
      sourceRef.disconnect();
    } catch {
      /* already disconnected */
    }
    sourceRef = null;
  }
  if (analyserRef) {
    try {
      analyserRef.disconnect();
    } catch {
      /* already disconnected */
    }
    analyserRef = null;
  }
  if (audioCtxRef) {
    const ctx = audioCtxRef;
    audioCtxRef = null;
    if (ctx.state !== 'closed') {
      try {
        void ctx.close();
      } catch {
        /* close unsupported or already closed */
      }
    }
  }
}

function setupLevelMetering(stream: MediaStream, onLevel?: (level: number) => void): void {
  if (typeof onLevel !== 'function' || typeof window === 'undefined') return;
  const AudioCtx: typeof AudioContext | undefined =
    typeof AudioContext !== 'undefined'
      ? AudioContext
      : ((window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ?? undefined);
  if (typeof AudioCtx !== 'function') return;

  levelCallback = onLevel;
  try {
    const ctx = new AudioCtx();
    audioCtxRef = ctx;
    const source = ctx.createMediaStreamSource(stream);
    sourceRef = source;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyserRef = analyser;
    source.connect(analyser);
    levelData = new Uint8Array(analyser.fftSize);

    const tick = (): void => {
      if (!analyserRef || !levelData || !levelCallback) return;
      analyserRef.getByteTimeDomainData(levelData);
      let sum = 0;
      for (let i = 0; i < levelData.length; i += 1) {
        const v = (levelData[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / levelData.length);
      const level = Math.min(1, Math.max(0, rms * 2.5));
      try {
        levelCallback(level);
      } catch {
        /* consumer threw — keep metering */
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
  } catch {
    teardownLevels();
  }
}

/* --- recording ------------------------------------------------------------ */
function captureAudio(stream: MediaStream, maxMs: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    let mimeType = '';
    if (typeof MediaRecorder.isTypeSupported === 'function') {
      if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
        mimeType = 'audio/webm;codecs=opus';
      } else if (MediaRecorder.isTypeSupported('audio/webm')) {
        mimeType = 'audio/webm';
      }
    }

    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (err) {
      reject(err);
      return;
    }
    activeRecorder = recorder;

    const chunks: BlobPart[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (activeRecorder === recorder) activeRecorder = null;
      resolve(new Blob(chunks, { type: mimeType || recorder.mimeType || 'audio/webm' }));
    };

    recorder.ondataavailable = (event: BlobEvent): void => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (activeRecorder === recorder) activeRecorder = null;
      reject(new Error('Recording failed'));
    };
    recorder.onstop = finish;

    timer = setTimeout(() => stopVoiceRecording(), maxMs);
    try {
      recorder.start();
    } catch (err) {
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (activeRecorder === recorder) activeRecorder = null;
      reject(err);
    }
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader unavailable'));
      return;
    }
    const reader = new FileReader();
    reader.onload = (): void => {
      const result = reader.result;
      if (typeof result === 'string') resolve(result);
      else reject(new Error('Could not read audio data'));
    };
    reader.onerror = (): void => reject(new Error('Could not read audio data'));
    reader.readAsDataURL(blob);
  });
}

function teardownStream(stream: MediaStream | null): void {
  teardownLevels();
  if (stream) {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        /* track already ended */
      }
    }
  }
  if (streamRef === stream) streamRef = null;
  activeRecorder = null;
}

/**
 * Record up to `maxMs` (default 6000) of audio, transcribe via the local AI
 * gateway, and return plain text. Resolves with an `error` string instead of
 * throwing on every failure path. Call only from a user gesture.
 */
export async function recordVoice(
  opts: { maxMs?: number; onLevel?: (level: number) => void } = {},
): Promise<AiVoiceResult> {
  if (!voiceSupported()) {
    return { text: '', aiUsed: false, error: 'Voice input unavailable' };
  }

  const maxMs = typeof opts.maxMs === 'number' && opts.maxMs > 0 ? opts.maxMs : 6000;
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const detail = describe(err);
    return {
      text: '',
      aiUsed: false,
      error: `Microphone unavailable: ${detail}. Check browser permission.`,
    };
  }
  streamRef = stream;

  try {
    setupLevelMetering(stream, opts.onLevel);
    const blob = await captureAudio(stream, maxMs);
    const audio = await blobToDataUrl(blob);
    const envelope = await aiRequest<{ text?: string }>('voice', { audio, facts: [] });
    if (!envelope.ok) {
      return {
        text: '',
        aiUsed: false,
        error: envelope.error || 'Voice transcription unavailable',
      };
    }
    const text = clampText(envelope.data?.text, 600);
    if (!text) {
      return { text: '', aiUsed: false, error: 'No speech recognized' };
    }
    return { text, aiUsed: true };
  } catch (err) {
    return { text: '', aiUsed: false, error: `Voice input failed: ${describe(err)}` };
  } finally {
    // Data URLs are returned by FileReader, so no object URLs need revoking;
    // stop every track and tear down the meter regardless of outcome.
    teardownStream(stream);
  }
}
