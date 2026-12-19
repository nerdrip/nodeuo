// Pixi rounds each quad independently. At fractional zoom two complementary
// sloping masks can then sample different rows. Extend only the lower edge
// behind the next panel, by one logical pixel. These half-open 4x column
// intervals are covered by a later roof tile in every Trammel placement.
// The exposed eaves, courtyard, doors and scalloped cuts must stay clear.
// Entries are [logical width, height, first column, end column].
const overlaps = new Map([
  [0x05ff, [50, 63, 4, 180]], [0x0600, [48, 63, 1, 178]],
  [0x0601, [48, 76, 96, 182]], [0x0602, [48, 75, 0, 96]],
  [0x0603, [48, 63, 89, 176]], [0x0605, [48, 64, 0, 96]],
  [0x0606, [48, 63, 0, 178]], [0x0607, [48, 65, 96, 180]],
  [0x0608, [44, 44, 0, 168]], [0x0615, [48, 76, 96, 180]],
  [0x0616, [48, 63, 94, 178]], [0x0617, [50, 63, 4, 180]],
  [0x0618, [48, 63, 1, 178]], [0x0619, [48, 76, 93, 181]],
  [0x061a, [48, 75, 0, 177]], [0x061d, [48, 64, 0, 58]],
  [0x061f, [48, 65, 95, 180]], [0x0620, [44, 44, 0, 168]],
  [0x0625, [48, 75, 5, 58]], [0x0634, [50, 63, 4, 180]],
  [0x0636, [50, 63, 4, 90]], [0x064b, [48, 76, 97, 186]],
  [0x065e, [50, 63, 10, 190]], [0x065f, [48, 63, 6, 186]],
  [0x0660, [48, 76, 97, 186]], [0x0661, [48, 75, 7, 95]],
  [0x0664, [48, 64, 7, 95]], [0x0665, [48, 63, 8, 186]],
  [0x0666, [48, 65, 97, 186]], [0x066a, [50, 61, 38, 184]],
  [0x066b, [48, 59, 1, 131]], [0x066c, [48, 75, 6, 95]],
  [0x066e, [48, 55, 28, 141]], [0x066f, [48, 61, 0, 95]],
  [0x0670, [48, 61, 97, 186]], [0x0673, [48, 75, 0, 182]],
  [0x0674, [50, 63, 5, 185]],
]);

export function tentOverlap(file, scale, width, height) {
  if (scale !== 4 || !/^gfxv2\/ai4x\/hd\/static\/(?:45ff|46[0-9a-f]{2})\.png$/.test(file)) return;
  const id = Number.parseInt(file.slice(-8, -4), 16) - 0x4000;
  const band = overlaps.get(id);
  if (band && width === band[0] && height === band[1]) return band;
}

export function extendTentColumns(pixels, [width, , start, end]) {
  const stride = 4 * width;
  for (let x = start; x < end; x++) {
    let p = pixels.length - stride + x;
    while (p >= 0 && !pixels[p]) p -= stride;
    if (p < 0) continue;
    for (let i = 1; i <= 4 && p + i * stride < pixels.length; i++) pixels[p + i * stride] = pixels[p];
  }
}

export function overlapTentBitmap(bitmap, band) {
  if (typeof OffscreenCanvas === 'undefined') return bitmap;
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || !canvas.transferToImageBitmap) return bitmap;
  context.drawImage(bitmap, 0, 0);
  const image = context.getImageData(0, 0, width, height);
  extendTentColumns(new Uint32Array(image.data.buffer), band);
  context.putImageData(image, 0, 0);
  const result = canvas.transferToImageBitmap();
  bitmap.close();
  return result;
}
