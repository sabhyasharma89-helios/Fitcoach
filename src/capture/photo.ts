/** Picture handling. Everything is kept as a JPEG data URL so it can sit in the phone's own database. */

async function load(src: string): Promise<HTMLImageElement> {
  const i = new Image();
  i.src = src;
  try {
    await i.decode();
  } catch {
    throw new Error('This picture could not be opened. Try another one.');
  }
  return i;
}

function draw(src: CanvasImageSource, w: number, h: number, max: number, q: number): string {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}

export const FULL_PX = 1280;
export const SEND_PX = 1024;
export const SMALL_PX = 360;

export async function fileToPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const i = await load(url);
    return draw(i, i.naturalWidth, i.naturalHeight, FULL_PX, 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function frameToPhoto(v: HTMLVideoElement): string {
  return draw(v, v.videoWidth, v.videoHeight, FULL_PX, 0.85);
}

export async function shrink(dataUrl: string, max: number, q: number): Promise<string> {
  const i = await load(dataUrl);
  return draw(i, i.naturalWidth, i.naturalHeight, max, q);
}

export function split(dataUrl: string): { mime: string; base64: string } {
  const [head, base64] = dataUrl.split(',');
  return { mime: /data:([^;]+)/.exec(head)?.[1] ?? 'image/jpeg', base64 };
}

/**
 * When a gallery picture was taken. Android hands over the file's own time; it is used only when it is a believable
 * meal time (within the last 7 days, not in the future), otherwise the picture counts as now.
 */
export function photoTime(file: { lastModified: number }, now = Date.now()): number {
  const t = file.lastModified;
  return t && t <= now && now - t < 7 * 86400_000 ? t : now;
}
