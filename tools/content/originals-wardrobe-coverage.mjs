import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from '../../packages/extractor/safe-sharp.js';

// Hash actual pixels, independent of atlas name, origin or the ID of
// the item that selected them. An offset alone is not a new pattern.
function fingerprint(page, width, rect, part) {
  const x = rect.x + (part.dx ?? 0), y = rect.y + (part.dy ?? 0);
  const bytes = Buffer.alloc(rect.w*rect.h*4);
  let ink = 0;
  for (let j = 0; j < rect.h; j++) {
    const row = ((y+j)*width+x)*4;
    for (let i = 0; i < rect.w; i++) {
      const px = row+i*4;
      if (page[px+3] < 24) continue;
      bytes.writeUInt32LE(page.readUInt32LE(px), (j*rect.w+i)*4);
      ink++;
    }
  }
  assert(ink > 0, 'Empty frontal crop ' + part.layout);
  return createHash('sha256').update(bytes).digest('hex');
}

export async function inspectWardrobe(world, doll, catalog, read) {
  const clothing = new Map(), hands = new Map(), slots = world.looks[0].slots;
  let pairs = 0, props = 0;
  for (const [layer, items] of catalog) for (const [id, style] of items) {
    if (typeof style === 'string' || style.hair) continue;
    const refs = style.held ? hands : clothing;
    if (style.held) props++;
    else pairs++;
    const rule = slots[layer]?.find(r => r.items.includes(id));
    assert.equal(rule?.part, style.key, 'Unexpected world style ' + [layer,id]);
    const gump = doll.layerOverrides[layer]?.[id]?.gumpId ?? doll.itemOverrides[id]?.gumpId;
    const plate = doll.paperdolls[gump]?.file;
    assert(plate, 'Missing portrait ' + [layer,id]);
    if (refs.has(style.key)) assert.equal(refs.get(style.key).plate,plate);
    refs.set(style.key,{layer:style.layer, plate, part:world.parts[rule.part]});
  }
  const wear = await measure(world,clothing,read,pairs);
  return { ...wear, hands: await measure(world,hands,read,props) };
}

async function measure(world,refs,read,pairs) {
  const mapInk = new Set(), portraits = new Set();
  for (const [index, page] of world.atlases.entries()) {
    const entries = [...refs].filter(([,r]) => r.part.atlas === index);
    if (!entries.length) continue;
    const image = await sharp(read(page.file)).ensureAlpha().raw().toBuffer();
    for (const [name, {layer,part,plate}] of entries) {
      const layout = world.layouts[part.layout];
      const row = (layout[4] ?? layout['*'])[0][0];
      const rect = part.frames ? part.frames[row] : row;
      const key = fingerprint(image,page.w,rect,part);
      assert(!mapInk.has(layer+'/'+key), 'Repeated world crop ' + name);
      assert(!portraits.has(layer+'/'+plate), 'Repeated paperdoll plate ' + name);
      mapInk.add(layer+'/'+key);
      portraits.add(layer+'/'+plate);
    }
  }
  assert.equal(mapInk.size,refs.size);
  return { pairs, designs: refs.size, distinctPlates: new Set([...refs.values()].map(r => r.plate)).size,
    distinctFronts: new Set([...mapInk].map(key => key.split('/')[1])).size };
}
