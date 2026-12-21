#!/usr/bin/env node
// Offline audit of imported wearable definitions against an extracted Classic
// installation. Outputs only IDs and diagnostics, never the source graphics.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { animationAction } from '../../packages/protocol/src/animation.js';
import { classicEquipmentAction, classicWorldOmission, equipmentAnimationBody,
  equipmentPaperdollGump, resolveEquipmentConversion } from '../../apps/client/src/assets/equipment-art.js';
import { resolvedMobileBody } from '../../apps/client/src/assets/mobile-atlas.js';
import { HUMANOID_BODIES } from '../../apps/client/src/shared/bodies.js';
import { LAYER_BACKPACK } from '../../apps/client/src/shared/layers.js';
import { itemStudioPreview } from '../../apps/server/src/admin/item-studio-preview.js';
import { classicCrop, compose } from '../../apps/server/src/admin/studio-preview-assets.js';

const root=join(import.meta.dirname,'../..');
const out=join(root,'artifacts/audit/classic-equipment');
const publicDir=realpathSync(join(root,'apps/client/public'));
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const asset=file=>json(join(publicDir,'assets',file));
const library=json(join(root,'apps/scripts/src/data/config/item-types.json'));
const worn=Object.values(library).filter(row=>row.equipLayer);
const atlas=asset('mobiles-atlas-index.json'), tiledata=asset('tiledata.json'), gumpAtlas=asset('gump-atlas.json');
atlas.bodies??={};
for (const shard of Object.values(atlas.shards??{})) {
  if (shard.file) Object.assign(atlas.bodies,asset(shard.file).bodies);
}
const manager={graphicsVersion:'classic',mobilesAtlas:atlas,tiledata,gumpAtlas,
  equipmentConversion:(body,id,track)=>resolveEquipmentConversion(atlas,tiledata,'classic',body,id,track)};
const modes=['classic'];
if (existsSync(join(publicDir,'custom/nodeuo-originals/index.json'))) modes.push('originals');
const issues=[], tasks=[], strips=new Map(), counts={}, results=[];
const rowsFor=(bank,group,facing)=>bank?.actions?.[group]?.dirs?.[facing];
const present=rows=>rows?.some(Boolean);

function preview(row,body,mode,group,direction,expected) {
  tasks.push(async()=>{
    const image=await itemStudioPreview({...row,publicDir,body,mode,view:'map',layer:row.equipLayer,group,direction});
    if (expected ? image?.omission!==expected : !image?.png?.length) {
      issues.push({definition:row.definitionId,body,mode,group,direction,expected:expected??'PNG',issue:'Studio preview'});
    }
  });
}

for (const row of worn) for (const body of HUMANOID_BODIES) {
  const {artId,definitionId:definition,equipLayer:layer}=row;
  const gump=equipmentPaperdollGump(manager,body,{...row,itemId:artId,layer});
  if (!gumpAtlas.tiles?.[gump]) issues.push({definition,body,gump,issue:'Missing plate'});
  const conversion=manager.equipmentConversion(body,artId,row.classicAnimationId);
  const track=conversion?.animBody ?? row.classicAnimationId ?? equipmentAnimationBody(manager,artId,conversion,body);
  const resolved=resolvedMobileBody(atlas,track);
  const bank=atlas.bodies[resolved], info=atlas.mobTypes?.[resolved];
  const stand=classicEquipmentAction(bank,info,body,4,0);
  const omission=!row.classicAnimationId && classicWorldOmission(artId,track,bank,info,body);
  let result;
  if (layer===LAYER_BACKPACK) result='backpack';
  else if (row.costumeBody!=null) result=row.costumeBody===0?'costume-base':'costume';
  else if (present(rowsFor(bank,stand,0))) result=stand===37?'uop-stand':'stand';
  else result=omission && omission!=='facing' ? omission : 'unresolved';
  if (result==='unresolved') issues.push({definition,body,track,issue:'Missing stand'});
  counts[result]=(counts[result]??0)+1;
  results.push([definition,body,artId,layer,gump,track,result,row.costumeBody??'']);
  if (result==='costume') {
    // All wearers share the same target creature. Exercise each clip once.
    if (body===400) for (const mode of modes) for (const group of [4,0,2]) {
      for (let d=0;d<5;d++) preview(row,body,mode,group,d);
    }
  } else if (['no-bank','suppressed','gargoyle','costume-base'].includes(result)) {
    preview(row,body,'classic',4,0,result);
  } else if (result==='uop-stand' && !present(rowsFor(bank,animationAction(bank,4),0))) {
    preview(row,body,'classic',4,0);
    for (const group of [4,0,2]) for (let d=0;d<5;d++) {
      const action=classicEquipmentAction(bank,info,body,group,d);
      const rows=rowsFor(bank,action,d);
      if (present(rows)) strips.set([resolved,group,d].join('/'),rows);
      else if (track===329 && group===4 && d===4) preview(row,body,'classic',group,d,'facing');
      else issues.push({definition,body,track,group,d,issue:'Missing equipment direction'});
    }
  }
}

// Render the equipment alone too. A successful body composite could mask
// an invisible layer. Sparse keys hold a neighbour and need only one check.
for (const [key,rows] of strips) tasks.push(async()=>{
  const clip=await compose(publicDir,rows.filter(Boolean).map(row=>[classicCrop(atlas,row,'mobiles')]));
  if (!clip?.png?.length) issues.push({key,issue:'Empty equipment strip'});
});
const checks=tasks.length;
async function worker() {
  while (tasks.length) {
    const run=tasks.pop();
    try { await run(); } catch (error) { issues.push({issue:error.message}); }
  }
}
await Promise.all(Array.from({length:4},worker));
const report={definitions:worn.length,pairs:results.length,counts,checks,strips:strips.size,modes,issues};
mkdirSync(out,{recursive:true});
writeFileSync(join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
writeFileSync(join(out,'wearables.tsv'),['definition\tbody\tart\tlayer\tgump\ttrack\tworld\tcostumeBody',
  ...results.map(row=>row.join('\t'))].join('\n')+'\n');
console.log({...report,issues:issues.length},out);
if (issues.length) {
  console.error(issues.slice(0,5));
  process.exitCode=1;
}
