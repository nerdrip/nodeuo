const names = ['Felucca', 'Trammel', 'Ilshenar', 'Malas', 'Tokuno', 'Ter Mur'];
const detail = {
  Decorations: ['Decorations', 'Furniture, lights and containers'],
  Signs: ['Signs', 'Shop and town signs'],
  Doors: ['Doors', 'Doors, secret passages, gates and portcullises'],
  Teleporters: ['Teleporters', 'Entrances, exits and travel pads'],
  Moongates: ['Moongates', 'Public travel networks'],
  Shrines: ['Shrines', 'Resurrection sites on Trammel'],
  XmlSpawners: ['XML spawners', 'Creature groups, vendors and loot'],
  RegionalNPCs: ['Regional NPCs', 'Named townspeople and merchants'],
  Sigils: ['Sigils', 'Faction town stones'],
  QuestNPCs: ['Quest NPCs', 'Quest givers and objectives'],
  RuntimeLandmarks: ['Landmarks', 'Scripted altars, puzzles and portals'],
};
const sources = [
  ['world','decorations','Decorations & doors'],
  ['links','signs','Signs'],
  ['links','teleporters','Teleporters'],
  ['world','regional-npcs','Regional NPCs'],
  ['world','xmlspawners','XML spawners'],
];
const presets = {
  towns: ['Decorations', 'Signs', 'Doors', 'RegionalNPCs'],
  travel: ['Teleporters', 'Moongates', 'Shrines'],
  population: ['XmlSpawners', 'RegionalNPCs', 'QuestNPCs'],
  stories: ['Doors','QuestNPCs','RuntimeLandmarks'],
};
const number = value => Number(value).toLocaleString('en-US');

// World commands run synchronously, then wait for a disk commit. Tab changes
// may discard the view but must never trigger a retry or lose the receipt.
let pending, last;
export async function mountWorldSetup({ root, signal, api, esc, confirmAccess, core, doReload, refreshDashboard }) {
  root.innerHTML = '<div class="ws"><p role="status">Reading the active world catalogue…</p></div>';
  const host = root.firstElementChild;
  const $ = sel => host.querySelector(sel);
  const inputs = name => [...host.querySelectorAll('input[name="'+name+'"]')];
  let data, currentSelection, refreshing = false, pollTimer;
  signal.addEventListener('abort', () => clearTimeout(pollTimer), { once: true });
  const load = async () => {
    clearTimeout(pollTimer);
    if (pending) await pending.catch(()=>{});
    if (signal.aborted) return;
    core.requestBroker.invalidate('/api/world/setup');
    data = await api('GET','/api/world/setup');
    if (signal.aborted) return;
    draw();
    // Another administrator may have started a command before we opened this page.
    if (data.running) pollTimer = setTimeout(refresh, 3000);
  };

  function draw() {
    const catalogue = data.catalogue;
    const stages = catalogue?.stages ?? [];
    const preset = (id,text) => `<button data-preset="${id}">${text}</button>`;
    const status = data.populated ? 'Populated · v'+data.appliedVersion : 'Awaiting full setup';
    host.innerHTML = `
      <div class="ws-bar">
        <div><h2>World setup</h2><p>Populate existing terrain with objects, travel routes and inhabitants.</p></div>
        <div class="ws-tools"><a href="/editor" target="_blank" rel="noopener">Edit terrain ↗</a><a href="/studio" target="_blank" rel="noopener">Catalogues ↗</a><button data-refresh>Refresh</button></div>
      </div>
      <div class="ws-strip">
        <strong class="${data.populated?'ws-ok':'ws-hint'}">${esc(status)}</strong>
        <span>${number(data.items)} items</span><span>${number(data.mobiles)} mobiles</span><span>${number(data.groups)} spawn groups</span>
        ${catalogue?`<span>Catalogue v${esc(catalogue.version)}</span>`:''}
      </div>
      ${catalogue ? `<div class="ws-grid">
        <div>
          <div class="card">
            <div class="ws-bar"><h3>Facets</h3><div class="ws-tools"><button data-facets="all">All facets</button><button data-facets="none">Clear</button></div></div>
            <div class="ws-facets">${names.map((name,i)=>`<label><input type="checkbox" name="facet" value="${i}" checked>${name}</label>`).join('')}</div>
          </div>
          <div class="card">
            <div class="ws-bar"><h3>Content stages</h3><div class="ws-tools">${preset('all','All stages')}${preset('towns','Towns')}${preset('travel','Travel')}${preset('population','Population')}${preset('stories','Quests & secrets')}${preset('none','Clear')}</div></div>
            <div class="ws-stages">
              ${stages.map(({id})=>`<label><input type="checkbox" name="stage" value="${esc(id)}" checked>
                <span>${esc(detail[id]?.[0] ?? id)}<small>${esc(detail[id]?.[1])}</small></span><span class="ws-count"></span></label>`).join('')}
            </div>
            <p>Counts show catalogue rows on the selected facets. Runtime stages use scripts to determine placement.</p>
            <details class="ws-content"><summary>Quests & secrets · ${number(catalogue.quests?.chains??0)} chains · ${number(catalogue.seeds?.length??0)} landmark sets</summary>
              <p>Across the shard · ${number(catalogue.quests?.stages??0)} quest stages · ${number(catalogue.quests?.journal??0)} ML definitions · ${number(catalogue.quests?.classic??0)} classic definitions</p>
              <p>Chronicles · ${number(catalogue.quests?.imports??0)} adventures · ${number(catalogue.quests?.routed??0)} with destinations · ${number(catalogue.quests?.rewarded??0)} with rewards</p>
              <p>These registries overlap. ${number(catalogue.quests?.journalExtracted??0)} ML and ${number(catalogue.quests?.classicExtracted??0)} classic definitions use imported fallback data. ${number(catalogue.quests?.archived??0)} ML entries are archived and cannot be accepted.</p>
              <p>The Quests &amp; secrets preset repairs doors, quest NPCs, journey stones and puzzle sites. A full repair records the new world version.</p>
              <a href="/puzzle-studio" target="_blank" rel="noopener">Open Puzzle Studio ↗</a>
              <p><a href="/studio?domain=quests&amp;file=world%2Fquest-actors.json" target="_blank" rel="noopener">Edit quest actors ↗</a>
                · <a href="/studio?domain=quests&amp;file=world%2Fquest-visits.json" target="_blank" rel="noopener">Edit journey stones ↗</a>
                · <a href="/studio?domain=quests&amp;file=world%2Fquest-discoveries.json" target="_blank" rel="noopener">Edit discoveries ↗</a></p>
              <ul data-landmark-sets></ul>
            </details>
          </div>
        </div>
        <div>
          <div class="card ws-review">
            <h3>Run plan</h3>
            <div data-plan aria-live="polite"></div>
            <button type="button" class="primary" data-review>Review plan</button>
            <div class="ws-tools"><button data-save-plan>Save selection</button><button data-restore>Load selection</button></div>
            <p>Selections stay in this browser.</p>
          </div>
        </div>
      </div>` : '<div class="card"><h3>Setup unavailable</h3><p>Load the CreateWorld command and refresh to configure a run.</p></div>'}
      <section class="card ws-sources" aria-label="World catalogues">
        <h3>Placement catalogues</h3>
        <p>These are the saved rules for new placements. Restoring a catalogue leaves objects already in the world in place.</p>
        ${data.localError?'<p class="ws-error">'+esc(data.localError)+'</p>':''}
        <div>${sources.map(([domain,key,label])=>{
          const file='world/'+key+'.json';
          const found=data.localChanges?.find(change=>change.path===file);
          const parts=found?[[found.overrides,'changed'],[found.custom,'new'],[found.removed,'hidden']]
            .filter(([n])=>n).map(([n,text])=>number(n)+' '+text).join(' · '):'';
          return '<a target="_blank" rel="noopener" href="/studio?domain='+domain+'&amp;file='+encodeURIComponent(file)+'">'+
            label+' ↗<small class="'+(parts?'ws-hint':'')+'">'+(parts||(data.localError?'Check source':'Default'))+'</small></a>';
        }).join('')}</div>
        <p>After publishing, refresh this plan. If you saved without activating changes, reload scripts first.</p>
        <button data-reload>Reload scripts and refresh plan</button>
      </section>
      <section data-result tabindex="-1" aria-live="polite"></section>
      <details class="card ws-destructive"><summary>Destructive actions on all facets</summary>
        <p>These actions ignore the selection above. <a href="/#operations/storage" target="_blank" rel="noopener">Review backups in Operations ↗</a> before proceeding.</p>
        <div class="ws-bar"><span>Remove generated content, despawn groups and run all stages again.</span><button class="danger" data-recreate>Recreate world</button></div>
        <div class="ws-bar"><span>Delete all NPCs, houses and world items. Accounts, characters and carried or equipped items survive.</span><button class="danger" data-wipe>Wipe world</button></div>
      </details>
      <dialog class="modal" aria-labelledby="ws-confirm-title">
        <form method="dialog"><h3 id="ws-confirm-title">Review world changes</h3><div data-check></div>
        <div class="ws-tools"><button value="cancel" autofocus>Cancel</button><button class="primary" value="run"></button></div></form>
      </dialog>`;

    const selected = name => inputs(name).filter(c=>c.checked).map(c=>c.value);
    const selection = () => ({
      facets: selected('facet').map(Number), stages: selected('stage'),
      version: catalogue.version, repair: data.populated, revision:data.revision,
    });
    function update() {
      if (!catalogue) return;
      const choice = selection();
      currentSelection=choice;
      const whole = choice.facets.length===names.length && choice.stages.length===stages.length;
      let rows=0, runtime=0, empty=false;
      for (const [i,box] of inputs('stage').entries()) {
        const {counts} = stages[i];
        const count = counts && choice.facets.reduce((n,f)=>n+counts[f],0);
        const missing = counts && !counts.some(Boolean);
        box.closest('label').querySelector('.ws-count').textContent = missing ? 'Missing' : counts ? number(count) : 'Runtime';
        if (!box.checked) continue;
        if (missing) empty=true;
        if (counts) rows+=count;
        else runtime++;
      }
      $('[data-landmark-sets]').innerHTML=(catalogue.seeds??[]).map(s=>{
        const count=s.counts && choice.facets.reduce((n,f)=>n+s.counts[f],0);
        const label=s.error?esc(s.error):count==null?'Runtime':number(count)+' sites';
        return '<li>'+esc(s.id)+' · '+label+'</li>';
      }).join('');
      const unavailable=whole && catalogue.missing?.length;
      const invalid = unavailable ? 'Missing world content. Reload scripts and check ' + catalogue.missing.join(', ') + '.' :
        empty ? 'A selected stage has no source data. Check the catalogue.' :
        !choice.facets.length || !choice.stages.length ? 'Select at least one facet and one stage.' :
        !rows && !runtime ? 'There are no catalogue rows in this selection.' : '';
      const mode = data.populated ? 'Repair world' : whole ? 'Create world' : 'Populate selection';
      const effect = whole ? 'A successful complete run enables normal spawning and records this catalogue version.'
        : data.populated ? 'Normal spawning stays enabled. The last full version stays unchanged.'
        : 'Normal spawning stays paused until every stage runs successfully on all six facets.';
      $('[data-plan]').innerHTML = `
        <h4>${mode}</h4>
        <p>${choice.facets.map(f=>names[f]).join(' · ') || 'No facets'}</p>
        <dl><dt>Selected stages</dt><dd>${choice.stages.length} / ${stages.length}</dd><dt>Source rows</dt><dd>${number(rows)}</dd><dt>Runtime stages</dt><dd>${runtime}</dd></dl>
        <p>Existing placements are checked for duplicates. Generated records may be repaired. Changes are saved automatically.</p>
        <p class="ws-hint">${esc(invalid || effect)}</p>`;
      $('[data-review]').disabled = Boolean(invalid);
      $('[data-review]').textContent = 'Review '+(data.populated?'repair':'plan');
      $('button[value="run"]').textContent = mode;
      $('[data-save-plan]').disabled = Boolean(invalid);
      $('[data-restore]').disabled = !core.workspaceState.read('worldSetup').selection;
    }
    function check(name, values) {
      for (const box of inputs(name)) box.checked = values.includes(box.value);
      update();
    }
    for (const button of host.querySelectorAll('[data-preset]')) button.onclick=()=>{
      const key=button.dataset.preset;
      check('stage',key==='all'?stages.map(s=>s.id):presets[key]??[]);
    };
    for (const button of host.querySelectorAll('[data-facets]')) button.onclick=()=>{
      check('facet',button.dataset.facets==='all'?names.map((_,i)=>String(i)):[]);
    };
    for (const box of [...inputs('facet'),...inputs('stage')]) box.onchange=update;
    if (catalogue) {
      // Refresh status and results without expanding a limited selection.
      if (currentSelection) {
        for (const box of inputs('stage')) box.checked=currentSelection.stages.includes(box.value);
        for (const box of inputs('facet')) box.checked=currentSelection.facets.includes(Number(box.value));
      }
      $('[data-save-plan]').onclick=()=>{
        try {
          core.workspaceState.remember('worldSetup',{selection:selection()});
          update();
          core.toast('Selection saved in this browser.','success');
        } catch { core.toast('Could not store this selection.','error'); }
      };
      $('[data-restore]').onclick=()=>{
        const saved=core.workspaceState.read('worldSetup').selection;
        if (!saved || saved.version!==catalogue.version || !Array.isArray(saved.stages) || !Array.isArray(saved.facets)
          || saved.stages.some(id=>!stages.some(s=>s.id===id))) {
          core.toast('Saved selection no longer matches this catalogue.','error');
          return;
        }
        check('facet',saved.facets.map(String));
        check('stage',saved.stages);
      };
      $('[data-review]').onclick=()=>{
        const plan = selection();
        const dialog=$('dialog');
        $('[data-check]').innerHTML = `<p>${plan.facets.map(f=>names[f]).join(' · ')}</p>
          <p>${plan.stages.map(id=>esc(detail[id]?.[0]??id)).join(', ')}</p>
          <p class="ws-hint">${esc($('.ws-review .ws-hint').textContent)}</p>
          <p>Apply to the live shard and save immediately? A failed stage can leave partial changes.</p>`;
        dialog.returnValue = 'cancel';
        dialog.onclose=()=>{ if (dialog.returnValue==='run' && !signal.aborted) run({ command:'createworld', selection:plan }); };
        dialog.showModal();
      };
    }
    $('[data-refresh]').onclick=()=>refresh();
    $('[data-reload]').onclick=()=>refresh(true);
    $('[data-recreate]').onclick=()=>{
      if (window.confirm('Remove generated content, despawn groups and repopulate ALL facets? Players and accounts survive.')) {
        run({command:'recreateworld',confirm:'recreateworld-yes'});
      }
    };
    $('[data-wipe]').onclick=()=>{
      if (window.confirm('Permanently remove every NPC, world item, house and spawner? Player characters, accounts and carried or equipped possessions survive.')
        && window.confirm('Really wipe all facets? The server saves this change immediately.')) {
        run({command:'wipeworld',confirm:'wipeworld-yes'});
      }
    };
    update();
    showResult();
    if (pending || data.running) busy();
  }

  function busy() {
    for (const input of host.querySelectorAll('button:not([data-refresh]),input')) input.disabled=true;
    $('[data-result]').innerHTML = '<p class="ws-hint">World command in progress. Wait for save confirmation before running another command.</p>';
  }
  async function refresh(reloadScripts = false) {
    if (refreshing || pending || signal.aborted) return;
    refreshing = true;
    const controls = [...host.querySelectorAll('button:enabled,input:enabled')];
    for (const control of controls) control.disabled = true;
    host.setAttribute('aria-busy','true');
    try {
      if (reloadScripts) await doReload();
      await load();
    } catch (e) {
      if (!signal.aborted) core.toast(e.message,'error');
    } finally {
      refreshing = false;
      host.removeAttribute('aria-busy');
      for (const control of controls) if (control.isConnected) control.disabled = false;
    }
  }
  async function send(body) {
    const request = () => core.requestBroker.request('POST','/api/world/cmd',body,{
      dedupe:false,timeoutMs:180000,invalidate:'/api/',
    });
    try { return await request(); }
    catch (e) {
      if (e.status!==428) throw e;
      await confirmAccess();
      if (signal.aborted) throw new Error('Review the plan again before running.',{cause:e});
      return request();
    }
  }
  async function run(body) {
    if (refreshing || pending || data.running) return;
    busy();
    $('[data-refresh]').disabled=true;
    $('[data-result]').focus();
    pending = send(body);
    try { last = await pending; }
    catch (e) {
      last = e.payload?.error ? e.payload : {error: e.name==='TimeoutError'||e.name==='TypeError'
        ? 'No confirmation received. Check the shard before retrying.' : e.message};
    } finally { pending = null; }
    refreshDashboard();
    if (signal.aborted) {
      core.toast(last.error || 'World changes saved.',last.error ? 'error':'success');
      return;
    }
    if (last.status) Object.assign(data,last.status);
    draw();
    $('[data-result]').focus();
  }
  function showResult() {
    if (!last) return;
    const { error, report, persistence, messages } = last;
    const summary = report?.stages?.map(s=>`<li>${esc(detail[s.id]?.[0]??s.id)} <b>+${number(s.added)}</b>
      ${s.repaired?' · '+number(s.repaired)+' repaired':''}
      ${s.items?' · '+number(s.items)+' items':''}
      ${s.chests?' · '+number(s.chests)+' chests':''}
      ${s.failed?`<span class="ws-error"> · ${number(s.failed)} failed ${esc(s.error??'')}</span>`:''}
      ${s.seeds?.length?`<details><summary>Landmark results</summary><ul>${s.seeds.map(item=>
        `<li>${esc(item.id)} · +${number(item.added??0)} · removed ${number(item.removed??0)}
          ${item.failed?`<span class="ws-error">${number(item.failed)} failed ${esc(item.error??'')}</span>`:''}</li>`).join('')}</ul></details>`:''}</li>`).join('');
    $('[data-result]').innerHTML=`<div class="card">
      <h3>Last command</h3>
      <p class="${error?'ws-error':'ws-ok'}">${esc(error || 'Complete')}</p>
      ${persistence?`<p>${persistence.saved?'World saved in '+number(persistence.ms)+' ms':esc(persistence.error)}</p>`:''}
      ${summary?`<ul>${summary}</ul>`:''}
      ${report?.vendors?`<p>Vendor NPCs added · ${number(report.vendors.added)} · ${number(report.vendors.deferred)} groups waiting for retry</p>`:''}
      ${messages?.length?`<details><summary>Command log</summary><pre>${messages.map(esc).join('\n')}</pre></details>`:''}
    </div>`;
  }
  await load();
}
