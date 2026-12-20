import { planTerrain } from './map-terrain.js';

const $=id=>document.getElementById(id);
const all=selector=>document.querySelectorAll(selector);
const value=name=>$('area-'+name).valueAsNumber;
const key=(x,y)=>x+'|'+y;
const hints={
  paintLand:'Drag to paint. Shift-drag fills a rectangle.',
  placeStatic:'Drag to place objects. Shift-drag fills a rectangle.',
  remove:'Click a placed object to remove it from the draft or queue its deletion.',
  inspect:'Click a mobile or a tile to inspect it.',
  path:'Click two endpoints. Alt-click to continue a path.',
  pick:'Click to copy a tile, its elevation and hue.',
};
const surfaces=[['keep','Keep surface'],['brush','Land brush'],[3,'Grass'],[22,'Sand'],[113,'Dirt'],
  [168,'Water'],[196,'Forest'],[228,'Rock'],[268,'Snow']];

export function mountMapWorkbench({ed,notice,drawTilePreview,landNameOf,staticNameOf,loadLand}) {
  let tab='paint',current='',active=false,centred=false;
  const tile=$('area-tile'),shape=$('area-shape'),stats=$('area-stats');
  for (const [id,label] of surfaces) tile.add(new window.Option(label,String(id)));
  function cancel() {
    active=false;
    if (ed.landPreview) ed.requestRender();
    ed.landPreview=null;
    $('cancel-terrain').hidden=true;
    $('area-apply').disabled=true;
    $('area-preview').textContent='Preview on map';
    stats.textContent='Select a rectangle or enter its coordinates.';
    stats.classList.remove('invalid');
  }
  function show(next) {
    if (next!==tab) {
      cancel();
      if (next!=='build') ed.cancelSpawner?.();
      $('map-panes').scrollTop=0;
    }
    tab=next;
    for (const b of all('#map-tabs [data-tab]')) b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
    for (const pane of all('#side [data-pane]')) pane.hidden=pane.dataset.pane!==tab;
  }
  function tool(name) {
    if (name!=='select') cancel();
    if (hints[name]) show('paint');
    if (name==='select') show('area');
    if (['placeMulti','placePrefab','tp'].includes(name)) show('build');
    const prefab=name==='placePrefab' ? ed.activePrefab : name==='placeMulti' ? ed.activeMulti : null;
    if (prefab) $('structure-summary').textContent=(prefab.name || 'Design')+' · '+(prefab.tiles?.length ?? 0)+' parts. Click the map to place.';
    $('brush-hint').textContent=hints[name] || 'Choose a brush or click a palette tile to start painting.';
    $('path-spacing').hidden=name!=='path';
    for (const b of all('#side [data-tool]')) b.setAttribute('aria-pressed',String(b.dataset.tool===name));
    brush();
  }
  function brush() {
    const land=ed.brushKind==='land',id=ed.brushId;
    for (const el of all('#side [data-static]')) el.hidden=land;
    $('palette-category').hidden=land;
    $('brush-z').disabled=!ed.brushZOverride&&!ed.brushOffset;
    tile.options[1].textContent='Brush · '+(landNameOf(ed.brushIds.land) || '#'+ed.brushIds.land);
    if (current===ed.brushKind+id) return;
    current=ed.brushKind+id;
    const canvas=$('brush-image').cloneNode();
    $('brush-image').replaceWith(canvas);
    drawTilePreview(canvas,ed.brushKind,id);
    $('brush-id').value='0x'+id.toString(16).padStart(4,'0');
    $('brush-name').textContent=(land?landNameOf(id):staticNameOf(id)) || (land?'Land tile':'Static object');
  }
  for (const button of all('#map-tabs button')) button.onclick=()=>{
    const next=button.dataset.tab;
    show(next);
    if (next==='area') ed.setTool('select');
    if (next==='paint' && !hints[ed.tool]) ed.setTool(ed.brushKind==='land'?'paintLand':'placeStatic');
    if (next==='build' && hints[ed.tool]) {ed.setTool('select');show('build');}
  };
  function draft() {
    cancel();
    const clean=!ed.pendingLand.length&&!ed.pendingAdds.length&&!ed.pendingRemoves.size;
    $('map-save').disabled=clean;
    $('map-discard').disabled=clean;
  }
  function options() {
    const mode=shape.value;
    for (const label of all('#side [data-for]')) label.hidden=!label.dataset.for.split(' ').includes(mode);
    tile.options[0].disabled=mode==='surface'||mode==='island';
    if (tile.value==='keep' && tile.options[0].disabled) tile.value=mode==='island'?'3':'brush';
    $('area-base-label').textContent=mode==='island'?'Sea level':mode==='slope'?'Start Z':'Elevation Z';
    $('area-rise-label').textContent=mode==='island'?'Peak above sea':'Height change';
    $('area-rise').min=mode==='island'?'1':'-255';
    const count=value('w')*value('h');
    $('area-count').textContent=count>0?count+' tiles':'';
  }
  function readPlan() {
    if (ed.sliceFacet!==ed.facet || !ed.tiles) throw Error('Wait for this facet to load.');
    const occupied=new Set(ed.pendingAdds.map(p=>key(p.x,p.y)));
    const taken=(x,y)=>occupied.has(key(x,y)) ||
      ed.cells?.[key(x-ed.sliceX0,y-ed.sliceY0)]?.some(t=>!t.serial||!ed.pendingRemoves.has(t.serial));
    const surface=tile.value==='keep' ? null : tile.value==='brush' ? ed.brushIds.land : Number(tile.value);
    const config={x:value('x'),y:value('y'),w:value('w'),h:value('h'),shape:shape.value,tileId:surface,
      base:value('base'),rise:value('rise'),axis:$('area-axis').value,shore:value('shore'),seed:value('seed'),
      protect:$('area-protect').checked};
    return planTerrain(config,(x,y)=>ed.mapBounds && (x>=ed.mapBounds.width || y>=ed.mapBounds.height)
      ? null : ed.tileAt(x,y),taken);
  }
  function preview() {
    active=true;
    stats.classList.remove('invalid');
    ed.landPreview=null;
    $('area-apply').disabled=true;
    $('cancel-terrain').hidden=false;
    $('area-preview').textContent='Cancel preview';
    try {
      const {rows,skipped,minZ,maxZ}=readPlan();
      const surfaces=new Set(rows.map(r=>r.tileId));
      for (const id of surfaces) loadLand(id);
      ed.landPreview=new Map(rows.map(r=>[key(r.x,r.y),[r.tileId,r.z]]));
      stats.textContent=rows.length+' changes · '+skipped+' protected'+(rows.length?' · Z '+minZ+' … '+maxZ:'');
      $('area-apply').disabled=!rows.length;
    } catch (error) {
      stats.classList.add('invalid');
      stats.textContent=error.message;
    }
    ed.requestRender();
  }
  function apply() {
    if (!active||!ed.landPreview?.size||ed.saving) return;
    let rows;
    try { ({rows}=readPlan()); }
    catch { preview(); return; }
    if (rows.length!==ed.landPreview.size || rows.some(({x,y,tileId,z})=>{
      const cell=ed.landPreview.get(key(x,y));
      return cell?.[0]!==tileId || cell[1]!==z;
    })) {
      preview();
      return notice('Preview updated. Review the new changes before applying.');
    }
    ed.recordHistory();
    for (const row of rows) {
      ed.setPendingLand(row);
      ed.tiles[(row.y-ed.sliceY0)*ed.sliceW+row.x-ed.sliceX0]=[row.tileId,row.z];
    }
    ed.updatePendingHud();
    ed.requestRender();
    notice(rows.length+' land tiles added to the draft. Undo reverses this step.','ok');
  }
  function selected() {
    const r=ed.rectBounds();
    if (!r) return;
    centred=true;
    for (const [k,v] of Object.entries({x:r.x0,y:r.y0,w:r.x1-r.x0+1,h:r.y1-r.y0+1})) $('area-'+k).value=v;
    if (tab!=='build') show('area');
    options();
    ed.refreshLandscape?.();
  }
  function centre() {
    centred=true;
    $('area-x').value=Math.max(0,Math.round(ed.cx)-Math.floor((value('w')||1)/2));
    $('area-y').value=Math.max(0,Math.round(ed.cy)-Math.floor((value('h')||1)/2));
    ed.clearSelection();
    if (active) preview();
  }
  function loaded() {
    if (!centred) {
      centre();
      $('area-base').value=ed.zAtWorld(Math.round(ed.cx),Math.round(ed.cy));
    }
    if (active) preview();
  }
  $('area-centre').onclick=centre;
  $('area-preview').onclick=()=>active?cancel():preview();
  $('area-apply').onclick=apply;
  $('cancel-terrain').onclick=cancel;
  for (const input of all('[data-pane="area"] [id^="area-"]:is(select,input)')) {
    input.addEventListener('input',()=>{
      if (['area-x','area-y','area-w','area-h'].includes(input.id)) ed.clearSelection();
      options();
      if (active) preview();
    });
  }
  $('pan-map').onclick=()=>{
    ed.panMode=!ed.panMode;
    $('pan-map').setAttribute('aria-pressed',String(ed.panMode));
    ed.requestRender();
  };
  $('side-toggle').setAttribute('aria-controls','side');
  $('side-toggle').setAttribute('aria-expanded','true');
  $('side-toggle').addEventListener('click',()=>$('side-toggle').setAttribute('aria-expanded',
    String($('root').classList.contains('side-collapsed'))));
  tool(ed.tool); options(); draft();
  return {tool,brush,show,draft,cancel,selected,loaded};
}
