import { useRegisterSW } from 'virtual:pwa-register/react';
import { Button } from './ui';

/** Shows when a new version of the app has been downloaded. Data is never touched by updates. */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <div className="card fixed inset-x-4 bottom-[calc(7.25rem+var(--bottom))] z-50 mx-auto flex max-w-md items-center justify-between gap-3 p-3 pl-4 shadow-xl">
      <span className="text-[15px] font-semibold">A new version is ready.</span>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => setNeedRefresh(false)}>
          Later
        </Button>
        <Button variant="primary" onClick={() => updateServiceWorker(true)}>
          Update
        </Button>
      </div>
    </div>
  );
}
