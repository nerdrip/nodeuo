// The same itinerary drives the vendor AI, the town register and the
// negotiated renderer. A worker always uses the ordinary bounded pathfinder.
const careers = {
  blacksmith: ['Tempering iron', 'Mending the bellows'],
  carpenter: ['Planing oak', 'Cutting new beams'],
  mage: ['Mixing pigments', 'Reading the stars'],
  baker: ['Kneading dough', 'Checking the ovens'],
  provisioner: ['Sorting grain', 'Wrapping orders'],
  innkeeper: ['Preparing rooms', 'Setting the tables'],
  tailor: ['Cutting cloth', 'Sewing new cloaks'],
  herbalist: ['Sorting roots', 'Tending seedlings'],
};
const resting = new Set(['Breakfast', 'Supper', 'Resting', 'Looking for food', 'Playing at the inn']);

export function residentMode(activity) {
  if (activity === 'At home') return 'home';
  if (activity === 'Taking shelter') return 'shelter';
  if (activity === 'Rebuilding the yard') return 'rebuild';
  return resting.has(activity) ? 'rest' : 'work';
}

// The three routes end at distinct cottage doorsteps and workstations.
// A serial bound to a different role or moved by staff cannot lead a new
// occupant across the map.
export const HOUSEHOLDS = [
  { role: 'blacksmith', home: [-6, -5], work: [-1, 0], rest: [-4, 2], name: 'Ivo', trade: [7, 12, 13, 18] },
  { role: 'carpenter', home: [6, -5], work: [1, 0], rest: [4, 2], name: 'Tessa', trade: [8, 13, 14, 20] },
  { role: 'herbalist', home: [-10, 5], work: [-3, 0], rest: [0, 3], name: 'Orla', trade: [6, 11, 13, 17] },
];

export function residentPlan(world, npc, plan, hour, now) {
  const yards = world._livingWorld?.places?.yards;
  const practice = yards?.moonwell;
  const index = practice?.crew?.indexOf(npc.serial) ?? -1;
  const profile = HOUSEHOLDS[index];
  const close = (site) =>
    site && site.map === npc.map && Math.max(Math.abs(site.x - npc.x), Math.abs(site.y - npc.y)) < 15;
  if (profile?.role === npc.vendorKind && close(practice)) {
    const [start, lunch, back, end] = profile.trade;
    const clock = practice.clockUntil > now ? practice.clock : hour;
    const hours = [
      [0, 'At home', 'home', 'Sleep before the first bell.'],
      [start - 1, 'Breakfast', 'rest', 'Meet the neighbours for bread.'],
      [start, careers[profile.role][0], 'work', 'The morning shift has begun.'],
      [lunch, 'Resting', 'rest', 'A quiet moment by the square.'],
      [back, careers[profile.role][1], 'work', 'There is still work to do.'],
      [end, 'Supper', 'rest', 'I will see you over supper.'],
      [end + 2, 'At home', 'home', 'I am heading home.'],
    ];
    const slot = hours.findLastIndex(([at]) => clock >= at);
    let [, activity, mode, reason] = hours[slot];
    const next = hours[slot + 1] ?? hours[1];
    let place = profile[mode];
    if (practice.phase === 'burning' || plan.activity === 'Taking shelter') {
      mode = 'shelter';
      activity = 'Taking shelter';
      reason = practice.phase === 'burning' ? 'Get clear of the fire!' : plan.reason;
      place = profile.home;
    } else if (practice.phase === 'rebuilding' && mode === 'work') {
      mode = 'rebuild';
      activity = 'Rebuilding the yard';
      reason = 'The new beams need lifting.';
    }
    const active = mode === 'work' || mode === 'rebuild';
    return {
      activity,
      mode,
      reason,
      hour: clock,
      goalRadius: active ? 0 : 1,
      stepDelay: mode === 'shelter' ? 470 : 760,
      facing: active ? [0, 1, 3][index] : undefined,
      gesture: active ? [9, 10, 16][index] : undefined,
      destination: { x: practice.x + place[0], y: practice.y + place[1], z: practice.z, map: practice.map },
      next: String(next[0]).padStart(2, '0') + ':00 ' + next[1],
    };
  }
  if (yards && (!npc.nodeUOWorldLayer || npc.nodeUOWorldLayer === 'base')) {
    for (const site of Object.values(yards)) {
      if (!close(site) || Math.max(Math.abs(site.x - npc.x), Math.abs(site.y - npc.y)) > 6) continue;
      if (site.phase === 'burning')
        return {
          ...plan,
          activity: 'Taking shelter',
          mode: 'shelter',
          reason: 'Fire at the yard! Keep clear of the sparks.',
          destination: { x: site.x + (npc.x < site.x ? -6 : 6), y: site.y + 3, z: site.z, map: site.map },
        };
      if (
        site.phase === 'rebuilding' &&
        ['blacksmith', 'carpenter'].includes(npc.vendorKind) &&
        !['Taking shelter', 'At home'].includes(plan.activity)
      )
        return {
          ...plan,
          mode: 'rebuild',
          activity: 'Rebuilding the yard',
          reason: 'The beams need fitting.',
          destination: { x: site.x, y: site.y + 1, z: site.z, map: site.map },
        };
    }
  }
  const task = careers[npc.vendorKind];
  const mode = residentMode(plan.activity);
  if (plan.activity === 'Relighting the forge' && npc.vendorKind === 'blacksmith') {
    return { ...plan, mode, facing: npc.direction & 7, gesture: 9 };
  }
  // Keep the merchant's counter, pricing, storms and emergency plans.
  // Split quiet workshop hours into individual breaks and visits without
  // building a timetable or allocating a timer per NPC. Their address is
  // anchored to the saved shop even after a blocked walk or a restart.
  const anchor = npc._artisan?.home;
  const place = anchor?.map === npc.map && close(anchor) ? anchor : npc;
  const side = npc.serial & 1 ? 1 : -1;
  const slot = npc.serial % 5;
  const stop = (dx, dy) => ({ x: place.x + dx, y: place.y + dy, z: place.z, map: place.map });
  if (mode === 'home') return { ...plan, mode, destination: stop(side * (2 + (slot % 3)), -3 - (slot % 2)) };
  if (plan.activity === 'Breakfast' || plan.activity === 'Supper')
    return {
      ...plan,
      mode,
      destination: stop(side * (3 + (slot % 2)), plan.activity === 'Breakfast' ? 1 : -2),
    };
  if (!task || !['Workshop', 'At the counter'].includes(plan.activity)) return { ...plan, mode };
  const lunch = 12 + slot * 0.5;
  if (hour >= lunch && hour < lunch + 0.5) {
    const shift = lunch + 0.5;
    return {
      ...plan,
      mode: 'rest',
      activity: 'Lunch break',
      reason: 'I will return after a bite at the inn.',
      destination: stop(-3, side * 2),
      next: Math.floor(shift) + (shift % 1 ? ':30 ' : ':00 ') + task[1],
    };
  }
  const current = { ...plan, mode, duty: task[hour < lunch ? 0 : 1] };
  if (hour >= 12 && hour < lunch)
    current.next = Math.floor(lunch) + (lunch % 1 ? ':30 ' : ':00 ') + 'Lunch break';
  return current;
}
