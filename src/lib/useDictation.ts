import { useEffect, useRef, useState } from 'react';
import { startDictation, voiceMode, type VoiceMode } from './voice';

/** Speak into a text box. Returns [toggle, listening, error]. */
export function useDictation(text: string, setText: (t: string) => void): [() => void, boolean, string | null] {
  const [mode, setMode] = useState<VoiceMode>('none');
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<null | (() => Promise<unknown>)>(null);
  useEffect(() => {
    voiceMode().then(setMode);
    return () => void stop.current?.();
  }, []);
  const toggle = async () => {
    setError(null);
    if (listening) {
      await stop.current?.();
      return;
    }
    if (mode !== 'native' && mode !== 'web') {
      setError('This phone doesn’t offer voice here. Type it, or use the microphone on your keyboard.');
      return;
    }
    try {
      setListening(true);
      const before = text ? `${text}, ` : '';
      const l = await startDictation(
        mode,
        (t) => setText(before + t),
        (e) => {
          setListening(false);
          stop.current = null;
          if (e && e !== 'no-speech' && e !== 'aborted') setError(e);
        },
      );
      stop.current = l.stop;
    } catch (e) {
      setListening(false);
      setError((e as Error).message);
    }
  };
  return [toggle, listening, error];
}
