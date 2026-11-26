// Модуль image-import: проверка формата по сигнатуре, декодирование с учётом EXIF-ориентации,
// уменьшение очень больших снимков. Ошибка одного файла не мешает остальным.

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_DECODE_SIDE = 4096;

export type ImageKind = 'image/jpeg' | 'image/png' | 'image/webp';

export function sniffType(head: Uint8Array): ImageKind | null {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png';
  if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50)
    return 'image/webp';
  return null;
}

export interface Decoded {
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

export type ImportCheck = { ok: true; type: ImageKind } | { ok: false; error: string };

export function checkFile(name: string, size: number, head: Uint8Array): ImportCheck {
  if (size === 0) return { ok: false, error: `«${name}»: пустой файл` };
  if (size > MAX_FILE_BYTES) return { ok: false, error: `«${name}»: больше 25 МБ` };
  const type = sniffType(head);
  if (!type) return { ok: false, error: `«${name}»: поддерживаются JPEG, PNG и WebP` };
  return { ok: true, type };
}

/** Размер после уменьшения: длинная сторона не больше maxSide, пропорции сохраняются. */
export function fitWithin(w: number, h: number, maxSide = MAX_DECODE_SIDE): { width: number; height: number } {
  const k = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/**
 * Декодирование. imageOrientation: 'from-image' — пиксели поворачиваются по EXIF (портрет с камеры,
 * повёрнутой вбок, становится портретом). Ширина и высота — уже после поворота.
 */
export async function decodeImage(blob: Blob): Promise<Decoded> {
  let probe: ImageBitmap;
  try {
    probe = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('файл повреждён или формат не поддерживается браузером');
  }
  const { width, height } = fitWithin(probe.width, probe.height);
  if (width === probe.width && height === probe.height) return { bitmap: probe, width, height };
  probe.close();
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  return { bitmap, width, height };
}
