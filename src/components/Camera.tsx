import { useCallback, useEffect, useRef, useState } from 'react';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isNative } from '../health/health';
import { useBackClose } from '../lib/useBackClose';
import { fileToPhoto, frameToPhoto, photoTime } from '../capture/photo';
import { submitPhoto } from '../capture/runtime';
import { Icon, ICONS } from './ui';

interface Shot {
  image: string;
  at?: number;
}

/** Tap the round button, press Upload. Nothing else is asked. */
export function Camera({ onClose, onSent, onWords }: { onClose: () => void; onSent: () => void; onWords: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const system = useRef<HTMLInputElement>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [live, setLive] = useState<'starting' | 'on' | 'off'>('starting');
  const [torch, setTorch] = useState<boolean | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useBackClose(true, onClose);

  useEffect(() => {
    if (!isNative()) return;
    SystemBars.setStyle({ style: SystemBarsStyle.Dark }).catch(() => {});
    return () => void SystemBars.setStyle({ style: SystemBarsStyle.Light }).catch(() => {});
  }, []);

  const showing = shots.length === 0;
  useEffect(() => {
    if (!showing) return;
    let gone = false;
    let stream: MediaStream | null = null;
    // A camera that never answers must not leave a black screen.
    const giveUp = setTimeout(() => !gone && setLive((l) => (l === 'on' ? l : 'off')), 8000);
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        track.current = stream.getVideoTracks()[0];
        const caps = track.current.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
        setTorch(caps?.torch ? false : null);
        setLive('on');
      } catch {
        if (!gone) setLive('off');
      }
    })();
    return () => {
      gone = true;
      clearTimeout(giveUp);
      stream?.getTracks().forEach((t) => t.stop());
      track.current = null;
    };
  }, [showing]);

  const take = () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    try {
      navigator.vibrate?.(20);
    } catch {
      /* no vibration */
    }
    setShots([{ image: frameToPhoto(v) }]);
  };

  const files = async (list: FileList | null, fromGallery: boolean) => {
    if (!list?.length) return;
    setBusy(true);
    setErr(null);
    try {
      const out: Shot[] = [];
      for (const f of [...list].slice(0, 8)) out.push({ image: await fileToPhoto(f), at: fromGallery ? photoTime(f) : undefined });
      setShots(out);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const send = useCallback(async () => {
    setBusy(true);
    try {
      for (const s of shots) await submitPhoto(s.image, s.at);
      onSent();
    } catch {
      setErr('The phone could not save this photo. Its storage may be full.');
      setBusy(false);
    }
  }, [shots, onSent]);

  const round = 'press flex h-14 w-14 items-center justify-center rounded-full bg-white/15 text-white';
  return (
    <div role="dialog" aria-modal="true" aria-label="Take a photo" className="fade fixed inset-0 z-[70] flex flex-col bg-[#141512] text-white">
      <div className="flex items-center justify-between px-4 pb-2 pt-[calc(0.75rem+var(--top))]">
        <button aria-label="Close camera" className={`${round} h-12 w-12`} onClick={onClose}>
          <Icon d={ICONS.close} />
        </button>
        {showing && torch !== null && (
          <button
            aria-label="Light"
            aria-pressed={torch}
            className={`${round} h-12 w-12 ${torch ? 'bg-white text-ink' : ''}`}
            onClick={async () => {
              try {
                await track.current?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
                setTorch(!torch);
              } catch {
                setTorch(null);
              }
            }}
          >
            <Icon d={ICONS.flash} />
          </button>
        )}
      </div>

      <div className="relative mx-3 min-h-0 flex-1 overflow-hidden rounded-[28px] bg-black">
        {showing ? (
          <>
            <video ref={video} muted playsInline autoPlay className={`h-full w-full object-cover ${live === 'on' ? '' : 'opacity-0'}`} />
            {live === 'off' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-8 text-center">
                <p className="text-lg font-bold">The camera didn’t open here.</p>
                <p className="text-white/75">Use the phone’s own camera instead. If this keeps happening, allow Camera for FitOS in Android’s settings.</p>
                <button className="press min-h-14 rounded-2xl bg-white px-6 text-[17px] font-bold text-ink" onClick={() => system.current?.click()}>
                  Open phone camera
                </button>
              </div>
            )}
            {live === 'on' && <p className="absolute inset-x-6 bottom-4 text-center text-[15px] font-semibold text-white drop-shadow-[0_1px_6px_rgb(0_0_0/0.9)]">Your plate, cup, weighing scale or watch</p>}
          </>
        ) : (
          <>
            <img src={shots[0].image} alt="Your photo" className="fade h-full w-full object-contain" />
            {shots.length > 1 && <span className="absolute right-3 top-3 rounded-full bg-black/60 px-3 py-1.5 text-sm font-bold">{shots.length} photos</span>}
          </>
        )}
      </div>

      {err && <p className="px-6 pt-3 text-center font-semibold text-[#ffc9bd]">{err}</p>}

      <div className="px-5 pb-[calc(1.5rem+var(--bottom))] pt-5">
        {showing ? (
          <div className="grid grid-cols-3 items-center">
            <Side icon={ICONS.images} label="Gallery" onClick={() => gallery.current?.click()} />
            <button
              aria-label="Take photo"
              disabled={live !== 'on'}
              onClick={take}
              className="press mx-auto flex h-[84px] w-[84px] items-center justify-center rounded-full border-4 border-white disabled:opacity-40"
            >
              <span className="h-16 w-16 rounded-full bg-white" />
            </button>
            <Side icon={ICONS.mic} label="Say or type" onClick={onWords} />
          </div>
        ) : (
          <div className="grid h-[84px] grid-cols-[auto_1fr] items-center gap-3">
            <button className="press min-h-16 rounded-2xl bg-white/15 px-5 text-[17px] font-bold" onClick={() => setShots([])} disabled={busy}>
              Retake
            </button>
            <button className="press min-h-16 rounded-2xl bg-white text-[20px] font-extrabold text-accent" onClick={send} disabled={busy}>
              {busy ? 'Saving…' : shots.length > 1 ? `Upload ${shots.length} photos` : 'Upload'}
            </button>
          </div>
        )}
      </div>
      <input ref={gallery} type="file" accept="image/*" multiple hidden data-testid="gallery" onChange={(e) => (files(e.target.files, true), (e.target.value = ''))} />
      <input ref={system} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (files(e.target.files, false), (e.target.value = ''))} />
    </div>
  );
}

function Side({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="press flex min-h-16 flex-col items-center justify-center gap-1.5 text-[13px] font-semibold text-white/90">
      <Icon d={icon} size={26} />
      {label}
    </button>
  );
}
