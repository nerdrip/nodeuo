import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeUOFeature, NodeUOSpellComposerMessage } from '@uo/nodeuo-protocol';
import { getItemScript, registerItemScript, unregisterItemScript } from '../src/world/item-scripts.js';
import { getSpell } from '../src/systems/spells/registry.js';
import {
  executeSpellGraph,
  getSpellcraftProfile,
  learnSpellcraft,
  schemaScribingRequirements,
  SpellComposerService,
  validateSpellDraft,
  validateSpellForPublication,
} from '../src/systems/spells/composer.js';

const dirs = [];
const services = [];
afterEach(() => {
  for (const service of services.splice(0)) service.dispose();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function serviceFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodeuo-spells-'));
  dirs.push(dir);
  const service = new SpellComposerService(dir);
  services.push(service);
  return { dir, service };
}

function validDraft(overrides = {}) {
  return {
    name: 'Arc Flash', school: 'custom', target: 'mobile', mana: 30,
    range: 10, castTimeMs: 750, cooldownMs: 2500,
    area: { shape: 'single', radius: 0 },
    graph: {
      version: 1,
      nodes: [
        { id: 'start', type: 'start', x: 10, y: 20, config: {} },
        { id: 'fx', type: 'visual', x: 160, y: 20,
          config: { scope: 'target', graphic: 0x36BD, hue: 0x47E } },
        { id: 'hit', type: 'damage', x: 320, y: 20,
          config: { scope: 'target', amount: 20, element: 'energy', callback: 'eval()' } },
      ],
      edges: [{ from: 'start', to: 'fx' }, { from: 'fx', to: 'hit' }],
    },
    source: 'process.exit()',
    ...overrides,
  };
}

function adminState(sent = []) {
  return {
    account: { accessLevel: 'Admin' },
    nodeUOJsonTransport: true, nodeUOFeatures: new Map([[NodeUOFeature.SpellComposer, 1]]),
    supportsNodeUO: (cap) => cap === NodeUOFeature.SpellComposer,
    sendNodeUOMessage: (message) => { sent.push(message); return true; },
  };
}

function playerState(sent = [], username = 'Player One') {
  const mobile = {
    serial: 1, name: 'Researcher', skills: { 24: 0 },
    spellcraft: { version: 1, xp: 0, discoveries: [], lastPracticeAt: 0 },
  };
  const codex = { serial: 20, parent: 10, script: 'spell-schema-codex' };
  const state = {
    account: { username, accessLevel: 'Player' }, mobile,
    nodeUOJsonTransport: true, nodeUOFeatures: new Map([[NodeUOFeature.SpellComposer, 1]]),
    supportsNodeUO: (cap) => cap === NodeUOFeature.SpellComposer,
    sendNodeUOMessage: (message) => { sent.push(message); return true; }, sendSystemMessage: vi.fn(),
    ctx: {
      world: { items: new Map([[codex.serial, codex]]) },
      game: { inventory: { isInPack: (item) => item.parent === 10 } },
    },
  };
  mobile.client = state;
  return { state, mobile, codex };
}

function noviceDraft(overrides = {}) {
  const draft = validDraft({ range: 8, ...overrides });
  draft.graph.nodes.find((node) => node.type === 'damage').config.element = 'physical';
  return draft;
}

describe('visual spell graph composer', () => {
  it('quotes the same publication terms without saving, charging, awarding XP or bypassing the carried Codex', () => {
    const {service}=serviceFixture();
    const {state,mobile,codex}=playerState();
    const draft=noviceDraft({schoolName:' Lantern   Guild ',mana:0,castTimeMs:0,cooldownMs:0});
    const analyse=()=>service.acceptDraft(state,1,{...draft,codexAction:'analyse'});
    expect(analyse().ok).toBe(false);
    service.open(state,{sourceSerial:codex.serial});
    const xp=mobile.spellcraft.xp;
    const terms=analyse();
    expect(terms).toMatchObject({operation:'codex-analysis',ok:true});
    expect(terms.errors).toHaveLength(2);
    expect(service.drafts.size).toBe(0);
    expect(mobile.spellcraft.xp).toBe(xp);
    expect(state.ctx.world.items.size).toBe(1);
    expect(service.publishDraft(state,1,draft).ok).toBe(false);
    const legal={...draft,mana:terms.requiredMana,cooldownMs:terms.requiredRecovery};
    const first=service.publishDraft(state,1,legal).draft;
    expect(first.schoolName).toBe('Lantern Guild');
    expect(first.scribingRequirements).toEqual(terms.materials);
    const second=service.publishDraft(state,1,{...legal,id:first.id,schoolName:'Lantern Company'}).draft;
    expect(second.spellId).not.toEqual(first.spellId);
    expect(service.getPublished(first.spellId).schoolName).toBe('Lantern Guild');
    expect(validateSpellDraft({...legal,schoolName:'<script>'}).ok).toBe(false);
    codex.parent=0;
    expect(analyse().ok).toBe(false);
  });
  it('accepts only whitelisted graph data and strips executable fields', () => {
    const result = validateSpellDraft(validDraft());
    expect(result.ok).toBe(true);
    expect(result.draft).not.toHaveProperty('source');
    expect(result.draft.graph.nodes.find((node) => node.id === 'hit').config)
      .toEqual({ scope: 'target', amount: 20, element: 'energy' });
    expect(result.draft.graph.version).toBe(1);

    expect(validateSpellDraft(validDraft({ graph: {
      version: 1,
      nodes: [{ id: 'start', type: 'start' }, { id: 'bad', type: 'run-javascript' }],
      edges: [{ from: 'start', to: 'bad' }],
    } })).ok).toBe(false);
  });

  it('rejects cycles, duplicate ids and nodes unreachable from Start', () => {
    const cyclic = validDraft();
    cyclic.graph.edges.push({ from: 'hit', to: 'start' });
    expect(validateSpellDraft(cyclic)).toMatchObject({ ok: false });

    const orphan = validDraft();
    orphan.graph.edges = [{ from: 'start', to: 'fx' }];
    expect(validateSpellDraft(orphan).errors.join(' ')).toContain('reachable');

    const duplicate = validDraft();
    duplicate.graph.nodes[2].id = 'fx';
    expect(validateSpellDraft(duplicate).errors.join(' ')).toContain('Duplicate');
  });

  it('migrates a legacy flat draft into a versioned graph', () => {
    const result = validateSpellDraft({
      name: 'Legacy Bolt', school: 'custom', target: 'mobile', mana: 20,
      range: 8, castTimeMs: 500, cooldownMs: 1000,
      effect: { type: 'damage', amount: 15, element: 'fire' },
      area: { shape: 'single' },
      sequence: [{ atMs: 0, kind: 'visual', graphic: 0x36BD, hue: 0 }],
    });
    expect(result.ok).toBe(true);
    expect(result.draft.graph.nodes.map((node) => node.type)).toEqual(['start', 'visual', 'damage']);
  });

  it('does not open on a standard UO transport', () => {
    const { service } = serviceFixture();
    const sent = [];
    expect(service.open({ send: (packet) => sent.push(packet), supportsNodeUO: () => false })).toBe(false);
    expect(sent).toEqual([]);
  });

  it('persists schema v3 and publishes a live spell with a stable numeric id', () => {
    const { dir, service } = serviceFixture();
    const sent = [];
    const state = adminState(sent);
    expect(service.open(state)).toBe(true);
    expect(sent[0]).toMatchObject({ feature: NodeUOFeature.SpellComposer,
      payload: { eventKind: NodeUOSpellComposerMessage.Open } });

    const saved = service.acceptDraft(state, 7, validDraft());
    expect(saved.ok).toBe(true);
    expect(saved.draft.spellId).toBeGreaterThanOrEqual(10_000);
    expect(getSpell(saved.draft.spellId)).toBeUndefined();

    const published = service.publishDraft(state, 9, { ...validDraft(), id: saved.draft.id });
    expect(published.ok).toBe(true);
    expect(published.draft.spellId).toBe(saved.draft.spellId);
    expect(getSpell(published.draft.spellId)).toMatchObject({
      name: 'Arc Flash', school: 'custom', cooldownMs: 2500,
    });
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'custom-spells.json'), 'utf8'));
    expect(disk).toMatchObject({ schemaVersion: 4, spells: [expect.objectContaining({ published: true })] });
  });

  it('lets a player author novice spells only while carrying a codex', () => {
    const { service } = serviceFixture();
    const { state, mobile, codex } = playerState();
    expect(service.open(state, { sourceSerial: 999 })).toBe(false);
    expect(service.open(state, { sourceSerial: codex.serial })).toBe(true);

    const saved = service.acceptDraft(state, 1, noviceDraft());
    expect(saved).toMatchObject({ ok: true, draft: { ownerAccount: 'player one', requiredRank: 1 } });
    expect(saved.draft.id).toMatch(/^custom:player-one-[a-z0-9]+-/);
    const published = service.publishDraft(state, 1, { ...noviceDraft(), id: saved.draft.id });
    expect(published.ok).toBe(true);
    expect(getSpellcraftProfile(mobile).xp).toBe(15);

    const locked = service.acceptDraft(state, 1, validDraft({ name: 'Locked Energy' }));
    expect(locked.ok).toBe(false);
    expect(locked.errors.join(' ')).toContain('energy');

    const rival = playerState([], 'Player Two');
    expect(service.open(rival.state, { sourceSerial: rival.codex.serial })).toBe(true);
    const stolen = service.acceptDraft(rival.state, 2, {
      ...noviceDraft(), id: saved.draft.id, name: 'Hijacked Schema',
    });
    expect(stolen.ok).toBe(false);
    expect(stolen.errors.join(' ')).toContain('only your own');
  });

  it('combines Inscription, research and discovered fragments, while admins bypass progression', () => {
    const { service } = serviceFixture();
    const { state, mobile, codex } = playerState();
    service.open(state, { sourceSerial: codex.serial });
    mobile.skills[24] = 100;
    learnSpellcraft(mobile, 'element:energy', 900);
    expect(getSpellcraftProfile(mobile)).toMatchObject({ level: 5, rank: 'Grandmaster' });

    const published = service.publishDraft(state, 1, validDraft({ name: 'Player Energy' }));
    expect(published.ok).toBe(true);
    const definition = getSpell(published.draft.spellId);
    expect(definition.canCast({ caster: { skills: { 24: 0 } }, accessLevel: 'Player' }))
      .toMatchObject({ ok: false, reason: 'spellcraft-rank' });
    expect(definition.canCast({ caster: {}, accessLevel: 'Administrator' })).toEqual({ ok: true });

    const admin = adminState();
    expect(service.publishDraft(admin, 99, validDraft({ name: 'Admin Energy' })).ok).toBe(true);
  });

  it('keeps issued editions stable across edits, failed writes and restarts', () => {
    const { dir, service } = serviceFixture();
    const admin = adminState();
    const first = service.publishDraft(admin, 1, noviceDraft()).draft;
    const second = service.acceptDraft(admin, 2, noviceDraft({ id:first.id, name:'Another name' })).draft;
    expect(second.spellId).not.toBe(first.spellId);
    expect(service.getPublished(first.spellId)?.name).toBe('Arc Flash');
    expect(getSpell(first.spellId)?.name).toBe('Arc Flash');
    expect(getSpell(second.spellId)).toBeUndefined();
    const published = service.publishDraft(admin, 3, second).draft;
    expect(published.spellId).toBe(second.spellId);
    expect(service.publishDraft(admin, 3, second).draft.spellId).toBe(second.spellId);
    vi.spyOn(service, 'save').mockImplementationOnce(() => { throw Error('disk full'); });
    expect(service.publishDraft(admin, 4, { ...second, name:'Failed' }).ok).toBe(false);
    expect(service.editions.size).toBe(1);
    expect(service.getPublished(second.spellId)?.name).toBe('Another name');
    service.dispose();
    const restored = new SpellComposerService(dir);
    services.push(restored);
    expect(restored.drafts.size).toBe(1);
    expect(restored.getPublished(first.spellId)?.name).toBe('Arc Flash');
    expect(restored.getPublished(second.spellId)?.name).toBe('Another name');
    expect(getSpell(first.spellId)?.name).toBe('Arc Flash');
    expect(getSpell(second.spellId)?.name).toBe('Another name');
  });

  it('keeps study permissions on issued editions and derives credit only from a learned graph', () => {
    const {dir,service}=serviceFixture();
    const author=playerState([], 'TheAuthor');
    author.mobile.name='Aster';
    const pupil=playerState([], 'ThePupil');
    pupil.mobile.name='Celeste';
    service.open(author.state,{sourceSerial:20});
    service.open(pupil.state,{sourceSerial:20});
    const initial=service.publishDraft(author.state,1,noviceDraft({studyAllowed:true,origin:{spellId:123}})).draft;
    expect(initial).toMatchObject({studyAllowed:false,origin:null});
    const grant={codexAction:'edition',spellId:initial.spellId,allow:true};
    const copy={codexAction:'study',name:'Blue flash',graph:{},origin:{spellId:123},studyAllowed:true};
    pupil.codex.schemaSpells=[initial.spellId];
    expect(service.acceptDraft(pupil.state,2,grant).ok).toBe(false);
    expect(service.acceptDraft(pupil.state,2,{...copy,spellId:initial.spellId}).ok).toBe(false);
    const issued=service.acceptDraft(author.state,1,grant).draft;
    expect(issued.studyAllowed).toBe(true);
    expect(issued.spellId).not.toBe(initial.spellId);
    expect(service.acceptDraft(author.state,1,grant).ok).toBe(false);
    copy.spellId=issued.spellId;
    expect(service.acceptDraft(pupil.state,2,copy).ok).toBe(false);
    const privateEdition=service.publishDraft(author.state,1,{...issued,name:'Private flash'}).draft;
    expect(privateEdition.studyAllowed).toBe(false);
    expect(privateEdition.spellId).not.toBe(issued.spellId);
    pupil.codex.schemaSpells.push(issued.spellId);
    expect(service.acceptDraft(pupil.state,1,copy).ok).toBe(false);
    pupil.codex.parent=98;
    expect(service.acceptDraft(pupil.state,2,copy).ok).toBe(false);
    pupil.codex.parent=10;
    const variation=service.acceptDraft(pupil.state,2,copy).draft;
    expect(variation).toMatchObject({published:false,studyAllowed:false,graph:issued.graph,
      ownerAccount:'thepupil',creatorName:'Celeste',name:'Blue flash',
      origin:{spellId:issued.spellId,creatorName:'Aster',name:'Arc Flash',generation:1}});
    expect(variation.graph).not.toBe(issued.graph);
    expect(service.acceptDraft(pupil.state,2,copy).ok).toBe(false);
    expect(service.scribeDraft(pupil.state,2,{spellId:issued.spellId,sourceSerial:20}).ok).toBe(false);
    const next=service.publishDraft(pupil.state,2,{...variation,origin:null,mana:31,creatorName:'Intruder'});
    expect(next.ok).toBe(true);
    expect(pupil.mobile.spellcraft.xp).toBe(0);
    expect(next.draft).toMatchObject({origin:variation.origin,creatorName:'Celeste',mana:31});
    expect(issued.mana).toBe(30);
    const second=service.acceptDraft(pupil.state,2,{...grant,spellId:next.draft.spellId}).draft;
    author.codex.schemaSpells=[second.spellId];
    const third=service.acceptDraft(author.state,1,{...copy,spellId:second.spellId,name:'Starlight'}).draft;
    expect(third.origin).toMatchObject({creatorName:'Celeste',rootCreator:'Aster',generation:2,rootSpellId:issued.spellId});
    service.dispose();
    const restored=new SpellComposerService(dir);
    services.push(restored);
    expect(restored.getPublished(initial.spellId).studyAllowed).toBe(false);
    expect(restored.getPublished(issued.spellId).studyAllowed).toBe(true);
    expect(restored.getPublished(second.spellId).origin).toEqual(variation.origin);
    expect(restored.drafts.get(third.id).origin).toEqual(third.origin);
  });

  it('restricts cover and seal to a carried book and rejects forged colors and titles', () => {
    const {service}=serviceFixture();
    const sent=[];
    const {state,codex}=playerState(sent);
    state.send=vi.fn();
    state.ctx.world.markEntityProperties=vi.fn();
    service.open(state,{sourceSerial:20});
    const binding={codexAction:'binding',cover:'jade',seal:'eye'};
    expect(service.acceptDraft(state,1,{...binding,cover:'9999'}).ok).toBe(false);
    expect(service.acceptDraft(state,1,{...binding,seal:'toString'}).ok).toBe(false);
    codex.boundAccount='other';
    expect(service.acceptDraft(state,1,binding).ok).toBe(false);
    codex.boundAccount='player one';
    expect(service.acceptDraft(state,1,binding).ok).toBe(true);
    expect(codex).toMatchObject({hue:89,title:'Codex of the Watcher'});
    expect(state.send.mock.calls.at(-1)[0][0]).toBe(0x25);
    expect(state.ctx.world.markEntityProperties).toHaveBeenCalledWith(codex,'item');
    service.open(state,{sourceSerial:20});
    expect(sent.at(-1).payload.data.codex.binding).toEqual({cover:'jade',seal:'eye'});
    expect(service.acceptDraft(state,1,binding).ok).toBe(false);
  });

  it('reveals only learned pages, validates the session, and keeps copy rights with the author', () => {
    const { service } = serviceFixture();
    const author = playerState();
    service.open(author.state, { sourceSerial:20 });
    const {spellId} = service.publishDraft(author.state, 1, noviceDraft()).draft;
    const sent = [];
    const {state, mobile, codex} = playerState(sent, 'Student');
    mobile.backpack = {serial:10};
    codex.schemaSpells = [spellId];
    expect(service.open(state, {sourceSerial:20})).toBe(true);
    const data = sent[0].payload.data;
    expect(data.drafts).toEqual([]);
    expect(data.codex.spells).toMatchObject([{spellId, name:'Arc Flash', canScribe:false}]);
    expect(data.codex.spells[0]).not.toHaveProperty('graph');
    expect(service.scribeDraft(state, 2, {sourceSerial:20, spellId}).ok).toBe(false);
    const saved = getItemScript(codex.script);
    const castLearned = vi.fn(() => ({ ok:true, targeting:true }));
    registerItemScript({ name:codex.script, castLearned });
    try {
      expect(service.castLearned(state, 1, {spellId}).ok).toBe(false);
      expect(service.castLearned(state, 2, {spellId:spellId+1}).ok).toBe(false);
      expect(service.castLearned(state, 2, {spellId})).toEqual({ ok:true, targeting:true });
      expect(service.castFromBook(state, spellId).ok).toBe(true);
      expect(castLearned).toHaveBeenCalledWith(state.ctx.world, codex, mobile, spellId);
      codex.boundAccount='someone else';
      expect(service.castLearned(state, 2, {spellId}).ok).toBe(false);
      expect(service.castFromBook(state, spellId).ok).toBe(false);
      expect(service.open(state, {sourceSerial:20})).toBe(false);
      codex.boundAccount='student'; codex.parent=null;
      expect(service.castLearned(state, 2, {spellId}).ok).toBe(false);
      expect(castLearned).toHaveBeenCalledTimes(2);
    } finally {
      if (saved) registerItemScript(saved);
      else unregisterItemScript(codex.script);
    }
  });

  it('repairs duplicate persisted spell ids instead of aliasing two scrolls', () => {
    const { dir, service } = serviceFixture();
    const state = adminState();
    const first = service.publishDraft(state, 1, validDraft()).draft;
    const second = service.publishDraft(state, 2, validDraft({ name: 'Frost Arc' })).draft;
    service.dispose();
    services.splice(services.indexOf(service), 1);

    const file = path.join(dir, 'custom-spells.json');
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    disk.spells[1].spellId = disk.spells[0].spellId;
    fs.writeFileSync(file, JSON.stringify(disk));

    const reloaded = new SpellComposerService(dir);
    services.push(reloaded);
    const loadedFirst = reloaded.drafts.get(first.id);
    const loadedSecond = reloaded.drafts.get(second.id);
    expect(loadedFirst.spellId).toBe(first.spellId);
    expect(loadedSecond.spellId).not.toBe(loadedFirst.spellId);
    expect(getSpell(loadedFirst.spellId)?.name).toBe('Arc Flash');
    expect(getSpell(loadedSecond.spellId)?.name).toBe('Frost Arc');
  });

  it('applies publication balance to the complete graph footprint', () => {
    expect(validateSpellForPublication(validDraft({ mana: 1, cooldownMs: 0, castTimeMs: 0 }))).toMatchObject({ ok: false });
    const area = validDraft({ area: { shape: 'circle', radius: 12 } });
    area.graph.nodes[2].config.scope = 'area';
    expect(validateSpellForPublication(area).errors.join(' ')).toContain('damage footprint');
  });

  it('allows archmage-scale effects when their mana, recovery and materials pay for the footprint', () => {
    const worldSpell = validDraft({
      name: 'Worldbreaker', mana: 10_000, range: 1024,
      castTimeMs: 60_000, cooldownMs: 7 * 24 * 60 * 60_000,
      area: { shape: 'circle', radius: 1024 },
    });
    worldSpell.graph.nodes[2].config = { scope: 'area', amount: 10_000, element: 'energy' };
    worldSpell.graph.edges = [
      { from: 'start', fromPort: 'flow', to: 'fx', toPort: 'flow' },
      { from: 'fx', fromPort: 'flow', to: 'hit', toPort: 'flow' },
    ];
    const result = validateSpellForPublication(worldSpell);
    expect(result.ok).toBe(true);
    expect(result.draft.graph.edges[0]).toMatchObject({ fromPort: 'flow', toPort: 'flow' });
    expect(schemaScribingRequirements(result.draft)).toEqual(expect.arrayContaining([
      expect.objectContaining({ definitionId: 'ruby', artId: 0x0F13, amount: 9999 }),
      expect.objectContaining({ definitionId: 'reagent-spider-silk', amount: 9999 }),
    ]));
  });

  it('executes the graph once and resolves targets through the world', () => {
    const validated = validateSpellDraft(validDraft()).draft;
    const caster = { serial: 1, hp: 50, x: 10, y: 10, z: 0, map: 1 };
    const target = { serial: 2, hp: 50, x: 11, y: 10, z: 0, map: 1 };
    const world = { mobiles: new Map([[1, caster], [2, target]]), items: new Map() };
    const damage = vi.fn();
    executeSpellGraph(validated, { caster, target, world, deps: { damage } });
    expect(damage).toHaveBeenCalledOnce();
    expect(damage).toHaveBeenCalledWith(world, target, 20, expect.objectContaining({ attacker: caster }));
  });

  it('renders the selected pattern through bounded classic effect packets without multiplying gameplay', () => {
    const raw = validDraft(), packets = [];
    Object.assign(raw.graph.nodes[1].config, { form:'halo', blend:'glow', duration:24 });
    const result = validateSpellForPublication(raw);
    expect(result.ok).toBe(true);
    const caster = { serial:1, hp:50, x:10, y:10, z:0, map:1,
      client:{ send:packet=>packets.push(Buffer.from(packet)) } };
    const target = { serial:2, hp:50, x:11, y:10, z:0, map:1 };
    const world = { mobiles:new Map([[1,caster],[2,target]]), items:new Map() };
    const damage = vi.fn();
    executeSpellGraph(result.draft,{ caster, target, world, deps:{ damage } });
    expect(damage).toHaveBeenCalledOnce();
    const graphics = packets.filter(p=>p[0]===0xc0);
    expect(graphics).toHaveLength(8);
    expect(graphics[0][1]).toBe(2);
    expect(graphics[0][23]).toBe(24);
    expect(graphics[0].readUInt32BE(32)).toBe(3);
    expect(new Set(graphics.map(p=>p.readUInt32BE(12))).size).toBe(8);
  });

  it('rejects arbitrary visual geometry, nested area patterns, unsafe duration and packet amplification', () => {
    for (const patch of [{form:'__proto__'},{blend:'toString'},{duration:255},{duration:0},{form:'halo',scope:'area'}]) {
      const raw=validDraft();
      Object.assign(raw.graph.nodes[1].config,patch);
      expect(validateSpellDraft(raw).ok).toBe(false);
    }
    const raw=validDraft();
    const fx=raw.graph.nodes[1];
    fx.config.form='halo';
    for (let i=0;i<3;i++) {
      raw.graph.nodes.push({...fx,id:'extra'+i});
      raw.graph.edges.push({from:'start',to:'extra'+i});
    }
    expect(validateSpellDraft(raw).ok).toBe(false);
  });

  it('lets a time-gated schema persistently transform one selected world decoration', () => {
    const raw = validDraft({ name: 'Night Decor', target: 'mobile' });
    raw.graph.nodes = [
      { id: 'start', type: 'start', x: 0, y: 0, config: {} },
      { id: 'night', type: 'time-gate', x: 100, y: 0, config: { phase: 'night' } },
      { id: 'decor', type: 'transform', x: 200, y: 0, config: { artId: 0x0EED, hue: 0x0481 } },
    ];
    raw.graph.edges = [
      { from: 'start', to: 'night' },
      { from: 'night', to: 'decor' },
    ];
    const result = validateSpellDraft(raw);
    expect(result.ok).toBe(true);
    const caster = { serial: 1, hp: 50, x: 10, y: 10, z: 0, map: 1 };
    const decoration = {
      serial: 0x400001, itemId: 1, artId: 1, hue: 0,
      x: 11, y: 10, z: 0, map: 1, parent: null, movable: false,
    };
    const world = {
      mobiles: new Map([[caster.serial, caster]]),
      items: new Map([[decoration.serial, decoration]]),
    };
    executeSpellGraph(result.draft, {
      caster, target: decoration, world, gameHour: 23, deps: { canTransform: () => false },
    });
    expect(decoration.itemId).toBe(1);
    executeSpellGraph(result.draft, {
      caster, target: decoration, world, gameHour: 23, deps: { canTransform: () => true },
    });
    expect(decoration).toMatchObject({ itemId: 0x0EED, artId: 0x0EED, hue: 0x0481 });
    raw.graph.nodes.push({ id:'sun', type:'transform', config:{ artId:0xc37, hue:0 } });
    raw.graph.edges.push({ from:'night', fromPort:'no', to:'sun' });
    const dual=validateSpellDraft(raw);
    expect(dual.ok).toBe(true);
    for (const [gameHour,art] of [[15,0xc37],[22,0xeed]]) {
      executeSpellGraph(dual.draft,{caster,target:decoration,world,gameHour,deps:{canTransform:()=>true}});
      expect(decoration.itemId).toBe(art);
    }
    raw.graph.edges[2].from='start';
    expect(validateSpellDraft(raw).errors.join(' ')).toContain('ports');
  });

  it('requires a carried codex and blank scroll, then creates a transferable signed scroll', () => {
    const { service } = serviceFixture();
    const sent = [];
    const published = service.publishDraft({ ...adminState(), account: { username: 'Player One', accessLevel: 'Admin' } }, 1, noviceDraft()).draft;
    const { state, mobile } = playerState(sent);
    const codex = { serial: 20, parent: 10, script: 'spell-schema-codex' };
    const blank = { serial: 21, parent: 10, definitionId: 'blank-scroll', amount: 2 };
    const letter = { serial:19, parent:10, itemId:0x0e34, name:'a scroll of introduction' };
    const world = { items: new Map([[19, letter], [20, codex], [21, blank]]) };
    const created = [];
    state.mobile = mobile;
    state.ctx = {
      world,
      game: {
        inventory: {
          isInPack: (item) => item.parent === 10,
          findInPack: (_mob, predicate) => [...world.items.values()].find(predicate),
        },
        mobile: { giveItem: (_mob, data) => { const item = { serial: 22, ...data }; created.push(item); return item; } },
        item: { destroy: vi.fn() },
      },
      protocol: { containerContentUpdate: () => new Uint8Array([1]), removeEntity: () => new Uint8Array([2]) },
    };
    const result = service.scribeDraft(state, 2, { id: published.id, sourceSerial: codex.serial });
    expect(result).toMatchObject({ ok: true, scribed: true, scrollSerial: 22 });
    expect(created[0]).toMatchObject({
      definitionId: 'custom-spell-scroll', script: 'custom-spell-scroll', customSpellId: published.spellId,
      author:published.creatorName, stackable:false,
    });
    expect(created[0].name).toContain('#'+published.spellId);
    expect(created[0]).not.toHaveProperty('boundAccount');
    expect(blank.amount).toBe(1);
    expect(world.items.get(19)).toBe(letter);
  });

  it.each([
    [{ itemId: 0x0F13 }, { itemId: 0x0EF3, name: 'Blank Scroll' }],
    [{ definitionId: 'ruby', itemId: 0x1079 }, { definitionId: 'blank-scroll', itemId: 0x0E34 }],
    [{ definitionId: 'Ruby', artId: 0x0F13 }, { definitionId: 'BlankScroll', artId: 0x0EF3 }],
    [{ tagId: 'gem-ruby' }, { tagId: 'scroll-blank' }],
  ])('scribes with %j and %j while preserving hides and written letters', (gem, paper) => {
    const { service } = serviceFixture();
    const raw = noviceDraft({ mana: 100 });
    raw.graph.nodes[2].config.amount = 150;
    const published = service.publishDraft({ ...adminState(), account: { username: 'Player One', accessLevel: 'Admin' } }, 1, raw).draft;
    const { state, mobile, codex } = playerState();
    mobile.skills[24] = 120;
    mobile.spellcraft.xp = 2500;
    const add = (serial, data) => {
      const item = { serial, parent: 10, amount: 2, ...data };
      state.ctx.world.items.set(serial, item);
      return item;
    };
    const hides = add(21, { itemId: 0x1079 });
    const letter = add(22, { itemId: 0x0EF3, name: 'Letter of introduction' });
    const blank = add(23, paper);
    state.ctx.game.mobile = { giveItem: vi.fn(() => ({ serial: 25 })) };
    state.ctx.protocol = { containerContentUpdate: () => new Uint8Array([1]) };
    const scribe = () => service.scribeDraft(state, 2, { id: published.id, sourceSerial: codex.serial });
    expect(scribe()).toMatchObject({ ok: false, errors: ['Scribing requires 1 ruby.'] });
    expect(blank.amount).toBe(2);
    expect(state.ctx.game.mobile.giveItem).not.toHaveBeenCalled();
    const ruby = add(24, gem);
    expect(scribe()).toMatchObject({ ok: true, scribed: true });
    expect([hides.amount, letter.amount, blank.amount, ruby.amount]).toEqual([2, 2, 1, 1]);
  });

  it('lets an administrator scribe immediately without progression or supplies', () => {
    const { service } = serviceFixture();
    const published = service.publishDraft(adminState(), 1, validDraft()).draft;
    const state = adminState();
    state.mobile = { serial: 1 };
    state.ctx = {
      world: { items: new Map() },
      game: {
        inventory: { isInPack: () => false, findInPack: () => null },
        mobile: { giveItem: (_mob, data) => ({ serial: 99, ...data }) },
      },
    };
    expect(service.scribeDraft(state, 2, { id: published.id, sourceSerial: 0 }))
      .toMatchObject({ ok: true, scribed: true, scrollSerial: 99 });
  });
});
