// Drag and placement previews can use a CPU-backed Pixi resource directly.
// Copy the crop before waiting for a KTX2 page's PNG sibling: the original
// texture and its frame may have been retired by the time the image arrives.
export function cursorArt(tex) {
  if (!tex || tex.destroyed) return null;
  const root = tex.source?.resource ?? tex.source ?? tex.baseTexture?.resource;
  const drawable = [root, root?.source, root?.resource, root?.image, root?.canvas, root?.bitmap].find(value =>
    (typeof HTMLImageElement !== 'undefined' && value instanceof HTMLImageElement)
    || (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap)
    || (typeof HTMLCanvasElement !== 'undefined' && value instanceof HTMLCanvasElement)
    || (typeof OffscreenCanvas !== 'undefined' && value instanceof OffscreenCanvas));
  const frame = tex._uoAtlasOriginalFrame ?? tex.frame;
  return {
    drawable, density: tex.source?.resolution || 1, page: tex._uoAtlasPageUrl,
    frame: { x: frame?.x ?? 0, y: frame?.y ?? 0,
      width: frame?.width ?? tex.width ?? 44, height: frame?.height ?? tex.height ?? 44 },
  };
}

const recent = new Map();
const pending = new Map();

export function cursorPngPage(page) {
  if (!page) return null;
  const url = page.replace(/\.ktx2(?=[?#]|$)/i, '.png');
  // Keep the two most recently requested pages, even if requests finish
  // out of order. An older in-flight request can still be joined by URL.
  let request = recent.get(url) ?? pending.get(url);
  if (!request) {
    request = new Promise(resolve => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    }).catch(() => null).then(img => {
      pending.delete(url);
      if (!img) recent.delete(url);
      return img;
    });
    pending.set(url, request);
  }
  recent.delete(url);
  recent.set(url, request);
  if (recent.size > 2) recent.delete(recent.keys().next().value);
  return request;
}
