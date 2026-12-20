// An explanation of the ordinary memorised-spell path in castSpellCore.
// Only the fixed reagent catalogue is read. No game objects, imports of
// authored modules, resource updates, RNG calls or world queries.
import { readContentJSON } from '../../../scripts/src/_content-layers.js';
import path from 'node:path';

const validId = n => Number.isInteger(n) && n > 0 && n <= 0xffff;
const amount = (n, fallback) => typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : fallback;

export async function spellPreview({spell, sample = {}}, definitions, scriptsDir) {
  if (!spell || Array.isArray(spell) || typeof spell !== 'object') return { error:'spell object required' };
  const id = Number(spell.id ?? spell.spellId);
  const registered = definitions.find(row => Number.isFinite(id) ? row.id === id :
    spell.name && String(row.name).toLowerCase() === String(spell.name).toLowerCase());
  const errors = [], warnings = [];
  const fail = (field, message) => errors.push({field, message});
  const script = typeof spell.script === 'string' ? spell.script.trim() : '';
  const scripted = Object.hasOwn(spell, 'script');
  if (scripted && !script) fail('script', 'Select a spell script.');
  const words = String(spell.words ?? spell.mantra ?? '').trim();
  const mantra = scripted ? registered?.mantra : words;
  if (!scripted && !words) fail('words', 'missing words/mantra');
  if (scripted && !mantra) warnings.push('No live mantra available. Scripted spells look up words by script name.');
  const mana = Number(spell.mana ?? spell.manaCost), min = Number(spell.minSkill ?? 0);
  const delay = Number(spell.delayMs ?? spell.castTimeMs ?? spell.castTime ?? 0);
  if (!Number.isFinite(mana) || mana < 0) fail('mana', 'Mana must be a non-negative number.');
  if (!Number.isFinite(min) || min < 0) fail('minSkill', 'Minimum skill must be a non-negative number.');
  if (!Number.isFinite(delay) || delay < 0 || delay > 120000) fail('castTime', 'Cast time must be between 0 and 120 seconds.');
  const targeted = spell.requiresTarget ?? !!(spell.targetKind || spell.target);
  const target = targeted ? String(spell.targetKind ?? spell.target ?? (scripted ? 'object' : '')).trim() : 'none';
  if (targeted && !target) fail('target', 'Target kind is required.');
  if (scripted && targeted && !['object','location'].includes(target)) fail('targetKind', 'Select object or location.');
  if (!registered) warnings.push('No matching live spell. Only the draft can be checked.');
  else {
    if (mana !== registered.mana) warnings.push('Live mana cost is ' + registered.mana + '.');
    if (delay !== registered.delayMs) warnings.push('Live delay is ' + registered.delayMs + ' ms.');
    if (targeted !== !!registered.requiresTarget) warnings.push('Live spell is ' + (registered.requiresTarget ? 'targeted.' : 'untargeted.'));
  }

  const tags = spell.reagents ?? [];
  const ingredients = [];
  if (!Array.isArray(tags) || tags.length > 64) fail('reagents','Expected an array of up to 64 reagent tags or item IDs.');
  else if (tags.length) {
    let catalog = {};
    if (tags.some(t => typeof t === 'string')) {
      try { catalog = readContentJSON(path.join(scriptsDir, 'data/config/reagents.json')) ?? {}; }
      catch { fail('reagents','Cannot read the saved reagent catalogue.'); }
    }
    for (const tag of tags) {
      const row = typeof tag === 'string' && Object.hasOwn(catalog, tag) ? catalog[tag] : null;
      const itemId = row?.itemId ?? tag;
      if (!validId(itemId)) {
        fail('reagents','Unknown ingredient ' + (typeof tag === 'string' ? tag.slice(0,100) : 'ID') + '.');
        continue;
      }
      ingredients.push({itemId, name:row?.name ?? ('Item ' + itemId)});
    }
  }

  const tithe = spell.tithe ?? spell.tithing ?? (spell.school === 'chivalry' ? registered?.tithing ?? 5 : 0);
  if (!Number.isInteger(tithe) || tithe < 0) fail('tithe','Tithing points must be a non-negative integer.');
  const charge = spell.school === 'chivalry' && tithe ? 0 : mana;
  const skill = amount(sample?.skill, min), reserve = amount(sample?.mana, charge);
  const points = amount(sample?.points, tithe);
  const chance = spell.skillId ? Math.min(1, Math.max(.5, (skill - min + 25) / 50)) : 1;
  const fizzle = amount(sample?.roll, 0) / 100 > chance;
  const targetOk = !targeted || (target && sample?.target !== 'missing' && !(target === 'object' && sample?.target === 'location'));
  const paid = reserve >= charge && points >= tithe && (!ingredients.length || sample?.pack !== false) && !errors.some(e => e.field === 'reagents');
  const lifecycle = [];
  let reached = true;
  function step(stage, title, detail, note, passes = true, extra = {}) {
    lifecycle.push({stage,title,detail,note,atMs:0, ...extra, state:!reached ? 'skipped' : passes ? 'next' : 'stop'});
    reached = reached && passes;
  }
  step('skill','Skill',`Skill #${spell.skillId ?? '—'} · ${skill} / ${min} required`,
    'Assumes a living player. Script-specific restrictions are checked in game.', skill >= min);
  step('target','Target', targeted ? 'Requires ' + target : 'No target cursor',
    'The server also checks facet, range and line of sight. A point cannot replace an object.', targetOk);
  const cost = [charge || !tithe ? charge + ' mana' : '', tithe ? tithe + ' tithing points' : ''].filter(Boolean).join(' + ');
  const balance = tithe ? (points - tithe) + ' tithing points' : (reserve - charge) + ' mana';
  step('resource-debit','Cost',cost + ' · ' + (paid ? balance + ' remaining' : 'requirements unmet'),
    charge === 0 && tithe ? 'Chivalry uses tithing points in place of mana.' :
      'The server checks ingredients together before charging mana. Ingredients refer to the saved catalogue.', paid,{mana:charge,tithing:tithe});
  step('roll','Skill roll',`${Math.round(chance * 100)}% success · ${fizzle ? 'fizzle' : 'pass'}`,
    `On fizzle, return ${Math.floor(charge / 2)} mana. Spent ingredients and tithing points stay consumed.`, !fizzle);
  step('incantation','Gesture',`${mantra || 'No known words'} · sound ${spell.soundId || 'none'}`,
    'The successful path broadcasts sound, casting animation and any registered words.');
  step('cast-delay','Delay',`${delay} ms base delay`,
    delay > 0 ? 'Specialisation can alter this delay. An interrupted spell may never reach the effect.' : 'A zero-delay spell resolves immediately.', true,{durationMs:delay});
  step('effect','Effect',script || String(spell.effect ?? spell.handler ?? registered?.name ?? 'Effect'),
    'The caster and target are checked again. The preview stops before invoking the effect.', !scripted || !!script,{atMs:delay});
  return {ok:errors.length===0,safe:true,executed:false,errors,warnings,lifecycle,ingredients,
    matchedRuntime: registered ? {id:registered.id,name:registered.name,school:registered.school,mana:registered.mana,
      minSkill:registered.minSkill,delayMs:registered.delayMs,requiresTarget:!!registered.requiresTarget} : null};
}
