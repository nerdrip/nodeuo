// ServUO CreateWorld lifecycle. Only a complete, successful pass opens
// the normal spawner tick gate. Explicit stage selection also supports
// repairing individual facets without recreating the whole world.

import { applyDecorations,  deleteDecorations, decorationSources } from './decorate.js';
import { applySigns,        deleteSigns, loadCatalog as signSources } from './signgen.js';
import { applyDoors,        deleteDoors, loadDoorEntries } from './doorgen.js';
import { applyTeleporters,  deleteTeleporters, loadCatalog as teleporterSources } from './telgen.js';
import { applyXmlSpawners, deleteXmlSpawners, primeVendorSpawners, loadCatalog as xmlSources } from './xmlload.js';
import { applyMoongates,    deleteMoongates, MOONGATE_LOCATIONS } from '../../spawns/moongates.js';
import { deleteRegionalNpcs, placeRegionalNpcs, regionalNpcSources } from '../../spawns/regional-npcs.js';
import { deleteStandardSigils, registerStandardSigils, STANDARD_SIGILS } from '../../items/scripts/functional/sigil.js';
import { deleteCanonicalShrines, placeCanonicalShrines, SHRINES } from '../../items/behaviors/shrines.js';
import { allMobiles } from '../../_spatial.js';
import { clearWorldCatalogs } from '../../_world-catalog.js';
import { applyRegisteredWorldContent, previewRegisteredWorldContent, removeRegisteredWorldContent } from '../../_world-content.js';

// Bump whenever a full population pass changes its deterministic stages.
// Stored in world metadata so operators can distinguish an already-current
// shard from one that needs a fresh population pass.
export const WORLD_CONTENT_VERSION = 8;

const BASE_LANDMARKS = [
  'canonical-storyteller', 'champion-altars', 'despise-pillars', 'doom-dark-altar',
  'doom-lever-puzzle', 'exodus-summoning-altar', 'haochis-trials', 'puzzle-trails',
  'quest-ledger', 'import-sources', 'import-hunts', 'restored-stories', 'eight-secrets', 'expedition-passages',
  'quest-discoveries', 'quest-encounters', 'quest-visits', 'sa-dungeons', 'sky-garden-master',
  'twisted-weald', 'xml-dungeon-landmarks',
];

function worldContent(api) {
  const seeds = previewRegisteredWorldContent(api);
  const quests = api.systems?.questChains?.list?.() ?? [];
  const journal = api.mlQuests?.listQuests?.() ?? [];
  const classic = api.quests?.allQuests?.() ?? [];
  const locations = api.questContent?.locations?.();
  const imports = api.systems?.chronicles?.inspect?.() ?? [];
  const unresolved = imports.filter(q=>q.reason);
  const missing = api.ctx?.isLaboratory ? [] : BASE_LANDMARKS.filter(id => !seeds.some(s => s.id === id));
  if (!locations?.length) missing.push('quest-actors');
  if (!quests.length) missing.push('quest-chains');
  if (!api.ctx?.isLaboratory && !imports.length) missing.push('quest catalogue');
  if (!api.ctx?.isLaboratory) for (const q of unresolved) missing.push(q.id+' ('+q.reason+')');
  for (const entry of seeds) if (entry.error) missing.push(entry.id);
  return {
    seeds, missing, adventures: imports,
    quests: {
      chains: quests.length, stages: quests.reduce((n,q) => n + (q.stages?.length ?? 0), 0),
      imports: imports.length, routed: imports.filter(q=>q.sites.length).length,
      rewarded: imports.filter(q=>q.payout).length, restored: imports.filter(q=>q.restored).length,
      journal: journal.length, archived: journal.filter(q => q.unavailableReason).length,
      journalExtracted: journal.filter(q => q.extracted).length,
      classic: classic.length, classicExtracted: classic.filter(q => q.extracted).length,
    },
    actorCounts: locations && Array.from({length:6}, (_, map) => locations.filter(row=>row.map===map).length),
  };
}

// Never turn malformed facet tokens into a different facet or an unfiltered
// destructive operation. Only the complete unfiltered path opens spawning.
function parseFacets(args) {
  if (!args.length) return null;
  if (args.some(s => !/^[0-5]$/.test(String(s)))) return false;
  const facets = [...new Set(args.map(Number))];
  return facets.length === args.length ? facets : false;
}

function ready(api,state) {
  const { missing } = worldContent(api);
  if (!missing.length) return true;
  state.sendSystemMessage('CreateWorld unavailable. Reload the missing content first: ' + missing.join(', '));
  return false;
}

const STAGES = [
  { name: 'Decorations', apply: applyDecorations,  remove: deleteDecorations  },
  { name: 'Signs',       apply: applySigns,        remove: deleteSigns        },
  { name: 'Doors',       apply: applyDoors,        remove: deleteDoors        },
  { name: 'Teleporters', apply: applyTeleporters,  remove: deleteTeleporters  },
  // Public moongates — 21 visible portals across 4 facets. Player asked
  // for these to be part of `[createworld` so the cycle wipe + repopulate
  // covers them too instead of relying on the auto-spawn at boot.
  { name: 'Moongates',   apply: applyMoongates,    remove: deleteMoongates    },
  { name: 'Shrines',     apply: placeCanonicalShrines, remove: deleteCanonicalShrines },
  // XmlSpawner registration runs last so the world has all decorations
  // in place first (some spawners want to deposit chests at known anchor
  // tiles created by the decoration pass).
  { name: 'XmlSpawners', apply: applyXmlSpawners,  remove: deleteXmlSpawners,
    countKey: 'added', removeKey: 'removed', useGroups: true },
  // Regional named NPCs — canon characters like "Hawkins the banker of
  // Britain", placed at a deterministic spot inside their region.
  // (Old `CivicNPCs` stage removed 2026-05-16: it placed anonymous
  // duplicates of vendors that regional already covers.)
  { name: 'RegionalNPCs',
    apply: (api, opts) => {
      const r = placeRegionalNpcs(api, null, opts);
      for (const error of r.errors) api.log?.(`[createworld] RegionalNPCs: ${error}`);
      return { added: r.placed, failed: r.errors?.length ?? 0 };
    },
    remove: deleteRegionalNpcs,
  },
  // Faction sigils — 5 town stones at canonical coords. Idempotent
  // (registerStandardSigils skips if already populated). Batch #18
  // deferred.
  { name: 'Sigils',
    apply: registerStandardSigils,
    remove: deleteStandardSigils,
  },
  { name: 'QuestNPCs',
    apply: (api, opts) => api.questContent?.placeCanonicalNpcs?.(opts) ?? { added: 0, failed: 1 },
    remove: (api, opts) => api.questContent?.removeCanonicalNpcs?.(opts) ?? { removed: 0 },
  },
  // Script-owned physical landmarks (champion altars, dungeon links,
  // Doom mechanisms, etc.). Their behaviours load at boot, but their
  // world objects are created and removed only through this lifecycle.
  { name: 'RuntimeLandmarks',
    apply: applyRegisteredWorldContent,
    remove: removeRegisteredWorldContent,
  },
];

function countNonPlayerMobs(world) {
  let n = 0;
  for (const m of allMobiles({ world })) if (!m.isPlayer) n++;
  return n;
}

/** Run the selected stages in sequence + post-process (spawner prime,
 *  broadcast, save). Shared by the no-args fast path and the gump's
 *  "Run" button. `enabled` is a bitmask aligned to STAGES.indexOf. */
function refreshConnectedClients(api) {
  const refresh = api.ctx?.handlers?.refreshSurroundings;
  if (typeof refresh !== 'function') return 0;
  let refreshed = 0;
  for (const m of allMobiles(api)) {
    if (!m.client) continue;
    try { refresh(m.client); refreshed++; }
    catch (e) { api.log?.(`[createworld] refresh net#${m.client.id ?? '?'}: ${e.message}`); }
  }
  return refreshed;
}

function despawnSelectedGroups(api, facets) {
  if (typeof api.spawner?.despawnWhere !== 'function') return { groupsMatched: 0, mobilesRemoved: 0 };
  const selected = facets ? new Set(facets) : null;
  return api.spawner.despawnWhere((group) => !selected || selected.has(group.map));
}

function queueWorldSave(api, state) {
  try {
    const r = api.persistence?.requestSave?.(api.world, api.persistence.saveDir);
    if (r?.then) {
      return r.then(({ bytes, ms }) => {
        state.sendSystemMessage(`  Saved: ${(bytes / 1024) | 0} KB in ${ms} ms`);
        return { saved: true, bytes, ms };
      }).catch((e) => {
        api.log?.(`[createworld] save threw: ${e.message}`);
        return { saved: false, error: e.message };
      });
    }
    return { saved: false, error: 'World save unavailable' };
  } catch (e) {
    api.log?.(`[createworld] save trigger threw: ${e.message}`);
    return { saved: false, error: e.message };
  }
}

function runStages(api, state, opts, enabled = 0xffff, priorFailures = 0) {
  const totals = { added: 0, ran: 0, failed: priorFailures, stages: [] };
  const allStagesSelected = STAGES.every((_, i) => ((enabled >> i) & 1) === 1);
  const fullWorldRun = !opts?.facets && allStagesSelected;
  if (!enabled || (fullWorldRun && !ready(api,state))) return totals;
  let populateNpcs = false;
  state.sendSystemMessage('CreateWorld: starting bulk population…');
  for (let i = 0; i < STAGES.length; i++) {
    if (!((enabled >> i) & 1)) {
      state.sendSystemMessage(`  ${STAGES[i].name}: skipped`);
      continue;
    }
    const stage = STAGES[i];
    try {
      const r = stage.apply(api, opts);
      const n = r.added ?? 0;
      const stageFailures = (r.failed ?? 0) + (r.dropped ?? 0);
      if (stage.apply === applyXmlSpawners) populateNpcs = true;
      totals.added += n;
      totals.failed += stageFailures;
      totals.ran++;
      const { repaired, items, itemGroups, chests } = r;
      const seeds = r.seeds?.map(({id, added, removed, failed, error}) => ({id,added,removed,failed,error}));
      totals.stages.push({ id: stage.name, added: n, failed: stageFailures, repaired, items, itemGroups, chests, seeds });
      state.sendSystemMessage(`  ${stage.name}: +${n}` + (stageFailures ? `, failed=${stageFailures}` : ''));
    } catch (e) {
      totals.failed++;
      totals.stages.push({ id: stage.name, added: 0, failed: 1, error: e.message });
      state.sendSystemMessage(`  ${stage.name}: FAILED — ${e.message}`);
      api.log?.(`[createworld] ${stage.name} threw: ${e.stack ?? e.message}`);
    }
  }
  // Run after all landmarks are installed and before the first visibility
  // refresh/save. Explicitly selected facets work even on an empty shard.
  if (populateNpcs) {
    try {
      let deferred = 0;
      const count = primeVendorSpawners(api, { ...opts, onMiss: () => { deferred++; } });
      totals.vendors = { added: count, deferred };
      state.sendSystemMessage(`  XmlSpawner NPCs: +${count}` + (deferred ? `, retry pending for ${deferred} groups` : ''));
    } catch (e) {
      totals.failed++;
      state.sendSystemMessage(`  XmlSpawner NPCs: FAILED — ${e.message}`);
      api.log?.(`[createworld] spawner prime: ${e.stack ?? e.message}`);
    }
  }
  if (opts.rebuilding && totals.failed) {
    api.world._createWorldDone = false;
    api.world._createWorldVersion = 0;
    state.sendSystemMessage('Incomplete rebuild. Spawning paused until a complete [createworld succeeds.');
  }
  if (fullWorldRun && totals.ran === STAGES.length && totals.failed === 0) {
    api.world._createWorldDone = true;
    api.world._createWorldVersion = WORLD_CONTENT_VERSION;
  }
  try {
    const refreshed = refreshConnectedClients(api);
    if (refreshed > 0) state.sendSystemMessage(`  Visibility refreshed for ${refreshed} client(s)`);
  } catch (e) { api.log?.(`[createworld] mob refresh: ${e.message}`); }
  const save = queueWorldSave(api, state);
  const npcCount = countNonPlayerMobs(api.world);
  state.sendSystemMessage(
    `CreateWorld ${totals.failed ? `finished with ${totals.failed} failure(s)` : 'done'}. ` +
    `Total content records added: ${totals.added}. NPCs in world: ${npcCount}.`,
  );
  state.reportWorldCommand?.({ ...totals, npcCount, fullWorldRun }, save);
  return totals;
}

// Share the command's actual stage order and source rows with both previews.
// A row can expand to several items, be delegated, or be present already.
// Only the live apply pass can report the actual change count.
let catalogue;
function worldSetup(api) {
  const {actorCounts, ...content} = worldContent(api);
  const sources = catalogue ??= worldSources();
  return {
    version: WORLD_CONTENT_VERSION, ...content,
    stages: STAGES.map(({name}) => ({ id:name, counts:name === 'QuestNPCs' ? actorCounts ?? null : sources[name] ?? null })),
  };
}

function worldSources() {
  const counts = (rows, mapOf = row => row.map) => {
    const byFacet = [0,0,0,0,0,0];
    for (const row of rows) {
      const facet = mapOf(row);
      if (byFacet[facet] != null) byFacet[facet]++;
    }
    return byFacet;
  };
  return {
    Decorations: counts(decorationSources()),
    Signs: counts(signSources()),
    Doors: counts(loadDoorEntries().entries),
    Teleporters: counts(teleporterSources()),
    Moongates: counts(MOONGATE_LOCATIONS),
    Shrines: counts(SHRINES, () => 1),
    Sigils: counts(STANDARD_SIGILS, row => row[3]),
    XmlSpawners: counts(xmlSources().filter(row => row.isRunning)),
    RegionalNPCs: counts(regionalNpcSources()),
  };
}

/** Build the create-world preview gump (resizepic + 1 toggle button per
 *  stage + Run / Cancel). Each stage's button cycles enabled/disabled.
 *  buttonId convention:
 *    0     close (cancel)
 *    1     RUN with current toggle mask
 *    100+i toggle stage i
 *  We re-render the gump after every toggle so the checkboxes update.
 */
function openCreateWorldGump(api, state, enabledMask) {
  const { stages } = worldSetup(api);
  const W = 460;
  const headerH = 48;
  const rowH = 26;
  const footerH = 64;
  const H = headerH + STAGES.length * rowH + footerH;
  const texts = [];
  const lines = [`{ resizepic 0 0 5054 ${W} ${H} }`];
  // Title
  texts.push('── CreateWorld preview ──');
  lines.push(`{ text 20 14 1153 ${texts.length - 1} }`);
  // Hint row
  texts.push('Click each stage to toggle. Run executes only selected stages.');
  lines.push(`{ text 20 30 70 ${texts.length - 1} }`);
  // Per-stage rows
  for (let i = 0; i < STAGES.length; i++) {
    const y = headerH + i * rowH;
    const on = ((enabledMask >> i) & 1) === 1;
    // 4017/4018 = empty button (cancel art); 4023/4024 = filled (apply
    // art). Use them as our checkbox-on / checkbox-off pair so the
    // visual state is obvious without needing a separate {checkbox …}
    // primitive (the layout parser doesn't support that opcode yet).
    const upArt   = on ? 4023 : 4017;
    const downArt = on ? 4024 : 4018;
    lines.push(`{ button 20 ${y} ${upArt} ${downArt} 1 0 ${100 + i} }`);
    const c = stages[i].counts?.reduce((sum,n) => sum+n, 0);
    const cTxt = (c != null && c > 0) ? `  (${c} source rows)` : '';
    texts.push(`${on ? '[x]' : '[ ]'}  ${STAGES[i].name}${cTxt}`);
    lines.push(`{ text 52 ${y + 4} ${on ? 70 : 904} ${texts.length - 1} }`);
  }
  // Run / Cancel
  const btnY = headerH + STAGES.length * rowH + 12;
  lines.push(`{ button 20  ${btnY} 4023 4024 1 0 1 }`);
  texts.push(`Run selected (${popcount(enabledMask)} of ${STAGES.length})`);
  lines.push(`{ text 50  ${btnY + 4} 1153 ${texts.length - 1} }`);
  lines.push(`{ button 260 ${btnY} 4017 4018 1 0 0 }`);
  texts.push('Cancel');
  lines.push(`{ text 290 ${btnY + 4} 1153 ${texts.length - 1} }`);
  api.gumps.send(state, { definitionId: 'server:commands-admin-createworld:open-create-world-gump', x: 80, y: 80, layout: lines.join(''), texts }, (resp) => {
    const btn = resp.buttonId | 0;
    if (btn === 0) return;                  // cancel
    if (btn >= 100 && btn < 100 + STAGES.length) {
      // Toggle and re-open. Mask XOR with the bit so the +/- cycle
      // reads naturally to the operator.
      const idx = btn - 100;
      openCreateWorldGump(api, state, enabledMask ^ (1 << idx));
      return;
    }
    if (btn === 1) {
      runStages(api, state, {}, enabledMask);
    }
  });
}

function popcount(n) { let c = 0; while (n) { c += n & 1; n >>>= 1; } return c; }

export default function register(api) {
  if (!api.commands || !api.items) return () => {};

  // A partial import also needs its saved sigils rebound after a restart.
  // Only fully populated shards recreate missing physical items on boot.
  registerStandardSigils(api, { restoreOnly: api.world._createWorldDone === false });

  api.commands.register({
    name: 'createworld',
    worldSetup: () => worldSetup(api),
    help: '[createworld [facet... | gump | force] — populate the world with ServUO decorations, travel routes and NPCs. Use [createworld gump to preview stages or [createworld force to fill missing content without a wipe.',
    access: 'Admin',
    run(ctx) {
      const args = ctx.args ?? [];
      // Preview gump path. Lets the operator inspect what each stage
      // would do (and which catalog files have data) before committing.
      // Show the plan for each batch before [createworld changes
      // anything so the operator can review the selected scope.
      if (args[0] === 'gump') {
        if (!api.gumps?.send) {
          ctx.state.sendSystemMessage('Gump runtime unavailable — use `[createworld` without `gump` to run.');
          return;
        }
        const enabled = (1 << STAGES.length) - 1;   // all on by default
        openCreateWorldGump(api, ctx.state, enabled);
        return;
      }
      // Hard-block: refuse a second invocation. ServUO's CreateWorld is
      // also single-shot (it tracks per-stage applied flags) but ours
      // logged "skipped" silently — the operator couldn't tell it had
      // already run. Use a single explicit guard so the message is loud
      // and easy to recover from.
      const plan = ctx.worldPlan;
      const force = plan?.repair || args[0] === 'force';
      if (api.world._createWorldDone && !force && !args.length) {
        const applied = api.world._createWorldVersion | 0;
        const versionHint = applied < WORLD_CONTENT_VERSION
          ? ` Content version ${applied} is older than ${WORLD_CONTENT_VERSION}.`
          : '';
        ctx.state.sendSystemMessage(
          'CreateWorld: already run on this shard.' + versionHint +
          ' Use [createworld force to fill missing content without a wipe or [createworld gump to preview stages.',
        );
        return;
      }
      const facetArgs = force ? args.slice(1) : args;
      const facets = plan ? plan.facets : parseFacets(facetArgs);
      if (facets === false) return ctx.state.sendSystemMessage('Choose distinct facets 0 through 5.');
      const opts = facets ? { facets } : {};
      runStages(api, ctx.state, opts, plan?.mask);
    },
  });

  api.commands.register({
    name: 'deleteworld',
    help: '[deleteworld [facet...] — remove everything [createworld placed.',
    access: 'Admin',
    run(ctx) {
      const args = ctx.args ?? [];
      const facets = parseFacets(args);
      if (facets === false) return ctx.state.sendSystemMessage('Choose distinct facets 0 through 5.');
      const opts = facets ? { facets } : {};
      ctx.state.sendSystemMessage('DeleteWorld: removing generated content…');
      // Close the global population gate before teardown. The command is
      // synchronous, but this also makes the intended state explicit to all
      // runtime systems and prevents a follow-up timer from refilling groups.
      api.world._createWorldDone = false;
      api.world._createWorldVersion = 0;
      const despawned = despawnSelectedGroups(api, facets);
      const totals = { removed: 0, failed: 0 };
      for (const stage of STAGES) {
        try {
          const r = stage.remove(api, opts);
          const n = r.removed ?? 0;
          totals.removed += n;
          totals.failed += r.failed ?? 0;
          ctx.state.sendSystemMessage(`  ${stage.name}: -${n}`);
        } catch (e) {
          totals.failed++;
          ctx.state.sendSystemMessage(`  ${stage.name}: FAILED — ${e.message}`);
        }
      }
      // Otherwise boot-time controllers would restore the deleted facet.
      if (facets) ctx.state.sendSystemMessage('Spawning paused after partial removal. Run a full [createworld to restore all facets.');
      refreshConnectedClients(api);
      queueWorldSave(api, ctx.state);
      ctx.state.sendSystemMessage(
        `DeleteWorld removed ${totals.removed} records, failures=${totals.failed}, ` +
        `despawned ${despawned.mobilesRemoved} actor(s) from ${despawned.groupsMatched} group(s).`,
      );
    },
  });

  api.commands.register({
    name: 'recreateworld',
    // Note: also clears the hard-block flag below so the inner
    // createworld-style apply pass re-stamps it after success.
    help: '[recreateworld [facet...] — wipe + repopulate the generated content.',
    access: 'Admin',
    run(ctx) {
      const args = ctx.args ?? [];
      const facets = parseFacets(args);
      if (facets === false) return ctx.state.sendSystemMessage('Choose distinct facets 0 through 5.');
      const opts = facets ? { facets } : {};
      if (!ready(api,ctx.state)) return;
      let removed = 0; let removeFailures = 0;
      if (!facets) {
        api.world._createWorldDone = false;
        api.world._createWorldVersion = 0;
      }
      const despawned = despawnSelectedGroups(api, facets);
      for (const stage of STAGES) {
        try {
          const result = stage.remove(api, opts);
          removed += result.removed ?? 0;
          removeFailures += result.failed ?? 0;
        }
        catch (e) {
          removeFailures++;
          ctx.state.sendSystemMessage(`  ${stage.name} remove FAILED — ${e.message}`);
          api.log?.(`[recreateworld] ${stage.name} remove threw: ${e.stack ?? e.message}`);
        }
      }
      // Clear the hard-block so a follow-on `[createworld` can run
      // without arguments. Per-facet runs (`[recreateworld 1`) leave
      // the flag alone since the world is still partially populated.
      ctx.state.sendSystemMessage(`RecreateWorld: removed ${removed}; repopulating…`);
      const result = runStages(api, ctx.state, { ...opts, rebuilding:true }, 0xffff, removeFailures);
      ctx.state.sendSystemMessage(
        `RecreateWorld: -${removed} +${result.added}, despawned=${despawned.mobilesRemoved}` +
        (result.failed ? `, failures=${result.failed}.` : '.'),
      );
    },
  });

  return () => {
    catalogue = null;
    clearWorldCatalogs();
  };
}
