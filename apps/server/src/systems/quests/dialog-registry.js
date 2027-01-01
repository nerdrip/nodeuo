// Pure registry shared with the browser rehearsal. Keep each script's latest
// definition intact so removing an override always reveals the latest reload.
const defaults=new Map();
export const questDefinitions=new Map();
let readOverride=()=>null;

export function registerDefinition(def) {
  defaults.set(def.id,def);
  refreshDialog(def.id);
}

export function unregisterDefinition(id, expected) {
  if (!expected || defaults.get(id) !== expected) return false;
  defaults.delete(id);
  return questDefinitions.delete(id);
}

export function refreshDialog(id) {
  const source=defaults.get(id);
  if(!source)return;
  const dialog=readOverride(id);
  if(!dialog || !source.dialog?.intro) {
    questDefinitions.set(id,source);
    return;
  }
  const tree=structuredClone(dialog);
  if(source.dialog.stages!=null)tree.stages=source.dialog.stages;
  questDefinitions.set(id,{...source,dialog:tree});
}

export function attachDialogOverrides(read) {
  readOverride=read;
  for(const id of defaults.keys())refreshDialog(id);
}
