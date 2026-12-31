import { accountStorage } from '../../shared/storage/account';
const PREVIEW_KEY = 'duoyu:wallpaper-preview';
const MAX_PREVIEW_LENGTH = 180_000;

// Measure a tiny sample once per wallpaper. Reuse its tone when the thumbnail
// is shown before React mounts so icons and text don't flash the wrong color.
function isBright(canvas: HTMLCanvasElement) {
  const sample = document.createElement('canvas');
  sample.width = 16;
  sample.height = 12;
  const context = sample.getContext('2d');
  if (!context) return false;
  context.drawImage(canvas, 0, 0, 16, 12);
  const pixels = context.getImageData(0, 0, 16, 12).data;
  let total = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    total +=
      0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!;
  }
  return total / (16 * 12) >= 180;
}

function setTone(bright: boolean) {
  document.documentElement.toggleAttribute('data-bright-wallpaper', bright);
}

/** Best-effort startup thumbnail; the original image stays in Dexie. */
export function saveWallpaperPreview(
  image: HTMLImageElement,
  version: string,
  sourceUrl: string,
  key = PREVIEW_KEY,
) {
  try {
    const stored = accountStorage.getItem(key);
    if (stored) {
      try {
        const preview = JSON.parse(stored);
        if (
          preview.version === version &&
          typeof preview.bright === 'boolean' &&
          typeof preview.data === 'string' &&
          /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(preview.data)
        ) {
          setTone(preview.bright);
          return;
        }
      } catch {
        // Replace malformed startup data with a fresh preview.
      }
    }
    if (!image.naturalWidth || !image.naturalHeight) return;
    const scale = Math.min(
      1,
      960 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const bright = isBright(canvas);
    setTone(bright);
    for (const quality of [0.65, 0.45, 0.25]) {
      const data = canvas.toDataURL('image/jpeg', quality);
      const preview = JSON.stringify({ version, sourceUrl, data, bright });
      if (preview.length <= MAX_PREVIEW_LENGTH) {
        accountStorage.setItem(key, preview);
        return;
      }
    }
    accountStorage.removeItem(key);
  } catch {
    try {
      accountStorage.removeItem(key);
    } catch {
      /* Storage unavailable. */
    }
    // Quota, decode and privacy restrictions do not affect the 4K wallpaper.
  }
}
