import { describe, expect, it, vi } from 'vitest';
import { buildHandlers, combat } from '../src/net/handlers.js';
import { queueAppearance } from '../src/net/handlers/nodeuo-modern.js';
import { Stage } from '../src/net/net-state.js';
import { World } from '../src/world/world.js';
import { killMobile } from '../src/corpse.js';
import { invokeMastery } from '../src/systems/mastery-abilities.js';
import { createItem, destroyItem, setItemParent } from '../src/world/items.js';
import { allItemTypes } from '../src/world/item-types.js';
import { installLocal } from '../src/world/templates.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import polymorph from '../../scripts/src/spells/magery/circle7/polymorph.js';
import { world as clientWorld } from '../../client/src/world/world.js';
import { paperdollWearer } from '../../client/src/world/costumes.js';
import { decodeMobileIncoming } from '../../client/src/net/incoming.js';
import { handleNodeUOJsonMessage, resetNodeUOModernState } from '../../client/src/net/nodeuo-modern.js';

const point = { map: 1, x: 138, y: 112, z: 0 };
const natural = { body: 0x191, bodyId: 0x191, hue: 0x83ea };

function fixture() {
  const world = new World();
  const mob = world.createMobile({ ...point, ...natural, hp: 50, sex: 1 });
  mob.isPlayer = true;
  const pack = createItem(world, { ...point, itemId: 0x0e75, gumpId: 0x3c, parent: mob.serial, layer: 21 });
  const make = definitionId => createItem(world, {
    ...point, definitionId, itemId: 0x19bc, equipLayer: 1, parent: pack.serial,
  });
  const handlers = buildHandlers();
  const sent = [];
  const state = {
    stage: Stage.InWorld, mobile: mob, openContainers: new Set(), heldItem: null,
    ctx: { world, handlers, config: {} }, account: { accessLevel: 'Player' },
    send: packet => sent.push(Buffer.from(packet)), sendSystemMessage: vi.fn(),
  };
  mob.client = state;
  function lift(item) {
    const raw = Buffer.alloc(7);
    raw[0] = 7;
    raw.writeUInt32BE(item.serial, 1);
    raw.writeUInt16BE(1, 5);
    handlers[7](state, raw);
  }
  function equip(item) {
    lift(item);
    const raw = Buffer.alloc(10);
    raw[0] = 0x13;
    raw.writeUInt32BE(item.serial, 1);
    raw[5] = 1;
    raw.writeUInt32BE(mob.serial, 6);
    handlers[0x13](state, raw);
  }
  return { world, mob, pack, make, sent, state, lift, equip, handlers };
}

describe('ServUO costumes', () => {
  it('distinguishes all forms from their shared inventory mask and restores the original skin on every swap', () => {
    const { mob, make, equip, lift, pack, sent } = fixture();
    const definitions = allItemTypes();
    expect(definitions.BaseCostume.costumeBody).toBe(0);
    expect(definitions.SabertoothedTigerCostume.costumeBody).toBe(0x588);
    expect(definitions.ShadowWyrmCostume).toMatchObject({ costumeBody: 106, costumeHue: 0 });
    const forms = Object.values(definitions).filter(row => row.base === 'BaseCostume');
    expect(forms).toHaveLength(33);
    let previous;
    for (const row of forms) {
      expect(row).toMatchObject({ artId: 0x19bc, equipLayer: 1 });
      const item = make(row.definitionId);
      equip(item);
      if (previous) {
        expect(previous.parent).toBe(pack.serial);
        expect(sent.some(p => p[0] === 0x1d && p.readUInt32BE(1) === previous.serial)).toBe(true);
      }
      expect(mob).toMatchObject({ body: row.costumeBody, bodyId: row.costumeBody, _origBody: natural.body,
        hue: row.costumeHue < 0 ? natural.hue : row.costumeHue, _costumeSerial: item.serial });
      previous = item;
    }
    lift(previous);
    expect(mob).toMatchObject(natural);
    expect(mob._origBody).toBeUndefined();
    expect(mob._origHue).toBeUndefined();
    expect(mob._costumeSerial).toBeUndefined();
  });

  it('uses the trusted definition ID and sends the body to the player and the observer', () => {
    const { world, make, equip, mob, sent } = fixture();
    const watcher = world.createMobile(point);
    const observed = [];
    watcher.client = { send: p => observed.push(Buffer.from(p)) };
    for (const id of ['BaseCostume', 'ZombieCostume-copy', undefined]) {
      const fake = make(id);
      Object.assign(fake, { costumeBody: 55, script: 'costume', servuoClass: 'ZombieCostume' });
      equip(fake);
      expect(mob).toMatchObject(natural);
    }
    const real = make('ZombieCostume');
    real.costumeBody = 55;
    equip(real);
    expect(sent.find(p => p[0] === 0x20).readUInt16BE(5)).toBe(3);
    expect(observed.find(p => p[0] === 0x77).readUInt16BE(5)).toBe(3);
    expect(polymorph.canCast({ caster: mob })).toMatchObject({ ok: false, reason: 'already-transformed' });
  });

  it('retains the original form across an override and ignores injected custom metadata', () => {
    const { mob, make, equip } = fixture();
    const override = { ...allItemTypes().ZombieCostume, studioDefinition: true, artId: 0x19bd, costumeBody: 55 };
    const dispose = installLocal([override, { ...override, definitionId: 'custom-zombie' }]);
    try {
      equip(make('custom-zombie'));
      expect(mob).toMatchObject(natural);
      equip(make('ZombieCostume'));
      expect(mob.body).toBe(3);
    } finally { dispose(); }
  });

  it('respects a moved or disabled Studio slot over a saved mask and the packet layer', () => {
    const { mob, make, equip, pack } = fixture();
    const row = { ...allItemTypes().ZombieCostume, studioDefinition: true };
    const item = make(row.definitionId);
    const disable = installLocal([{ ...row, equipLayer: undefined }]);
    try {
      equip(item);
      expect(item.parent).toBe(pack.serial);
      expect(mob).toMatchObject(natural);
    } finally { disable(); }
    const move = installLocal([{ ...row, equipLayer: 8 }]);
    try {
      equip(item);
      expect(item).toMatchObject({ parent: mob.serial, layer: 8 });
      expect(mob.body).toBe(3);
    } finally { move(); }
  });

  it.each([400, 401, 605, 606, 666, 667])('keeps the wearer %i on the paperdoll while showing a creature on the map', body => {
    const { mob, make, equip, state, handlers, sent } = fixture();
    const messages = [];
    mob.body = mob.bodyId = body;
    state.nodeUOJsonTransport = true;
    state.nodeUOFeatures = new Map([['animation.semantic', 1]]);
    state.supportsNodeUO = feature => state.nodeUOFeatures.has(feature);
    state.sendNodeUOMessage = message => messages.push(message);
    try {
      const item = make('ShadowWyrmCostume');
      equip(item);
      queueAppearance(state, sent.find(p => p[0] === 0x2e));
      expect(messages).toHaveLength(1);
      const use = Buffer.alloc(5);
      use[0] = 6;
      use.writeUInt32BE(mob.serial, 1);
      handlers[6](state, use);
      expect(sent.at(-1)[0]).toBe(0x88);
      const incoming = sent.at(-2);
      queueAppearance(state, incoming);
      expect(messages).toHaveLength(2);
      const avatar = clientWorld.ensureMobile(mob.serial);
      const snapshot = decodeMobileIncoming(incoming);
      avatar.body = snapshot.body;
      avatar.hue = snapshot.hue;
      clientWorld.replaceEquipment(avatar, snapshot.equipment);
      handleNodeUOJsonMessage({}, messages[0]);
      expect(paperdollWearer(avatar)).toMatchObject({ body, hue: natural.hue });
      expect(avatar).toMatchObject({ body: 106, hue: 0 });
      avatar.equipment.delete(1);
      handleNodeUOJsonMessage({}, messages[1]);
      expect(paperdollWearer(avatar)).toBe(avatar);
    } finally {
      resetNodeUOModernState();
      clientWorld.reset();
    }
  });

  it.each([{ mountedFrom: 11 }, { flying: true }, { _origBody: 0x190 }, { hueMod: 0 }, { _origHue: 1 },
    { isBodyMod: true }, { _formBackup: { body: 400 } }])(
    'rejects a conflicting transformation before replacing the held slot %o', conflict => {
      const { mob, make, pack, equip, state } = fixture();
      const previous = make('plain');
      equip(previous);
      Object.assign(mob, conflict);
      const mask = make('ZombieCostume');
      equip(mask);
      expect(mask.parent).toBe(pack.serial);
      expect(previous).toMatchObject({ parent: mob.serial, layer: 1 });
      expect(state.heldItem).toBeNull();
      expect(mob).toMatchObject({ ...natural, ...conflict });
    });

  it('prevents a second transformation or race change from invalidating the saved body', () => {
    const { world, mob, make, equip, lift, state, handlers } = fixture();
    const item = make('ZombieCostume');
    mob.mana = 100;
    mob._pendingRaceChange = 1;
    equip(item);
    expect(mob.isBodyMod).toBe(true);
    expect(invokeMastery(world, mob, null, 'WhiteTigerForm').ok).toBe(false);
    handlers[0xbf](state, Buffer.from([0xbf, 0, 8, 0, 0x2b, 2, 1, 1]));
    expect(mob).toMatchObject({ body: 3, mana: 100, _pendingRaceChange: 1 });
    lift(item);
    expect(mob).toMatchObject(natural);
    expect(mob.isBodyMod).toBeFalsy();
    expect(invokeMastery(world, mob, null, 'WhiteTigerForm').ok).toBe(true);
  });

  it('returns the mask on actual damage without disturbing another item held by the cursor', () => {
    const { world, mob, make, pack, equip, state, lift, sent } = fixture();
    const mask = make('ShadowWyrmCostume');
    equip(mask);
    const other = make('other');
    lift(other);
    mob.invulnerable = true;
    combat.damage(world, mob, 3);
    expect(mob.body).toBe(106);
    mob.invulnerable = false;
    combat.damage(world, mob, 3);
    expect(mob).toMatchObject({ ...natural, hp: 47 });
    expect(mob.equipment.has(1)).toBe(false);
    expect(mask).toMatchObject({ parent: pack.serial, layer: 0 });
    expect(state.heldItem).toBe(other);
    expect(sent.some(p => p[0] === 0x25 && p.readUInt32BE(1) === mask.serial)).toBe(true);
  });

  it.each([['BarreraaksRing', 8, 334, natural.hue], ['XenrrFishingPole', 2, 723, 0]])(
    '%s keeps its own slot and form on damage', (definitionId, layer, body, hue) => {
      const { world, mob, pack, make, equip, lift } = fixture();
      const item = createItem(world, { ...point, definitionId, itemId: allItemTypes()[definitionId].artId,
        parent: pack.serial });
      equip(item);
      expect(item.layer).toBe(layer);
      expect(mob).toMatchObject({ body, hue });
      const mask = make('ZombieCostume');
      equip(mask);
      expect(mask.parent).toBe(pack.serial);
      combat.damage(world, mob, 3);
      expect(item).toMatchObject({ parent: mob.serial, layer });
      expect(mob).toMatchObject({ body, hue });
      lift(item);
      expect(mob).toMatchObject(natural);
    });

  it('clears the form on direct transfer, destruction or death', () => {
    const { world, mob, make, pack, equip } = fixture();
    const mask = make('ShadowWyrmCostume');
    equip(mask);
    setItemParent(world, mask, pack.serial);
    expect(mob).toMatchObject(natural);
    const second = make('ZombieCostume');
    equip(second);
    destroyItem(world, second.serial);
    expect(mob).toMatchObject(natural);
    equip(make('ZombieCostume'));
    expect(mob.body).toBe(3);
    mob.client = null;
    const corpse = killMobile(world, mob);
    expect(corpse.sourceBody).toBe(natural.body);
    expect(mob.ghost).toBe(true);
    expect(mob._origBody).toBeUndefined();
  });

  it.each([false, true])('restores a saved form only if its slot remains wearable (disabled %s)', disabled => {
    const { world, mob, make, equip } = fixture();
    mob.accountName = 'player';
    equip(make('ShadowWyrmCostume'));
    const fresh = new World();
    restoreWorld(fresh, JSON.parse(JSON.stringify(snapshotWorld(world))));
    const player = fresh.mobiles.get(mob.serial);
    expect(player).toMatchObject(natural);
    const state = {
      stage: Stage.CharList, accountName: 'player', account: { username: 'player', mobileSerial: player.serial },
      ctx: { world: fresh, config: { characterSlots: 1 }, accounts: { saveSync: vi.fn() } },
      send: vi.fn(), sendItem: vi.fn(), close: vi.fn(),
    };
    const select = Buffer.alloc(73);
    select[0] = 0x5d;
    const dispose = disabled ? installLocal([{ ...allItemTypes().ShadowWyrmCostume,
      studioDefinition: true, equipLayer: undefined }]) : null;
    try { buildHandlers()[0x5d](state, select); }
    finally { dispose?.(); }
    expect(state.stage).toBe(Stage.InWorld);
    expect(player).toMatchObject(disabled ? natural : { body: 106, bodyId: 106, hue: 0 });
    const login = state.send.mock.calls.find(([p]) => p[0] === 0x1b);
    expect(Buffer.from(login[0]).readUInt16BE(9)).toBe(disabled ? natural.body : 106);
    combat.damage(fresh, player, 1);
    expect(player).toMatchObject(natural);
  });
});
