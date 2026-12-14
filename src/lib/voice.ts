import { Capacitor } from '@capacitor/core';

/**
 * Voice input, three ways (best available first):
 * 1. Android app: on-device Google speech recognition (free, no key, works offline if the language pack is downloaded).
 * 2. Chrome (web): the Web Speech API.
 * 3. Fallback: record a voice note and let Gemini transcribe it (needs the AI key).
 */

export type VoiceMode = 'native' | 'web' | 'record' | 'none';

type WebSR = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onend: () => void;
  onerror: (e: { error: string }) => void;
  start: () => void;
  stop: () => void;
};

function webSR(): (new () => WebSR) | null {
  const w = window as unknown as { SpeechRecognition?: new () => WebSR; webkitSpeechRecognition?: new () => WebSR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export async function voiceMode(): Promise<VoiceMode> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
      const { available } = await SpeechRecognition.available();
      if (available) return 'native';
    } catch {
      /* fall through */
    }
  } else if (webSR()) return 'web';
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia ? 'record' : 'none';
}

export interface Listener {
  stop: () => Promise<void>;
}

/** Live speech-to-text. onText gets the running transcript; onEnd fires when listening stops. */
export async function startDictation(mode: 'native' | 'web', onText: (t: string) => void, onEnd: (err?: string) => void): Promise<Listener> {
  if (mode === 'native') {
    const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
    const perm = await SpeechRecognition.requestPermissions();
    if (perm.speechRecognition !== 'granted') throw new Error('Microphone permission was not given. Allow it in Android Settings › Apps › FitOS › Permissions.');
    const h1 = await SpeechRecognition.addListener('partialResults', (d) => d.matches?.[0] && onText(d.matches[0]));
    const h2 = await SpeechRecognition.addListener('listeningState', (d) => {
      if (d.status === 'stopped') {
        h1.remove();
        h2.remove();
        onEnd();
      }
    });
    SpeechRecognition.start({ language: 'en-IN', maxResults: 1, partialResults: true, popup: false, prompt: 'Say what you ate' }).catch((e) =>
      onEnd(String(e?.message ?? e)),
    );
    return { stop: () => SpeechRecognition.stop() };
  }
  const SR = webSR()!;
  const r = new SR();
  r.lang = 'en-IN';
  r.interimResults = true;
  r.continuous = true;
  let finalText = '';
  r.onresult = (e) => {
    let interim = '';
    finalText = '';
    for (let i = 0; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) finalText += res[0].transcript + ' ';
      else interim += res[0].transcript;
    }
    onText((finalText + interim).trim());
  };
  r.onerror = (e) => onEnd(e.error === 'not-allowed' ? 'Microphone permission was not given.' : e.error);
  r.onend = () => onEnd();
  r.start();
  return { stop: async () => r.stop() };
}

/** Record a voice note (fallback when no speech recogniser is available). */
export async function startRecording(): Promise<{ stop: () => Promise<Blob> }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start();
  return {
    stop: () =>
      new Promise<Blob>((res) => {
        rec.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          res(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
        };
        rec.stop();
      }),
  };
}
