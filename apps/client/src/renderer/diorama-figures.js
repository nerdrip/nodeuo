import { canRenderWearables, isDeadBody, raceForBody } from '../shared/bodies.js';
import { staticEntry } from '../shared/tiledata.js';
import { FLAG_LIGHT_SRC, FLAG_PARTIAL_HUE } from '../shared/tiledata-flags.js';
import { swatch } from './diorama-dye.js';
export { swatch };
import { MAX_CARRIED } from './diorama-light-field.js';
import { mobilePosition } from './diorama-walk.js';
import { rig, tint } from './diorama-craft.js';
import { bestiaryKind, drawBestiary, gargoyleFeatures } from './diorama-bestiary.js';
import { mountInfoForItem } from '../shared/mount-data.js';
import { hinge, motion, walkingPose } from './diorama-skeleton.js';
import { anatomy } from './diorama-anatomy.js';
import { raider } from './diorama-raiders.js';
import { fittedJerkin } from './diorama-tailoring.js';
import { drapedSkirt, fittedTorso, fittedApron, metalFinish } from './diorama-couture.js';
import { throat, baseLayer, bareArm, bareLeg, bareFoot, upperSleeve, foldedWings } from './diorama-human.js';
import { horseBarrel, horseMask } from './diorama-field-anatomy.js';
import {
  bendNeck,
  equinePose,
  saddleRise,
  riding,
  reins,
  reinEnd,
  saddleTrim,
  stirrup,
} from './diorama-saddle.js';
import { face, locks, facialHair, templeLocks } from './diorama-portrait.js';
import { beardStyle, hairStyle, headCover } from './diorama-hair-styles.js';
import { robeCoversHead } from './mobile-layer-order.js';
import { hairstyle, whiskers } from './diorama-human-hair.js';
import { drawHandOverride } from './diorama-hand-model.js';
import { armTarget, beltDetails, swingStyle } from './diorama-action.js';
import { worldCastTarget, palmSeal } from './diorama-signs.js';
import { topple } from './diorama-fall.js';
import { visualLabel } from './diorama-species.js';
import { visualTrait } from './diorama-insignia.js';
import { bodyMark } from './diorama-breeds.js';
import { legWear, shoes } from './diorama-footwear.js';
import { footHeight, shoePlane, soleGeometry, supportHeight } from './diorama-footing.js';
import { costumeFor, dressed, accents, pumpkin, fan } from './diorama-costumes.js';
import { hand, sleeve, wristAt } from './diorama-hand.js';
import { armMetal, LEATHER, wearSurface } from './diorama-outfit.js';
import { carry, gripPitch, gripStyle, wield } from './diorama-grip.js';
import { adjustPalm } from './diorama-poise.js';
import { isFolio, openFolio } from './diorama-folio.js';
import {
  armament,
  baldric,
  coiffure,
  cuirass,
  mantle,
  moonArc,
  shoulderWear,
  wristWear,
  neckWear,
  headWear,
  fabric,
  satchel,
  lantern,
  isLantern,
  litLantern,
} from './diorama-wardrobe.js';
import {
  cameraSteed,
  crest,
  drawSteed,
  mountBody,
  mountBuild,
  mountColour,
  mountKind,
} from './diorama-steeds.js';

const iron = 0x626461,
  brass = 0xb68f52,
  leather = 0x523725;
const colours = [0x475358, 0x726049, 0x793f38, 0x374039, 0x54454c, 0x614332];

// UO animation groups are body-specific. Only use these for humanoids.
export function gestureKind(action) {
  if (['parry', 'block', 'flyBlock', 76].includes(action)) return 'block';
  if (action === 'dodge') return 'dodge';
  if ([16, 17, 77, 'cast', 'castArea', 'flyFire'].includes(action)) return 'cast';
  if ([18, 19, 27, 28, 'rideAttackBow', 'attackBow', 'attackXbow', 'archery'].includes(action))
    return 'archery';
  return [
    9,
    10,
    11,
    12,
    13,
    14,
    26,
    64,
    'attack',
    'attack2H',
    'attack2HWide',
    'attack2HJab',
    'attackUnarmed',
    'attackUnarmed2',
    'rideAttack',
    'flyAttack',
  ].includes(action)
    ? 'attack'
    : null;
}

const spellAnimation = new Set([
  'dragon',
  'demon',
  'lich',
  'wraith',
  'elemental',
  'orc',
  'gargoyle',
  'skeleton',
  'ratman',
  'lizardman',
  'goblin',
  'terathan',
  'humanoid',
  'gazer',
  'wisp',
]);
function animationKind(species, humanoid, a) {
  if (a === 'flyGetHit' || a === 71 || a === 'getHit' || a === 'hit' || (humanoid ? a === 20 : a === 13))
    return 'hit';
  if (humanoid) return gestureKind(a);
  if (a === 'attack' || a === 'flyAttack' || a === 4 || a === 5 || a === 6) return 'attack';
  if ((a === 12 || a === 'cast') && spellAnimation.has(species)) return 'cast';
  return null;
}
export function sampleFigure(m, world, assets, origin, anim, now, active) {
  const p = mobilePosition(m, now);
  const body = m.body || m.bodyId || 0;
  const self = m.serial != null && m.serial === world.player?.serial;
  const ghost = isDeadBody(body) || (!!m.dead && (canRenderWearables(body) || self));
  const vessel = !self && world.maritime?.ghostShip;
  const mariner =
    vessel &&
    vessel.map === origin.map &&
    vessel.intensity > 0 &&
    (body === 402 || ((body === 400 || body === 401) && m.equipment?.get?.(22)?.itemId === 0x1f03)) &&
    Math.abs(vessel.x - p.x) < 2 &&
    Math.abs(vessel.y - p.y) < 4 &&
    Math.abs(p.z - vessel.z - 3) < 1;
  const humanoid = ghost || canRenderWearables(body);
  const gear = {};
  // Transformed characters retain their real inventory on the server.
  // Do not sample clothing, hair or a mount while showing a creature body.
  if (humanoid && !ghost) {
    for (const [layer, item] of m.equipment ?? []) {
      if (!item || layer < 1 || layer > 25 || layer === 21) continue;
      const id = item.itemId ?? item.artId;
      const meta = staticEntry(assets?.tiledata, id);
      gear[layer] = { id, color: swatch(assets, item.hue), name: meta?.name?.toLowerCase() ?? '' };
      if (item.hue & 0x3fff) {
        gear[layer].hue = item.hue;
        if (meta?.flags & FLAG_PARTIAL_HUE) gear[layer].partialHue = true;
      }
      const hp = item.durability ?? item.hits,
        max = item.maxDurability ?? item.hitsMax;
      if (Number.isFinite(hp) && Number.isFinite(max) && max > 0 && hp >= 0 && hp < max * 0.4)
        gear[layer].wear = hp < max * 0.15 ? 2 : 1;
      if (layer <= 2 && meta?.flags != null && isLantern(gear[layer]))
        gear[layer].lit = !!(meta.flags & FLAG_LIGHT_SRC);
      if (layer === 25) gear[layer].body = mountInfoForItem(id)?.body ?? meta?.animId;
    }
  }
  const visualKey =
    !ghost &&
    !self &&
    (m.visualBody == null || m.visualBody === body) &&
    typeof m.visualKey === 'string' &&
    /^[a-z0-9][a-z0-9-]{0,95}$/.test(m.visualKey)
      ? m.visualKey
      : undefined;
  const label =
    self || (m.visualBody != null && m.visualBody !== body) ? undefined : visualLabel(m.name, visualKey);
  const species = humanoid ? undefined : bestiaryKind(body, label);
  const pack = humanoid && !ghost && m.equipment?.get?.(21);
  // Some shards send only a short swing or an effect. Use its duration
  // when available, otherwise retain the ordinary sprite animation groups.
  const cue = !ghost && Number.isFinite(active?.t) && animationKind(species, humanoid, active.kind);
  const action = ghost ? null : cue || animationKind(species, humanoid, anim?.action);
  const close = (p.x - origin.ox) ** 2 + (p.y - origin.oz) ** 2 <= 64;
  const posed = action || (close && (gear[20] || gear[25] || species || raceForBody(body) === 'gargoyle'));
  const dir = (m.direction ?? m.dir ?? 0) & 7;
  // Signed height change along the current step in model units. Never
  // sample underlying terrain through bridges, roofs or upper-storey floors.
  const slope =
    p.moving && m.offsetEndAt > now
      ? (m.offsetStartY - 22 * (m.moveSortStartRow - m.moveSortEndRow)) / 28
      : 0;
  const grade = slope && Number.isFinite(slope) ? Math.max(-0.65, Math.min(0.65, slope)) : undefined;
  return {
    x: p.x - origin.ox,
    y: (p.z - origin.height) / 7,
    z: p.y - origin.oz,
    self,
    serial: m.serial,
    dir,
    body,
    hue: m.hue ?? 0,
    color: swatch(assets, m.hue),
    humanoid,
    species,
    visualKey,
    activity: typeof m.activity === 'string' ? m.activity : undefined,
    gazeSerial: m.gazeSerial || undefined,
    seat: m.seat ? true : undefined,
    grade,
    running: (p.moving && m.moveRunning) || undefined,
    trait: humanoid ? undefined : visualTrait(species, label),
    mark: !humanoid && !mountKind(body) ? bodyMark(species, label) : undefined,
    variant: species === 'humanoid' ? costumeFor(body, label) : undefined,
    corvid: species === 'bird' && (body === 7 || /\b(crow|raven)\b/i.test(label ?? '')),
    pack: pack ? { id: pack.itemId, color: swatch(assets, pack.hue) } : null,
    ghost,
    ...(mariner && { mariner: true }),
    mounted: !!gear[25],
    gear,
    action,
    style: humanoid && action === 'attack' ? swingStyle(anim?.action, gear) : undefined,
    frame: cue ? Math.round(24 * Math.min(1, Math.max(0, active.t))) : posed ? anim?.frame | 0 : 0,
    frames: cue ? 24 : posed ? anim?._frameCount | 0 : 0,
    actionTint: cue === 'cast' ? active.tint : undefined,
    school: cue === 'cast' ? active.school : undefined,
    release: cue === 'cast' ? active.release : undefined,
    warMode: humanoid && !ghost && !!m.warMode,
    ...walkingPose(p, dir, m.moveRunning),
  };
}
export function carriedLights(people) {
  const lamps = [];
  const me = people[0];
  for (const m of people) {
    if (m.ghost || !m.humanoid || !(litLantern(m.gear?.[2]) || litLantern(m.gear?.[1]))) continue;
    const d = (m.x - me.x) ** 2 + (m.z - me.z) ** 2 + (m.y - me.y) ** 2;
    lamps.push({ self: m.self, x: m.x, y: m.y + (m.mounted ? 1.77 : 0.92), z: m.z, d });
  }
  if (lamps.length > MAX_CARRIED) {
    lamps.sort((a, b) => a.d - b.d);
    lamps.length = MAX_CARRIED;
  }
  return lamps;
}

function humanoid(g, m, stone = false) {
  const pose = motion(m);
  pose.lockSway = m.lockSway;
  pose.drag = m.drag;
  const yaw = Math.PI - ((m.dir ?? 0) * Math.PI) / 4 + (m.turn ?? 0);
  const sit = m.sitting && !m.mounted && !m.centaur && !stone;
  const takingStep = !sit && !m.centaur && !m.mounted && !m.ghost && (pose.step || pose.lift);
  const resting = m.avatarLod && !m.mounted && !sit && !m.warMode && !m.action && m.seating == null;
  // Fade the contrapposto before the first heel lifts. Keep both support
  // samples and IK on the same staggered stance, even on a sloping roof.
  const relax = resting ? Math.max(0, 1 - 4.5 * Math.abs(pose.step) - 13 * Math.abs(pose.lift)) : 0;
  const hero = m.portrait ? relax : 0;
  const lean = relax * (m.lean ?? 0);
  const strain = relax * (m.strain ?? 0);
  const warming = relax * (m.warmHands ?? 0);
  const saddle = riding(m);
  const mount = m.mounted && mountBody(m.gear?.[25]);
  const riddenHorse = mount && ['horse', 'nightmare', 'unicorn'].includes(mountKind(mount));
  const support = takingStep ? (m.support ?? 0) : 0;
  const impactFront = m.impactFront ?? 1;
  const push = m.impactPush ?? m.impactSide ?? 1;
  const sway =
    -0.018 * relax -
    0.04 * hero +
    0.023 * lean +
    (takingStep ? -pose.lift * (pose.heavy ? 0.34 : 0.19) : 0) +
    support * (m.running ? 0.016 : pose.heavy ? 0.039 : 0.029) +
    pose.evade * (m.mounted ? 0.09 : 0.247) -
    pose.guard * 0.043 +
    saddle.side +
    (m.bank ?? 0) +
    (m.saddleRoll ?? 0) +
    (m.flinch ?? 0) * push * (m.impactPush != null ? 0.129 : 0.063);
  const crouch =
    0.022 * strain +
    0.009 * warming +
    (pose.heavy ? 0.038 : 0.015) * pose.windup +
    pose.evade * 0.153 +
    pose.guard * 0.092 +
    pose.recoil * 0.105 +
    (m.brace ?? 0);
  const gait = takingStep
    ? Math.abs(pose.lift) * (m.running ? 0.32 : 0.17) - Math.abs(pose.step) * (pose.heavy ? 0.147 : 0.09)
    : 0;
  let height = (sit ? -0.358 : gait) - crouch + pose.breath * (0.008 + 0.006 * strain);
  const turn =
    0.076 * relax +
    0.106 * hero -
    0.036 * lean +
    (takingStep ? pose.step * (pose.heavy ? 0.29 : 0.42) : 0) +
    (m.action === 'attack' ? 0.183 * pose.windup - (m.style === 'jab' ? 0.14 : 0.406) * pose.attack : 0) -
    pose.guard * 0.324 +
    pose.evade * 0.522 +
    pose.recoil * (m.impactPush != null ? push * 0.254 : 0.254) +
    (m.flinch ?? 0) * push * 0.176;
  const shift =
    0.012 * relax +
    0.003 * hero +
    0.026 * strain +
    (m.pitchForward ?? 0) -
    (m.contact ?? 0) * impactFront * (m.mounted ? 0.033 : 0.057) +
    pose.attack * (m.mounted ? 0.104 : 0.071) -
    pose.recoil * 0.102 * impactFront -
    pose.guard * 0.034 -
    pose.evade * 0.093 +
    (m.mounted ? -0.035 + (m.running ? Math.abs(pose.step) * 0.18 : 0) : 0);
  const size = stone ? 1.09 : (m.size ?? 1);
  const planted = m.footing && !sit && !m.mounted && !m.ghost && !m.centaur && m.seating == null;
  const upright =
    m.detailTier != null && !m.bindSkin && !sit && !m.mounted && !m.ghost && !m.centaur && m.seating == null;
  const guard = takingStep ? 0 : pose.guard;
  const stride = pose.step + guard * 0.124 + 0.074 * relax + 0.029 * hero;
  const footX = 0.119 + guard * 0.071 + 0.008 * relax + 0.054 * hero;
  const lx = -footX + (support < 0 ? m.plantX : 0), lz = -stride + (support < 0 ? m.plantZ : 0);
  const rx = footX + (support > 0 ? m.plantX : 0), rz = stride + (support > 0 ? m.plantZ : 0);
  const left = planted
    ? supportHeight(m, lx * size, lz * size, yaw, -(m.grade ?? 0) * pose.step, -pose.lift) / size
    : 0;
  const right = planted
    ? supportHeight(m, rx * size, rz * size, yaw, (m.grade ?? 0) * pose.step, pose.lift) / size
    : 0;
  if (planted || upright) {
    // Let the pelvis follow the lower contact before the two-link knee
    // solver runs, instead of stretching a shin down to the downhill foot.
    const length2 = (upright ? 0.782 : 0.821) ** 2;
    // At rest the wardrobe camera and eye line use the authored stance.
    // Only the moving support needs the full lateral reach correction.
    const reach = Math.sqrt(Math.max(0.39, length2 - Math.min(0.26, stride * stride)));
    let leftReach = reach, rightReach = reach;
    if (support) {
      const a = (lz + 0.016 - shift) ** 2 + (lx + 0.098 - sway) ** 2;
      const b = (rz + 0.016 - shift) ** 2 + (rx - 0.098 - sway) ** 2;
      leftReach += Math.abs(support) * (Math.sqrt(Math.max(0.39, length2 - a)) - reach);
      rightReach += Math.abs(support) * (Math.sqrt(Math.max(0.39, length2 - b)) - reach);
    }
    const limit =
      Math.min(left + Math.max(0, -pose.lift) + leftReach, right + Math.max(0, pose.lift) + rightReach) - 0.775;
    height = Math.max(height - 0.142, Math.min(height + (left + right) * 0.28, limit));
  }
  const x = m.x + sway * Math.cos(yaw) + shift * Math.sin(yaw);
  const h =
    m.y +
    saddle.rise +
    (m.mounted ? (m.seatBob ?? saddleRise(m)) + pose.breath * 0.009 - crouch * 0.31 : height);
  const z = m.z - sway * Math.sin(yaw) + shift * Math.cos(yaw);
  const r = anatomy(g, x, h, z, yaw + turn, size);
  const { taper, link, oval, block, quad, tri } = r;
  const eq = m.gear ?? {},
    statue = 0x9da7a2;
  // The local roster retains only this appearance signature. Never
  // substitute it for the full serial in picking or equipment lookup.
  const n = m.serial & 0xffff,
    step = m.stride ?? 0;
  const hat = eq[6],
    hair = eq[11],
    beard = eq[16];
  const robe = eq[22],
    chest = robe ?? eq[13] ?? (/sash|apron/.test(eq[17]?.name) ? null : eq[17]) ?? eq[5],
    apron = /apron/.test(eq[17]?.name) ? eq[17] : null;
  const metal = /plate|chain|ringmail|metal/.test(chest?.name);
  const race = raceForBody(m.body);
  const gargoyle = race === 'gargoyle' && !m.ghost && !stone;
  const skin = stone
    ? statue
    : m.ghost
      ? 0x739595
      : (m.color ?? (gargoyle ? 0x924e43 : [0xde9b6b, 0xb87454, 0xbd8660, 0x875338][n % 4]));
  const base = stone
    ? 0x838f89
    : m.ghost
      ? 0xb7d2d7
      : fabric(chest, metal ? iron : m.self ? 0x39544e : colours[n % colours.length]);
  const edge = stone ? statue : m.ghost ? 0xa9d6d7 : brass;
  const hide = stone ? 0x727d7b : m.ghost ? 0x71898e : leather;
  const pants = stone ? 0x626e70 : fabric(eq[24] ?? eq[4], 0x403443);
  const boots = stone ? hide : fabric(eq[3], 0x412b28);
  const natural = stone ? 0x798986 : [0x4c291e, 0x342118, 0x97683c, 0x7d4923][n % 4];
  const hairColor = stone ? natural : (hair?.color ?? natural);
  const hood =
    m.ghost ||
    (m.mariner && !hat) ||
    robeCoversHead(robe?.id, m.body) ||
    (!hat && robe?.name?.includes('shroud'));
  const cover = hood ? 'helm' : headCover(hat);
  const skirt = robe || eq[23] || m.ghost || stone;
  const cloth = stone
    ? 4
    : m.bindSkin
      ? (chest?.surface ?? (metal ? 16 : 15))
      : wearSurface(chest, metal ? 16 : 15);
  const feminine =
    [184, 186, 401, 606, 667].includes(m.body) ||
    ['dancer', 'dryad', 'lady', 'queen', 'thorn', 'blight'].includes(m.variant);
  const constitution =
    m.detailTier != null && !m.ghost && !stone ? Math.imul(n ^ (m.body << 12), 0x6d2b79f5) >>> 0 : null;
  const breadth = constitution == null ? 0 : ((constitution & 31) - 15.5) / 1600;
  const shoulder = (m.body === 184 ? 0.19 : feminine ? 0.178 : metal ? 0.229 : 0.208) + breadth;
  const waist =
    (feminine ? 0.142 : 0.162) +
    breadth * 0.42 +
    (constitution == null ? 0 : (((constitution >>> 8) & 15) - 7.5) / 980);
  // Small portrait and catalogue buffers also use this rig. Keep the
  // articulated joints, costume and held items, simplifying only the
  // surfaces when there is too little space for facial detail.
  const near =
    (m.detailTier == null ? m.x * m.x + m.z * m.z < 81 : m.detailTier > 0) &&
    (m.mounted || (g.remaining ?? Infinity) >= 2100);
  const premium =
    !m.compact &&
    (g.remaining ?? Infinity) >= 5200 &&
    (m.detailTier == null ? m.x * m.x + m.z * m.z < 25 : m.detailTier === 3);
  const detailed = near && !stone && (!m.mounted || premium) && !m.centaur;
  const close = detailed && (m.detailTier == null ? m.x * m.x + m.z * m.z < 16 : m.detailTier >= 2);
  const refine = premium && close && !m.ghost && m.refine && (g.remaining ?? Infinity) >= 7800;
  const lod = refine ? (m.avatarLod ?? 0) : 0;
  if (lod) r.shadeWearer(m, cover);
  // Keep the readable face and exact item layers of the middle
  // distance. Individual locks, shoulder stitching and saddle trim
  // are subpixel there. Do not simplify the hero or the offline bake.
  const simplified = !m.self && !m.bindSkin && (m.detailTier === 0 || m.detailTier === 1);
  const accessories = m.portrait || lod === 2;
  const sleeveless = lod && !chest && !eq[19];
  if (gargoyle) {
    if (lod) foldedWings(r, lod, pose, skin, feminine);
    else gargoyleFeatures(r, pose, skin, hair?.color ?? 0xb7a58c, near, cover, beard?.color);
  }

  if (!m.ghost && !m.centaur) {
    const legs = m.mounted || m.seating != null ? r : anatomy(g, m.x, m.y, m.z, yaw, size);
    for (const side of [-1, 1]) {
      const lift = Math.max(0, pose.lift * side);
      const hip =
          legs === r ? [side * 0.098, 0.89, -0.016] : [side * 0.098 + sway, 0.89 + height, -0.016 + shift],
        ride = m.mounted;
      const knee = [
        side * (ride ? 0.335 : 0.104),
        sit ? 0.507 : ride ? 0.63 : 0.51 + lift * 0.54,
        sit ? 0.376 : ride ? 0.215 : 0.035 + step * 0.5 * side + lift * 0.95 + pose.recoil * 0.134,
      ];
      const floor = planted ? (side === -1 ? left : right) : (m.grade ?? 0) * step * side;
      if (planted) knee[1] += floor * 0.49;
      const ankle = [
        (ride ? side * 0.412 : side < 0 ? lx : rx) + side * saddle.sweep * 0.126,
        (ride ? 0.241 : 0.115 + lift + floor) + (side > 0 ? 0.48 : 0.046) * saddle.sweep,
        (sit ? 0.42 : ride ? 0.054 : side < 0 ? lz : rz) -
          (side > 0 ? 0.294 : 0.053) * saddle.sweep,
      ];
      if (!skirt || ride || sit) {
        if (close || (planted && detailed)) {
          const { joint } = hinge(hip, ankle, upright ? 0.39 : 0.409, upright ? 0.394 : 0.414, [
            (ride ? 0.58 : 0.094) * side + (ride ? 0 : (m.loadSide ?? 0) * 1.54),
            0,
            1,
          ]);
          if (lod && !eq[3] && !eq[4] && !eq[24])
            bareLeg(legs, lod, skin, hip, joint, ankle, pants, side, feminine);
          else
            legWear(
              legs,
              hip,
              joint,
              ankle,
              eq,
              skin,
              pants,
              boots,
              hide,
              m.variant === 'satyr',
              refine,
              m.portrait,
            );
        } else {
          legs.link(hip, knee, 0.105, 0.081, pants, (eq[24] ?? eq[4])?.surface ?? cloth, 7);
          legs.link(knee, ankle, 0.083, 0.062, boots, stone ? 4 : (eq[3]?.surface ?? 3), 7);
          legs.link(knee, [knee[0], knee[1] - 0.084, knee[2]], 0.094, 0.09, hide, stone ? 4 : 3, 7);
        }
      }
      if (riddenHorse && !m.compact && !simplified && (m.seating == null || m.seating > 0.89))
        stirrup(legs, side, ankle);
      if (detailed) {
        let plane =
          planted &&
          close &&
          shoePlane(m, ankle[0] * size, ankle[2] * size, yaw, floor * size, Math.max(0, 1 - lift * 8));
        if (close && takingStep && lift > 0.005 && support) {
          // A swinging boot points down after toe-off, then presents its
          // heel. Cap the angle by clearance so the toe cannot dig in.
          const roll = Math.max(-lift * 3, Math.min(lift * 3, side * step * 0.59));
          plane = [plane?.[0] ?? 0, (plane?.[1] ?? 0) + roll];
        }
        if (plane) {
          const anchor = legs.point(ankle[0], ankle[1] - 0.115, ankle[2]);
          const shoe = anatomy(
            soleGeometry(g, anchor[0], anchor[1], anchor[2], yaw, plane),
            m.x,
            m.y,
            m.z,
            yaw,
            size,
          );
          if (lod && !eq[3]) bareFoot(shoe, lod, ankle, skin, side);
          else shoes(shoe, ankle, eq, boots, skin, m.variant === 'satyr', accessories);
        } else if (lod && !eq[3]) bareFoot(legs, lod, ankle, skin, side);
        else shoes(legs, ankle, eq, boots, skin, m.variant === 'satyr', accessories);
      } else {
        legs.taper(
          ankle[0],
          ankle[1] - 0.115,
          ankle[2] + 0.051,
          0.095,
          0.164,
          0.081,
          0.12,
          0.143,
          boots,
          stone ? 4 : (eq[3]?.surface ?? 3),
          6,
        );
      }
    }
  }
  if (skirt && !m.mounted) {
    const legLayer = robe ?? eq[23];
    const c = legLayer?.color ?? base,
      skirtMat = legLayer?.surface ?? cloth;
    if (sit) {
      // A seated hem drapes over the knees instead of clipping the floor.
      taper(0, 0.509, 0.407, 0.243, 0.159, 0.239, 0.128, 0.442, c, skirtMat, 8);
      link([0, 0.827, 0], [0, 0.831, 0.347], 0.196, 0.192, c, skirtMat, 9);
    } else if (detailed) {
      const swing = Math.abs(step);
      const flutter = step * 0.103 + pose.lift * 0.291 + turn * 0.076 + (m.drape ?? 0) * 0.38;
      const hem = 0.139 + swing * 0.12 + crouch;
      const depth = 0.272 + swing * 0.363;
      if (!drapedSkirt(r, m, c, skirtMat, edge, hem, depth, flutter, swing)) {
        r.profile(
          0,
          0,
          0,
          [
            [hem, 0.358, depth, -0.029, flutter],
            [0.328, 0.308, 0.231 + swing * 0.267, -0.013, flutter * 0.5],
            [0.551, 0.262, 0.186 + swing * 0.132, 0, flutter * 0.24],
            [0.784, 0.211, 0.157],
            [0.893, 0.184, 0.146],
          ],
          c,
          skirtMat,
          14,
          1,
        );
        taper(
          flutter,
          hem - 0.003,
          -0.029,
          0.365,
          depth + 0.005,
          0.356,
          depth,
          0.028,
          edge,
          16,
          14,
          -0.066 * flutter,
          0,
          0,
        );
        for (const s of [-1, 1]) {
          const a = [flutter + 0.091 * s, hem + 0.026, depth - 0.037];
          const b = [flutter * 0.5 + 0.068 * s, 0.328, 0.221 + swing * 0.267];
          const d = [0.032 * s, 0.537, 0.184 + swing * 0.132];
          quad(a, b, [b[0] + s * 0.012, b[1], b[2]], [a[0] + s * 0.016, a[1], a[2]], edge, 16);
          tri(b, d, [b[0] + s * 0.012, b[1], b[2]], edge, 16);
        }
      }
    } else {
      taper(0, 0.15, 0, 0.353, 0.294, 0.2, 0.151, 0.748, c, skirtMat, 9);
      taper(0, 0.148, 0, 0.36, 0.298, 0.352, 0.29, 0.051, edge, stone ? 4 : 16, 9);
      tri([-0.158, 0.196, 0.262], [0.158, 0.196, 0.262], [0, 0.91, 0.162], tint(c, 0.76), skirtMat);
    }
  }
  const linen = lod && !chest && !skirt;
  if (linen) baseLayer(r, lod, waist, shoulder, base, pants, feminine);
  else if (!fittedTorso(r, m, base, cloth, waist, shoulder, metal, refine)) {
    taper(0, 0.76, 0, 0.216, 0.164, 0.16, 0.137, 0.187, tint(base, 0.92), cloth, 8);
    if (detailed) {
      r.profile(
        0,
        0,
        0,
        [
          [0.9, waist + 0.022, 0.137],
          [1.012, waist, 0.134, 0.003],
          [1.102, waist + 0.009, 0.136, 0.001],
          [1.19, shoulder - 0.007, 0.154, 0.004],
          [1.259, shoulder + 0.007, 0.158, 0.004],
          [1.306, shoulder + 0.012, 0.147],
          [1.348, shoulder, 0.132],
          [1.404, 0.094, 0.084],
        ],
        base,
        cloth,
        refine ? 16 : 11,
        1,
      );
    } else {
      taper(0, 0.9, 0, waist, 0.131, shoulder, 0.153, 0.388, base, cloth, 8);
      taper(0, 1.288, 0, shoulder, 0.153, 0.123, 0.105, 0.118, base, cloth, 8);
    }
  }
  if (apron && !fittedApron(r, m, apron, hide, cloth, refine)) {
    quad(
      [-0.137, 1.313, 0.154],
      [0.137, 1.313, 0.154],
      [0.212, 0.58, 0.21],
      [-0.212, 0.58, 0.21],
      apron.color ?? hide,
      apron.surface ?? cloth,
    );
    block(0, 0.784, 0.219, 0.248, 0.108, 0.021, hide, cloth);
  }
  if (eq[20] || stone) mantle(r, m, pose, eq[20]?.color ?? tint(base, 0.82), stone);
  if (m.pack && !stone && !m.ghost && near && !gargoyle) satchel(r, m, pose);
  const outerCoat = m.detailTier >= 2 && !m.bindSkin && eq[17] && !/sash|apron/.test(eq[17].name);
  const jerkin =
    !linen &&
    !stone &&
    !m.ghost &&
    close &&
    !robe &&
    !apron &&
    !outerCoat &&
    !metal &&
    fittedJerkin(r, m, base, waist, shoulder, wearSurface(eq[13]));
  if (!linen && !stone && !m.ghost && near && !robe && !apron && !outerCoat && !jerkin)
    cuirass(r, base, metal, m);
  if (!linen) {
    const cinch = close && m.detailTier != null && !m.bindSkin && !eq[12];
    if (cinch) {
      r.profile(
        0,
        0,
        0,
        [
          [0.884, 0.221, 0.179],
          [0.946, 0.196, 0.161],
        ],
        hide,
        LEATHER,
        14,
      );
      r.profile(
        0,
        0,
        0,
        [
          [0.935, 0.203, 0.168],
          [0.941, 0.201, 0.166],
        ],
        tint(hide, 1.39),
        LEATHER,
        14,
      );
    } else taper(0, 0.884, 0, 0.203, 0.158, 0.191, 0.157, 0.069, hide, cloth, 8);
    block(0, 0.895, cinch ? 0.172 : 0.151, 0.071, 0.047, 0.029, edge, stone ? 4 : 16);
    if (!stone && !m.ghost && !m.mounted && !sit) {
      if (!accessories) block(0.171, 0.781, 0.08, 0.093, 0.15, 0.12, hide, 3);
      if (close && (g.remaining ?? Infinity) > 1890) beltDetails(r, m, pose, hide, edge);
    }
    // A diagonal strap follows the upper body, with a folded collar and
    // weathered seams. Keep the arms and bracers on the same joint chain.
    if (!m.ghost && !stone && !metal && m.detailTier != null && close) {
      if (
        !jerkin &&
        !apron &&
        !/sash|harness|amazon/.test(eq[17]?.name) &&
        (!lod || (!robe && !/dragon|scale mail/i.test(eq[13]?.name)))
      )
        baldric(r, shoulder, hide, edge, refine);
    } else if (!m.ghost && !stone && !metal) {
      for (const s of [-1, 1]) {
        const l = [-0.122, 1.301, s * 0.148],
          r = [-0.078, 1.334, s * 0.153];
        const b = [0.023, 1.102, s * 0.151],
          d = [0.061, 1.122, s * 0.146];
        quad([-0.193, 1.394, s * 0.078], [-0.148, 1.417, s * 0.102], r, l, hide, 3);
        quad(l, r, d, b, hide, 3);
        quad(b, d, [0.171, 0.925, s * 0.129], [0.113, 0.913, s * 0.145], hide, 3);
      }
      block(-0.018, 1.164, 0.158, 0.044, 0.042, 0.014, edge, 16);
      block(-0.018, 1.17, 0.166, 0.031, 0.029, 0.008, hide, 3);
    }
  }
  neckWear(r, m, base, edge, cloth, detailed);
  const archer = armament(eq) === 'archery' || m.action === 'archery';
  const spell = m.action === 'cast';
  const castT = spell ? Math.min(1, (m.frame ?? 0) / (m.frames || 8)) : 0;
  const attack = m.action === 'attack' || m.action === 'archery';
  const reach = attack ? 0.19 * pose.wave : -0.076 * pose.recoil;
  const drawHand = archer && attack ? [0.063, 1.35 + 0.061 * pose.attack, 0.404 - 0.192 * pose.attack] : null;
  const sleeveColor = robe ? base : fabric(eq[19], base);
  const plated = !stone && !robe && armMetal(eq[19]);
  const sleeveMat = m.bindSkin
    ? ((robe ?? eq[19])?.surface ?? (plated ? 16 : cloth))
    : wearSurface(robe ?? eq[19], eq[19] && !robe ? 15 : cloth);
  const cuff = plated || robe ? sleeveColor : m.bindSkin ? hide : (eq[19]?.color ?? hide);
  const cuffSurface = !m.bindSkin && (robe || eq[19]) ? sleeveMat : undefined;
  for (const side of [-1, 1]) {
    const arm = side * shoulder;
    const held = archer ? side < 0 && (eq[2] ?? eq[1]) : eq[side === 1 ? 1 : 2];
    const raised =
      held ||
      m.variant === 'dancer' ||
      (archer && !lod) ||
      spell ||
      attack ||
      m.action === 'hit' ||
      m.action === 'block' ||
      m.action === 'dodge' ||
      sit ||
      m.activity === 'working' ||
      m.activity === 'guarding' ||
      m.activity === 'reading' ||
      m.talking ||
      m.warMode ||
      m.mounted ||
      stone;
    const mode = spell && !held ? 'cast' : raised ? 'grip' : 'rest';
    let target = raised
      ? [
          arm * (spell ? 0.73 + pose.attack * 0.41 : m.mounted ? 0.79 : 1.1),
          spell ? 1.167 + pose.attack * 0.36 : attack ? 1.32 + reach : 1.081 + pose.recoil * 0.19,
          spell
            ? 0.387 + pose.attack * 0.132
            : attack
              ? 0.367 + pose.attack * (side > 0 ? 0.256 : 0.055) - reach * 0.45
              : 0.415 - 0.08 * side * step,
        ]
      : [arm * 1.26, 0.716 + step * step * 0.81, 0.077 - side * step * 0.924];
    if (!raised && relax) {
      target[0] +=
        relax * (side * ((feminine ? 0.239 : 0.254) + (side > 0 && !linen ? 0.019 : 0)) - arm * 1.26);
      target[1] += relax * (0.015 - side * 0.011);
      target[2] += relax * (0.005 - side * 0.059);
    }
    // Let one forearm lift towards the viewer. Solve the wrist at
    // the same pitch as the hand so the fingers do not hang from it.
    const offering = !raised && !m.activity && !eq[1] && !eq[2] && hero;
    const extension = attack ? pose.attack : 0;
    const style = lod ? gripStyle(held, side) : undefined;
    let pitch = gripPitch(style, extension);
    let roll = 0;
    if (offering) {
      if (side < 0) pitch = 1.074 * hero;
      target[0] += hero * (side < 0 ? -0.134 : 0.087);
      target[1] += hero * (side < 0 ? 0.248 : 0.064);
      target[2] += hero * (side < 0 ? 0.169 : 0.066);
    } else if (relax && !m.activity && !m.talking && !stone && !m.ghost) {
      if (style) carry(target, style, side, relax);
      else if (!raised) {
        target[0] -= lean * 0.014;
        target[2] += 0.013 * strain + 0.01 * lean * side;
        pitch = relax * 0.103 + 0.036 * side * lean;
        if (m.adjust) ({ pitch, roll } = adjustPalm(target, pitch, side, m.adjust));
        else if (m.gather && !warming && side === (eq[2] ? 1 : -1)) {
          // Draw the free hand towards the cloak fastening. The same
          // IK target drives the wrist and the hand. Gear always wins.
          const gather = m.gather * relax;
          target[0] += gather * (side * 0.104 - target[0]);
          target[1] += gather * (1.297 - target[1]);
          target[2] += gather * (0.226 - target[2]);
          pitch += gather * (1.19 - pitch);
        } else if (warming) {
          target[0] += warming * (side * 0.041 - target[0]);
          target[1] += warming * (1.176 + side * 0.013 - target[1]);
          target[2] += warming * (0.263 - target[2]);
          pitch += warming * (1.43 - pitch);
        }
      }
    }
    if (!stone && !m.ghost) target = armTarget(target, m, pose, side, held);
    if (spell && !m.bindSkin && !held && m.school) worldCastTarget(target, m.school, side, castT);
    const reading = spell || m.activity === 'reading';
    const book = !m.bindSkin && reading && isFolio(held);
    if (book) target = [side * 0.183, 1.128 + 0.098 * pose.attack, 0.324];
    const holding = riddenHorse && !held && !spell && !attack && !drawHand && m.seating == null;
    if (holding) target = [side * 0.148, 1.042 + pose.lift * 0.28, 0.381 - pose.step * side * 0.054];
    if (holding) {
      // Reins give a little as the horse lowers its poll. The fingers and
      // the reins always terminate at the same solved palm.
      target[0] -= (m.bank ?? 0) * 0.64;
      target[1] -= (m.seatBob ?? 0) * 0.72;
      target[2] -= (m.pitchForward ?? 0) * 0.49;
    } else if (!raised) {
      target[0] -= (m.bank ?? 0) * 0.83;
      target[2] += (m.brace ?? 0) * 1.6;
    }
    if (held && m.gripLag && !drawHand && !archer && !spell && !book && !attack && !sit) {
      target[2] += m.gripLag * side;
      target[0] -= (m.loadSide ?? 0) * 0.71;
      target[1] -= Math.abs(m.gripLag) * 0.51;
      pitch += m.gripLag * 1.57;
    }
    if (drawHand) {
      target[0] = side > 0 ? drawHand[0] : -0.067;
      target[1] = drawHand[1];
      target[2] = side > 0 ? drawHand[2] : 0.557;
    }
    const root = [arm, 1.339, 0];
    const goal = wristAt(target, side, mode, pitch, roll);
    const pole = [side * (attack ? 0.86 : 0.44), raised ? -0.91 : -0.23 - pitch * 0.7, raised ? -0.32 : -1];
    const { joint: elbow, end: wrist } = hinge(root, goal, 0.307, 0.276, pole);
    const palm = target.map((v, i) => v + wrist[i] - goal[i]);
    if (riddenHorse) {
      const frame = rig(g, m.x, m.y, m.z, yaw);
      const end = holding ? reinEnd(palm, turn, sway, h - m.y, shift) : null;
      reins(frame, m, side, end, mountBuild(mount, true));
    }
    if (sleeveless) bareArm(r, lod, skin, side, root, elbow, wrist, feminine);
    else if (close) {
      const finish = lod ? metalFinish(robe ?? eq[19], sleeveMat) : sleeveMat;
      if (lod) upperSleeve(r, root, elbow, wrist, sleeveColor, finish, lod, feminine, plated);
      else {
        const bicep = root.map((v, i) => v * 0.57 + elbow[i] * 0.43);
        r.sweep(
          [
            [root, 0.088, 0.098],
            [bicep, 0.086, 0.091],
            [elbow, 0.066, 0.07],
            [elbow.map((v, i) => v * 0.85 + wrist[i] * 0.15), 0.061],
          ],
          [1, 0, 0],
          sleeveColor,
          sleeveMat,
          7,
        );
      }
      sleeve(
        r,
        elbow,
        wrist,
        tint(sleeveColor, 0.91),
        cuff,
        finish,
        refine ? 2 : 1,
        plated,
        false,
        lod && cuffSurface != null ? finish : cuffSurface,
        (robe ?? eq[19])?.wear,
        lod,
      );
    } else {
      link(root, elbow, 0.092, 0.069, sleeveColor, sleeveMat, 6);
      link(elbow, wrist, 0.069, 0.046, tint(sleeveColor, 0.91), sleeveMat, 6);
      const band = elbow.map((a, i) => a * 0.47 + wrist[i] * 0.53);
      link(band, wrist, 0.072, 0.054, cuff, stone ? 4 : plated ? 16 : 3, 6);
    }
    if (!sleeveless)
      shoulderWear(r, m, side, arm, base, edge, hide, cloth, metal, near && !simplified, elbow);
    hand(
      r,
      palm,
      side,
      mode,
      fabric(eq[7], eq[7] ? hide : skin),
      stone ? 4 : wearSurface(eq[7], eq[7] ? LEATHER : 17),
      close ? (premium ? 3 : 1) : 0,
      pose.attack,
      refine,
      lod,
      pitch,
      roll,
    );
    wristWear(r, m, side, wrist, palm, elbow, detailed, mode);
    if (spell && !stone && !book && !m.bindSkin) {
      const radius = 0.015 + pose.attack * 0.044;
      if (close && !held && m.release && (g.remaining ?? Infinity) > 1600)
        palmSeal(r, palm, m.school, side, castT, m.actionTint ?? 0x75d4e4);
      oval(
        palm[0],
        palm[1] + 0.129,
        palm[2] + 0.087,
        radius,
        radius * 1.14,
        radius,
        m.actionTint ?? 0x75d4e4,
        18,
        5,
      );
    }
    if (held && drawHandOverride(r, palm, held, extension)) continue;
    if (book)
      openFolio(r, palm, held, side, 0.94, spell ? (m.frame ?? 0) / (m.frames || 8) : 0, m.actionTint);
    else if (side === -1 && archer) moonArc(r, palm, 1, extension, held?.color, drawHand, accessories);
    else if (held && isLantern(held)) lantern(r, palm, held, accessories);
    else if (held) wield(r, palm, held, side, extension, 1, accessories, style);
    else if (m.variant === 'dancer') fan(r, palm, side);
    else if (m.activity === 'reading' && side < 0 && !eq[1] && !m.action && detailed)
      openFolio(r, palm, { color: 0x734127 }, side, 0.83, ((m.idle ?? 0) + 1) / 2);
  }
  // Scale a jaw, cheekbones and cranial vault separately. The camera height
  // passes through the eyes. Brows and hair locks cast real silhouette shadows.
  const flesh = stone ? 4 : 17;
  if (lod) throat(r, lod, skin, feminine, linen);
  else if (premium && detailed) {
    r.profile(
      0,
      0,
      0,
      [
        [1.35, 0.084, 0.079, -0.01],
        [1.414, 0.074, 0.069, -0.005],
        [1.461, feminine ? 0.055 : 0.062, 0.061, 0.005],
        [1.497, 0.058, 0.066, 0.006],
        [1.529, 0.064, 0.073, 0.002],
      ],
      skin,
      flesh,
      10,
    );
  } else taper(0, 1.35, 0, 0.074, 0.071, 0.062, 0.063, 0.17, skin, flesh, 7, 0, 0.012, 0);
  const nod =
    m.activity === 'reading'
      ? 0.063
      : m.talking
        ? 0.018 * (m.idle ?? 0)
        : 0.032 * strain + 0.024 * warming + 0.023 * (m.adjust?.reach ?? 0);
  const gaze = (m.look ?? 0) + (m.follow ?? 0) + 0.093 * relax;
  const head =
    gaze || nod || turn || pose.recoil
      ? anatomy(
          g,
          x + Math.sin(yaw) * nod,
          h - Math.abs(nod) * 0.39 - pose.recoil * 0.021,
          z + Math.cos(yaw) * nod,
          yaw + turn * 0.56 + gaze,
          size,
        )
      : r;
  if (lod && head !== r) head.shadeWearer(m, cover);
  if (m.variant === 'pumpkin' || m.variant === 'jack') {
    pumpkin(head, skin, detailed);
    return;
  }
  face(
    head,
    m,
    skin,
    hairColor,
    race === 'elf' || m.variant === 'dryad',
    gargoyle,
    feminine,
    detailed,
    premium,
    refine,
  );
  if (m.variant) accents(head, m.variant, detailed);
  if ([184, 185, 186].includes(m.body) && !hat && !hair) {
    const plumage = m.body === 185 ? 0.231 : m.body === 186 ? 0.096 : 0.167;
    for (const s of [-1, 1]) {
      tri([s * 0.017, 1.581, 0.123], [s * 0.071, 1.586, 0.091], [s * 0.043, 1.563, 0.119], 0xbfbbab, 0);
      r.sweep(
        [
          [[s * 0.08, 1.599, -0.047], 0.017],
          [[s * 0.135, 1.674, -0.119], 0.027],
          [[s * plumage, m.body === 186 ? 1.879 : 1.763, -0.157], 0],
        ],
        [1, 0, 0],
        0xac935e,
        15,
        6,
      );
    }
  }
  const growth = beardStyle(beard);
  if (stone || (!gargoyle && growth !== 'none' && growth !== 'horns' && cover !== 'closed')) {
    if (lod) whiskers(head, m, growth, beard.color ?? natural, cover === 'helm');
    else facialHair(head, beard, natural, stone, detailed && !simplified);
  }
  if (hood && m.mariner) {
    // The drowned crew wear short salt-stained cowls over a separate
    // storm collar. Keep the rolled cloth clear of the existing head.
    const captain = m.body === 401;
    r.profile(
      0,
      0,
      0,
      [
        [1.223, 0.281, 0.187, -0.019],
        [1.298, 0.287, 0.176, -0.018],
        [1.384, 0.201, 0.145, -0.021],
        [1.425, 0.115, 0.126, -0.009],
      ],
      captain ? 0x305a60 : tint(base, 0.61),
      cloth,
      9,
      1,
    );
    oval(0, 1.565, -0.053, 0.132, 0.178, 0.117, base, cloth, 7);
    oval(0, 1.676, -0.022, 0.135, 0.074, 0.148, base, cloth, 7);
    for (const s of [-1, 1]) {
      link([s * 0.086, 1.404, 0.003], [s * 0.121, 1.549, 0.031], 0.059, 0.038, base, cloth, 5);
      link([s * 0.121, 1.549, 0.031], [s * 0.103, 1.675, 0.044], 0.038, 0.045, base, cloth, 5);
      link([s * 0.227, 1.318, 0.086], [s * 0.019, 1.242, 0.176], 0.012, 0.013, edge, 15, 4);
      if (captain) {
        r.sweep(
          [
            [[s * 0.269, 1.312, -0.03], 0.019],
            [[s * 0.278, 1.262, -0.14], 0.032],
            [[s * 0.249, 1.065, -0.194], 0.008],
          ],
          [1, 0, 0],
          edge,
          16,
          5,
        );
        oval(s * 0.238, 1.297, 0, 0.071, 0.042, 0.119, edge, 16, 6);
      }
    }
    oval(0, 1.246, 0.173, 0.027, 0.039, 0.014, captain ? 0xe9b862 : 0x95c6b7, 16, 5);
  } else if (hood) {
    taper(0, 1.303, -0.111, 0.213, 0.129, 0.117, 0.155, 0.396, base, cloth, 7, 0, 0, 0);
    oval(0, 1.707, -0.024, 0.151, 0.093, 0.19, base, cloth, 6);
    for (const s of [-1, 1]) {
      link([0.146 * s, 1.347, 0.045], [0.104 * s, 1.724, 0.08], 0.086, 0.053, base, cloth, 5);
      tri([0.116 * s, 1.757, 0.108], [0, 1.712, 0.188], [0.101 * s, 1.628, 0.154], base, cloth);
    }
  } else if (hat || stone) {
    headWear(head, m, hat, base, edge, hide, cloth, detailed, stone);
  }
  const style = hairStyle(hair);
  const underCap = cover === 'cap' && close && !m.bindSkin && (m.detailTier ?? 3) >= 2;
  if (!gargoyle && style !== 'none' && style !== 'horns' && (cover === 'none' || underCap)) {
    if (lod) hairstyle(head, m, style, hairColor, pose, feminine, underCap, { yaw: gaze - turn * 0.44, nod });
    else if (underCap) templeLocks(head, hair, hairColor, pose, refine);
    else if (!coiffure(head, hair, hairColor, pose, style))
      locks(head, hair, hairColor, pose, detailed && !simplified, premium, refine);
  }
}

// Near-camera horse is rendered in camera space. World yaw is independent
// of look direction, so the neck cannot intersect the camera on a turn.
export function drawHorseView(g, tick = 0, hue, item, actor, busy = false) {
  const body = mountBody(item),
    c = hue ?? mountColour(body);
  if (cameraSteed(g, item, tick, c, actor)) return;
  const pose = motion(actor ?? {});
  const phase = actor?.wildTick != null ? actor.wildTick * 0.14 : tick * (actor?.running ? 0.015 : 0.011);
  const travelling = !!(pose.lift || pose.step);
  const rise =
      (travelling ? (actor?.seatBob ?? saddleRise(actor ?? {})) * 0.54 : Math.sin(phase) * 0.021) -
      pose.recoil * 0.047,
    sway =
      (travelling ? (actor?.saddleRoll ?? 0) * 0.43 : Math.sin(phase * 0.5) * 0.021) +
      pose.step * 0.038 -
      pose.attack * 0.052;
  const r = anatomy(g, sway, -2.584 + rise, -0.314, Math.PI, 1.08);
  const ears = equinePose({ ...actor, mounted: true, wildTick: actor?.wildTick ?? Math.floor(tick / 83) });
  const reinsInHand =
    !busy && actor?.mounted && !actor.action && !actor.warMode && (g.remaining ?? Infinity) >= 2500;
  const riderGrip = (side) => [
    side * 0.257,
    2.003 - side * pose.step * 0.061,
    0.463 + pose.lift * side * 0.08,
  ];
  horseHead(r, c, true, true, false, ears, reinsInHand ? riderGrip : null);
  crest(r, body, true);
  if (reinsInHand) {
    // Unlike gesture meshes these hands follow the mount below the horizon,
    // so looking away never drags the straps over the crosshair.
    const gear = actor.gear ?? {};
    for (const side of [-1, 1]) {
      if (gear[side > 0 ? 2 : 1]) continue;
      const p = riderGrip(side);
      const wrist = wristAt(p, side, 'grip');
      const glove = gear[7],
        garment = gear[22] ?? gear[19] ?? gear[13] ?? gear[5];
      const metal = !gear[22] && armMetal(gear[19]);
      const elbow = [side * 0.441, 1.736, 0.042];
      sleeve(
        r,
        elbow,
        wrist,
        fabric(garment, 0x294446),
        fabric(gear[22] ?? gear[19], leather),
        wearSurface(garment),
        2,
        metal,
        false,
        gear[22] || gear[19] ? wearSurface(garment) : undefined,
        garment?.wear,
      );
      hand(
        r,
        p,
        side,
        'grip',
        fabric(glove, glove ? leather : (actor.color ?? 0xb57851)),
        wearSurface(glove, glove ? LEATHER : 17),
        2,
      );
      const buckle = [side * 0.209, 1.963, 0.411];
      r.link(p, buckle, 0.012, 0.014, leather, 3, 5);
      r.link(buckle, [side * 0.188, 1.939, 0.407], 0.018, 0.017, brass, 16, 6);
      r.link([side * 0.188, 1.939, 0.407], [side * 0.071, 1.804, 0.489], 0.013, 0.01, leather, 3, 5);
      wristWear(r, actor, -side, wrist, p, elbow, true, 'grip');
    }
  }
  // Taper the mane toward the saddle in the near field of view.
  for (let i = 0; i < 19; i++) {
    const u = i / 19,
      s = i % 2 ? -1 : 1;
    const px = Math.sin(i * 1.67) * 0.034;
    const crown = [px, 1.672 + u * 0.254, 0.522 + 0.246 * u];
    const ridge = [px + 0.055 * s, crown[1] - 0.079, crown[2] - 0.124];
    const tip = [px + 0.079 * s + ears.mane, crown[1] - 0.238, crown[2] - 0.24];
    const edge = [px + 0.041 * s, crown[1] - 0.052, crown[2] - 0.056];
    r.tri(crown, ridge, tip, tint(c, 0.45 + 0.104 * Math.sin(i * 3.788)), 27);
    r.tri(crown, edge, tip, tint(c, 0.292), 27);
  }
  for (let i = 0; i < 12; i++) {
    const u = i / 12;
    const a = [0.011, 1.315 + u * 0.415, 0.063 + u * 0.436];
    r.link(
      a,
      [0.079 * Math.sin(i * 7.7), a[1] - 0.027, a[2] - 0.176],
      0.069 - u * 0.029,
      0.008,
      tint(c, 0.309 + 0.12 * Math.sin(i * 13.4)),
      0,
      5,
    );
  }
}

function horseHead(
  { link, oval, quad, tri, taper, sweep },
  coat,
  ride,
  close,
  low,
  pose,
  riderGrip,
  portrait = false,
) {
  const mane = tint(coat, 0.365),
    muzzle = tint(coat, 0.577);
  // Mounted figures share one span with the rider. Spend detail on the
  // visible mane and ears, compensating for tack and the rider's outfit.
  const tack = low;
  if (portrait)
    sweep(
      [
        [[0, 1.083, 0.372], 0.244, 0.324],
        [[0, 1.191, 0.456], 0.242, 0.301],
        [[0, 1.356, 0.526], 0.207, 0.255],
        [[0, 1.524, 0.634], 0.162, 0.208],
        [[0, 1.672, 0.719], 0.138, 0.172],
        [[0, 1.765, 0.778], 0.121, 0.124],
      ],
      [1, 0, 0],
      coat,
      27,
      13,
    );
  else link([0, 1.129, 0.416], [0, 1.734, 0.799], 0.271, 0.133, coat, 27, 8);
  link([0, 1.134, 0.236], [0, 1.76, 0.683], 0.129, 0.085, mane, 27, 6);
  oval(0, 1.736, 0.842, 0.151, 0.193, 0.191, coat, 27, tack ? 8 : 11);
  if (portrait)
    sweep(
      [
        [[0, 1.746, 0.862], 0.143, 0.141],
        [[0, 1.728, 0.953], 0.143, 0.148],
        [[0, 1.638, 1.029], 0.121, 0.134],
        [[0, 1.563, 1.092], 0.105, 0.104],
        [[0, 1.492, 1.151], 0.098, 0.096],
        [[0, 1.455, 1.189], 0.099, 0.068],
      ],
      [1, 0, 0],
      coat,
      27,
      13,
    );
  else link([0, 1.771, 0.908], [0, 1.462, 1.186], 0.147, 0.096, coat, 27, tack ? 8 : 10);
  oval(0, 1.46, 1.181, 0.112, 0.103, 0.119, muzzle, 27, tack ? 6 : 9);
  if (!portrait) tri([-0.041, 1.868, 1.009], [0.041, 1.868, 1.009], [0, 1.499, 1.264], tint(coat, 1.41));
  for (const s of [-1, 1]) {
    const ear = [s * 0.082, 1.841, 0.768];
    const flick = pose.flick(s);
    const end = [s * (0.135 + flick * 0.056), 2.067 + s * 0.017 - flick * 0.056, 0.827 - flick * 0.138];
    const middle = [s * (0.119 + flick * 0.036), 1.981 - flick * 0.016, 0.788 - flick * 0.047];
    link(ear, middle, 0.054, 0.039, tint(coat, 0.93), 0, 5);
    link(middle, end, 0.039, 0.006, tint(coat, 0.84), 0, 5);
    tri([s * 0.041, 1.88, 0.848], [s * 0.139, 1.903, 0.843], end, muzzle);
    tri([s * 0.07, 1.884, 0.714], [s * 0.137, 1.915, 0.735], end, tint(coat, 0.814));
    if (!close) {
      if (tack) taper(s * 0.136, 1.738, 0.968, 0.019, 0.027, 0, 0, 0.03, 0x211c19, 0, 5, 0, 0, 2);
      else oval(s * 0.13, 1.739, 0.967, 0.023, 0.019, 0.026, 0x211c19, 0, 5);
      tri([s * 0.143, 1.749, 0.982], [s * 0.138, 1.744, 0.991], [s * 0.149, 1.741, 0.981], 0xffe6c6);
      if (!tack && !portrait) {
        link([s * 0.092, 1.796, 1.013], [s * 0.151, 1.756, 0.924], 0.026, 0.018, tint(coat, 1.24), 27, 6);
        oval(s * 0.062, 1.482, 1.268, 0.022, 0.031, 0.017, mane, 0, 5);
        link([0, 1.428, 1.281], [s * 0.096, 1.436, 1.202], 0.006, 0.009, mane, 0, 5);
      }
    }
    if (ride) {
      link([s * 0.138, 1.789, 0.766], [s * 0.095, 1.435, 1.204], 0.017, 0.015, leather, 3, 4);
      if (!close && !low) {
        const strap = [s * 0.161, 1.739, 0.853];
        link(strap, [s * 0.139, 1.565, 1.061], 0.014, 0.012, leather, 3, 5);
        oval(...strap, 0.019, 0.027, 0.027, brass, 16, 6);
        link([s * 0.104, 1.571, 1.191], [0, 1.595, 1.211], 0.016, 0.019, leather, 3, 7);
        link([s * 0.148, 1.584, 1.054], [s * 0.116, 1.571, 1.194], 0.019, 0.015, leather, 3, 6);
        oval(s * 0.117, 1.474, 1.164, 0.017, 0.023, 0.023, brass, 16, 6);
      }
      link([s * 0.124, 1.482, 1.139], [s * 0.096, 1.591, 1.17], 0.015, 0.014, leather, 3, 4);
      link([0, 1.799, 0.651], [s * 0.148, 1.793, 0.776], 0.017, 0.017, leather, 3, 4);
      if (close) {
        link([s * 0.117, 1.457, 1.178], [s * 0.237, 1.63, 0.606], 0.014, 0.011, leather, 3, 4);
        link(
          [s * 0.237, 1.63, 0.606],
          riderGrip?.(s) ?? [s * 0.273, 1.837, 0.084],
          0.011,
          0.012,
          leather,
          3,
          4,
        );
      }
      taper(s * 0.141, 1.773, 0.788, 0.023, 0.023, 0.029, 0.026, 0.032, brass, 16, 5);
      if (!close) taper(s * 0.112, 1.434, 1.176, 0.023, 0.023, 0.023, 0.023, 0.029, brass, 16, 5);
    }
    const locks = low ? 4 : 9;
    for (let i = 0; i < locks; i++) {
      const u = i / locks;
      const p = [s * 0.013, 1.271 + u * 0.64, 0.202 + u * 0.534];
      const q = [s * 0.091, p[1] - 0.096, p[2] + 0.025];
      const tip = [s * (0.167 - u * 0.071) + pose.mane, p[1] - 0.18 - 0.047 * Math.sin(i), p[2] - 0.024];
      quad(p, q, tip, [p[0], p[1] - 0.122, p[2] - 0.098], tint(mane, 0.83 + 0.27 * Math.sin(i * 2)), 0);
    }
  }
  for (let i = 0; i < 5; i++) {
    const u = i * 0.024 - 0.051;
    link([u, 1.871, 0.799], [u + 0.04, 1.797 + 0.025 * Math.sin(i), 1.004], 0.039, 0.005, mane, 27, 4);
  }
}

function equine(r, m, coat, ride, build) {
  const { link, oval, taper, quad } = r;
  const hoof = 0x342c28,
    stocking = tint(coat, 0.65);
  const step = m.stride ?? 0;
  const lift = m.lift ?? step * 0.377;
  const bob = saddleRise(m);
  const pose = equinePose(m);
  const yaw = Math.PI - ((m.dir ?? 0) * Math.PI) / 4 + (m.turn ?? 0);
  // The barrel narrows behind the forelegs; the croup slopes over
  // the hocks. Two diagonal pairs share each phase of the trot.
  const portrait =
    !m.low && !m.compact && !m.bindSkin && (m.study === 2 || (m.mounted && m.detailTier === 3));
  if (portrait) horseBarrel(r, bob, coat, m);
  else {
    oval(0, 0.944 + bob, 0, 0.341, 0.387, 0.784, coat, 27, ride || m.low ? 8 : 11);
    oval(0, 1.021 + bob, -0.507, 0.327, 0.357, 0.351, coat, 27, ride || m.low ? 7 : 10);
  }
  for (const s of [-1, 1])
    for (const end of [-1, 1]) {
      const rear = end < 0;
      // Four beats at a walk. At speed the diagonal pair rises together.
      const stroke = s * end * (rear && !m.running ? -lift * 4.86 : step);
      const offset = m.detailTier != null ? Math.min(0.369, Math.max(-0.369, stroke)) : stroke;
      const raise = Math.max(0, s * end * (rear && !m.running ? step * 0.221 : lift));
      const grade = (m.grade ?? 0) * (0.48 * end + offset);
      const slope = m.footing
        ? footHeight(
            m,
            s * 0.196 * (build?.[0] ?? 1),
            (0.503 * end + offset) * (build?.[2] ?? 1),
            yaw,
            grade,
          ) / (build?.[1] ?? 1)
        : grade;
      const hip = [s * 0.152, 1.017 + bob, 0.49 * end];
      let thigh = [
        s * 0.181,
        0.699 + raise * 0.44 + slope * 0.34,
        0.36 * end + offset * 0.36 + (rear ? 0 : 0.062),
      ];
      const joint = [s * 0.188, 0.416 + raise * 0.95 + slope * 0.57, 0.506 * end + offset * 0.59];
      const heel = [s * 0.196, 0.118 + raise + slope, 0.503 * end + offset];
      if (m.footing && !m.low && !m.compact) {
        // Fore knees flex back, rear stifles forward. Keep the fetlock
        // and hoof on the same sampled point while the barrel moves.
        thigh = hinge(hip, joint, 0.359, 0.341, [s * 0.155, 0, -end]).joint;
      }
      if (!m.low && !m.compact && r.sweep) {
        const muscle = [s * 0.202, 0.878 + bob, 0.472 * end + offset * 0.178];
        const fetlock = [s * 0.192, 0.211 + raise + slope, heel[2] - 0.039];
        r.sweep(
          [
            [hip, 0.15, 0.179],
            [muscle, 0.165, 0.194],
            [thigh, 0.119, 0.124],
            [joint, 0.066, 0.083],
          ],
          [1, 0, 0],
          coat,
          27,
          8,
        );
        r.sweep(
          [
            [joint, 0.067],
            [fetlock, 0.046, 0.059],
            [heel, 0.055, 0.057],
          ],
          [1, 0, 0],
          s === end && (ride ? m.gear?.[25]?.color : m.color) == null ? 0xcbb594 : stocking,
          27,
          7,
        );
      } else {
        link(hip, thigh, 0.172, 0.107, coat, 27, 5);
        link(thigh, joint, 0.106, 0.064, coat, 27, 5);
        link(joint, heel, 0.063, 0.048, stocking, 27, 5);
      }
      taper(
        heel[0],
        heel[1] - 0.118,
        heel[2] + 0.023,
        0.074,
        0.097,
        0.063,
        0.074,
        0.126,
        hoof,
        0,
        6,
        0,
        -0.021,
      );
    }
  if (ride) {
    taper(0, 1.175 + bob, 0, 0.389, 0.39, 0.291, 0.331, 0.22, leather, 3, 7);
    for (const s of [-1, 1]) {
      if (!m.compact && (m.self || m.bindSkin || m.detailTier == null || m.detailTier > 1))
        saddleTrim(r, s, bob, m.gear?.[20]?.color ?? 0x803031);
      quad(
        [s * 0.281, 1.288, 0.314],
        [s * 0.415, 0.779, 0.295],
        [s * 0.407, 0.876, -0.386],
        [s * 0.257, 1.295, -0.351],
        0x592e26,
        15,
      );
      link([s * 0.309, 1.278, 0.036], [s * 0.391, 0.981, -0.061], 0.024, 0.024, leather, 3, 4);
    }
  }
  if (m.body !== 101) {
    const neck = bendNeck(r, pose);
    horseHead(neck, coat, ride, false, m.low || m.compact, pose, null, portrait);
    if (portrait) horseMask(neck, pose, coat, m.serial);
    crest(neck, ride ? mountBody(m.gear?.[25]) : m.body);
  }
  for (let i = 0; i < 4; i++) {
    const p = [(i - 1.5) * 0.042, 1.198, -0.726],
      q = [p[0] + step * 0.18 + pose.tail * 0.52, 0.75 + bob, -0.964];
    const c = tint(coat, 0.315 + 0.041 * i);
    link(p, q, 0.064, 0.076, c, 0, 4);
    link(
      q,
      [
        q[0] + pose.tail + 0.1 * Math.sin(i) + step * 0.4,
        0.216 + Math.sin(i) * 0.068 + Math.abs(step) * 0.451 + Math.abs(pose.tail) * 0.27,
        -1.067,
      ],
      0.079,
      0.009,
      c,
      0,
      4,
    );
  }
}

function steed(g, m, ride = false, body = m.body) {
  const id = ride ? mountBody(m.gear?.[25]) : body;
  const build = m.low ? undefined : mountBuild(id, ride);
  const r = (m.low ? rig : anatomy)(
    g,
    m.x,
    m.y,
    m.z,
    Math.PI - ((m.dir ?? 0) * Math.PI) / 4 + (m.turn ?? 0),
    1,
    m.low ? true : build,
    !m.low && !m.bindSkin && (m.study || m.detailTier === 3) ? 'field' : false,
  );
  const coat = (ride ? m.gear?.[25]?.color : m.color) ?? mountColour(id);
  if (!drawSteed(r, m, id, coat, ride)) equine(r, m, coat, ride, build);
  if (!ride && (body === 291 || body === 292)) {
    r.link([-0.294, 1.281, -0.094], [0.294, 1.281, -0.094], 0.143, 0.143, 0x765034, 3, 7);
    for (const s of [-1, 1]) {
      r.block(s * 0.337, 0.799, -0.091, 0.283, 0.447, 0.586, 0x745037, 3);
      if (!m.low)
        for (const z of [-0.282, 0.094]) r.block(s * 0.339, 0.789, z, 0.308, 0.494, 0.048, 0x362a21, 3);
      r.block(s * 0.491, 1.082, -0.091, 0.036, 0.049, 0.043, brass, 16);
    }
  }
}
export function drawStatue(g, o) {
  g.box(o.x, o.y, o.z, 0.88, 0.204, 0.88, 0x727d7b, 1, 4);
  g.box(o.x, o.y + 0.204, o.z, 0.727, 0.384, 0.727, 0x909a91, 1, 4);
  g.box(o.x, o.y + 0.588, o.z, 0.85, 0.138, 0.85, 0xb6b8a8, 1, 4);
  humanoid(g, { x: o.x, y: o.y + 0.715, z: o.z, dir: o.id % 2 ? 3 : 5 }, true);
}
// Crowds can contain up to 80 actors. Reserve the intricate face, tack,
// straps and individual fingers for the closest humans, keeping every
// other rider visible within the same triangle stream.
function distantPerson(g, m) {
  const eq = m.gear ?? {},
    step = m.stride ?? 0;
  const r = rig(g, m.x, m.y, m.z, Math.PI - ((m.dir ?? 0) * Math.PI) / 4 + (m.turn ?? 0));
  const { taper, link, oval } = r;
  const ride = m.mounted;
  const robe = eq[22] || eq[23] || m.ghost;
  const fabric = m.ghost
    ? 0x99a9ad
    : ((eq[22] ?? eq[13] ?? eq[17] ?? eq[5])?.color ?? colours[(m.serial >>> 0) % colours.length]);
  const h = ride ? 0.612 : 0;
  const outer = eq[22] ?? eq[13] ?? eq[17] ?? eq[5];
  const bodyMat = outer?.surface ?? 15;
  if (ride) {
    const coat = eq[25]?.color ?? mountColour(mountBody(eq[25]));
    oval(0, 0.962, 0, 0.359, 0.393, 0.794, coat, 0, 6);
    link([0, 1.1, 0.397], [0, 1.76, 0.842], 0.256, 0.146, coat, 0, 6);
    link([0, 1.764, 0.84], [0, 1.439, 1.231], 0.167, 0.088, coat, 0, 6);
    link([0, 1.121, -0.631], [0, 0.209, -1.03], 0.132, 0.047, tint(coat, 0.462), 0, 5);
    for (const s of [-1, 1]) {
      link([0.087 * s, 1.721, 0.841], [s * 0.131, 2.079, 0.801], 0.066, 0, coat, 0, 4);
      for (const j of [-1, 1]) {
        const foot = [s * 0.194, 0.047 + 0.21 * Math.max(0, step * s * j), j * 0.479 + s * j * step];
        link([s * 0.126, 1.026, j * 0.454], foot, 0.166, 0.057, coat, 0, 5);
      }
    }
  }
  if (!ride && robe)
    taper(0, 0.113, 0, 0.338, 0.263, 0.176, 0.144, 0.827, fabric, (eq[22] ?? eq[23])?.surface ?? 15, 7);
  taper(0, h + 0.767, 0, 0.176, 0.147, 0.219, 0.143, 0.599, fabric, bodyMat, 7);
  taper(0, h + 0.885, 0, 0.194, 0.157, 0.194, 0.157, 0.073, leather, 3, 7, 0, 0, 0);
  const hood = eq[6] ?? eq[11];
  oval(0, h + 1.559, 0, 0.112, 0.166, 0.112, m.ghost ? 0x6a8180 : (m.color ?? 0xbb8861), 17, 6);
  if (hood || m.ghost)
    taper(
      0,
      h + 1.636,
      0,
      0.139,
      0.147,
      0.03,
      0.046,
      hood?.id === 0x1718 ? 0.375 : 0.126,
      hood?.color ?? 0x4d3023,
      15,
      6,
    );
  for (const s of [-1, 1]) {
    const raised = ride || m.action || m.warMode;
    link(
      [s * 0.198, h + 1.347, 0],
      [s * 0.255, h + (raised ? 1.158 : 0.787), raised ? 0.382 : 0.061 - step * s],
      0.105,
      0.046,
      fabric,
      (eq[22] ?? eq[19])?.surface ?? bodyMat,
      6,
    );
    if (ride || !robe) {
      const knee = [s * (ride ? 0.335 : 0.105), h + 0.562, ride ? 0.195 : step * s * 0.46];
      link([s * 0.117, h + 0.854, 0], knee, 0.111, 0.084, eq[4]?.color ?? 0x443832, 15);
      link(
        knee,
        [s * (ride ? 0.32 : 0.126), h + (ride ? 0.22 : 0.009), ride ? 0.029 : step * s],
        0.086,
        0.072,
        eq[3]?.color ?? 0x352a21,
        3,
      );
    }
  }
}
const range2 = (m) => m.x * m.x + m.z * m.z;
const avatarBodies = new Set([400, 401, 605, 606, 666, 667]);
const heroCost = 25000,
  neighbourCost = 12400;
function drawFigure(g, m, distant) {
  if (m.fall != null || m.activity === 'sleeping') g = topple(g, m);
  if (!distant && m.liveBody && /^(orc|troll|goblin|zombie|skeleton)$/.test(m.liveBody)) {
    raider(g, m);
    return;
  }
  if (m.humanoid ?? (canRenderWearables(m.body) || isDeadBody(m.body))) {
    if (distant) distantPerson(g, m);
    else {
      if (m.mounted) steed(g, m, true);
      humanoid(g, m);
    }
  } else {
    const kind = m.species ?? bestiaryKind(m.body);
    if (kind === 'centaur') {
      steed(g, m, false, 200);
      const yaw = Math.PI - ((m.dir ?? 0) * Math.PI) / 4 + (m.turn ?? 0);
      const p = {
        ...m,
        y: m.y + 0.422,
        z: m.z + 0.534 * Math.cos(yaw),
        x: m.x + 0.534 * Math.sin(yaw),
        gear: { 11: { name: 'long hair', color: 0x493227 } },
        centaur: true,
      };
      if (distant) {
        const r = rig(g, p.x, p.y, p.z, yaw);
        r.link([0, 0.792, 0], [0, 1.343, 0], 0.168, 0.233, 0x694834, 15, 6);
        r.oval(0, 1.512, 0, 0.113, 0.171, 0.133, m.color ?? 0xba8159, 17, 5);
        for (const s of [-1, 1])
          r.link([0.219 * s, 1.286, 0], [0.252 * s, 1.166, 0.344], 0.081, 0.059, 0x7f5234, 15, 5);
      } else humanoid(g, p);
    } else if (kind === 'humanoid') {
      const actor = dressed(m);
      if (distant) distantPerson(g, actor);
      else humanoid(g, actor);
    } else if (kind && kind === mountKind(m.body)) steed(g, distant ? { ...m, low: true } : m);
    else if (kind === 'scaled') steed(g, m, false, 794);
    else drawBestiary(g, m, distant, kind);
  }
}
export function drawFigures(g, people, ends, section) {
  const crowded = people.length > 22;
  const order =
    crowded || (people.length > 10 && people.some((m) => m.focused))
      ? [...people].sort(
          (a, b) =>
            Number(!!b.self) - Number(!!a.self) ||
            Number(!!b.focused) - Number(!!a.focused) ||
            range2(a) - range2(b),
        )
      : people;
  // Reserve one simplified silhouette per actor before spending the rest
  // of the 60k stream on nearby faces, wings, mount tack and clothing.
  // Fixed estimates avoid changing a cached actor's LOD on a pose change.
  let spare = (people.length > 80 ? 76000 : 60000) - people.length * 660;
  // A small preview or a filtered render can submit only some spans.
  // Reserve the whole queue before assigning close detail in either case.
  if (order.length > 1) spare = Math.min(spare, (g.remaining ?? Infinity) - order.length * 660);
  for (let i = 0; i < order.length; i++) {
    const m = order[i];
    if (g.full) break;
    const human = m.humanoid ?? (canRenderWearables(m.body) || isDeadBody(m.body));
    const detailedHuman =
      human || m.species === 'humanoid' || (!m.species && bestiaryKind(m.body) === 'humanoid');
    const custom =
      Number(!!m.gear?.[1]?.custom) + Number(!!m.gear?.[2]?.custom) + Number(!!m.gear?.[6]?.custom);
    const layered = detailedHuman && m.gear && Object.keys(m.gear).length > 7;
    const portrait = m.detailTier == null ? range2(m) < 25 : m.detailTier === 3;
    const detailedCost = portrait && !crowded ? 4670 : m.detailTier === 0 ? 1210 : 2840;
    const creatureCost = m.study === 2 ? 3840 : m.liveBody ? 2290 : 810;
    const remaining = (g.remaining ?? Infinity) - (order.length - i - 1) * 660;
    // Keep baked models byte-identical. An offline, single-subject
    // portrait may use the full dedicated stream. A live actor still
    // reserves space for equipment, adjacent pick targets and a mount.
    const studio = order.length === 1 && m.portrait && remaining >= 60000;
    const allowance = Math.min(remaining, spare + 660) - (m.mounted ? 2910 : 0) - 450 * custom;
    let avatarLod = 0;
    if (
      human &&
      m.detailTier === 3 &&
      m.refine &&
      !m.bindSkin &&
      !m.compact &&
      !m.ghost &&
      avatarBodies.has(m.body) &&
      (studio || !crowded || m.self)
    ) {
      if (studio) avatarLod = 3;
      else if (m.self && allowance >= heroCost) avatarLod = 2;
      else if (allowance >= neighbourCost) avatarLod = 1;
    }
    const detail =
      avatarLod && !studio
        ? (avatarLod === 2 ? heroCost : neighbourCost) - 660 + 450 * custom
        : (m.mounted ? (portrait && !crowded ? 3110 : 2090) : detailedHuman ? detailedCost : creatureCost) +
          450 * custom +
          (layered ? 960 : 0);
    // Reserve room for every subsequent pick target. The portrait,
    // equipment and moving fingers can be much larger than the blank
    // standing pose, particularly in a doorway full of long-haired NPCs.
    const reserve = detail + 660 + (m.mounted && portrait && !crowded ? 2910 : 0);
    const distant = (detail > spare || (order.length > 1 && reserve > remaining)) && !m.self;
    if (!distant) spare -= detail;
    const compact = m.mounted && (crowded || spare < 2800 || (g.remaining ?? Infinity) < 5200);
    if (!distant && m.mounted && !compact && portrait) spare -= 2910;
    // Include saddle detail in the pose key when the crowd changes.
    let actor = m;
    if (avatarLod || compact || (m.portrait && !studio)) {
      actor = { ...m };
      if (compact) actor.compact = true;
      else if (avatarLod) actor.avatarLod = avatarLod;
      if (m.portrait && !studio) actor.portrait = false;
    }
    if (section) section(actor, distant, () => drawFigure(g, actor, distant));
    else drawFigure(g, actor, distant);
    ends?.push({ serial: m.serial, end: g.count });
  }
}
