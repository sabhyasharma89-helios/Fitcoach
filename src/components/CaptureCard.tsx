import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { db, type Capture } from '../db/db';
import { captureLine, kick, savedTo } from '../capture/runtime';
import { confirmCapture, correctCapture, removeCapture, retryCapture } from '../capture/queue';
import { clock } from '../lib/meals';
import { toast } from '../lib/toast';
import { Button, Icon, ICONS, inputCls } from './ui';

export async function removeWithUndo(id: number, text = 'Removed') {
  const back = await removeCapture(db, id);
  toast(text, { label: 'Undo', run: back });
}

export function Thumb({ c, size = 64, scanning }: { c: Pick<Capture, 'image'> | null; size?: number; scanning?: boolean }) {
  return (
    <span className={`relative block shrink-0 overflow-hidden rounded-2xl bg-surface-2 ${scanning ? 'scan' : ''}`} style={{ width: size, height: size }}>
      {c?.image ? (
        <img src={c.image} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-muted">
          <Icon d={ICONS.mic} size={size * 0.4} />
        </span>
      )}
    </span>
  );
}

/** What is happening with a photo, from the moment it is uploaded. */
export function CaptureCard({ c, onOpen }: { c: Capture; onOpen: (id: number) => void }) {
  const line = useLiveQuery(() => (c.status === 'saved' ? captureLine(c) : ''), [c]);
  const nav = useNavigate();
  const [said, setSaid] = useState('');
  const [kg, setKg] = useState('');
  const what = c.image ? 'Photo' : 'Note';
  const code = c.error?.code;

  if (c.status === 'saved')
    return (
      <Shell c={c}>
        <Head done>{`Saved to ${savedTo(c)}`}</Head>
        <p className="mt-0.5 text-[15px] leading-snug">{line}</p>
        <div className="mt-2 flex gap-2">
          <Button className="min-h-11" onClick={() => onOpen(c.id!)}>
            Change
          </Button>
          <Button className="min-h-11" onClick={() => removeWithUndo(c.id!, `${savedTo(c)} entry removed`)}>
            Undo
          </Button>
        </div>
      </Shell>
    );

  if (c.status === 'confirm')
    return (
      <Shell c={c}>
        <p className="font-bold">Is {c.reading?.weightKg?.toFixed(1)} kg right?</p>
        <p className="text-sm text-muted">{c.note}</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button variant="primary" onClick={() => confirmCapture(db, c.id!, Date.now())}>
            Yes, save it
          </Button>
          <Button onClick={() => removeWithUndo(c.id!)}>Remove</Button>
        </div>
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (Number(kg) >= 30 && Number(kg) <= 300) confirmCapture(db, c.id!, Date.now(), Number(kg));
          }}
        >
          <input aria-label="Correct weight in kg" className={inputCls} type="number" inputMode="decimal" step={0.1} placeholder="Or type the right kg" value={kg} onChange={(e) => setKg(e.target.value)} />
          <Button type="submit" disabled={!(Number(kg) >= 30 && Number(kg) <= 300)}>
            Save
          </Button>
        </form>
      </Shell>
    );

  if (c.status === 'failed')
    return (
      <Shell c={c}>
        <p className="font-bold">{code === 'nothing' ? `Nothing to log in this ${what.toLowerCase()}` : `This ${what.toLowerCase()} couldn’t be read`}</p>
        <p className="text-sm text-muted">{code === 'nothing' ? 'No food, drink or number was found. If it was food, say what it was.' : 'It’s still here. Try again, or say what it was.'}</p>
        <form
          className="mt-2 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!said.trim()) return;
            await correctCapture(db, c.id!, said);
            void kick();
          }}
        >
          <input aria-label="What was it?" className={inputCls} placeholder="e.g. rajma chawal, 1 plate" value={said} onChange={(e) => setSaid(e.target.value)} />
          <Button type="submit" variant="primary" disabled={!said.trim()}>
            Save
          </Button>
        </form>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button
            onClick={async () => {
              await retryCapture(db, c.id!);
              void kick();
            }}
          >
            Try again
          </Button>
          <Button onClick={() => removeWithUndo(c.id!)}>Remove</Button>
        </div>
      </Shell>
    );

  // waiting or reading
  const setup = code === 'nokey' || code === 'key';
  const stuck = c.status === 'waiting' && !!code;
  const why =
    code === 'nokey'
      ? 'It’s safe on your phone. Connect the photo reader once, and it finishes by itself.'
      : code === 'key'
        ? 'Google didn’t accept the AI key. Check it in Settings; the photo is safe.'
        : code === 'offline'
          ? 'Safe on your phone. It’s read as soon as the internet is back.'
          : code === 'limit'
            ? `Safe on your phone. Google’s free limit is used up, so it tries again at ${clock(c.nextTryAt)}.`
            : 'Safe on your phone. Google is slow just now, so it keeps trying by itself.';
  return (
    <Shell c={c} scanning={!stuck}>
      <Head done>{`${what} received`}</Head>
      {stuck ? (
        <p className="mt-0.5 text-sm text-muted">{why}</p>
      ) : (
        <>
          <p className="mt-0.5 text-[15px] text-muted">{c.fix ? 'Making your change…' : 'Reading it now. You can put the phone away.'}</p>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="sweep h-full w-2/5 rounded-full bg-accent" />
          </div>
        </>
      )}
      {stuck && (
        <div className="mt-2 flex gap-2">
          {setup ? (
            <Button variant="primary" onClick={() => nav('/settings/reader')}>
              {code === 'key' ? 'Check the key' : 'Connect it'}
            </Button>
          ) : (
            <Button
              onClick={async () => {
                await retryCapture(db, c.id!);
                void kick();
              }}
            >
              Try now
            </Button>
          )}
          <Button onClick={() => removeWithUndo(c.id!)}>Remove</Button>
        </div>
      )}
    </Shell>
  );
}

function Shell({ c, scanning, children }: { c: Capture; scanning?: boolean; children: React.ReactNode }) {
  return (
    <section className="card rise flex gap-3 p-3" aria-live="polite">
      <Thumb c={c} size={76} scanning={scanning} />
      <div className="min-w-0 flex-1 py-0.5 pr-1">{children}</div>
    </section>
  );
}

function Head({ children }: { children: React.ReactNode; done?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="pop flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-white">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="tick" aria-hidden>
          <path d={ICONS.check} />
        </svg>
      </span>
      <span className="font-bold">{children}</span>
    </div>
  );
}
