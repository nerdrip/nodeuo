import { clip, sheet } from './originals-wardrobe-sheets.mjs';

// The animated prop and the frontal plate share a drawing. A book hangs
// by its corner on the portrait, but opens towards the body on the map.
function prop(group, index, base, grip, portrait) {
  if (!Number.isInteger(index) || index < 0 || index > 15) return;
  const sprite = async () => {
    const src = await sheet('relics-' + group);
    const xs = [0,314,627,941,1254];
    const ys = group === 'lights' ? [0,316,627,939,1254] : group === 'books' ? [0,314,625,913,1254] : xs;
    const c = index % 4, r = index >> 2;
    return clip(src, [xs[c],ys[r],xs[c+1],ys[r+1]], group === 'lights' ? 155 : 82);
  };
  return { id: 'r' + group[0] + index, sprite, base, grip, portrait };
}

export function relics({ art, anim, itemId }) {
  if (art === 'book') {
    const i = itemId === 0xe3c ? 10 : [880,984,884,882,883,1062,879,878,877,427].indexOf(anim);
    return prop('books',i,art,[27,31,0.085,0.48],i === 10 ? [121,121,0.78,0.22] : [100,111,0.83,0.17]);
  }
  if (art === 'orb') return prop('books',11,art,[28,32,0.5,0.84],[108,124,0.5,0.84]);
  if (art === 'wand') {
    if (anim === 1543) return prop('lights',15,art,[21,58,0.5,0.72]);
    if (anim >= 980 && anim <= 983) return prop('books',12+anim-980,art,[14,55,0.5,0.72]);
  }
  if (art === 'lantern') {
    // All rings meet the hand on the top arc rather than in the open centre.
    if (anim === 1544) return prop('archery',12,art,[24,45,0.5,0.022]);
    const i = itemId === 0x4c49 ? 2 : itemId >= 0x40fe && itemId <= 0x4101
      ? 3 + itemId - 0x40fe : ({500:0,503:1,1545:7})[anim];
    if (i !== undefined) return prop('lights',i,art,[[24,23,29,20,30,31,32,21][i],45,0.5,0.022]);
  }
  if (art === 'candle') return prop('lights',({502:8,505:9})[anim],art,[16,45,0.49,0.64]);
  if (art === 'torch') {
    if (anim === 1515) return prop('lights',itemId === 0xa40b ? 13 : 14,art,[17,44,0.5,0.8]);
    return prop('lights',({501:10,504:11,0:12})[anim],art,[21,78,0.51,0.74]);
  }
  if (art === 'bow') {
    if (anim === 532) return prop('archery',11,'wand',[9,74,0.5,0.68]);
    const i = [0xa915,0xa916].includes(itemId) ? 6 : [649,661,575,938,950,951].indexOf(anim);
    if (i < 0) return;
    return prop('archery',i,art,[[34,28,34,37,40,33,29][i],[102,88,116,102,107,89,85][i],
      [0.15,0.27,0.14,0.16,0.23,0.27,0.24][i],0.5]);
  }
  if (art === 'crossbow') {
    const i = [651,616,939].indexOf(anim);
    if (i >= 0) return prop('archery',8+i,art,[[55,62,60][i],[64,69,66][i],0.5,0.74]);
  }
}
