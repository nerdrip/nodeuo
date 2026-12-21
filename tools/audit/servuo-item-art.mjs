#!/usr/bin/env node
// Exercise the real Studio compositor. Checking the atlas index alone misses
// transparent records and missing pages. No game, database or live shard needed.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { itemStudioPreview } from '../../apps/server/src/admin/item-studio-preview.js';

const root=join(import.meta.dirname,'../..');
const publicDir=join(root,'apps/client/public');
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const config=join(root,'apps/scripts/src/data/config');
const library=Object.values(json(join(config,'item-types.json')));
const templates=json(join(config,'items.json'));
const multis=json(join(publicDir,'assets/multi.json')).multis;
const modes=['classic'];
if (existsSync(join(publicDir,'custom/nodeuo-originals/index.json'))) modes.push('originals');

const errors=[], graphics=new Map(), blueprints=new Set();
for (const row of [...library,...templates]) {
  const name=row.definitionId;
  const {kind,variants,hues}=row.servuoArt??{};
  if (kind==='marker' && row.visible===false) continue;
  if (!row.artId && !['multi','components','internal','parameter'].includes(kind)) {
    errors.push({name,issue:'Missing static art or placement rule'});
  }
  if (['variant','multi','components'].includes(kind) && !Object.keys(variants??{}).length) {
    errors.push({name,issue:'Empty variant list'});
  }
  const add=(artId,hue)=>{
    const key=artId+'-'+hue;
    if (!graphics.has(key)) graphics.set(key,{name,artId,hue});
  };
  if (row.artId) add(row.artId,row.hue??0);
  for (const [label,id] of Object.entries(variants??{})) {
    if (kind==='multi') {
      blueprints.add(id);
      if (!multis[id]?.length) errors.push({name,label,id,issue:'Missing blueprint'});
    } else add(id,hues?.[label]??row.hue??0);
  }
}

for (const mode of modes) {
  const queue=[...graphics.values()];
  let failed=0;
  async function render() {
    while (queue.length) {
      const row=queue.pop();
      const result=await itemStudioPreview({publicDir,mode,view:'inventory',artId:row.artId,hue:row.hue});
      if (!result?.png?.length) {
        errors.push({...row,mode,issue:'Missing or transparent preview'});
        failed++;
      }
    }
  }
  await Promise.all([render(),render(),render()]);
  console.log({mode,types:library.length,templates:templates.length,blueprints:blueprints.size,
    graphics:new Set([...graphics.values()].map(row=>row.artId)).size,previews:graphics.size,failed});
}
if (errors.length) {
  console.error(JSON.stringify(errors,null,2));
  process.exitCode=1;
}
