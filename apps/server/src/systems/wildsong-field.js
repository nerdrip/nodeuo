// Wildsong's key uses three independent traits. Each combination identifies
// exactly one animal. The story attached to it is also printed in field books.
import { effectiveSkill } from '../combat-formulas.js';
import { nearbyMobiles } from '../world/visibility.js';
import { alive, beside, distance, point } from './frontier-common.js';
import { DISTRICTS } from './housing/magincia-plants.js';
import { regionalStorm } from './regional-weather.js';

export const MINUTE = 60_000;
export const PASS = 15 * MINUTE;
export const RANGE = 72;
export const HERD = [
  ['Orchard mole', 0x59a, 'It plants a pip under every closed gate. Come spring, the gates swing open.'],
  ['Velvet kite', 0x48f, 'Its whiskers gather pollen. A single flight can bring a whole hillside into bloom.'],
  ['Candle newt', 0x35, 'Sap glows beneath its scales. A sleeping colony looks like a village at dusk.'],
  ['Glass wyrm', 0x481, 'Even the smallest hatchling can carry an apple through a pane of glass.'],
  ['Ash hound', 0x455, 'Its tracks turn to soot at dawn. The pack always leaves one bone for the fire.'],
  ['Cloud lynx', 0x48d, 'When it dives for a hare, its shadow lands a heartbeat before its claws.'],
  ['Bell adder', 0x489, 'Its rattle sounds like a dinner bell. The mice have learned to leave before supper.'],
  ['Lantern drake', 0x21, 'Sailors follow its red throat to the shoals where it hunts the silver eel.'],
];
const TRAITS = [['Ground', 'Air'], ['Fur', 'Scales'], ['Fruit', 'Prey']];
const SIGNS = [
  ['A trail runs along the ground without a break.', 'Wing tips brushed the leaves high above.'],
  ['A twist of soft fur clings to a thorn.', 'Overlapping scales lie under a branch.'],
  ['Only the stones of the cherries remain.', 'Small bones bear the marks of teeth.'],
];
export const trait = (id, index) => TRAITS[index][(id >> index) & 1];
export const key = id => TRAITS.map((_, i) => trait(id, i)).join(' / ');
export const clue = (run, i, lore) => {
  const part = (run.offset + i) % 3;
  const sign = SIGNS[part][(run.id >> part) & 1];
  return lore ? trait(run.id, part) + '  -  ' + sign : sign;
};

export const sites = lab => lab
  ? [{ town: 'Green Acres', ...point(5782, 1132) }]
  : DISTRICTS.map(([town, x, y]) => ({ town, ...(town === 'Minoc' ? point(2482, 442) : point(x, y)) }));
export const pass = now => Math.floor(now / PASS);
export const species = (index, now) => (pass(now) + index) % HERD.length;
export const condition = (env, actor, now) => {
  const day = env.dayNight;
  if (regionalStorm(env.world, actor, now) ||
    ([1, 3].includes(day?.weatherKind) && day.weatherIntensity > 20)) return 'Storm';
  const hour = day?.hourOfDay?.(now) ?? 12;
  return hour < 6 || hour >= 19 ? 'Night' : 'Day';
};
export function companion(world, actor) {
  for (const pet of nearbyMobiles(world, actor, actor, 3)) {
    if (pet.controlled && pet.controlMaster === actor.serial && !pet.isPlayer && !pet.client &&
      !pet.stabled && !pet.mounted && !pet.summoned && !pet.summonedBy &&
      !pet.hidden && !(pet.flags & 0x80) && pet.visible !== false && alive(pet) &&
      beside(actor, pet, 3)) return true;
  }
  return false;
}

export const stations = (world, town) => world._livingWorld?.wildsong?.[town];
export const spacing = (actor, run, station, now) => {
  if (run.quiet) return 14;
  const tracker = effectiveSkill(actor, 39) >= 50;
  const storm = run.weather === 'Storm';
  return 10 + (storm ? 2 : 0) - (tracker ? 2 : 0) - (station?.shelter > now ? 3 : 0);
};

export function groundCheck(env, actor, site) {
  if (distance(actor, site) > RANGE || (actor.nodeUOWorldLayer || 'base') !== 'base')
    return 'Return within ' + RANGE + ' steps of ' + site.town + ' on Trammel.';
  if (actor.hidden || actor.flags & 0x80 || actor._boardedBoat ||
    env.houses?.houseAt?.(actor.x, actor.y, actor.map))
    return 'Stand in the open on public ground, visible and ashore.';
  if (actor._arenaMatchId || env.world.turnCombat?.active?.(actor))
    return 'Finish the encounter first.';
}

export function triangle(run, actor, gap) {
  if (run.points.some(p => distance(p, actor) < gap)) return 'Leave at least ' + gap + ' steps between stations.';
  if (run.points.length === 2) {
    const [a, b] = run.points;
    const dx = b.x - a.x, dy = b.y - a.y;
    // The altitude to AB must be at least half the required separation.
    const cross = (actor.y - a.y) * dx - (actor.x - a.x) * dy;
    if (4 * cross * cross < gap * gap * (dx * dx + dy * dy))
      return 'Turn aside. Three points in a line cannot fix the echo.';
    if (run.failed && distance(run.failed, actor) < 5)
      return 'Move five steps away from the spoilt trace.';
  }
}

// Suggest only a bearing. The field guide knows the survey geometry, never
// assumes a tile is navigable or tries to move the player there.
export function bearing(run, site, gap) {
  const [a, b] = run.points;
  if (!b) return 'Walk ' + gap + ' steps in any direction.';
  const dx = b.x - a.x, dy = b.y - a.y;
  let best;
  for (const side of [1, -1]) {
    const scale = (gap + 1) * side / Math.max(Math.abs(dx), Math.abs(dy));
    const q = point(b.x - Math.round(dy * scale), b.y + Math.round(dx * scale));
    if (!triangle(run, q, gap) && (!best || distance(q, site) < distance(best, site))) best = q;
  }
  return best && distance(best, site) <= RANGE
    ? 'Try the bearing towards ' + best.x + ', ' + best.y + ' or a wider turn.'
    : 'Turn away from the line of your first two stations.';
}

export function marketOffer(world, town) {
  const goods = ['iron', 'logs', 'mandrake', 'cloth'];
  return goods.map((name, i) => ({
    name, i, stock: world._livingWorld?.markets?.[town + ':' + i]?.stock ?? 65,
  })).sort((a, b) => a.stock - b.stock)[0];
}
