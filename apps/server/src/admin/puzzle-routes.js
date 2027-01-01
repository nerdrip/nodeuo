import path from 'node:path';
import { openPuzzleLibrary } from '../../../scripts/src/_puzzle-library.js';

// Resolve the active script on each request. A script reload replaces its
// callbacks, and GM Land has its own script tree as well as a private save.
export function registerPuzzleStudio(routes, {sharedCtx, scriptsDir, saveDir, persistence, worldBusy}) {
  let offline;
  const controller = () => sharedCtx?.systems?.puzzleTrails;
  const live = () => sharedCtx?.world?._createWorldDone === true && typeof controller()?.refresh === 'function';
  const library = () => controller()?.library ?? (offline ??= openPuzzleLibrary(
    {saveDir}, path.join(scriptsDir, 'data/world/puzzle-trails.json')));
  function catalog() {
    return {...library().snapshot(),live:live(),placed:controller()?.placed?.() ?? {}};
  }
  routes.push({
    method:'GET',path:'/api/puzzle-studio/catalog',
    run:() => {
      try { return catalog(); }
      catch (error) { return {error:error.message}; }
    },
  });
  let syncing = false;
  routes.push({
    method:'POST',path:'/api/puzzle-studio/save',
    async run({body}) {
      if (syncing || worldBusy?.()) return {error:'A world or catalogue update is in progress. Please retry.',conflict:true};
      const {action,revision,trail,id} = body ?? {};
      if (action === 'sync' && !live()) return {error:'Run Create World before syncing puzzle sites.'};
      try { library().change(body); }
      catch (error) { return {error:error.message,conflict:!!error.conflict}; }
      const after = {action,id:trail?.id ?? id,revision:revision + (action === 'sync' ? 0 : 1)};
      if (!['publish','remove','sync'].includes(action)) return {...catalog(),after};
      if (!live()) return {...catalog(),after,notice:'Library saved. Run Create World to update the sites.'};
      // The durable library is the source of truth. If scenery or a save
      // fails, return its new revision so Sync can be retried without
      // publishing twice or losing an administrator's draft.
      syncing = true;
      let notice;
      try {
        const result = controller().refresh();
        if (result?.failed) throw new Error('Some sites could not be placed.');
        if (persistence?.requestSave) await persistence.requestSave(sharedCtx.world,saveDir);
        else notice = 'Sites updated. Save the world to keep the new placements.';
        after.added = result?.added ?? 0;
        after.removed = result?.removed ?? 0;
      } catch (error) {
        notice = 'Library saved. World update incomplete. Retry Sync. ' + error.message;
      } finally { syncing = false; }
      return {...catalog(),after,notice};
    },
  });
  return {busy:()=>syncing};
}
