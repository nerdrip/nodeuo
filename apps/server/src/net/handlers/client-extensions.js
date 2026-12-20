import {
  PacketReader,
  extHouseCustomization,
  extHouseRevision,
  mobileName,
  objectHelpResponse,
} from '@uo/protocol';
import { nearbyClients } from '../../world/visibility.js';
import { Stage } from '../net-state.js';
import { sendNodeUOFeature } from './nodeuo-modern.js';
import { customHouseDesign } from '../custom-house-packets.js';
import { canQueryMobile, clientUpdateRange, queryTarget } from './query-visibility.js';

function customHouseOrigin(state, house) {
  return state.ctx.world?.items?.get?.(house?.multiSerial >>> 0)
    ?? { x: house?.x1 | 0, y: house?.y1 | 0, z: house?.z | 0, map: house?.map };
}

function customWorldXY(state, house, x, y) {
  const origin = customHouseOrigin(state, house);
  return { x: (origin.x | 0) + (x | 0), y: (origin.y | 0) + (y | 0) };
}

function customWorldZ(state, house, z) {
  return (customHouseOrigin(state, house).z | 0) + (z | 0);
}

// Encoded zero-prefixed Int32 fields followed by one 0x0A terminator.
const HOUSE_FIELDS = new Map([
  [0x02, 0], [0x03, 0], [0x04, 0], [0x05, 4], [0x06, 3],
  [0x0C, 0], [0x0D, 3], [0x0E, 0], [0x10, 0], [0x12, 1],
  [0x13, 4], [0x14, 4], [0x1A, 0],
]);

/** Classic packets and negotiated tools share the same edit boundary. */
export function houseEditError(state, house) {
  const mob = state.mobile;
  if (!house || !mob || (house.ownerSerial >>> 0) !== (mob.serial >>> 0)) return 'You do not own a house to customize.';
  if (!house.customizable) return 'This classic house cannot be customized.';
  const dx = Math.max(0, house.x1 - mob.x, mob.x - house.x2);
  const dy = Math.max(0, house.y1 - mob.y, mob.y - house.y2);
  if (mob.map !== house.map || Math.max(dx, dy) > 3) return 'You must remain at the house to customize it.';
  if (house.editing && house.editing.editorSerial !== (mob.serial >>> 0)) return 'That house is already being edited.';
  return null;
}

function sendHouseToolState(state, registry, house, operation, ok, message, extra = {}) {
  if (!state.supportsNodeUO?.('housing.tools')) return;
  sendNodeUOFeature(state, {
    feature: 'housing.tools',
    payload: { eventKind: 0, requestId: 0, data: {
      houseSerial: (house.multiSerial ?? house.id) >>> 0,
      operation, ok: !!ok, message, history: registry.customHistory(house), ...extra,
    } },
  });
}

export function sendHouseDesignDetails(state, house, { response = true } = {}) {
  if (!state?.send || !house || state.ctx?.wards?.concealed?.(house, state.mobile)) return false;
  const ownDraft = house.editing?.editorSerial === (state.mobile?.serial >>> 0);
  const tiles = ownDraft
    ? house.editing.tiles
    : (house.tiles ?? []).filter((tile) => tile.kind !== 'door' && tile.kind !== 'teleport');
  const revision = ownDraft ? house.editing.revision : house.revision;
  try {
    state.send(customHouseDesign({
      serial: house.multiSerial ?? house.id,
      revision: revision | 0,
      response,
      origin: customHouseOrigin(state, house),
      tiles,
    }));
    return true;
  } catch (error) {
    console.warn(`[housing] could not encode design #${house.id}: ${error.message}`);
    return false;
  }
}

export function handleHouseDesignRequest(state, serial) {
  if (state.stage !== Stage.InWorld || !state.mobile) return false;
  const houses = state.ctx.houses ?? state.ctx.systems?.houses;
  const house = houses?.houseByMultiSerial?.(serial) ?? null;
  if (!house?.customizable || house.map !== state.mobile.map || state.ctx?.wards?.concealed?.(house, state.mobile)) return false;
  const origin = customHouseOrigin(state, house);
  const range = clientUpdateRange(state);
  if (Math.max(Math.abs((state.mobile.x | 0) - (origin.x | 0)),
    Math.abs((state.mobile.y | 0) - (origin.y | 0))) > range) return false;
  const sent = sendHouseDesignDetails(state, house, { response: true });
  if (sent && house.editing?.editorSerial === (state.mobile.serial >>> 0)) {
    sendHouseToolState(state, houses, house, 'sync', true, '');
  }
  return sent;
}

// ---------------------------------------------------------------------------
// 0x95 HuePickerResponse — fixed 9B (op + dialogId u32 + itemId u16 + hue u16)
//
// Client picks a hue from a hue-picker dialog the server pushed via outbound
// 0x95. We look up the pending picker by `dialogId`, validate ownership, and
// invoke its callback. Dialogs that go unanswered for >60s are pruned in
// `cleanupHuePickers`.
// ---------------------------------------------------------------------------

export function handleHuePickerResponse(state, pkt) {
  if (state.stage !== Stage.InWorld) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const dialogId = r.readU32();
  const itemId   = r.readU16();
  const hue      = r.readU16();
  const ctx = state.ctx;
  const pending = ctx?._huePickers?.get(dialogId);
  if (!pending || pending.serial !== (state.mobile?.serial >>> 0)) return;
  ctx._huePickers.delete(dialogId);
  try { pending.callback?.(hue & 0x3FFF, itemId); }
  catch (e) { console.warn('[net] hue picker callback threw:', e?.message); }
}

// ---------------------------------------------------------------------------
// 0x98 MobileNameRequest — variable. Inbound: op + len + serial (7B).
// Outbound: op + len + serial + name padded to 30 chars (37B).
//
// Older clients fall back to this when OPL (0xD6) is unavailable. We honour
// it for parity but expect 0xD6 to handle the bulk of name display.
// ---------------------------------------------------------------------------

export function handleMobileNameRequest(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.ctx?.world || pkt.length < 7) return;
  const r = new PacketReader(pkt);
  r.readU8(); r.readU16();
  const serial = r.readU32();
  const target = state.ctx.world.mobiles.get(serial);
  if (canQueryMobile(state, target)) state.send(mobileName(serial, target.name));
}

// ---------------------------------------------------------------------------
// 0x9A AsciiPromptResponse — variable. Older clients answer prompts in ASCII
// rather than the 0xC2 unicode form. Format: op + len(2) + senderSerial(4)
// + promptId(4) + type(4) + asciiNul.
// ---------------------------------------------------------------------------

export function handleAsciiPromptResponse(state, pkt) {
  if (state.stage !== Stage.InWorld) return;
  const r = new PacketReader(pkt);
  r.readU8(); r.readU16();
  const senderSerial = r.readU32();
  const promptId     = r.readU32();
  const type         = r.readU32();
  let text = '';
  while (r.remaining > 0) {
    const c = r.readU8();
    if (!c) break;
    text += String.fromCharCode(c);
    if (text.length > 256) break;
  }
  const ctx = state.ctx;
  const pending = ctx?._prompts?.get(promptId);
  if (!pending || pending.serial !== (state.mobile?.serial >>> 0)) return;
  ctx._prompts.delete(promptId);
  try { pending.callback?.(type === 0 ? null : text, senderSerial >>> 0); }
  catch (e) { console.warn('[net] ascii prompt callback threw:', e?.message); }
}

// ---------------------------------------------------------------------------
// 0x9D GMSingle — fixed 51B GM-only command. ServUO routes these through a
// privileged path; we accept it only when the player has admin access.
// ---------------------------------------------------------------------------

export function handleGMSingle(state /* , pkt */) {
  if (state.stage !== Stage.InWorld || !state.mobile?.isAdmin) return;
  // Body is documented as a packed (CommandType, args) blob with no fixed
  // schema across client builds. Ignore the payload — admins use [commands.
}

// ---------------------------------------------------------------------------
// 0xB6 ObjectHelpRequest — fixed 9B (op + serial + unknown + language).
// Older clients ask for "help" text on right-click; modern flow uses 0xD6.
// We respond with a 0xB7 ObjectHelpResponse pointing to a generic message.
// ---------------------------------------------------------------------------

export function handleObjectHelpRequest(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.ctx?.world) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const serial = r.readU32();
  const target = queryTarget(state, serial);
  if (!target) return;
  state.send(objectHelpResponse(serial, target.name ?? '?'));
}

// ---------------------------------------------------------------------------
// 0xC8 SetUpdateRange — acknowledge the negotiated range and update the
// current window even if the player is standing still.
// ---------------------------------------------------------------------------

export function handleClientViewRange(state, pkt, refresh) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const previous = clientUpdateRange(state);
  const range = clientUpdateRange({ updateRange: pkt[1] });
  if (state.updateRange === range && range === pkt[1]) return;
  state.updateRange = range;
  state.send(Uint8Array.of(0xC8, range));
  if (range !== previous) refresh?.(state, state.mobile, state.mobile.x, state.mobile.y, 0);
}

// ---------------------------------------------------------------------------
// 0xEC EquipMacro / 0xED UnequipMacro — variable. Player triggered an
// in-game macro to equip/unequip from the paperdoll. ServUO simply forwards
// to the wear/unwear pipeline.
// ---------------------------------------------------------------------------

export function handleEquipMacro(state, pkt, equip) {
  if (state.stage !== Stage.InWorld || !state.mobile || !state.ctx?.world || pkt.length < 4) return;
  const r = new PacketReader(pkt);
  r.readU8(); r.readU16();
  const count = r.readU8();
  if (r.remaining < count * 4) return;
  for (let i = 0; i < count; i++) equip(state, r.readU32());
}

export function handleUnequipMacro(state, pkt, unequip) {
  if (state.stage !== Stage.InWorld || !state.mobile || !state.ctx?.world || pkt.length < 4) return;
  const r = new PacketReader(pkt);
  r.readU8(); r.readU16();
  const count = r.readU8();
  if (r.remaining < count) return;
  for (let i = 0; i < count; i++) unequip(state, r.readU8());
}

// ---------------------------------------------------------------------------
// 0xD7 House Customization — port of CUO `OutgoingPackets.Send_CustomHouse*`.
//
// Layout (variable-length):
//   u8  op (0xD7)
//   u16 length
//   u32 playerSerial
//   u16 subop
//   ...subop body — most subops use u8 0x00 separators between u32 fields
//   u8  0x0A terminator
//
// Subops we honour (server side):
//   0x02 Backup       — snapshot editing.tiles
//   0x03 Restore      — apply backup
//   0x04 Commit       — promote editing → committed
//   0x05 DeleteItem   — remove (g, x, y, z)
//   0x06 AddItem      — add (g, x, y)
//   0x0C Exit         — leave edit mode without committing
//   0x0D AddStair     — add (g, x, y) tagged stair
//   0x0E Sync         — re-emit revision to client
//   0x10 Clear        — drop every editing tile
//   0x12 GoToFloor    — change current floor
//   0x13 AddRoof      — add (g, x, y, z) tagged roof
//   0x14 DeleteRoof   — remove (g, x, y, z) tagged roof
//   0x1A Revert       — restore the live design without leaving the editor
//
// We resolve the active house selected by the sign/gump, then fall back to the
// standard hinted foundation serial and finally the player's first house.
// ---------------------------------------------------------------------------

function handleDesignCommand(state, sub, hintedSerial, r, pkt) {
  const count = HOUSE_FIELDS.get(sub);
  const bytes = count * 5 + 1;
  // Early NodeUO builds appended a one-byte kind hint to AddItem.
  const legacyHint = sub === 0x06 && r.remaining === bytes + 1;
  if ((!legacyHint && r.remaining !== bytes) || pkt.at(-1) !== 0x0A) return;
  const fields = [];
  for (let i = 0; i < count; i++) {
    if (r.readU8() !== 0) return;
    fields.push(r.readI32());
  }
  const registry = state.ctx.houses ?? state.ctx.systems?.houses;
  if (!registry) return;
  const house = registry.activeHouseFor?.(state.mobile, state._activeHouseId, hintedSerial);
  const error = houseEditError(state, house);
  if (error) { state.sendSystemMessage?.(error); return; }
  const houseSerial = (house.multiSerial ?? house.id) >>> 0;
  if (hintedSerial !== (state.mobile.serial >>> 0) && hintedSerial !== houseSerial) return;
  const result = (operation, ok, message = '', refresh = false, extra = {}) => {
    if (message) state.sendSystemMessage?.(message);
    // Classic clients draw single placements optimistically. Correct them
    // on rejection, and send an authoritative snapshot after bulk changes.
    if (refresh || !ok) sendHouseDesignDetails(state, house, { response: !!house.editing });
    sendHouseToolState(state, registry, house, operation, ok, message, extra);
  };

  if (sub === 0x04 || sub === 0x0C) {
    const commit = sub === 0x04;
    if (commit && !registry.commitCustom(house)) {
      const validation = registry.validateCustom(house);
      result('commit', false, validation.errors[0] ?? (house.editing
        ? 'Could not commit the house layout.' : 'Not in edit mode.'), true, { validation });
      return;
    }
    if (!commit) registry.revertCustom(house);
    state.send?.(extHouseCustomization({ serial: houseSerial, type: 5, x: -1, y: -1, z: -1 }));
    if (commit) {
      const revision = house.revision >>> 0;
      const packet = extHouseRevision({ serial: houseSerial, revision });
      for (const viewer of nearbyClients(state.ctx.world, customHouseOrigin(state, house))) {
        if (viewer.client === state || state.ctx.wards?.concealed?.(house, viewer)) continue;
        viewer.client?.send?.(packet);
      }
      result('commit', true, `House layout committed (${house.tiles.length} tiles).`, true,
        { revision, tileCount: house.tiles.length });
    } else {
      result('exit', true, 'Exited customization without saving.', true);
      registry.setFixturesVisibleTo(house, state, true);
    }
    return;
  }

  if (!house.editing && !registry.beginEditing(house, state.mobile)) {
    result('begin', false, 'Could not enter house design mode.');
    return;
  }

  switch (sub) {
    case 0x02: {
      const ok = registry.backupCustom(house);
      result('backup', ok, ok ? 'House layout backed up.' : 'Could not back up the house layout.');
      break;
    }
    case 0x03: {
      const ok = registry.restoreCustom(house);
      result('restore', ok, ok ? 'House layout restored from backup.' : 'No backup to restore.', true);
      break;
    }
    case 0x0E:
      result('sync', true, '', true);
      break;
    case 0x10: {
      const ok = registry.clearCustomTiles(house);
      result('clear', ok, ok ? 'Cleared editing buffer.' : 'Could not clear the design.', true);
      break;
    }
    case 0x12:
      registry.setEditingFloor(house, fields[0]);
      result('floor', true, '', true);
      break;
    case 0x1A: {
      const ok = registry.resetCustomDraft(house);
      result('revert', ok, ok ? 'Reverted edits.' : 'Could not reset the design.', true);
      break;
    }
    default: {
      const [g, relativeX, relativeY, relativeZ] = fields;
      const { x, y } = customWorldXY(state, house, relativeX, relativeY);
      const floorZ = customWorldZ(state, house, 7 + (house.editing.floor - 1) * 20);
      if (sub === 0x05 || sub === 0x14) {
        // Both deletes use foundation-relative Z, including roof deletes.
        const z = customWorldZ(state, house, relativeZ);
        const roof = sub === 0x14;
        const matching = !roof || house.editing.tiles.some(t =>
          t.kind === 'roof' && t.x === x && t.y === y && t.z === z && t.g === g);
        const removed = matching ? registry.removeCustomItem(house, g, x, y, z) : 0;
        result('delete', removed > 0, removed ? '' : 'No matching tile to remove.', removed > 1 || !g);
      } else if (sub === 0x13) {
        const ok = registry.addCustomRoof(house, g, x, y, relativeZ);
        result('roof', ok, ok ? '' : 'That roof piece cannot be placed there.', true);
      } else if (sub === 0x0D) {
        // Older web clients also used 0x0D for a single step.
        const ok = g >= 7600 && g <= 7675
          ? registry.addCustomStairs(house, g, x, y, floorZ)
          : registry.addCustomItem(house, 'stair', g, x, y, floorZ);
        result('stair', ok, ok ? '' : 'That stair cannot be placed there.', true);
      } else {
        const hint = legacyHint ? ['item', 'wall', 'door', 'floor', 'misc', 'teleport'][r.readU8()] : null;
        const kind = registry.customPieceKind(g, hint ?? 'item');
        const ok = registry.addCustomItem(house, kind, g, x, y, floorZ);
        result('add', ok, ok ? '' : 'That house piece is invalid, outside the foundation, or exceeds the design limit.');
      }
    }
  }
}

export function handleHouseCustomization(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile || pkt.length < 9) return;
  const r = new PacketReader(pkt);
  if (r.readU8() !== 0xD7 || r.readU16() !== pkt.length) return;
  const hintedSerial = r.readU32(); // Player on CUO, foundation on a few legacy clients.
  const sub = r.readU16();
  if (HOUSE_FIELDS.has(sub)) return handleDesignCommand(state, sub, hintedSerial, r, pkt);
  // The paperdoll buttons are requests for this session's own journals.
  // Share the script path with speech so a hot reload updates both and the
  // negotiated overlay / standard 0xB0 decision stays in a single place.
  if (sub === 0x28 || sub === 0x32) {
    if (r.remaining > 1 || (r.remaining && ![0, 0x0A].includes(r.readU8()))) return;
    const name = sub === 0x28 ? 'guildbook' : 'questbook';
    const commands = state.ctx?.commands;
    if (commands?.commands?.has(name) && commands.dispatch(name, {
      sender: state.mobile, state, world: state.ctx.world,
    })) return;
  }

  switch (sub) {
    case 0x0A: // Standard client design receipt.
    case 0x0F:
      return;
    // -----------------------------------------------------------------
    // Encoded (ServUO `RegisterEncoded`) — these subops aren't house
    // related but share the 0xD7 opcode envelope. Each carries the
    // standard header (u8/u16/u32 ownerSerial/u16 subop) already
    // consumed above; only the body parsing differs.
    // -----------------------------------------------------------------
    case 0x19: {
      // ServUO EncodedReader.ReadInt32 consumes the zero tag first.
      // Keep accepting the previous untagged four-byte payload.
      if (r.remaining === 6) {
        if (r.readU8() !== 0 || pkt.at(-1) !== 0x0A) return;
      } else if (r.remaining !== 4) return;
      const abilityId = r.readU32() >>> 0;
      if (abilityId > 0xff) return;
      const mob = state.mobile;
      if (!mob) break;
      // Local slot selection is separate from the wire encoding.
      if (abilityId === 0) {
        mob._primaryAbility = null;
        mob._secondaryAbility = null;
      } else if ((abilityId & 1) === 0) {
        mob._primaryAbility = abilityId;
      } else {
        mob._secondaryAbility = abilityId;
      }
      break;
    }
    case 0x28: {
      // GuildGumpRequest — client opens the guild roster. We resolve
      // the player's guild via the registry and let the guild gump
      // system render. Fallback: short system message when the player
      // isn't in a guild.
      const gReg = state.ctx?.guildRegistry;
      const myGuild = gReg?.guildOf?.(state.mobile?.serial);
      if (!myGuild) {
        state.sendSystemMessage?.('You are not in a guild.');
        break;
      }
      // Minimal shards may omit the roster script.
      const roster = Array.from(myGuild.members ?? []).slice(0, 12);
      state.sendSystemMessage?.(
        `[${myGuild.abbreviation ?? 'GLD'}] ${myGuild.name ?? 'Guild'} — ${roster.length} member(s)`,
      );
      break;
    }
    case 0x32: {
      // QuestGumpRequest — client opens the quest log. Delegate to the
      // ML quest registry; fallback to a system-message summary so the
      // player at least knows which quests they hold.
      const ml = state.ctx?.mlQuests ?? state.ctx?.systems?.mlQuests;
      const active = ml?.listActive?.(state.mobile) ?? [];
      if (!active.length) {
        state.sendSystemMessage?.('You have no active quests.');
        break;
      }
      state.sendSystemMessage?.(`Active quests (${active.length}):`);
      for (const q of active.slice(0, 6)) {
        state.sendSystemMessage?.(`  • ${q.title ?? q.id}`);
      }
      break;
    }
    default:
      console.log(`[net#${state.id}] 0xD7 unknown subop 0x${sub.toString(16)}`);
  }
}

/**
 * Krrios party-position broadcast — reply with the current location of
 * every party member (and any guild member if guild-broadcast is on).
 * Format mirrors what `worldmap-entity-manager.js` parses on the
 * client side.
 */
export function handleKrriosRequest(state) {
  const me = state.mobile;
  if (!me) return;
  const partyReg = state.ctx.partyRegistry;
  const party = partyReg?.partyOf?.(me.serial);
  // Audit #37 P2 #6 — ServUO `Misc/ProtocolExtensions.cs:102` subop
  // byte is `0x01` for party-locations (was `0xF0` — wrong). CUO's
  // worldmap-entity-manager refused our reply silently. Also drop
  // self + in-range members; ServUO only sends out-of-range members
  // because in-range ones are already visible via 0x77/0x78.
  const UPDATE_RANGE = 18;
  const members = [];
  if (party) {
    for (const serial of party.members ?? new Set()) {
      const m = state.ctx.world.mobiles.get(serial);
      if (!m || m === me) continue;
      // Skip in-range — client already has them via 0x77/0x78.
      if (m.map === me.map
          && Math.max(Math.abs(m.x - me.x), Math.abs(m.y - me.y)) <= UPDATE_RANGE) continue;
      members.push(m);
    }
  }
  // Build reply.
  const PER_ENTRY = 4 + 2 + 2 + 1;
  const total = 1 + 2 + 1 + 4 + members.length * PER_ENTRY + 4;
  const buf = new Uint8Array(total);
  let o = 0;
  buf[o++] = 0xF0;
  buf[o++] = (total >>> 8) & 0xff; buf[o++] = total & 0xff;
  buf[o++] = 0x01;                                  // canonical subop
  const leader = (party?.leader ?? me.serial) >>> 0;
  buf[o++] = (leader >>> 24) & 0xff; buf[o++] = (leader >>> 16) & 0xff;
  buf[o++] = (leader >>> 8)  & 0xff; buf[o++] = leader & 0xff;
  for (const m of members) {
    const s = m.serial >>> 0;
    buf[o++] = (s >>> 24) & 0xff; buf[o++] = (s >>> 16) & 0xff;
    buf[o++] = (s >>> 8)  & 0xff; buf[o++] = s & 0xff;
    buf[o++] = ((m.x | 0) >>> 8) & 0xff; buf[o++] = (m.x | 0) & 0xff;
    buf[o++] = ((m.y | 0) >>> 8) & 0xff; buf[o++] = (m.y | 0) & 0xff;
    buf[o++] = (m.map | 0) & 0xff;
  }
  // Terminator (4-byte zero serial).
  buf[o++] = 0; buf[o++] = 0; buf[o++] = 0; buf[o++] = 0;
  try { state.send(buf); }
  catch { /* socket transient */ }
}
