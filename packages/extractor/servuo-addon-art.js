// BaseAddon itself is an invisible anchor (ItemID 1). Its child sprites are useful
// for browsing but must never become the root's artId. BaseAddonContainer differs:
// its first tile is a real container and has a visible sprite of its own.
const families = new Set(['BaseAddon', 'BaseAddonContainer', 'AddonComponent', 'AddonContainerComponent']);
const literal = /^(?:0x[\da-f]+|\d+)$/i;
const componentCalls = /\bnew\s+(?:\w+\.)*(\w+)\s*\(([^);]*)/g;
const pairedArt = new Set(['CurtainsComponent','MaabusCoffinComponent','WaterContainerComponent']);
const callersByClasses = new WeakMap();

function family(d, classes) {
  const seen = new Set();
  for (let x = d; x && !seen.has(x.className); x = classes.get(x.baseName)) {
    if (families.has(x.className)) return x.className;
    if (families.has(x.baseName)) return x.baseName;
    seen.add(x.className);
  }
}

function clean(body) {
  return body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
}

function constructorArt(d) {
  // A nested menu or timer can have an unrelated : base(number). Only follow
  // this class's constructors, preferring the base sprite to this(charges).
  const head = '\\b'+d.className+'\\s*\\([^()]*\\)\\s*:\\s*';
  const arg = '\\s*\\(\\s*(0x[\\da-f]+|\\d+)\\s*[,)]';
  const body = clean(d.body);
  return Number((body.match(new RegExp(head+'base'+arg,'i')) ??
    body.match(new RegExp(head+'this'+arg,'i')))?.[1]);
}

function facing(variants) {
  return { artId:Object.values(variants)[0], servuoArt:{kind:'variant',
    note:'The facing selected at placement determines the graphic.', variants} };
}

// These tiles have dimensions in tiledata but zero opaque pixels in the
// Classic atlas. Preserve their identity without offering blank thumbnails.
const auxiliary = new Set([0x1647,0x3728,0x3DB6,0x3DB7,0x44EA,0x44EB,0x44ED,0x44EE]);
function componentArt(ids) {
  const parts=[...ids].filter(id=>!auxiliary.has(id));
  const nonVisualParts=[...ids].filter(id=>auxiliary.has(id));
  return {
    ...(parts.length && {variants:Object.fromEntries(parts.map((id,i)=>['Part '+(i+1),id]))}),
    ...(nonVisualParts.length && {nonVisualParts}),
  };
}

// Keep the required constructor argument explicit, but let the catalogue preview
// the concrete values passed by add-ons. Index once for the whole source tree.
function componentOptions(d, classes) {
  let callers = callersByClasses.get(classes);
  if (!callers) {
    callers = new Map();
    for (const owner of classes.values()) {
      if (!['BaseAddon','BaseAddonContainer'].includes(family(owner,classes))) continue;
      for (const [,type,params] of clean(owner.body).matchAll(componentCalls)) {
        if (!type.endsWith('Component') || type === 'AddonComponent' || type === 'LocalizedAddonComponent') continue;
        if (type.startsWith('Internal') && classes.get(type)?.source !== owner.source) continue;
        const ids = callers.get(type) ?? new Set();
        const args = params.split(',').map(p => p.trim());
        for (const arg of args.slice(0,pairedArt.has(type) ? 2 : 1)) {
          if (literal.test(arg) && Number(arg)>1 && Number(arg)<=0xFFFF) ids.add(Number(arg));
        }
        // These layouts consist entirely of one component type supplied from
        // an indexed plan, rather than individual constructor literals.
        if (!ids.size && ['MiniHouseAddonComponent','HuntTrophyComponent','InternalAddonComponent'].includes(type)) {
          addParts(owner,classes,ids);
        }
        callers.set(type,ids);
      }
    }
    callersByClasses.set(classes,callers);
  }
  return callers.get(d.className);
}

function visibleArt(d, classes) {
  switch (d.className) {
    case 'Aquarium': return facing({North:0x3060, East:0x3062});
    case 'DartBoard': return facing({East:0x1E2F, South:0x1E2E});
    case 'GardenShedAddon': return facing({South:0x4BE7, East:0x4BEB});
    case 'GardenShedBarrel': return facing({South:0x4BE9, East:0x4BED});
    case 'VanityAddon': return facing({South:0xA3C, East:0xA44});
    case 'AlchemistsBookshelfAddon': return facing({South:0x4C24, East:0x4C25});
  }
  const artId = constructorArt(d);
  if (artId > 1) return { artId };
  const options = componentOptions(d,classes);
  return {artId:0, servuoArt:{kind:'parameter',
    note:'The parent supplies the component graphic at placement.',
    ...(options?.size && componentArt(options))}};
}

function addParts(d, classes, ids) {
  const body = clean(d.body);
  const add = id => { if (id > 1 && id <= 0xFFFF) ids.add(Number(id)); };
  const range = (start, count) => { for (let n=0; n<count; n++) add(start + n); };

  for (const [,type,params] of body.matchAll(componentCalls)) {
    const component = classes.get(type);
    const args = params.split(',').map(p => p.trim());
    const first = args[0];
    if (type === 'AddonToolComponent') {
      // Craft system, inactive sprite, active sprite, cliloc.
      add(args[1]);
      add(args[2]);
      continue;
    }
    if (!type.endsWith('Component') && family(component,classes) !== 'AddonComponent') continue;
    if (type === 'DartBoard') add(first === 'false' ? 0x1E2E : 0x1E2F);
    else if (literal.test(first)) add(first);
    else if (first.endsWith('+ offset')) {
      for (const [,offset] of body.matchAll(/\boffset\s*=\s*(\d+)/g)) add(parseInt(first) + Number(offset));
    } else if (first.includes('?')) {
      const match = first.match(/\?\s*(0x[\da-f]+|\d+)\s*:\s*(0x[\da-f]+|\d+)$/i);
      if (match) { add(match[1]); add(match[2]); }
    } else if (type.startsWith('Internal')) {
      // These nested types share names across several unrelated source files.
      add(constructorArt({className:type, body}));
    } else if (component) {
      add(constructorArt(component));
    }
    if (pairedArt.has(type)) add(args[1]);
  }

  const helper = /\b(?:GetComponent|Add(?:Hued|Complex|Generator)?Component)\s*\(\s*(?:(?:\(BaseAddon\)\s*)?this\s*,\s*)?(0x[\da-f]+|\d+)\s*,/gi;
  for (const [,id] of body.matchAll(helper)) add(id);
  // Only the first field of a blueprint row is art. Offsets and hues follow.
  const table = /int\s*\[\s*,\s*\]\s*(?:m_AddOnSimpleComponents|m_(?:East|South)Info|_(?:East|South)(?:Large|Small))\s*=\s*(?:new\s+int\s*\[\s*,\s*\])?\s*\{([\s\S]*?)\}\s*;/g;
  for (const [,rows] of body.matchAll(table)) {
    for (const [,id] of rows.matchAll(/\{\s*(0x[\da-f]+|\d+)\s*,/gi)) add(id);
  }
  let counter = Number(body.match(/\bint\s+itemID\s*=\s*(0x[\da-f]+|\d+)\s*;/i)?.[1]);
  if (counter) {
    if (/^GiantWeb\d+$/.test(d.className)) range(counter, Number(body.match(/\bint\s+count\s*=\s*(\d+)/)?.[1]));
    else for (const [,exp] of body.matchAll(/new AddonComponent\((itemID\+\+|\+\+itemID)\)/g)) {
      add(exp.startsWith('++') ? ++counter : counter++);
    }
  }

  switch (d.className) {
    case 'ShameWall':
      // ShameGenerator supplies a point-to-sprite dictionary for each wall.
      for (const [,id] of (classes.get('ShameGenerator')?.body ?? '').matchAll(/dictionary\[new Point3D\([^)]+\)\]\s*=\s*(\d+)/g)) add(id);
      break;
    case 'TreeStump':
      for (const [,id] of (classes.get('TreeStumpDeed')?.body ?? '').matchAll(/m_ItemID\s*=\s*(0x[\da-f]+)/gi)) add(id);
      break;
    case 'MiniHouseAddon':
      for (const [,params] of (classes.get('MiniHouseInfo')?.body ?? '').matchAll(/new MiniHouseInfo\(([^)]+)\)/g)) {
        const [first, ...rest] = params.split(',').map(Number);
        if (first > 0xFFFF) rest.forEach(add);
        else range(first, rest[0]);
      }
      break;
    case 'CityBanner':
      for (const [,id] of body.matchAll(/BannerInfo\[City\.\w+\]\s*=\s*new int\[\]\s*\{\s*(0x[\da-f]+)/gi)) {
        add(id);
        add(Number(id)+9);
      }
      break;
    case 'VvVAltar':
      for (const [,row] of body.matchAll(/new int\[\]\s*\{\s*([\d,\s]+)\}/g)) {
        for (const id of row.split(',')) range(Number(id), 4);
      }
      break;
    case 'HuntTrophyAddon':
      // HuntingTrophyInfo marks the two-tile trophies with a separate east ID.
      for (const [,south,east] of (classes.get('HuntingTrophyInfo')?.body ?? '').matchAll(/new HuntingTrophyInfo\([^\n]+?\),\s*(0x[\da-f]+),\s*(0x[\da-f]+),/gi)) {
        range(Number(south), 2);
        range(Number(east), 2);
      }
      break;
    case 'GingerBreadHouseAddon': range(0x2BE5, 3); break;
    case 'SheepStatue': range(0x4A94, 2); break;
  }
}

export function addonAppearance(d, classes) {
  const root = family(d, classes);
  if (!root) return;
  if (root !== 'BaseAddon') return visibleArt(d,classes);
  const ids = new Set();
  const seen = new Set();
  for (let x = d; x && x.className !== root && !seen.has(x.className); x = classes.get(x.baseName)) {
    seen.add(x.className);
    if (d.className === 'ContestMiniHouse' && x.className === 'MiniHouseAddon') {
      // Malas Mountain Pass and Church at Night are the contest reward plans.
      for (const id of [0x2316,0x2315,0x2314,0x2313,0x2318,0x2317,0x2319]) ids.add(id);
    } else addParts(x, classes, ids);
  }
  if (!ids.size) return {artId:0, servuoArt:{kind:'parameter',
    note:'The add-on receives its component list at placement.'}};
  return {artId:0, servuoArt:{kind:'components',
    note:'The invisible add-on displays its components. These are the distinct part graphics across layouts.',
    ...componentArt(ids)}};
}
