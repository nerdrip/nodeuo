import { describe, expect, it } from 'vitest';
import { World } from '../src/world/world.js';
import { serializeItem, restoreWorld } from '../src/world/persistence.js';
import { EntityDirty } from '../src/world/interest-management.js';
import { entityDeltaRow } from '../src/net/handlers/nodeuo-modern.js';
import registerDoorGen, { applyDoors } from '../../scripts/src/commands/admin/doorgen.js';
import { applySigns } from '../../scripts/src/commands/admin/signgen.js';
import { positionDoor, rotateDoor } from '../../scripts/src/_door-motion.js';
import doorPlate from '../../scripts/src/items/scripts/traps/pressure-plate.js';

function bankDoor(world) {
  const item = world.createItem({ itemId: 0x675, map: 1, x: 1438, y: 1692, z: 0, movable: false });
  item.script = 'door';
  item.isDecoration = true;
  item.door = { closedId: 0x675, openId: 0x676, facing: 'WestCW', isOpen: false };
  return item;
}

describe('world door and sign placement', () => {
  it('keeps the active Britain bank graphic in position updates and snapshots after loading', () => {
    const world = new World();
    const door = bankDoor(world);
    world.interest.consume();
    positionDoor({ world }, door, true);
    const changed = world.interest.consume().find((it) => it.serial === door.serial);
    expect(changed.mask & EntityDirty.Appearance).toBeTruthy();
    expect(changed.mask & EntityDirty.Position).toBeTruthy();
    expect(door.artId).toBe(0x675);
    expect(entityDeltaRow(door, changed.mask)).toMatchObject({ artId: 0x676, x: 1437, y: 1693 });
    const copy = new World();
    restoreWorld(copy, { version: 1, mobiles: [], items: [serializeItem(door)] });
    const restored = copy.items.get(door.serial);
    expect(entityDeltaRow(restored, changed.mask)).toMatchObject({ artId: 0x676, x: 1437, y: 1693 });
    positionDoor({ world: copy }, restored, false);
    expect(entityDeltaRow(restored, changed.mask)).toMatchObject({ artId: 0x675, x: 1438, y: 1692 });
  });

  it('indexes the closed tile of a saved open door and creates one leaf per threshold', () => {
    const world = new World();
    const door = bankDoor(world);
    positionDoor({ world }, door, true);
    delete door.door.closedX;
    delete door.door.closedY;
    applyDoors({ world }, { facets: [0, 1] });
    const matches = (map, x, y, z) => [...world.items.values()].filter((it) =>
      it.map === map && it.x === x && it.y === y && it.z === z);
    expect(matches(1, 1438, 1692, 0)).toHaveLength(0);
    expect(matches(1, 1439, 1692, 0)).toHaveLength(1);
    expect(matches(0, 1438, 1692, 0)).toHaveLength(1);
    expect(matches(0, 5863, 554, 15)).toHaveLength(1);
    expect(matches(0, 5863, 555, 15)).toHaveLength(1);
    positionDoor({ world }, door, false);
    expect(matches(1, 1438, 1692, 0)).toEqual([door]);
    expect(applyDoors({ world }, { facets: [0, 1] }).added).toBe(0);
  });

  it('preserves secret doors, repairs legacy flags and keeps discovery state and custom edits', () => {
    const world = new World();
    applyDoors({world});
    const secret = [...world.items.values()].filter(it=>it.door?.secret);
    // Two repeated rows at Britain Castle share their original threshold.
    expect(secret).toHaveLength(88);
    const [legacy,edited,seen] = secret;
    delete legacy.door.secret;
    delete edited.door.secret;
    edited.name='The library';
    seen.door.revealed=true;
    const elsewhere = { facets:[(legacy.map+1)%6] };
    expect(applyDoors({world},elsewhere).repaired).toBe(0);
    expect(legacy.door.secret).toBeUndefined();
    expect(applyDoors({world})).toMatchObject({ added:0, failed:0, repaired:1 });
    expect(legacy.door.secret).toBe(true);
    expect(edited.door.secret).toBeUndefined();
    const reboot = new World();
    restoreWorld(reboot, { version:1, mobiles:[], items:[serializeItem(seen)] });
    expect(reboot.items.get(seen.serial).door).toMatchObject({ secret:true,revealed:true });
    expect(applyDoors({world}).repaired).toBe(0);
  });

  it('keeps a renamed bank sign and distinct graphics on a shared signpost', () => {
    const world = new World();
    applySigns({ world }, { facets: [1] });
    const bank = [...world.items.values()].find((it) => it.x === 1436 && it.y === 1693);
    expect(bank).toMatchObject({ itemId: 0xc0c, labelNumber: 1016302 });
    bank.name = 'Bank of Britain';
    expect(applySigns({ world }, { facets: [1] }).added).toBe(0);
    expect(bank.name).toBe('Bank of Britain');
    const signs = [...world.items.values()].filter((it) => it.x === 1355 && it.y === 1835 && it.z === 16);
    expect(signs.map((it) => it.itemId)).toEqual(expect.arrayContaining([4759, 4765]));
  });

  it('repairs overlapping generated leaves in Wrong without touching edited or player doors', () => {
    const world = new World();
    const generated = (id) => {
      const d = world.createItem({ itemId: id, map: 0, x: 5863, y: 554, z: 15, movable: false });
      d.script = 'door';
      d.isDecoration = true;
      d.decoFacing = 'NorthCCW';
      d.door = { closedId: id, openId: id + 1, facing: d.decoFacing, isOpen: false };
      return d;
    };
    const extra = generated(0x693);
    const keep = generated(0x68f);
    const locked = generated(0x693);
    locked.door.keyId = 99;
    const player = generated(0x693);
    player.isDecoration = false;
    const api = { world, items: {}, commands: { register() {} } };
    registerDoorGen(api);
    registerDoorGen(api);
    expect(world.items.has(extra.serial)).toBe(false);
    expect([...world.items.keys()]).toEqual([keep.serial, locked.serial, player.serial]);
  });

  it('rotates an open leaf about the original threshold and lets the pressure plate close it', () => {
    const world = new World();
    const item = bankDoor(world);
    const plate = { linkSerial: item.serial };
    const trigger = doorPlate({ world });
    trigger.onWalkOn(world, plate);
    expect(item).toMatchObject({ x: 1437, y: 1693, itemId: 0x676 });
    const pieces = [0x679, 0x67b, 0x675, 0x677, 0x67d, 0x67f, 0x681, 0x683];
    rotateDoor({ world }, item, { pieces, pieceIdx: 2, isOpenGraphic: true }, 'east');
    expect(item).toMatchObject({ x: 1439, y: 1693, itemId: 0x67e });
    trigger.onWalkOff(world, plate);
    expect(item).toMatchObject({ x: 1438, y: 1692, itemId: 0x67d });
  });
});
