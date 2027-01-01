import { Assets, Container, FillGradient, Graphics, Sprite } from 'pixi.js';
import { paintPuzzleGrid } from './puzzle-tiles.js';
import { Button } from './controls/button.js';
import { CheckerTrans } from './controls/checker-trans.js';
import { CroppedText } from './controls/cropped-text.js';
import { ResizePic } from './controls/resize-pic.js';
import { fitLabel } from './fit-label.js';
import { fitWorkbench } from './gm-land-frame.js';
import { audio } from '../managers/audio-manager.js';
import { profile } from '../managers/profile-manager.js';
import { tooltips } from '../managers/tooltip-manager.js';
import { themeFor } from './voyage.js';

// These are skins for the stock layouts, not a second path for commands.
// No URLs or cue names come from a server-supplied string.
const secondAtlas = ['prospect','orchard','convoy','masque','lifeline','fair','orrery','deepways','vigil'];
const volumes = new Map([
  ...secondAtlas.map((name, i) => [0x56a50101 + i, [600, 496, 133, name]]),
  [0x50555a4c, [600, 496, 133, 'puzzles']],
  [0x42454c4c, [600, 496, 133, 'bell']],
  [0x56454e54, [600, 496, 133, 'atlas']],
  [0x4f415448, [600, 496, 133, 'oaths']],
  [0x48454952, [600, 496, 133, 'heirlooms']],
  [0x43524557, [570, 456, 53, 'crew']],
  [0x57494c44, [592, 472, 76, 'wildsong']],
  [0x48454152, [592, 472, 76, 'hearth']],
]);

export function ventureArt(info) {
  const volume = volumes.get(info.gumpSerial);
  if (!volume) return null;
  const [width, height, header, base] = volume;
  const [heading = '', title = ''] = info.textLines ?? [];
  if (base === 'puzzles' && !heading.startsWith('PUZZLE TRAILS   /   ')) return null;
  if (base === 'bell' && !heading.startsWith('THE BELL BELOW   /   ')) return null;
  if (base === 'atlas' && !heading.startsWith('VENTURE ATLAS   /   ')) return null;
  if (base === 'oaths' && !heading.startsWith('OATHS   /   ')) return null;
  if (base === 'heirlooms' && !heading.startsWith('HEIRLOOMS   /   ')) return null;
  if (secondAtlas.includes(base) && !heading.startsWith(base.toUpperCase() + '   /   ')) return null;
  let art = base, cue;
  if (base === 'puzzles' && heading.endsWith('ENDING')) cue = 'spark';
  if (base === 'atlas' && heading.endsWith('SKY HARBOUR')) art = 'skyship';
  if (base === 'atlas' && heading.endsWith('PASSPORT')) art = 'ledger';
  if (base === 'bell') {
    const section = heading.split('   /   ')[1];
    if (['THE CITY', 'THE REEF', 'THE INN', 'CHARTS'].includes(section)) art = 'city';
    if (section === 'THE FORGE') { art = 'forge'; cue = 'winch'; }
    if (['THE PIER', 'THE BELL'].includes(section)) cue = 'bell';
    if (['RETURN', 'MEMORY'].includes(section)) {
      art = title === 'A borrowed breath' ? 'bell' : title === 'The city that swims' ? 'city' : 'dawn';
      if (section === 'RETURN') cue = art === 'bell' ? 'bell' : 'spark';
    }
  }
  if (base === 'atlas' && heading.endsWith('FIELD SERVICES')) art = 'port';
  if (base === 'atlas' && / {2}(STORY|STORIES)$/.test(heading)) art = 'stories';
  return { width, height, header, art, cue };
}

function typeset(c, hue, size, weight) {
  const label = c._label;
  label.setHue(hue);
  label.setTypography(size, weight);
  fitLabel(label, c._rawText, c.width / .88);
  label.node.scale.set(Math.min(1, c.width / Math.max(1, label.width)), Math.min(1, c.height / Math.max(1, label.height)));
  label.node.y = Math.max(0, Math.floor((c.height - label.height) / 2) - 1);
}

function buttonFace(button, text, base, brass, accent, footer) {
  const { x, y } = button;
  const width = text.width + text.x - x;
  const fill = footer ? 0x392c22 : 0x112d35;
  base.roundRect(x - 3, y - 2, width, 27, 4).fill(fill).stroke({ color: footer ? brass : accent, alpha: .36, width: 1 });
  typeset(text, footer ? 0xffdf9a : 0xf1f6f2, 14, 600);
  button.hitTest = (px, py) => px >= -3 && px < width - 3 && py >= -2 && py < 25;
  button._wrap.visible = false;
  text.acceptMouseInput = false;
  const glyph = button.node.addChild(new Graphics());
  glyph.eventMode = 'none';
  const draw = active => {
    glyph.clear();
    if (active) glyph.roundRect(-3, -2, width, 27, 4).fill({ color: accent, alpha: .17 }).stroke({ color: accent, width: 1 });
    glyph.poly([6, 12, 14, 4, 22, 12, 14, 20], true).stroke({ color: active ? accent : brass, width: 1.4 });
    glyph.poly([12, 8, 17, 12, 12, 16], true).fill(active ? 0xffffff : brass);
  };
  draw(false);
  const clipped = text._label._cachedText !== text._rawText;
  button.onMouseEnter = event => {
    draw(true);
    if (clipped && event) tooltips.showText(event.clientX, event.clientY, text._rawText);
  };
  button.onMouseLeave = () => { draw(false); if (clipped) tooltips.scheduleHide(80); };
}

let shade;
export function decorateVenture(gump, info) {
  const spec = ventureArt(info);
  if (!spec) return;
  const { width: w, height: h, header, art, cue } = spec;
  const [back, checker] = gump.children;
  if (!(back instanceof ResizePic) || back.gumpId !== 5054 || back.x || back.y || back.width !== w
    || back.height !== h || !(checker instanceof CheckerTrans)) return;
  fitWorkbench(gump);
  if (profile.get('ui.illustratedGumps') === false) return;
  if (cue) void audio.playVentureCue(cue);
  const [, brass, accent] = themeFor(profile.get('ui.theme'));
  const layer = new Container();
  layer.eventMode = 'none';
  gump.node.addChildAt(layer, gump.node.getChildIndex(checker.node) + 1);
  const base = layer.addChild(new Graphics());
  base.roundRect(1, 1, w - 2, h - 2, 9).fill(0x061117).stroke({ color: brass, width: 1.7 })
    .roundRect(6, 6, w - 12, h - 12, 6).fill(0x0a1a21).stroke({ color: brass, width: 1, alpha: .4 });
  const scene = layer.addChild(new Container());
  const mask = layer.addChild(new Graphics().roundRect(8, 8, w - 16, header - 8, 4).fill(0xffffff));
  scene.mask = mask;
  shade ??= new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 1, y: 0 },
    colorStops: [{ offset: 0, color: '#061119ff' }, { offset: .36, color: '#081621dc' },
      { offset: .62, color: '#08162166' }, { offset: 1, color: '#06111914' }] });
  layer.addChild(new Graphics()).roundRect(8, 8, w - 16, header - 8, 4).fill(shade)
    .moveTo(13, header).lineTo(w - 13, header).stroke({ color: brass, width: 1, alpha: .65 });
  const labels = new Map();
  for (const c of gump.children) {
    if (!(c instanceof CroppedText)) continue;
    labels.set(c.x + ':' + c.y, c);
    const title = header === 133 ? c.y === 59 : c.y < 38;
    if (title) typeset(c, 0xfff0cb, header === 133 ? 21 : 17, 700);
    else if (c.y < header) typeset(c, c.y === 26 ? 0xffd185 : 0xbcf9ed, 14, 600);
    else typeset(c, c.y === 149 || c.y === 448 ? 0xffda96 : 0xebf1ef, 14, 500);
  }
  const tiles = art === 'puzzles' ? paintPuzzleGrid(gump,labels,base,typeset) : null;
  for (const c of gump.children) {
    if (!(c instanceof Button) || !c.buttonId || tiles?.has(c)) continue;
    const label = labels.get((c.x + 34) + ':' + c.y) ?? labels.get((c.x + 33) + ':' + c.y);
    if (label) buttonFace(c, label, base, brass, accent, c.y >= h - 60);
  }
  const token = gump.captureAsyncGeneration();
  Assets.load('/custom/ventures/' + art + '.webp').then(texture => {
    if (!texture || texture.destroyed || scene.destroyed || !gump.asyncGenerationValid(token)) return;
    const sprite = scene.addChild(new Sprite(texture));
    const offset = { bell: .62, city: .23, forge: .54, crew: .36, port: .52, wildsong: .48 };
    sprite.scale.set((w - 16) / texture.width);
    sprite.position.set(8, 8 - (sprite.height - header + 8) * (offset[art] ?? .5));
  }).catch(() => { /* Keep the same buttons and solid background offline. */ });
}
