// Each observation has exactly one useful field technique. Mix the rows
// independently of the prompt. Never accept a client-supplied yield or goal.
import { openStandardList } from '../commands/_standard-list-gump.js';
import { questsSystem } from '../_quests.js';
import { gatherProgress, gatherMLProgress } from './_gather.js';
import { extractedSource } from './_extracted.js';

export const TASKS = {
  sift: [
    ['A hard crust seals the cache.', 'Crack the crust with a small pick'],
    ['Fine dust hides the glint beneath.', 'Brush away the dust'],
    ['The pieces are mixed with coarse gravel.', 'Pass the gravel through a sieve'],
  ],
  archive: [
    ['The inscription runs backwards.', 'Read it with a mirror'],
    ['Three fragments have matching edges.', 'Align the broken edges'],
    ['The engraving is too shallow to read.', 'Make a charcoal rubbing'],
  ],
  gather: [
    ['The bundle is tangled in thorny vines.', 'Cut the vines free'],
    ['Mould has reached the outer layer.', 'Discard the spoiled layer'],
    ['Water beads on the harvest.', 'Blot the harvest dry'],
  ],
  dress: [
    ['Bone splinters pierce the sample.', 'Pull the splinters free with forceps'],
    ['A tendon still holds the specimen.', 'Slice through the tendon'],
    ['The sample is thawing in the sun.', 'Pack it in crushed ice'],
  ],
  distil: [
    ['Heavy sediment clouds the liquid.', 'Strain it through linen'],
    ['Oil floats on the surface.', 'Skim the oily film'],
    ['Steam escapes through a cracked seal.', 'Replace the seal'],
  ],
  tune: [
    ['The mechanism runs twice as fast as it should.', 'Halve the drive speed'],
    ['The gauge reads two divisions below zero.', 'Raise the pointer two divisions'],
    ['The spring is wound backwards.', 'Reverse the winding direction'],
  ],
  assay: [
    ['The scale tips even without a load.', 'Rebalance the empty scale'],
    ['The billet is still glowing red.', 'Let the billet cool'],
    ['The grade stamp is hidden under soot.', 'Scrub the stamp clean'],
  ],
};

function needs(api, player, target) {
  const jobs = [];
  function inspect(entry, def, ml) {
    if (!def?.extracted || def.sourcePath !== extractedSource || entry.turnedIn) return;
    const index = def.objectives.findIndex(o => o.definitionId === target &&
      (ml ? o.type === 'collect' : o.kind === 'gather'));
    if (index < 0) return;
    const goal = def.objectives[index];
    const refresh = () => {
      if (ml) gatherMLProgress(api, player, entry, def);
      else gatherProgress(api, player, entry, def);
      return entry.progress[ml ? 'collect:' + goal.itemType : index];
    };
    const held = refresh();
    if (held < goal.count) jobs.push({ entry, def, held, count:goal.count, refresh,
      label: (ml ? 'ML' : 'Classic') + '  ' + held + '/' + goal.count + '  ' + (def.title ?? def.name) });
  }
  for (const entry of player.activeQuests ?? []) inspect(entry, questsSystem(api)?.getQuest?.(entry.id), false);
  for (const entry of player.mlQuests ?? []) inspect(entry, (api.mlQuests ?? api.systems.mlQuests)?.getQuest?.(entry.id), true);
  return jobs;
}

export function fieldwork(api) {
  const cooldown = new WeakMap();
  const sessions = new WeakMap();
  return ({ row:site, user, state, valid }) => {
    const say = message => state.sendSystemMessage?.(message);
    const ready = () => Date.now() >= (cooldown.get(user) ?? 0);
    if (!ready()) return say('Give the tools a moment to settle.');
    const jobs = needs(api, user, site.target);
    if (!jobs.length) return say('You have no outstanding order here. Check [chronicles for work.');
    function show(title, rows, choose) {
      const token = {};
      sessions.set(user, token);
      openStandardList(api, state, { title, rows, gumpId:0x4649454C, onSelect(row) {
        if (sessions.get(user) !== token) return;
        sessions.delete(user);
        if (valid() && ready()) choose(row);
      } });
    }
    function attempt(job) {
      const tasks = TASKS[site.method];
      const task = tasks[Math.floor(Math.random() * tasks.length)];
      const offset = Math.floor(Math.random() * tasks.length);
      const rows = tasks.map((_, i) => ({ label:tasks[(i+offset) % tasks.length][1] }));
      show(task[0], rows, choice => {
        // The player may have abandoned and retaken the same quest, turned
        // it in, or acquired real materials while the gump was open.
        const current = needs(api,user,site.target).find(j => j.entry === job.entry && j.def === job.def);
        if (!current) return say('This order is no longer open.');
        cooldown.set(user, Date.now()+2000);
        if (choice.label !== task[1]) return say('The sample is spoiled. Inspect the site again.');
        const { entry, held, count } = current;
        const batch = Math.min(count-held, Math.ceil(count / (count > 50 ? 10 : 5)));
        const finds = entry.importFinds ??= {};
        const prior = finds[site.target];
        finds[site.target] = Math.min(count, (Number.isSafeInteger(prior) && prior > 0 ? prior : 0) + batch);
        const total = current.refresh();
        api.world.markEntityProperties?.(user,'mobile');
        say(site.name + ': ' + total + '/' + count + ' secured for ' + (job.def.title ?? job.def.name)
          + (total < count ? '. Inspect again in two seconds.' : '. Check [chronicles for the next step.'));
      });
    }
    if (jobs.length > 1) show(site.name + '  /  Choose one order', jobs, attempt);
    else attempt(jobs[0]);
  };
}
