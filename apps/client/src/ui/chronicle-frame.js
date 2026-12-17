import { Assets, Container, FillGradient, Graphics, Sprite } from 'pixi.js';
import { Label } from './controls/label.js';
import { CroppedText } from './controls/cropped-text.js';
import { ResizePic } from './controls/resize-pic.js';
import { CheckerTrans } from './controls/checker-trans.js';
import { lighthouseScene, themeFor } from './voyage.js';
import { profile } from '../managers/profile-manager.js';
import { decorateSilverglass } from './silverglass.js';
import { decorateArcaneStage } from './arcane-stage-frame.js';
import { decorateWorkbench, fitWorkbench, workbenchPage } from './gm-land-frame.js';
import { decorateSalon, isSalon } from './salon-frame.js';

// Only our standard chronicles use this skin. A shard override with a
// different background or size keeps its authored layout and appearance.
const volumes = new Map([
  [0x48455244, [570, 438, 78, 'noticeboard']],
  [0x4d494e43, [570, 438, 78, 'valley-at-dawn']],
  [0x46524e54, [604, 486, 80, 'seven-ports']],
  [0x41535452, [592, 468, 94, 'astral-archive']],
  [0x474d4c42, [530, 480, 88, 'green-acres']],
  [0x54494445, [558, 390, 58, 'vesper-night']],
  [0x534b5953, [558, 390, 58, 'astral-archive']],
  [0x57415443, [558, 390, 58, 'seven-ports']],
  [0x59415244, [590, 428, 71, 'vesper-night']],
  [0x56455350, [520, 434, 74, 'vesper-night']],
  [0x43495649, [542, 438, 74, 'seven-ports']],
  [0x57415946, [590, 456, 49, 'noticeboard']],
  [0x414d4252, [535, 430, 51, 'vesper-dawn']],
  [0x4b494e53, [562, 458, 78, 'mentor']],
]);
let shade;
// Keep every server-owned button in place. Only skin the fixed 4×4 archive layout.
function decorateArchive(children, base, brass, accent) {
  const at = new Map(children.map((child) => [child.x + ':' + child.y, child]));
  const rooms = Array.from({ length: 16 }, (_, i) => {
    const x = 22 + (i % 4) * 78,
      y = 115 + Math.floor(i / 4) * 63;
    return { x, y, tile: at.get(x + ':' + (y + 24)), handle: at.get(x + 13 + ':' + y) };
  });
  if (!rooms.every((r) => r.tile instanceof CroppedText && r.tile.width === 72)) return;
  for (const { x, y, tile, handle } of rooms) {
    const fog = tile._rawText === '?';
    const here = handle?._rawText === 'YOU';
    const open = handle && !(handle instanceof CroppedText);
    const color = here ? brass : open ? accent : 0x739299;
    const cx = x + 29;
    base
      .roundRect(x - 6, y - 6, 70, 56, 5)
      .fill(here ? 0x3c3020 : open ? 0x12323a : 0x0b171f)
      .stroke({ color, alpha: here || open ? 0.9 : 0.24, width: 1 });
    if (fog) {
      base
        .poly([cx - 9, y + 13, cx - 2, y + 7, cx + 3, y + 14, cx + 10, y + 9], false)
        .stroke({ color, alpha: 0.4, width: 1 });
      for (const [dx, dy] of [
        [-9, 13],
        [-2, 7],
        [3, 14],
        [10, 9],
      ])
        base.circle(cx + dx, y + dy, 1.3).fill(color);
    } else if (here || open) {
      base
        .moveTo(x + 5, y + 49)
        .lineTo(x + 52, y + 49)
        .stroke({ color, width: 2 });
    }
    if (handle instanceof CroppedText) {
      handle._label.setHue(color);
      handle.setPosition(Math.round(cx - handle._label.width / 2), y + 2);
    }
    tile._label.setHue(fog ? 0x82969c : here ? 0xffdda3 : open ? 0x93f1db : 0xe9edec);
    tile.setPosition(Math.round(cx - tile._label.width / 2), y + 24);
  }
}
// Repeat the server's text cues below the two standard gump buttons. The
// frieze is decorative only. Classic clients receive the full instructions.
function watchFrieze(g, lines, brass, accent) {
  const y = 335;
  g.moveTo(56, y).lineTo(502, y).stroke({ color: brass, width: 1, alpha: 0.4 });
  for (let i = 0; i < 3; i++) {
    const x = 139 + 140 * i;
    const lit = lines[i + 2]?.endsWith('    Lit');
    const ink = lit ? 0xffcd6c : brass;
    if (lit) for (const r of [36, 26, 17, 11]) g.circle(x, y, r).fill({ color: 0xffae36, alpha: 0.08 });
    g.poly([x - 21, y, x, y - 21, x + 21, y, x, y + 21], true)
      .fill(0x0b191d)
      .stroke({ color: ink, width: 1, alpha: lit ? 1 : 0.6 });
    g.poly([x - 6, y - 5, x + 6, y - 5, x + 4, y + 7, x - 4, y + 7], true)
      .fill(lit ? 0xffbb4a : 0x203337)
      .stroke({ color: ink, width: 1.3 });
    g.poly([x - 8, y - 6, x, y - 13, x + 8, y - 6], true).fill(ink);
    g.moveTo(x - 6, y + 9)
      .lineTo(x + 6, y + 9)
      .stroke({ color: ink, width: 2 });
    if (lit) g.ellipse(x, y + 1, 2.4, 5).fill(0xfff9cd);
  }
  for (const x of [56, 502]) g.poly([x - 4, y, x, y - 4, x + 4, y, x, y + 4], true).fill(accent);
}
export function decorateChronicle(gump, info) {
  if (info.gumpSerial === 0x41524353) return decorateArcaneStage(gump, info);
  const workbench =
    info.gumpSerial === 0x474d4c42 &&
    gump.children[0]?.width === 610 &&
    info.textLines?.[0]?.startsWith('GM Land   /   ') &&
    workbenchPage(gump.children);
  const salon = info.gumpSerial === 0x48414952 && isSalon(gump.children, info);
  const volume = salon
    ? [560, 452, 90, 'drawing-room']
    : workbench
      ? [610, 500, 82, workbench.art]
      : volumes.get(info.gumpSerial);
  if (!volume) return decorateSilverglass(gump, info);
  const [w, h, header, art] = volume;
  const [back, checker] = gump.children;
  if (
    !(back instanceof ResizePic) ||
    back.width !== w ||
    back.height !== h ||
    back.x ||
    back.y ||
    back.gumpId !== 5054 ||
    !(checker instanceof CheckerTrans)
  )
    return;
  if (workbench || salon) fitWorkbench(gump);
  if (profile.get('ui.illustratedGumps') === false) return;
  const [ink, brass, accent, panel] = themeFor(profile.get('ui.theme'));
  const layer = new Container();
  layer.eventMode = 'none';
  gump.node.addChildAt(layer, gump.node.getChildIndex(checker.node) + 1);
  const base = layer.addChild(new Graphics());
  base
    .roundRect(1, 1, w - 2, h - 2, 8)
    .fill(0x04090c)
    .stroke({ color: brass, width: 1.6 });
  base
    .roundRect(5, 5, w - 10, h - 10, 6)
    .fill(ink)
    .stroke({ color: brass, alpha: 0.4, width: 1 });
  base.roundRect(9, 9, w - 18, header - 10, 4).fill(panel);
  const artLayer = layer.addChild(new Container());
  const mask = layer.addChild(new Graphics().roundRect(9, 9, w - 18, header - 10, 4).fill(0xffffff));
  artLayer.mask = mask;
  const trim = layer.addChild(new Graphics());
  shade ??= new FillGradient({
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    colorStops: [
      { offset: 0, color: '#06101afa' },
      { offset: 0.43, color: '#05101ad9' },
      { offset: 1, color: '#07182529' },
    ],
  });
  trim.roundRect(9, 9, w - 18, header - 10, 4).fill(shade);
  const watch = info.gumpSerial === 0x57415443;
  const tide = watch || info.gumpSerial === 0x534b5953 || info.gumpSerial === 0x54494445;
  if (watch && info.textLines?.[0]?.endsWith('The Amber Tern') && !gump.children.some((c) => c.y >= 300))
    watchFrieze(base, info.textLines, brass, accent);
  if (tide) {
    for (const child of gump.children)
      if (child instanceof CroppedText && child.y >= 262) {
        base
          .roundRect(child.x - 41, child.y - 5, 241, 30, 4)
          .fill(panel)
          .stroke({ color: accent, alpha: 0.42, width: 1 });
      }
    for (let i = 0; i < 3; i++) {
      const r = 21 + i * 12;
      base.circle(w - 77, 141, r).stroke({ color: accent, alpha: 0.11, width: 1 });
    }
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8,
        r = i % 4 ? 30 : 49,
        px = w - 77,
        py = 141;
      base
        .poly(
          [px + 5 * Math.sin(a), py + 5 * Math.cos(a), px + r * Math.cos(a), py - r * Math.sin(a), px, py],
          true,
        )
        .fill({ color: brass, alpha: 0.13 });
    }
  }
  for (const y of [header, tide ? 210 : h - 66]) {
    trim
      .moveTo(20, y)
      .lineTo(w - 20, y)
      .stroke({ color: brass, alpha: 0.54, width: 1 });
    trim.poly([w / 2 - 5, y, w / 2, y - 3, w / 2 + 5, y, w / 2, y + 3], true).fill(brass);
  }
  for (const child of gump.children) {
    const label = child instanceof CroppedText ? child._label : child instanceof Label ? child : null;
    if (!label) continue;
    if (child.y < 35) {
      label.setHue(0xffe6af);
      if ((child.x === 24 || tide) && label.width < w * 0.69) label.setTypography(17, 700);
    } else if (tide) {
      label.setHue(child.y === 68 || child.y === 221 ? accent : child.y >= 262 ? 0xffe6af : 0xe9edec);
      if (child.y === 68) label.setTypography(15, 700);
    } else if (child.y < header) label.setHue(accent);
    else label.setHue(child.y >= h - 60 ? 0xf2d6a5 : 0xe9edec);
  }
  if (info.gumpSerial === 0x41535452 && art === 'astral-archive') decorateArchive(gump.children, base, brass, accent);
  if (salon) decorateSalon(gump.children, layer.addChild(new Graphics()), brass, accent, panel);
  let field;
  if (workbench) {
    // Reuse the header texture at low opacity behind the right-hand page.
    // All command labels and buttons are drawn above it, including offline.
    field = layer.addChild(new Container());
    field.mask = layer.addChild(new Graphics().roundRect(170, 88, 424, 341, 5).fill(0xffffff));
    field.alpha = 0.19;
    const surface = layer.addChild(new Graphics());
    decorateWorkbench(gump.children, surface, panel, brass, accent, workbench);
  }
  const token = gump.captureAsyncGeneration();
  const story =
    !workbench &&
    art === 'astral-archive' &&
    info.textLines?.[2]?.startsWith('Chronicle   /') &&
    gump.children.some(
      (c) => c instanceof CroppedText && c.x === 24 && c.y === 107 && c._rawText === info.textLines[2],
    );
  const id =
    story && info.textLines[3] === 'Daybreak'
      ? 'vesper-dawn'
      : story || (!workbench && art === 'astral-archive' && /the drowned crossing/i.test(info.textLines?.[0]))
        ? 'drowned-crossing'
        : (lighthouseScene(info) ?? art);
  if (story) {
    mask
      .clear()
      .roundRect(9, 9, w - 18, 186, 4)
      .fill(0xffffff);
    const veil = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      colorStops: [
        { offset: 0, color: '#06101afa' },
        { offset: 0.48, color: '#05101abf' },
        { offset: 1, color: '#07182508' },
      ],
    });
    trim.roundRect(9, header, w - 18, 195 - header, 4).fill(veil);
  }
  Assets.load('/custom/ui/' + id + '.webp')
    .then((texture) => {
      if (!texture || texture.destroyed || !gump.asyncGenerationValid(token) || artLayer.destroyed) return;
      const image = artLayer.addChild(new Sprite(texture));
      image.scale.set((w - 18) / texture.width);
      image.x = 9;
      image.y = 9 - (image.height - (story ? 186 : header - 10)) * (id.startsWith('vesper') ? 0.14 : 0.37);
      if (field) {
        const scene = field.addChild(new Sprite(texture));
        scene.scale.set(Math.max(424 / texture.width, 341 / texture.height));
        scene.position.set(170 + (424 - scene.width) * 0.66, 88 + (341 - scene.height) / 2);
      }
    })
    .catch(() => {
      /* The underlying header remains readable while offline. */
    });
}
