// Login/gameplay opcode handlers, each gated by NetState.stage.
import { handlePlayerMapPin, openPlayerMap } from '../systems/player-charts.js';
import {
  PacketReader,
  serverList,
  playServerAck,
  characterList,
  loginConfirm,
  supportedFeatures,
  loginComplete,
  characterLocale,
  extMapChange,
  extMapPatches,
  extExtendedStats,
  seasonChange,
  overallLightLevel,
  personalLightLevel,
  weather,
  mobileUpdate,
  mobileIncoming,
  mobileMoving,
  movementAck,
  movementRej,
  unicodeMessage,
  loginReject,
  LoginRejectReason,
  clientVersionRequest,
  playSound,
  tripTimeResponse,
} from '@uo/protocol';
import {
  NodeUOCooldownMessage,
  NodeUOFeature,
} from '@uo/nodeuo-protocol';
import * as specializations from '../systems/specializations.js';
import {
  attachSkillTarget,
  beginSkillUse,
  completeSkillUse,
  interruptSkillUse,
  SKILL_TARGET_TIMEOUT_MS,
  skillUseSnapshot,
} from '../systems/skill-use.js';
import { Stage } from './net-state.js';
import { createAccountCharacter } from './account-characters.js';
import { clientVersionAtLeast, handleClientVersion, handleLoginSeed } from './client-version.js';
import { bindGameRelay } from './auth.js';
import { allowCharacterCreation, bindSelectedCharacter, characterPresentation, failCharacterCreation, handleDeleteCharacter, resolvePlayerMobile, selectedPlayerMobile } from './handlers/player-character.js';
import { SKILL_TO_COMMAND } from './skill-actions.js';
import { createStarterCodex } from './starter-loadout.js';
import { trace } from '../trace.js';
import { displayGumpPacked, PACKED_GUMP_THRESHOLD } from './gump-packed.js';
import nodeFs from 'node:fs';
import nodePath from 'node:path';
import nodeUrl from 'node:url';
import { inRange, nearbyClients, nearbyMobiles, nearbyItems } from '../world/visibility.js';
import { castSpell as castSpellDispatch, getSpell, disturbCast } from '../systems/spells/index.js';
import { runtimeGovernor } from '../systems/runtime-governor.js';
import { has as hasEffect } from '../status-effects.js';
import { restoreStatusIcons } from './status-icons.js';
import { stamp as stampAggression } from '../aggression.js';
import { lineOfSight } from '../world/los.js';
import {
  containerChildren, createItem, destroyItem, findMergeableStack, mergeStacks, splitStack,
} from '../world/items.js';
import {
  useItem as useTemplateItem, spawn as spawnTemplate, getTemplate,
} from '../world/templates.js';
import * as itemsMod from '../world/items.js';
import { tryTurnInBod } from '../systems/economy/bods.js';
import { trackTradeContainer } from '../world/character-inventory.js';
import { enclosingTrade, tradeProblem, validateTradeCommit } from './trade-session.js';
import { markAttrDirty } from '../world/attributes.js';
// Direct ref to setItemParent — used by all drag/drop/trade reparent
// paths so the reverse `_childrenByParent` index follows the move.
// Without this, drag chains leave stale entries in the per-parent Set
// (audit #2 A5). Returns the item for chaining.
const setItemParent = itemsMod.setItemParent;
import { findStandingZ, resolveStep, resolveStandingZ } from '../world/movement.js';
import {
  canCarry, encumbrance, maxWeight, pileWeight, totalContainerWeight,
} from '../world/weight.js';
import { assignRace, isPaperdollBody } from '../systems/race.js';
import { dispatchItemEvent, dispatchTileWalkEvents } from '../world/item-scripts.js';
import {
  hitChance, swingOutcome, rollDamage, swingDelayMs, damageRiders, onHitProcs,
  effectiveSkill, effectiveWeaponSkill, primaryWeaponSkillId,
  applyConfidenceParryStamina,
  Race, raceOf, WEAPON_SKILLS, SKILL_TACTICS, SKILL_ANATOMY, SKILL_PARRYING,
} from '../combat-formulas.js';
import { tryGain, tryGainWithDecay, tryGainStat } from '../skill-gain.js';
import { canDamage as canDamageYoung } from '../systems/young-player.js';
import { battleOpponents } from '../systems/pvp/vvv-rules.js';
import { recordDamage } from '../world/damage-tracking.js';
import { canLootCorpse, canLiftCorpseItem } from '../world/loot-rights.js';
import { flagCriminal } from '../notoriety.js';
import { canArenaAttack } from '../systems/pvp/pvp-arena.js';
import { dispatch as dispatchXmlAttachment } from '../systems/world/xml-attachments.js';
import {
  worldItemSA, removeEntity, dropAck, bounce,
  displayContainer, containerContents, containerContentUpdate,
  mobileStatus, healthUpdate, manaUpdate, staminaUpdate,
  sendSkills, readTargetResponse, targetRequest,
  displayGump, readGumpResponse,
  equipUpdate, readWearItem,
  displayContextMenu, readContextMenuRequest, readContextMenuResponse,
  openBuyWindow, vendorSellList, readBuyRequest, readSellReply,
  openBookNew, bookPages, readBookPages, readBookHeader,
  extNewSpellbookContent,
  warmode, readWarmode, playerAnimation, damagePacket,
  unicodePrompt, readUnicodePromptReply,
  readPartyCommand, readTradeCommand, readGuildMessage,
  tradeOpen, tradeClose, tradeCheck,
  huedEffect,
  readProfileRequest, profileResponse, closeGump,
} from '@uo/protocol';
import { attackLimiter } from './attack-limiter.js';
import { equipmentWindow, equipmentFor } from './handlers/equipment-visibility.js';
import { applyRaceAppearance } from './handlers/race-appearance.js';
import { sceneryItems, updateSceneryWindow } from './handlers/scenery-window.js';
import { canQueryMobile, clientUpdateRange, facingDoor, hidesPublicInterior, MAX_UPDATE_RANGE, queryTarget } from './handlers/query-visibility.js';
import { handleChatAction, handleChatOpen } from './handlers/conference.js';
import { handleMenuResponse, handleTipRequest } from './handlers/menus.js';
import { handleMahjong } from './handlers/mahjong.js';
import { publishCombatTelegraph } from './handlers/nodeuo-wave3.js';
import {
  GUMP_LIMITS,
  allowHeavyGump,
  makeActiveGumpEntry,
  pruneActiveGumps,
  validateGumpDefinition,
  validateGumpResponse,
} from './gump-security.js';
import * as diagnostics from '../systems/operational-diagnostics.js';
import {
  bodyForRace,
  CREATOR_PRESETS,
  isValidCreatorBeard,
  isValidCreatorHair,
  normalizeCreatorSkinHue,
  parseCreateCharacter,
  parseEnhancedCreateCharacter,
  presetFromProfession,
  raceNameFromCreatorIndex,
  racePacketId,
  STARTER_CITIES,
  validateCharacterName,
} from './handlers/character-creation.js';

import {
  handleBulletinBoardReq,
  handleChannelCommand,
  handleHelpRequest,
} from './handlers/community.js';
import {
  effects,
  handleOPLRequest,
  sendQueryProperties,
  properties,
  quest,
} from './handlers/presentation.js';
import {
  handleAsciiPromptResponse,
  handleClientViewRange,
  handleEquipMacro,
  handleGMSingle,
  handleHouseCustomization,
  handleHouseDesignRequest,
  handleHuePickerResponse,
  handleKrriosRequest,
  handleMobileNameRequest,
  handleObjectHelpRequest,
  handleUnequipMacro,
} from './handlers/client-extensions.js';
import { _findBankRoot, _isInsideBank } from './handlers/bank-containers.js';
import { createNpcDialogController } from './handlers/npc-dialog.js';
import { pushCommandCatalogue, pushCommandCatalogueToAll } from './handlers/command-catalogue.js';
import {
  broadcastNodeUOSemanticAnimation,
  sendNodeUOEvent,
  sendNodeUOFeature,
  trySendNodeUOCombatDamage,
  trySendNodeUOContainer,
} from './handlers/nodeuo-modern.js';
import { cleanupNodeUOFeatureState, handleNodeUOFeatureRequest as handleAdvancedNodeUOFeatureRequest } from './handlers/nodeuo-features.js';
import { handleNodeUOSessionText, NODEUO_NEGOTIATION_TIMEOUT_MS as NODEUO_SESSION_NEGOTIATION_TIMEOUT_MS, offerNodeUOSession } from './handlers/nodeuo-session.js';

function cancelScheduled(handle) {
  if (typeof handle?.cancel === 'function') return handle.cancel();
  if (handle) clearTimeout(handle);
  return false;
}

function sendPacketBatch(state, packets) {
  if (typeof state.sendBatch === 'function') state.sendBatch(packets);
  else for (const packet of packets) state.send(packet);
}
function appendItemPacket(state, item, packets) {
  if (typeof state.packetForItem !== 'function') return state.sendItem(item);
  const packet = state.packetForItem(item);
  if (!packet) return;
  packets.push(packet);
  if (item._multiAnchor || item.multiId != null) {
    const revision = state.packetForHouseRevision?.(item);
    if (revision) packets.push(revision);
  }
}

function scheduleStateOnce(state, name, delayMs, callback) {
  return state?.ctx?.scheduler?.once
    ? state.ctx.scheduler.once(`${name}:${state.id}`, delayMs, callback)
    : setTimeout(callback, delayMs);
}

export { effects, properties, quest };

let npcDialogController = null;

function npcDialogs() {
  return npcDialogController ??= createNpcDialogController({
    vendors,
    hasVendor: (serial) => vendorRegistry.has(serial >>> 0),
  });
}

export { cleanupNodeUOFeatureState };
export { pushCommandCatalogue, pushCommandCatalogueToAll };

/** @typedef {(state: import('./net-state.js').NetState, pkt: Uint8Array) => void} Handler */
/** @typedef {Record<number, Handler>} HandlerTable */

/**
 * @returns {HandlerTable}
 */
export function buildHandlers() {
  return {
    0xEF: handleLoginSeed,
    0x80: handleAccountLogin,
    0xCF: handleAccountLogin,
    0xA0: handlePlayServer,
    0x91: handleGameLogin,
    0xA4: handleSystemInfo,
    0x73: handlePing,
    0xBD: handleClientVersion,
    0xE1: handleClientType,
    0xBE: handleAssistVersion,
    0xF8: handleCreateCharacter70160,
    0x00: handleCreateCharacter,
    0x5D: handlePlayCharacter,
    0xB8: handleProfileReq,
    0xB3: handleChatAction,
    0xB5: handleChatOpen,
    0xBF: handleExtendedCommand,
    0x02: handleMovementReq,
    0xAD: handleUnicodeSpeech,
    0x06: handleUseReq,
    0x05: handleAttackReq,
    0x22: handleResynchronize,
    0xD1: handleLogoutReq,
    // 0xF0 Krrios assist API — emit reply with current party member
    // positions so the client's worldmap-entity-manager can show
    // out-of-range pins on the world map. Layout we reply with:
    //   u8 0xF0, u16 len, u8 0xF0 (sub), u32 leaderSerial,
    //   for each member: u32 serial + u16 x + u16 y + u8 mapId
    //   trailing u32 0 terminator.
    0xF0: handleKrriosRequest,
    0x07: handlePickUp,
    0x08: handleDrop,
    0x34: handleStatusReq,
    0x6C: handleTargetResponse,
    0xB1: handleGumpResponse,
    0x13: handleWearItem,
    0x3B: handleBuyRequest,
    0x9F: handleSellReply,
    0x66: handleBookPagesInbound,
    0x56: (state, pkt) => {
      if (state.stage === Stage.InWorld) handlePlayerMapPin(state, pkt);
    },
    0x93: handleBookHeaderInbound,
    0xD4: handleBookHeaderInbound,
    0x72: handleWarmodeReq,
    0xC2: handlePromptReply,
    0x6F: handleTradeCommand,
    0x71: handleBulletinBoardReq,
    0x9B: handleHelpRequest,
    0xD6: handleOPLRequest,
    0xD7: handleHouseCustomization,
    0x09: handleLookReq,
    0x12: handleTextCommand,
    0x75: handleRenameReq,
    0x83: handleDeleteCharacter,
    0x01: handleDisconnectNotify,
    0x3A: handleSkillLockChange,
    0x95: handleHuePickerResponse,
    0x98: handleMobileNameRequest,
    0x9A: handleAsciiPromptResponse,
    0x9D: handleGMSingle,
    0xB6: handleObjectHelpRequest,
    0xC8: (state, pkt) => handleClientViewRange(state, pkt, streamVisibilityDelta),
    0xC9: handleTripTime,
    0xCA: handleTripTime,
    0xEC: (state, pkt) => handleEquipMacro(state, pkt, handleWearItem),
    0xED: handleUnequipMacro,
    // Audit 2026-05-15 — protocol gaps closed.
    // P1 real handlers — log/enqueue with side-effects.
    0xF4: handleCrashReport,        // crash telemetry → server log
    0x8D: handleECCreateCharacter,  // Enhanced Client create char
    0xBB: handleAccountIDPacket,    // alt login flow (some launchers)
    // Silent stubs (legacy / Razor / debug) — accept + drop so the
    // socket reader doesn't desync. Each one is a no-op in modern flow.
    0x03: handleLegacyAsciiSpeech,
    0x04: handleNoOp,               // GodModeRequest
    0x0A: handleNoOp,               // Edit (god-client terrain edit)
    0x14: handleNoOp,               // ChangeZ (god-client)
    0x2C: handleDeathStatusResponse,// DeathStatusResponse — ghost-ack
    0x47: handleNoOp,               // NewTerrain
    0x48: handleNoOp,               // NewAnimData (god)
    0x58: handleNoOp,               // NewRegion (god)
    0x61: handleNoOp,               // DeleteStatic
    0x79: handleNoOp,               // ResourceQuery
    0x7D: handleMenuResponse,
    0x7E: handleNoOp,               // GodviewQuery
    0x96: handleNoOp,               // GameCentralMonitor
    0xA7: handleTipRequest,
    0xD0: handleNoOp,               // ConfigurationFile upload
    0xD9: handleNoOp,               // HardwareInfo, deliberately discarded
    0xDA: handleMahjong,
    0xFA: handleStoreRequest,
    0xFB: handlePublicHouseContent,
  };
}

// ---- Legacy / Razor / debug opcodes ------------------------------------
//
// These are accepted-and-ignored to keep the socket in sync. The modern
// CUO and CUO-fork clients never send most of these; legacy clients
// (Razor, EC, UltraThin, pre-AOS edits) may.
function handleNoOp(_state, _pkt) { /* intentional */ }

function handleStoreRequest(state) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const commands = state.ctx?.commands;
  if (!commands?.commands?.has('store')) {
    state.sendSystemMessage?.('The store is currently unavailable.');
    return;
  }
  commands.dispatch('store gump', {sender:state.mobile, state, world:state.ctx.world});
}

/**
 * 0x2C DeathStatusResponse — 2 bytes (u8 opcode + u8 mode).
 * ServUO `PacketHandlers.OnDeathStatusResponse`: client answers
 * "manifest as ghost" (0x02) / "resurrected" (0x01) prompts. Server
 * uses the ack only as a visual liveness signal so we just clear any
 * pending death-prompt flag on the netstate.
 */
function handleDeathStatusResponse(state, _pkt) {
  state._pendingDeathPrompt = false;
}

/** 0x03 AsciiSpeech (pre-Unicode). Modern path is 0xAD UnicodeSpeech. */
function handleLegacyAsciiSpeech(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  // Layout: u8 0x03, u16 len, u8 type, u16 hue, u16 font, ASCII text (null-term).
  if (pkt.length < 9) return;
  const type = pkt[3] | 0;
  const hue = ((pkt[4] << 8) | pkt[5]) & 0xffff;
  const font = ((pkt[6] << 8) | pkt[7]) & 0xffff;
  let text = '';
  for (let i = 8; i < pkt.length; i++) {
    const c = pkt[i];
    if (!c) break;
    text += String.fromCharCode(c);
    if (text.length > 256) break;
  }
  if (!text.trim()) return;
  processPlayerSpeech(state, { type, hue, font, lang: 'ENU', text });
}

/** 0xF4 CrashReport — client crash telemetry. ServUO logs to file;
 *  we log to console + optional shard-events for ops visibility. */
function handleCrashReport(state, pkt) {
  // Layout: u8 0xF4, u16 len, raw text (UTF-8). Cap at 4 KiB.
  if (pkt.length < 4) return;
  const body = Buffer.from(pkt.subarray(3, Math.min(pkt.length, 4096)))
    .toString('utf8').replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '?');
  const acctId = state.account?.id ?? 'anon';
  console.warn(`[client-crash] account=${acctId}: ${body}`);
  try {
    state.ctx?.systems?.shardEvents?.emit?.('client-crash', body, {
      account: acctId,
    });
  } catch { /* shard-events optional */ }
}

/** 0x8D uses the Enhanced Client's independent creation layout. */
function handleECCreateCharacter(state, pkt) {
  if (state.stage !== Stage.CharList || !state.account) return;
  const choice = parseEnhancedCreateCharacter(pkt);
  if (allowCharacterCreation(state, choice)) return bringIntoWorld(state, choice);
}

/** 0xBB AccountID — some launchers send a "verify account" probe before
 *  0x80 AccountLogin. Layout is account-name(30) + password(30). We
 *  accept and let the regular 0x80 flow do the actual auth. */
function handleAccountIDPacket(state, pkt) {
  if (pkt.length < 61) return;
  // Just stash the name on state so 0x80 path can prefer it.
  let name = '';
  for (let i = 1; i < 31; i++) {
    const c = pkt[i];
    if (!c) break;
    name += String.fromCharCode(c);
  }
  if (name && !state.account?.id) state._pendingAccountName = name;
}

// ---- 0x09 LookReq -------------------------------------------------------
//
// Client single-clicks a mobile/item. ServUO responds with either an OPL
// header (modern clients) or a speech packet showing the target's name.
// We send a 0x1C ASCII speech ("System" label) with the name — it's the
// simplest path that works on every client version.
function handleLookReq(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.ctx?.world) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const serial = r.readU32();
  const target = queryTarget(state, serial);
  if (!target) return;
  // Resolve display name. Priority: explicit `name` > cliloc lookup
  // for `labelNumber` (signs ship labelNumber=cliloc id like 1016093
  // = "Court of Truth"; without the lookup the click reported
  // "item #2998" — a useless static-art id) > fallback placeholder.
  let name = target.name;
  if (!name && target.labelNumber) {
    name = clilocText(target.labelNumber);
  }
  if (!name) name = target.tileId ? `item #${target.tileId}` : `mobile #${serial.toString(16)}`;
  // PHASE DB: paragon mobs render their single-click name in the same
  // gold hue ServUO uses for `paragon` PropertyList headers (0x0035).
  // Visual cue so a paragon's bright orange body isn't the only tell.
  const hue = target.paragon ? 0x0035 : 0x03B2;
  // PHASE DL: append karma title for player mobiles. ServUO ranks
  // karma in 6 brackets; the heroic + dread brackets (≥10000 / ≤-10000)
  // earn "the Glorious Lord" / "the Dread Lord" suffixes that ride on
  // PropertyList headers. We splice them into the single-click line so
  // the title is visible without OPL.
  if (target.client && typeof target.karma === 'number') {
    const karmaTitle = karmaTitleFor(target);
    if (karmaTitle) name = `${name}, ${karmaTitle}`;
  }
  if (target.client && target._annals?.epithet && target._annals.honours?.includes(target._annals.epithet)) {
    name += ', ' + target._annals.epithet;
  }
  if (!target.client && target.title
      && !String(name).toLowerCase().includes(String(target.title).toLowerCase())) {
    name = `${name}, ${target.title}`;
  }
  // PHASE GG: AFK marker in single-click. Pure UX — no gameplay effect.
  if (target.client && target.afk) name = `${name} (AFK)`;
  state.send(unicodeMessage({
    serial: serial >>> 0,
    graphic: 0xFFFF,
    type: 0, // regular
    hue,
    font: 3,
    name: 'You see',
    text: String(name),
  }));
}

// Lazy-loaded cliloc table. The client ships the same JSON at
// `apps/client/public/assets/cliloc.json` (~123k entries from
// extracted UO `Cliloc.enu`). We resolve once on first use so signs,
// place markers, and any other item that ships `labelNumber` instead
// of an explicit `name` get a human-readable single-click label.
/** @type {Record<string,string> | null} */
let _clilocTable = null;
let _clilocChecked = false;
function clilocText(num) {
  if (!_clilocChecked) {
    _clilocChecked = true;
    try {
      const here = nodePath.dirname(nodeUrl.fileURLToPath(import.meta.url));
      const candidates = [
        nodePath.resolve(here, '..', '..', '..', 'client', 'public', 'assets', 'cliloc.json'),
        nodePath.resolve(here, '..', '..', '..', '..', 'apps', 'client', 'public', 'assets', 'cliloc.json'),
      ];
      for (const p of candidates) {
        if (nodeFs.existsSync(p)) {
          const j = JSON.parse(nodeFs.readFileSync(p, 'utf8'));
          _clilocTable = j?.entries ?? j ?? null;
          break;
        }
      }
    } catch (e) {
      console.warn('[cliloc] load failed:', e.message);
    }
  }
  if (!_clilocTable) return null;
  return _clilocTable[String(num | 0)] ?? null;
}

// PHASE DL: karma → suffix. Mirrors ServUO `Notoriety` / `Titles` brackets.
function karmaTitleFor(mob) {
  const k = mob.karma | 0;
  if (k >=  10000) return 'the Glorious Lord';
  if (k >=   5000) return 'the Honorable';
  if (k >=   1250) return 'the Trustworthy';
  if (k <= -10000) return 'the Dread Lord';
  if (k <=  -5000) return 'the Wicked';
  if (k <=  -1250) return 'the Disgraced';
  return null;
}

// ---- 0x12 TextCommand ---------------------------------------------------
//
// Variable-length packet: op(1) len(2) type(1) command(ascii\0). Used for
// skill invocation, /emote, /bow, etc. Type 0x24 = skill-use-by-number;
// command body is the skill id as an ASCII decimal string. ServUO:
// PacketHandlers.TextCommand. We only wire the skill-use path for now.
/**
 * Run the cast pipeline for a spell triggered by a UI macro / hotkey.
 * Shared by 0x12 type 0x56 (legacy text-command cast) and 0xBF 0x1C
 * (modern action-bar cast). Implements the cast-then-target flow:
 *   1. play casting animation + sound at the caster
 *   2. wait def.delayMs (the cast bar)
 *   3. solicit the target cursor (for spells with `requiresTarget`)
 *   4. invoke `castSpell({...})` with the proper context object
 *
 * Centralised so the dispatch path can't drift between the two callers
 * — the previous 0x1C handler had bit-rotted into a no-op call with
 * positional args, which silently failed AND left the client's cast
 * lock armed (every subsequent cast looked ignored).
 */
export function dispatchCastFromMacro(state, spellId, options = null) {
  const def = getSpell(spellId);
  if (!def) {
    state.sendSystemMessage?.(`Unknown spell (${spellId}).`);
    return;
  }
  const caster = state.mobile;
  if (!caster || caster.ghost || caster.dead || (caster.hp ?? 0) <= 0) {
    state.sendSystemMessage?.('You cannot cast while dead.');
    return;
  }
  const world = state.ctx?.world;
  // ServUO FCR cap — reject re-cast attempts during the post-cast
  // recovery window. The stamp is set further down after the spell
  // fires; a non-staff caster can't cast again until `_castReadyAt`.
  const isStaffCast = state.account?.accessLevel === 'GM'
                   || state.account?.accessLevel === 'Admin'
                   || state.account?.accessLevel === 'Administrator';
  if (def.customDraftId && !isStaffCast) {
    const result = state.ctx?.spellComposer?.castFromBook(state, spellId);
    if (!result?.ok) state.sendSystemMessage?.(result?.error ?? 'You need an Arcane Schema Codex.');
    return;
  }
  if (caster._castTimer || (!isStaffCast && (caster._castReadyAt ?? 0) > Date.now())) {
    state.sendSystemMessage?.('You must wait a moment before casting again.');
    return;
  }
  const deps = {
    awardSkill,
    damage: (w, v, n, opts) => {
      if (!state.ctx?.handlers) return;
      const attacker = (opts && typeof opts === 'object' && opts.attacker) || state.mobile;
      if (opts && typeof opts === 'object' && !Array.isArray(opts)) {
        combat?.damage?.(w, v, n, { ...opts, attacker });
      } else {
        combat?.damage?.(w, v, n, attacker, opts);
      }
    },
    statusEffects: state.ctx?.statusEffects,
    animate: (w, m, action, opts) => combat.animate(w, m, action, opts),
    playSoundNear: (w, m, sound) => combat.playSoundNear(w, m, sound),
    broadcastSpellWords: (w, caster, words) => {
      if (!words) return;
      const pkt = unicodeMessage({
        serial: caster.serial >>> 0,
        graphic: caster.body & 0xFFFF,
        type: 10, hue: 0x0035,
        font: 3, language: 'ENU',
        name: caster.name ?? '', text: words,
      });
      if (caster.client) caster.client.send(pkt);
      for (const m of w.onlineMobiles?.() ?? w.mobiles.values()) {
        if (!m.client || m === caster) continue;
        if (m.map !== caster.map) continue;
        if (Math.abs(m.x - caster.x) > 18 || Math.abs(m.y - caster.y) > 18) continue;
        m.client.send(pkt);
      }
    },
  };
  // FC (FasterCasting) scales the cast-time delay: each point cuts
  // 250 ms off `def.delayMs`. Audit #30 P1 #1 — per-school cap matches
  // ServUO `Spell.cs::GetCastDelay`:
  //   Magery / Necromancy / Mysticism: cap 2 (always)
  //   Chivalry / Bushido / Ninjitsu:   cap 4, drops to 2 when Magery ≥ 70
  //   (Protection spell active subtracts 2 from the effective cap)
  // The old `recentlyPvP ? 2 : 4` was a uniform-school heuristic that let
  // mages stack FC4 in PvE, halving cast times beyond intent.
  const attributes = state.ctx?.attributes;
  const attrs = attributes?.effectiveAttributes?.(caster) ?? attributes?.effective?.(caster);
  let fcRaw = attrs?.fasterCasting | 0;
  // Essence of Wind subtracts FC for `_essenceWindFCMalus` points
  // (typically focusLevel + 1). Acts as a soft cast-time slow.
  if ((state.mobile?._essenceWindUntil ?? 0) > Date.now()) {
    fcRaw -= (state.mobile._essenceWindFCMalus | 0);
  }
  let fcCap;
  switch (def.school) {
    case 'magery': case 'necromancy': case 'mysticism':
      fcCap = 2; break;
    case 'chivalry': case 'bushido': case 'ninjitsu':
      // Skill id 26 = Magery (from `apps/scripts/src/data/config/skills.json`).
      fcCap = effectiveSkill(state.mobile, 26) >= 70 ? 2 : 4; break;
    default: fcCap = 2; break;        // spellweaving / unknown
  }
  // Protection narrows the cap by 2 (and floors at 0). Same penalty
  // ServUO `Spell.GetCastDelay` applies before clamping.
  if (state.mobile && hasEffect(state.mobile, 'protection')) fcCap = Math.max(0, fcCap - 2);
  const fc = Math.max(0, Math.min(fcCap, fcRaw));
  const fcrRaw = attrs?.fasterCastRecovery | 0;
  const fcr = Math.max(0, Math.min(6, fcrRaw));
  const scaledDelay = specializations.castTimeMs(caster, Math.max(0, (def.delayMs | 0) - fc * 250));
  // 1 s base recovery, reduced 150 ms per FCR point (min 250 ms). Stamp
  // BEFORE setTimeout so a fast click while the cursor is up still hits
  // the FCR gate at the top of this function.
  // Custom graph spells may carry a longer server-approved cooldown.
  const recoveryMs = Math.max(250, 1000 - fcr * 150, def.cooldownMs | 0);
  caster._castReadyAt = Date.now() + scaledDelay + recoveryMs;
  const castId = caster._castId = ((caster._castId ?? 0) + 1) >>> 0;
  if (state.supportsNodeUO?.(NodeUOFeature.CooldownBars)) {
    const payload = {
        id: `spell:${spellId}`,
        label: def.name ?? `Spell ${spellId}`,
        category: 'spell',
        durationMs: scaledDelay + recoveryMs,
        serverEndsAt: Date.now() + scaledDelay + recoveryMs,
      };
    sendNodeUOEvent(state, {
      feature: NodeUOFeature.CooldownBars, eventKind: NodeUOCooldownMessage.Start,
      requestId: spellId >>> 0, payload,
    });
  }

  if (def.requiresTarget) {
    // Canonical cast flow: the caster chants and performs the gesture first,
    // the target cursor appears when that cast preparation completes, and the
    // selected target receives the effect immediately. Previously the mantra
    // was emitted only after target selection and castSpell scheduled a
    // second delay, making every targeted spell feel backwards and laggy.
    if (def.mantra) {
      try { deps.broadcastSpellWords(world, state.mobile, def.mantra); }
      catch { /* presentation must not block targeting */ }
    }
    try { combat.animate(world, state.mobile,
      def.areaCast ? 0x11 : 0x10, { frameCount: 7, repeatCount: 1 }); }
    catch { /* non-fatal */ }
    if (def.soundId) {
      try { combat.playSoundNear(world, state.mobile, def.soundId); }
      catch { /* non-fatal */ }
    }
    const sameCast = () => !state._closed && caster._castId === castId && state.mobile === caster
      && world?.mobiles?.get(caster.serial) === caster && caster.hp > 0 && !caster.ghost && !caster.dead;
    const fireTarget = () => {
      caster._castTimer = null;
      caster._castDef = null;
      if (!sameCast()) return;
      const cursorKind = def.targetKind === 'location' ? 1 : 0;
      targeting.request(state, (picked) => {
        if (!sameCast()) return;
        if (!picked) {
          state.sendSystemMessage?.('Targeting cancelled.');
          return;
        }
        let target = null;
        if (picked.serial) {
          target = world?.mobiles?.get?.(picked.serial >>> 0)
            ?? world?.items?.get?.(picked.serial >>> 0)
            ?? null;
        }
        if (!target && !picked.serial && cursorKind === 1 && Number.isFinite(picked.x) && Number.isFinite(picked.y)) {
          target = {
            x: picked.x | 0, y: picked.y | 0, z: picked.z | 0,
            map: state.mobile.map ?? 1,
            graphic: picked.graphic | 0,
          };
        }
        const tDeps = {
          ...deps,
          animate: undefined,
          playSoundNear: undefined,
          broadcastSpellWords: undefined,
        };
        const r = castSpellDispatch({
          caster: state.mobile, target, world, spellId, deps: tDeps,
          accessLevel: state.account?.accessLevel,
          // Preparation already elapsed before the target request.
          instant: true,
        });
        if (!r.ok && r.reason && state.sendSystemMessage) {
          state.sendSystemMessage(`Cast failed: ${r.reason}.`);
        }
      }, { kind: cursorKind, targetSerial: options?.targetSerial });
    };
    if (scaledDelay > 0) {
      // Preparation has not charged mana yet. A hit can still interrupt
      // it through the same timer as a self-targeted cast.
      caster._castManaRefund = 0;
      caster._castDef = def;
      caster._castTimer = setTimeout(fireTarget, scaledDelay);
    } else fireTarget();
    return;
  }
  const r = castSpellDispatch({
    caster, target: null, world, spellId, deps, options, castDelayMs: scaledDelay,
    accessLevel: state.account?.accessLevel,
  });
  if (!r.ok && r.reason && state.sendSystemMessage) {
    state.sendSystemMessage(`Cast failed: ${r.reason}.`);
  }
}

function handleTextCommand(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const r = new PacketReader(pkt);
  r.readU8(); r.readU16();   // op + len
  const type = r.readU8();
  const body = pkt.subarray(4);
  // Read remaining ASCII null-terminated. Cap at 256 chars to be safe.
  let cmd = '';
  while (r.remaining > 0) {
    const c = r.readU8();
    if (!c) break;
    cmd += String.fromCharCode(c);
    if (cmd.length > 256) break;
  }
  switch (type) {
    case 0x24: {
      // ServUO Skills.UseSkill takes a zero-based index. Convert once
      // before dispatch, cooldown tracking and negotiated skill insights.
      const index = /^\d+(?=\s|$)/.exec(cmd);
      const skillId = index ? Number(index[0]) + 1 : NaN;
      if (skillId > 58) break;
      // Skill id (canon 1-indexed) → command line. `dispatch` re-parses
      // the line and surfaces argv via `ctx.args`, so we can route a
      // skill straight to its craft-menu variant. Crafting skills all
      // funnel through `[craft gump <skillname>` which emits the
      // `@@OPEN_CRAFT_GUMP@@…` marker the client picks up to open the
      // CUO-style craft browser. Previously 1/8/9/12/35 (Alchemy /
      // Blacksmithy / Bowcraft / Carpentry / Tailoring) had no entry
      // and the player saw "Skill N is passive" instead of a craft
      // menu when invoking the diamond — user report 2026-05-17.
      const cmdName = SKILL_TO_COMMAND[skillId];
      if (cmdName) {
        const started = beginSkillUse(state, skillId, cmdName);
        if (!started.ok) {
          const message = started.reason === 'cooldown'
            ? 'You must wait to use another skill.'
            : `You cannot use that skill while ${started.reason}.`;
          state.sendSystemMessage?.(message);
          break;
        }
        const handled = state.ctx.commands.dispatch(cmdName, {
          sender: state.mobile, state, world: state.ctx.world,
        });
        if (!handled) {
          state.sendSystemMessage?.(`Skill ${skillId} — handler missing.`);
        }
        // Targeting.request changes the status synchronously. Non-targeted
        // skills finish with the command dispatch itself.
        if (state._activeSkillUse === started.use && started.use.status === 'dispatching') {
          completeSkillUse(state, handled ? 'completed' : 'cancelled');
        }
        if (state.supportsNodeUO?.(NodeUOFeature.SkillInsights)) {
          const base = Number(state.mobile.skills?.[skillId] ?? 0);
          const cap = Number(state.mobile.skillCaps?.[skillId] ?? 100);
          const payload = {
              skillId, base, cap,
              lock: state.mobile.skillLocks?.[skillId] ?? 'up',
              lifecycle: skillUseSnapshot(skillId)[0] ?? null,
            };
          sendNodeUOEvent(state, {
            feature: NodeUOFeature.SkillInsights, requestId: started.use.id, payload,
          });
        }
      } else if (Number.isFinite(skillId)) {
        state.sendSystemMessage?.(
          `Skill ${skillId} is passive — it trains during combat or use.`,
        );
      } else if (cmd.startsWith('racialAbility ')) {
        // Audit rev.9 P2 #2 — RacialAbilitiesBookGump sends `0x24
        // racialAbility <id>` for any passive that the gump exposes.
        // For passive flags we just stamp a marker on the mob (the
        // various consumers — combat-formulas, regen, crafting — check
        // for `mob.racialAbility.has(id)`). Active abilities like
        // Berserk arm a 30 s window. Flying has its own 0xBF 0x32 path
        // and never reaches this branch.
        const id = cmd.slice('racialAbility '.length).trim();
        const mob = state.mobile;
        if (mob && id) {
          if (!mob.racialAbility) mob.racialAbility = new Set();
          if (id === 'berserk') {
            mob._berserkUntil = Date.now() + 30_000;
            state.sendSystemMessage?.('Your gargish fury rises — +damage at low HP for 30s.');
          } else if (id === 'master-artisan' || id === 'workhorse' ||
                     id === 'strong-back' || id === 'tough' ||
                     id === 'jack-of-all-trades' || id === 'mystic-insight' ||
                     id === 'deadly-aim' || id === 'night-sight' ||
                     id === 'infused-wisdom' || id === 'difficult-track' ||
                     id === 'wisdom-elves' || id === 'knowledge-nature') {
            mob.racialAbility.add(id);
            state.sendSystemMessage?.(`Racial trait '${id}' is now passively active.`);
          } else {
            state.sendSystemMessage?.(`Unknown racial ability: ${id}.`);
          }
        }
      }
      break;
    }
    case 0x43:
      // OpenSpellBook — CUO sends 0x12 subtype 0x43 plus one raw byte:
      // SpellBookType (Magery=0, Necro=1, Chiv=2, Bushido=3, ...).
      // Route to the same 0xBF 0x1B content push as double-clicking the
      // physical spellbook item.
      openOwnedSpellbookByType(state, body[0] ?? 0);
      break;
    case 0x58: { // Open door via the usual 0x06 script, key and house checks.
      const serial = facingDoor(state, DIRECTION_DELTAS[state.mobile.direction & 7]);
      if (serial != null) handleUseSerial(state, serial);
      break;
    }
    case 0x27: // ClassicUO Send_CastSpellFromBook: "<id> <book serial>"
    case 0x56: {
      // Both legacy forms start with the one-based spell number.
      const spellId = parseInt(cmd, 10);
      if (!Number.isFinite(spellId)) break;
      dispatchCastFromMacro(state, spellId);
      break;
    }
    default:
      // Unknown — log and ignore.
      break;
  }
}

// ---- 0x75 RenameRequest -------------------------------------------------
//
// Rename a pet / owned mobile. Packet: op(1) serial(4) newName(30 ASCII).
// ServUO validates ownership + name policy (no profanity, length). We do
// a minimal ownership check (target must be state.mobile or a followed
// pet) and update the name in place.
function handleRenameReq(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const serial = r.readU32();
  let newName = r.readAsciiFixed(30).replace(/\0+$/, '').trim();
  if (!newName) return;
  // Server parity #12 #4 — sanitize: ASCII-printable only, length 1..30.
  newName = newName.replace(/[^\x20-\x7E]/g, '').slice(0, 30);
  if (!newName) return;
  const target = state.ctx?.world?.mobiles?.get(serial);
  if (!target) return;
  // Allow the player themselves OR the master of a tamed pet. Was
  // self-only — players couldn't rename their own pets.
  const isSelf = target === state.mobile;
  const isMyPet = target.controlMaster === state.mobile.serial;
  if (!isSelf && !isMyPet) return;
  target.name = newName;
  if (state.sendSystemMessage) state.sendSystemMessage(`Renamed to ${newName}.`);
}

// ---- 0x01 Disconnect Notify ----------------------------------------------
//
// Classic client sends this before closing the socket. No response needed;
// the connection will be torn down by the transport layer. Handler exists
// so the packet dispatcher doesn't treat it as unknown/error.
function handleDisconnectNotify(state /*, pkt */) {
  // Intentional no-op — net-state.js onClose() will run the cleanup.
  void state;
}

function handleAccountLogin(state, pkt) {
  if (state.stage !== Stage.AccountLogin && state.stage !== Stage.LoginSeed) {
    return;
  }
  // ServUO registers 0xCF as the variable-size sibling of 0x80. The
  // credentials follow the three-byte header, with optional trailing data.
  const header = pkt[0] === 0xCF ? 3 : 1;
  if (pkt.length < header + 60 || (header === 3 && ((pkt[1] << 8) | pkt[2]) !== pkt.length)) {
    state.send(loginReject(LoginRejectReason.BadCommunication));
    state.close();
    return;
  }
  const r = new PacketReader(pkt);
  r.skip(header);
  const user = r.readAsciiFixed(30);
  const password = r.readAsciiFixed(30);

  if (!user) {
    state.send(loginReject(LoginRejectReason.Invalid));
    state.close();
    return;
  }

  // Rate-limit per-account login attempts (port of ServUO
  // AccountAttackLimiter.cs). After FREE_ATTEMPTS failures within a
  // sliding 60s window, each additional attempt waits N×1s before the
  // reject is sent — defeats credential-stuffing without locking the
  // account permanently. Composite key (account + remote address) so a
  // single shared NAT'd box doesn't lock everyone out.
  const limiterKey = `${user.toLowerCase()}|${state.remoteAddress ?? '?'}`;
  const throttle = attackLimiter.shouldThrottle(limiterKey);
  if (throttle) {
    scheduleStateOnce(state, 'auth-throttle', throttle.delayMs, () => {
      try {
        state.send(loginReject(LoginRejectReason.Invalid));
        state.close();
      } catch { /* socket already gone */ }
    });
    return;
  }

  // Authenticate against AccountDB. The configuration validator permits
  // auto-creation only when every game listener is bound to loopback.
  const accounts = state.ctx.accounts;
  if (!accounts) {
    state.send(loginReject(LoginRejectReason.Invalid));
    state.close();
    return;
  }
  const opts = { autoCreate: state.ctx.config.devAutoAccept, isActive: () => !state._closed };
  const result = state.ctx.laboratory?.access?.authenticate(user, password)
    ?? (accounts.authenticateAsync ?? accounts.authenticate).call(accounts, user, password, opts);
  const finish = (res) => finishAccountLogin(state, res, user, limiterKey);
  return result?.then ? result.then(finish, () => finish({ ok: false, reason: 'busy' })) : finish(result);
}

function finishAccountLogin(state, res, user, limiterKey) {
  if (state._closed) return;
  if (!res.ok) {
    if (res.reason !== 'busy') attackLimiter.recordFailure(limiterKey);
    const reason = res.reason === 'bad password' ? LoginRejectReason.BadPassword
      : res.reason === 'banned' ? LoginRejectReason.Blocked
      : LoginRejectReason.Invalid;
    state.send(loginReject(reason));
    state.close();
    return;
  }
  state.account = res.account;
  if (res.labGrant) state.labGrant = res.labGrant;
  attackLimiter.recordSuccess(limiterKey);
  state.accountName = user;

  // Send server list (single-shard: this one).
  state.send(serverList([
    {
      name: state.ctx.config.shardName,
      fullPercent: 0,
      timeZone: 0,
      address: state.ctx.config.advertisedAddress,
    },
  ]));
  state.stage = Stage.AwaitServerPick;
}

function handlePlayServer(state, pkt) {
  if (state.stage !== Stage.AwaitServerPick) return;
  // ServerList advertises just index 0. Never issue a relay for a stale
  // or unknown shard index.
  if (pkt[1] !== 0 || pkt[2] !== 0) {
    state.send(loginReject(LoginRejectReason.BadCommunication));
    state.close();
    return;
  }
  const authKey = state.ctx.authKeys.issue(state.accountName, {
    labGrant: state.labGrant,
    clientVersion: state.clientVersion, clientVersionString: state.clientVersionString,
  });
  state.send(playServerAck(
    state.ctx.config.advertisedAddress,
    state.transportKind === 'tcp' ? (state.ctx.config.tcpPort ?? state.ctx.config.port) : state.ctx.config.port,
    authKey,
  ));
  // The classic client closes and reconnects. Our WS client keeps the same
  // socket and immediately sends 0x91 — both paths are valid.
  state.stage = Stage.GameLogin;
}

function handleGameLogin(state, pkt) {
  // 0x91 is also how a *fresh* connection identifies itself after the relay,
  // so we accept it in either LoginSeed (reconnect) or GameLogin (same-socket) stage.
  if (state.stage !== Stage.GameLogin && state.stage !== Stage.LoginSeed) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const authKey = r.readU32();
  const user = r.readAsciiFixed(30);
  r.readAsciiFixed(30); // The 0x80 step already verified the password.

  if (!bindGameRelay(state, authKey, user)) {
    state.send(loginReject(LoginRejectReason.BadCommunication));
    state.close();
    return;
  }
  if (!state.account || state.account.banned) {
    state.send(loginReject(LoginRejectReason.Blocked));
    state.close();
    return;
  }

  // CRITICAL: flip the stage to CharList BEFORE the two sends below.
  // The Huffman gate in `net-state.send` keys off `state.stage` — login
  // phase (LoginSeed / AccountLogin / AwaitServerPick / GameLogin) goes
  // out RAW, post-GameLogin (CharList / InWorld) goes out COMPRESSED.
  // ClassicUO desktop expects the 0xB9 features + 0xA9 char-list to be
  // Huffman-compressed (canonical post-relay behaviour); without this
  // ordering they shipped raw, CUO tried to Huffman-decode them, got
  // garbage and hung on "Logging into Shard…" (Marcin's symptom).
  state.stage = Stage.CharList;
  // Version is unavailable for pre-0xEF native clients until their 0xBD
  // response. Use the classic login layouts for those peers.
  const legacyUnknown = !state.clientVersion && state.transportKind === 'tcp';
  const extendedFeatures = !legacyUnknown && (!state.clientVersion
    || clientVersionAtLeast(state.clientVersion, 6, 0, 14, 2));
  const modernCities = !legacyUnknown && (!state.clientVersion
    || clientVersionAtLeast(state.clientVersion, 7, 0, 13, 0));
  const roster = characterPresentation(state);
  state.send(supportedFeatures(roster.features, { extended: extendedFeatures }));
  // Standard wire padding/flags never truncate existing occupied slots when
  // the operator reduces the number of characters that can be created.
  state.send(characterList(
    roster.characters,
    STARTER_CITIES.map((city) => ({ city: city.name, area: 'Town Center',
      x: city.x, y: city.y, z: city.z, mapIndex: city.map })),
    roster.flags, roster.lastSlot,
    { modern: modernCities, slots: roster.slots },
  ));
  offerNodeUOSession(state, Date.now(), { phase: 'character-selection' });
}

function handleSystemInfo() { /* no-op */ }
function handleTripTime(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  state.send(tripTimeResponse(pkt[0], pkt[1], performance.now()));
}
function handlePing(state, pkt) {
  // 0x73 ping is echoed back with the canonical 2-byte form. Bug-hunt
  // #8 #8: was echoing the FULL incoming buffer, so a malicious client
  // could amplify by sending fat ping frames. Plus a soft rate limit
  // (≤8 pings/s) so the echo path can't be used as a CPU lever either.
  const now = Date.now();
  const windowStart = Number(state._pingWindowStart) || 0;
  if ((state._pingCount | 0) >= 8 && (now - windowStart) < 1000) {
    return;     // silently drop excess pings
  }
  if (now - windowStart >= 1000) {
    state._pingWindowStart = now;
    state._pingCount = 0;
  }
  state._pingCount = (state._pingCount | 0) + 1;
  // Canonical 2-byte response: opcode (0x73) + seq byte from pkt[1].
  const seq = pkt && pkt.length > 1 ? pkt[1] : 0;
  state.send(Buffer.from([0x73, seq]));
}
function handleClientType() { /* no-op */ }
function handleAssistVersion() { /* no-op */ }
// 0xB8 — character profile read or write. ServUO `Mobile.OnProfileRequest`.
// Profiles persist on `mob.profileBody` (a unicode string). Reading a
// stranger's profile returns whatever they typed; writing is only allowed
// for your own character. Length is capped at 1024 chars to dodge spam.

const SKILL_LOCK_FROM_WIRE = ['up', 'down', 'locked'];
const SKILL_LOCK_TO_WIRE = Object.freeze({ up: 0, down: 1, locked: 2 });

function skillValueRaw(mob, skillId) {
  return effectiveSkill(mob, skillId);
}

function skillCapRaw(mob, skillId) {
  const v = mob?.skillCaps?.[skillId] ?? mob?.skillCaps?.[String(skillId)] ?? 100;
  return Number.isFinite(Number(v)) ? Number(v) : 100;
}

function skillLockToWire(lock) {
  if (typeof lock === 'number' && lock >= 0 && lock <= 2) return lock | 0;
  return SKILL_LOCK_TO_WIRE[lock] ?? 0;
}

function skillLockFor(mob, skillId) {
  // An absent lock defaults to Up, independently of adjacent skills.
  return skillLockToWire(mob?.skillLocks?.[skillId]);
}

// 0x3A — skill lock change. ServUO `Mobile.OnSkillLock`. The client
// sends this when the player clicks the up/down/lock arrow on the
// skills gump. Layout: u8 op, u16 len(=6), u16 skillId, u8 newLock.
//
// BUGFIX #13 (PHASE AW): without this handler the lock click hit the
// server's "no handler for 0x3A" log and the gump's optimistic update
// stuck only client-side. After a relog the lock state revealed it
// was never persisted. Now we update `mob.skillLocks[id]` server-side
// and echo back a single-skill 0x3A so the client confirms.
function handleSkillLockChange(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile || pkt.length < 6) return;
  const dv = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
  const clientSkillId = dv.getUint16(3);
  const newLock = dv.getUint8(5) & 0xff;
  if (clientSkillId >= 58 || newLock > 2) return;
  const mob = state.mobile;
  const skillId = clientSkillId + 1;
  mob.skillLocks ??= {};
  mob.skillLocks[skillId] = SKILL_LOCK_FROM_WIRE[newLock] ?? 'up';
  // Echo back a 0x3A "single skill update" (type 0xDF, with cap) so the client
  // resyncs from authoritative state. The builder translates our
  // canonical id back to the zero-based index of a single update.
  const value = skillValueRaw(mob, skillId);
  state.send(sendSkills({
    type: 0xDF,
    skills: [{
      id: skillId,
      value,
      base: value,
      lock: newLock,
      cap: skillCapRaw(mob, skillId),
    }],
  }));
}

function handleProfileReq(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  let req;
  try {
    req = readProfileRequest(pkt);
  } catch (e) {
    console.warn(`[net#${state.id}] bad 0xB8: ${e.message}`);
    return;
  }
  const world = state.ctx?.world;
  const target = world?.mobiles?.get?.(req.target >>> 0);
  if (req.kind === 'unknown' || !canQueryMobile(state, target)) return;
  if (req.kind === 'update') {
    if (target !== state.mobile) return;
    target.profileBody = req.body;
  }
  state.send(profileResponse({
    serial: target.serial,
    header: `Profile of ${target.name ?? 'a stranger'}`,
    title: '',
    body: target.profileBody ?? '',
  }));
}
function handleResynchronize(state) {
  if (state?.stage !== Stage.InWorld || !state.mobile) return;
  // Bug-hunt #10 #4 — 0x22 spam amplifies into MB/s of nearby-mobile
  // egress + heavy server CPU (buildEquipByOwner + streaming). A full
  // surroundings refresh stays capped at 1/sec per client, but NEVER
  // silently drop the request: the browser walker latches after a 0x21
  // rejection until an authoritative self update arrives. Several queued
  // movement rejects can therefore produce several 0x22 requests inside
  // this window; dropping the last one used to leave movement disabled
  // forever. A cheap 0x20 self snap is enough to release that latch while
  // keeping the expensive item/mobile stream rate-limited.
  const now = Date.now();
  if (now - (state._lastResyncAt ?? 0) < 1000) {
    sendAuthoritativeSelf(state);
    return;
  }
  state._lastResyncAt = now;
  // Client 0x22 ClientResyncRequest. Fired by ClassicUO after a long stall
  // (e.g. alt-tab back, network hiccup) to say "my world state may be
  // stale, please push everything around me again". We re-stream the same
  // data the initial join did — self mobileUpdate + surroundings — minus
  // the one-time login packets (feature flags, map change, login-complete).
  refreshSurroundings(state);
}

/** Send the canonical self-position packet used to release a client's
 * movement-resync latch. Deliberately excludes nearby entities/equipment so
 * repeated 0x22 requests remain O(1). */
function sendAuthoritativeSelf(state) {
  const mob = state?.mobile;
  if (!mob || state?.stage !== Stage.InWorld) return false;
  state.send(mobileUpdate({
    serial: mob.serial,
    body: mob.body, hue: mob.hue, flags: mob.flags,
    x: mob.x, y: mob.y, z: mob.z, direction: mob.direction,
  }));
  return true;
}

/**
 * Re-push the player's own snap + every in-range mob/item back to their
 * client. Used by 0x22 ClientResyncRequest AND by server-initiated
 * teleports (admin panel `/api/me/teleport`, `[go`, ...) so the player
 * actually sees the new area instead of an empty viewport until the next
 * movement packet trickles in.
 */
export function adaptiveVisibilityRange(state, { priority = 1 } = {}) {
  const requested = clientUpdateRange(state);
  // Teleports, login and explicit resync must always receive the canonical
  // UO window. Background movement may temporarily contract by at most six
  // tiles while the measured visibility budget is under pressure.
  if ((priority | 0) <= 0) return requested;
  const budget = runtimeGovernor.budgets.visibility;
  const ratio = Math.max(0, Math.min(1, Number(budget.current) / Math.max(1, Number(budget.base))));
  const minimum = requested - 6;
  return Math.round(minimum + 6 * ratio);
}

export function refreshSurroundings(state, { priority = 0 } = {}) {
  if (state?.stage !== Stage.InWorld) return;
  const mob = state.mobile;
  if (!mob) return;
  checkTradeRange(state);

  sendAuthoritativeSelf(state);
  const visibleEquipment = equipmentWindow(state.ctx.world);

  state.send(mobileIncoming({
    serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
    direction: mob.direction, hue: mob.hue, flags: mob.flags, notoriety: mob.notoriety,
    equipment: visibleEquipment(mob),
  }));
  state.send(healthUpdate({ serial: mob.serial, current: mob.hp ?? 50, max: mob.hpMax ?? 50 }));
  // Same mana+stam priming as the initial-login path — without these,
  // a `[resync` (or facet swap that re-runs this branch) leaves the
  // HealthBar / StatusGump M and S wells empty until the user clicks
  // the title to fire a manual status request.
  state.send(manaUpdate({ serial: mob.serial, current: mob.mana ?? 50, max: mob.manaMax ?? 50 }));
  state.send(staminaUpdate({ serial: mob.serial, current: mob.stam ?? 50, max: mob.stamMax ?? 50 }));

  // Build the authoritative next window before sending anything. A plain
  // cache reset used to forget the old serials without emitting 0x1D, so a
  // teleport, DeleteWorld or RecreateWorld left old doors/statics/NPCs alive
  // in the client until relog. The generation also cancels an older async
  // item batch when a second refresh or a movement delta overtakes it.
  const generation = ((state._visibilityGeneration ?? 0) + 1) >>> 0;
  state._visibilityGeneration = generation;
  const previousItems = state._visibleItems ?? new Set();
  const previousMobiles = state._visibleMobiles ?? new Set();
  const nextItems = new Set();
  const nextMobiles = new Set();
  const visibilityRange = adaptiveVisibilityRange(state, { priority });
  const nearbyMobSnapshot = Array.from(nearbyMobiles(state.ctx.world, mob, mob, clientUpdateRange(state)))
    .filter(other => canQueryMobile(state, other));
  const items = Array.from(sceneryItems(state, visibilityRange))
    .filter(item => !hidesPublicInterior(state, item));
  for (const other of nearbyMobSnapshot) nextMobiles.add(other.serial >>> 0);
  for (const item of items) nextItems.add(item.serial >>> 0);
  for (const serial of previousItems) {
    if (!nextItems.has(serial)) typeof state.sendRemove === 'function' ? state.sendRemove(serial) : state.send(removeEntity(serial));
  }
  for (const serial of previousMobiles) {
    if (!nextMobiles.has(serial)) typeof state.sendRemove === 'function' ? state.sendRemove(serial) : state.send(removeEntity(serial));
  }
  // Only retain known in-range items; cancelled batches remain discoverable.
  state._visibleItems = new Set(
    Array.from(previousItems).filter((serial) => nextItems.has(serial)),
  );
  state._visibleMobiles = nextMobiles;
  // Resync includes NPCs, which may have no movement packet to restore them.
  for (const other of nearbyMobSnapshot) {
    const incoming = mobileIncoming({
      serial: other.serial, body: other.body, x: other.x, y: other.y, z: other.z,
      direction: other.direction, hue: other.hue, flags: other.flags, notoriety: other.notoriety,
      equipment: visibleEquipment(other),
    });
    const health = healthUpdate({ serial: other.serial, current: other.hp ?? 50, max: other.hpMax ?? 50 });
    sendPacketBatch(state, [incoming, health]);
  }
  // Yield busy-area item streams between bounded batches so network I/O and
  // client rendering keep progressing during teleport/resync bursts.
  if (items.length === 0) return;
  const BATCH_SIZE = 30;
  let cursor = 0;
  const flushBatch = () => {
    // The state may have closed (logout, disconnect) between batches.
    if (state._closed || state.stage !== Stage.InWorld
        || state._visibilityGeneration !== generation) return;
    const end = Math.min(cursor + BATCH_SIZE, items.length);
    const packets = [];
    for (; cursor < end; cursor++) {
      try {
        appendItemPacket(state, items[cursor], packets);
        state._visibleItems?.add(items[cursor].serial >>> 0);
      }
      catch { /* per-item failure shouldn't kill the batch */ }
    }
    if (packets.length) sendPacketBatch(state, packets);
    if (cursor < items.length) setImmediate(flushBatch);
  };
  flushBatch();
}
function handleLogoutReq(state) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  state.send(Uint8Array.of(0xD1, 0x01));
  state.close('logout');
}

function handlePublicHouseContent(state, packet) {
  const show = packet[1] !== 0;
  const changed = (state.showPublicHouseContent !== false) !== show;
  state.showPublicHouseContent = show;
  if (changed && state.stage === Stage.InWorld && state.mobile) {
    const mob = state.mobile;
    streamVisibilityDelta(state, mob, mob.x, mob.y, 0);
  }
}

// Compare the current viewer's serial sets to the next range snapshot.
// The same delta applies after movement and after an interior preference change.
function streamVisibilityDelta(state, mob, prevX, prevY, priority = 2) {
  if (state._mahjongTable && !state.canUseMahjong(state._mahjongTable)) state.leaveMahjong();
  const world = state.ctx?.world;
  if (!world) return;
  // Stop any still-draining refresh batch. This step computes a newer
  // authoritative window and must not be followed by late packets from the
  // player's previous tile/facet.
  state._visibilityGeneration = ((state._visibilityGeneration ?? 0) + 1) >>> 0;
  // Run on every accepted step (not only sector crossing). With large
  // streamed worlds this prevents the "walk a few tiles and see empty
  // horizon until next sector edge" effect after teleports/resync.
  trace('vis', `net#${state.id} step from=(${prevX},${prevY}) to=(${mob.x},${mob.y}); ` +
    `prevSize items=${state._visibleItems?.size ?? 0} mobs=${state._visibleMobiles?.size ?? 0}`);
  // Lazy-init the per-client visibility cache.
  state._visibleItems  ||= new Set();
  state._visibleMobiles ||= new Set();
  const seenI = state._visibleItems;
  const seenM = state._visibleMobiles;
  const nextI = new Set();
  const nextM = new Set();
  const itemPackets = [];
  let itemStreamErrors = 0;
  const visibilityRange = adaptiveVisibilityRange(state, { priority });
  try {
    for (const item of sceneryItems(state, visibilityRange)) {
      if (hidesPublicInterior(state, item)) continue;
      const s = item.serial >>> 0;
      nextI.add(s);
      if (!seenI.has(s)) {
        try {
          appendItemPacket(state, item, itemPackets);
        }
        catch {
          itemStreamErrors++;
          if (itemStreamErrors <= 3) {
            console.warn(`[visibility] sendItem failed serial=0x${(item.serial >>> 0).toString(16)}`);
          }
        }
      }
    }
  } catch (e) { console.warn('[visibility] item stream threw:', e?.message); }
  if (itemPackets.length) sendPacketBatch(state, itemPackets);
  try {
    // Contracting the item budget must not despawn visible NPCs, only
    // for the next AI step to introduce the very same mobile again.
    for (const other of nearbyMobiles(world, mob, mob, clientUpdateRange(state))) {
      if (!canQueryMobile(state, other)) continue;
      const s = other.serial >>> 0;
      nextM.add(s);
      if (!seenM.has(s)) {
        const incoming = mobileIncoming({
          serial: other.serial, body: other.body,
          x: other.x, y: other.y, z: other.z,
          direction: other.direction, hue: other.hue,
          flags: other.flags, notoriety: other.notoriety,
          equipment: equipmentFor(world, other),
        });
        const health = healthUpdate({
          serial: other.serial, current: other.hp ?? 50, max: other.hpMax ?? 50,
        });
        sendPacketBatch(state, [incoming, health]);
      }
    }
  } catch (e) { console.warn('[visibility] mob stream threw:', e?.message); }
  // Drop entries that left the window.
  let dropI = 0, dropM = 0;
  for (const s of seenI) {
    if (!nextI.has(s)) { typeof state.sendRemove === 'function' ? state.sendRemove(s) : state.send(removeEntity(s)); dropI++; }
  }
  for (const s of seenM) {
    if (!nextM.has(s)) { typeof state.sendRemove === 'function' ? state.sendRemove(s) : state.send(removeEntity(s)); dropM++; }
  }
  const newI = nextI.size - (seenI.size - dropI);
  const newM = nextM.size - (seenM.size - dropM);
  // Safety net: if we previously had a healthy item window and it suddenly
  // collapsed to zero, trigger a one-shot surroundings refresh. This covers
  // index drift / transient stream faults without forcing the player to relog.
  if (priority > 0 && nextI.size === 0 && seenI.size >= 16 && (world.items?.size ?? 0) > 0) {
    const now = Date.now();
    if (now - (state._lastVisibilityRecoveryAt ?? 0) > 1500) {
      state._lastVisibilityRecoveryAt = now;
      console.warn(`[visibility] net#${state.id} empty-item window after movement (seen=${seenI.size}) -> refreshSurroundings`);
      refreshSurroundings(state);
      return;
    }
  }
  trace('vis', `net#${state.id} delta: items +${newI} -${dropI} (now ${nextI.size}); ` +
    `mobs +${newM} -${dropM} (now ${nextM.size})`);
  state._visibleItems  = nextI;
  state._visibleMobiles = nextM;
}

let visibilityDrainScheduled = false;
function requestVisibilityDrain() {
  if (visibilityDrainScheduled) return;
  visibilityDrainScheduled = true;
  setImmediate(() => {
    visibilityDrainScheduled = false;
    const started = performance.now();
    runtimeGovernor.watchdog.measure('visibility-queue', () => runtimeGovernor.visibility.drain());
    runtimeGovernor.budgets.visibility.observe(performance.now() - started);
    if (runtimeGovernor.visibility.size > 0) requestVisibilityDrain();
  });
}

/** Coalesce repeated admin/script teleports while preserving the immediate
 * canonical refresh path used by login and explicit 0x22 resync. */
export function scheduleRefreshSurroundings(state, { priority = 1 } = {}) {
  if (!state || state._closed) return false;
  const key = `refresh:${state.id ?? state.mobile?.serial ?? 'unknown'}`;
  const queued = runtimeGovernor.visibility.enqueue(key, () => refreshSurroundings(state, { priority }), {
    priority,
    sector: `${state.mobile?.map ?? 0}:${(state.mobile?.x ?? 0) >> 3}:${(state.mobile?.y ?? 0) >> 3}`,
  });
  requestVisibilityDrain();
  return queued;
}

function handlePlayCharacter(state, pkt) {
  if (state.stage !== Stage.CharList) return;
  const mobile = selectedPlayerMobile(state, pkt);
  if (mobile) return bringIntoWorld(state, mobile.name);
}

function handleCreateCharacter(state, pkt) {
  if (state.stage !== Stage.CharList) return;
  const choice = parseCreateCharacter(pkt, /* extended */ false);
  if (allowCharacterCreation(state, choice)) return bringIntoWorld(state, choice);
}

function handleCreateCharacter70160(state, pkt) {
  if (state.stage !== Stage.CharList) return;
  const choice = parseCreateCharacter(pkt, /* extended */ true);
  if (allowCharacterCreation(state, choice)) return bringIntoWorld(state, choice);
}

/**
 * PHASE BR — parse the 0x00 / 0xF8 CreateCharacter packet beyond the bare
 * name. We extract the user's selections (sex, skin hue, hair + facial hair
 * art ids and hues, profession, four skills) so the character actually
 * reflects what was chosen on the creator screen instead of always being
 * a fixed male newbie. The two opcodes share the same body shape; 0xF8
 * just adds a couple of trailing u16s we ignore here.
 *
 * @param {Uint8Array} pkt
 * @param {boolean} extended  true for 0xF8 (post-7.0.16.0)
 * @returns {{
 *   name:string, sex:0|1, race:number, profession:number,
 *   str:number, dex:number, int:number,
 *   skills: Record<number, number>,
 *   skinHue:number,
 *   hair:{ itemId:number, hue:number } | null,
 *   beard:{ itemId:number, hue:number } | null,
 *   shirtHue:number, pantsHue:number,
 * }}
 */
export function _parseCreateCharacterForTest(pkt, extended) {
  return parseCreateCharacter(pkt, extended);
}

/**
 * Equip a creator preset onto a freshly-built mobile. Falls back to the
 * legacy hard-coded outfit when the requested preset (or any of its
 * templates) isn't registered yet — this happens during cold boot if the
 * scripts directory hasn't loaded items.json before someone logs in.
 *
 * @param {*} world
 * @param {*} mob
 * @param {string} presetName
 */
function applyOutfitForCreator(world, mob, presetName) {
  const preset = CREATOR_PRESETS[presetName] ?? CREATOR_PRESETS.peasant;
  let any = false;
  for (const piece of preset) {
    if (!getTemplate(piece.template)) continue;
    try {
      spawnTemplate(world, piece.template, {
        x: mob.x, y: mob.y, z: mob.z, map: mob.map,
        parent: mob.serial,
        layer: piece.layer,
        ...(piece.hue != null ? { hue: piece.hue } : {}),
      });
      any = true;
    } catch { /* template missing — fall through */ }
  }
  if (!any) {
    // Cold-boot safety net: scripts haven't registered yet, drop the
    // hard-coded newbie outfit so the new character isn't naked.
    outfitFreshMobile(world, mob);
  }
}

/** Executed synchronously inside the account creation transaction. No
 * world tick or other session can observe a half-created avatar/gear set. */
function createPlayerMobile(state, choice) {
  const world = state.ctx.world;
  const name = choice.name;
  let mob;
  try {
    // PHASE BR — apply the user's selections from the CreateCharacter packet.
    // Profession seeds default skills only when the user picked a preset
    // (profession > 0); the "Advanced" path (profession 0) lets the player
    // choose skills directly, which we honour via choice.skills.
    const advancedDefaults = {
      18: 30, 26: 30, 28: 30, 41: 30,
    };
    const skills = (choice.profession > 0 || Object.keys(choice.skills).length > 0)
      ? choice.skills
      : advancedDefaults;
    const female = choice.sex === 1;

    // ----- Validation (caps + name) -----------------------------------
    // Server-side gates so a doctored client can't bypass the in-game
    // creator's limits. We CLAMP rather than reject so the player still
    // gets in (kicking on bad caps would brick a legitimate user whose
    // chosen profession totals 226, etc).
    let str  = Math.max(10, Math.min(60,  choice.str  || 60));
    let dex  = Math.max(10, Math.min(60,  choice.dex  || 30));
    let intt = Math.max(10, Math.min(60,  choice.int  || 10));
    const STAT_TOTAL = 90;                  // ServUO modern new-char cap
    if (str + dex + intt > STAT_TOTAL) {
      const scale = STAT_TOTAL / (str + dex + intt);
      str  = Math.max(10, Math.floor(str  * scale));
      dex  = Math.max(10, Math.floor(dex  * scale));
      intt = Math.max(10, STAT_TOTAL - str - dex);
    }
    let skillSum = 0;
    for (const v of Object.values(skills)) skillSum += v | 0;
    const SKILL_TOTAL = 120;
    if (skillSum > SKILL_TOTAL && skillSum > 0) {
      const scale = SKILL_TOTAL / skillSum;
      for (const k of Object.keys(skills)) skills[k] = Math.max(0, Math.floor(skills[k] * scale));
    }
    const safeName = (() => {
      const reason = validateCharacterName(name);
      if (!reason) return name;
      if (state.ctx.laboratory) return 'Adventurer';
      console.warn(`[net] character create rejected name "${name}" — ${reason}; falling back to account name`);
      return state.accountName || 'Adventurer';
    })();

    // ----- Race / starter city ----------------------------------------
    const race = Math.max(0, Math.min(2, choice.race | 0));
    const body = bodyForRace(race, female);
    const raceName = raceNameFromCreatorIndex(race);
    const city = STARTER_CITIES[choice.cityIndex | 0] ?? STARTER_CITIES[0];
    const skinHue = normalizeCreatorSkinHue(race, choice.skinHue);

    mob = world.createMobile({
      name: safeName,
      body,
      hue: skinHue,
      sex: female ? 1 : 0,
      str, dex, int: intt,
      skills,
      x: city.x, y: city.y, z: city.z, map: city.map,
      gold: 1000,                  // ServUO starter gold
      race: raceName,
    });
    assignRace(mob, raceName);
    mob.hue = skinHue;
    // Stamp the player markers BEFORE anyone could read them. Both fields
    // round-trip through saves (see persistence.js MOBILE_EXT_KEYS) and
    // are what `resolvePlayerMobile` validates on the next login. Without
    // them a future spawn that happens to allocate the same serial would
    // be indistinguishable from a real player avatar — that was the root
    // cause of the "admin reconnects as a mature pixie" report.
    mob.isPlayer = true;
    mob.accountName = state.accountName ?? state.account?.username ?? null;
    mob.z = resolveStandingZ(mob.map, mob.x, mob.y, mob.z);

    // Equip the chosen profession's outfit. The clothing-presets script
    // registers an `[outfit` command that targets the same applyOutfit()
    // helper; we resolve a name from the profession byte and apply it
    // here so the player walks into the world already dressed.
    const presetName = presetFromProfession(choice.profession);
    applyOutfitForCreator(world, mob, presetName);

    // Hair + facial hair as worn items so the paperdoll renders them.
    if (choice.hair?.itemId && isValidCreatorHair(race, female, choice.hair.itemId)) {
      createItem(world, {
        itemId: choice.hair.itemId, hue: choice.hair.hue ?? 0,
        x: mob.x, y: mob.y, z: mob.z, map: mob.map,
        parent: mob.serial, layer: 11, movable: false,
      });
    }
    if (choice.beard?.itemId && isValidCreatorBeard(race, female, choice.beard.itemId)) {
      createItem(world, {
        itemId: choice.beard.itemId, hue: choice.beard.hue ?? 0,
        x: mob.x, y: mob.y, z: mob.z, map: mob.map,
        parent: mob.serial, layer: 16, movable: false,
      });
    }
    // Always end with a backpack on layer 21.
    const backpack = ensureBackpack(world, mob);
    mob.spellcraft = { version: 1, xp: 0, discoveries: [], lastPracticeAt: 0 };

    // Starter loadout — ServUO `CharacterCreation.cs` drops these
    // into the backpack of every fresh character regardless of
    // profession. Item ids match the canonical UO templates.
    if (backpack) {
      try {
        // Scroll of Introduction (gump 0x0E34, generic scroll art).
        createItem(world, {
          itemId: 0x0E34, hue: 0, parent: backpack.serial,
          name: 'a scroll of introduction',
        });
        // Dagger — fallback weapon every newbie carries.
        createItem(world, {
          itemId: 0x0F52, hue: 0, parent: backpack.serial,
          name: 'a dagger',
        });
        // Candle — basic light source.
        createItem(world, {
          itemId: 0x0A28, hue: 0, parent: backpack.serial,
          name: 'a candle',
        });
        // Every player may research custom spells. The codex is an editor
        // key, while progression and discoveries remain server-authoritative.
        createStarterCodex(world, mob, backpack);
        // Spellbook for mage / necromancer starters.
        if (presetName === 'mage' || presetName === 'necromancer') {
          createItem(world, {
            definitionId: 'spellbook', artId: 0x0EFA, hue: 0, parent: backpack.serial,
            name: 'a spellbook', spellbook: true, spells: 0xFFFFFFFFFFFFFFFFn,
          });
        }
      } catch (e) {
        console.warn('[create] starter loadout failed:', e?.message || e);
      }
    }

    // Bank box on layer 0x1D + 1000 starter gold + a recall rune
    // template. Mirrors ServUO `CharacterCreation.AddBankbox`.
    try {
      const bank = createItem(world, {
        itemId: 0x09AB, hue: 0,
        parent: mob.serial, layer: 0x1D,
        // 0x004A is the canonical "BankBox" gump art in CUO
        // (Gumps.cs `Bankbox`). Was 0x003C (default backpack) so every
        // [bank command opened a backpack-shaped gump for what is
        // visually a wooden chest. The previous bank box looked like a
        // backpack. Also see the layer-0x1D override at open-time
        // (handleDoubleClick) which back-fills the same gumpId for
        // pre-migration legacy banks already in `saves/`.
        gumpId: 0x004A,
        name: `${mob.name}'s bank box`,
      });
      createItem(world, {
        itemId: 0x0EED, hue: 0, amount: 1000,
        parent: bank.serial,
        name: 'gold',
      });
    } catch (e) {
      console.warn('[create] bank box init failed:', e?.message || e);
    }

    return mob;
  } catch (error) {
    if (mob && world.mobiles.has(mob.serial)) world.destroyMobile(mob.serial);
    throw error;
  }
}

function bringIntoWorld(state, nameOrChoice) {
  // Backwards compat: tests / older callers may still pass a bare name.
  const isCreateRequest = typeof nameOrChoice === 'object' && nameOrChoice !== null;
  const choice = isCreateRequest ? nameOrChoice
    : { name: nameOrChoice, sex: 0, profession: 0, str: 60, dex: 30, int: 10,
        skills: {}, skinHue: 0, hair: null, beard: null, shirtHue: 0, pantsHue: 0 };
  const world = state.ctx.world;

  // Returning players bind through the explicit selected slot. Creation has
  // already verified both the requested vacancy and the configured limit.
  let mob = null;
  if (!isCreateRequest) {
    mob = resolvePlayerMobile(world, state);
  }

  if (mob) {
    // Safety net for genuinely invalid legacy saves only. Do not move a
    // valid existing character on login / createworld / wipeworld flows:
    // operators expect their avatar to stay exactly where it was.
    const STARTER_X = 1825, STARTER_Y = 2728, STARTER_Z = 0;
    // Jail enforcement — server parity #8 #10. [jail set `acc.jailed=true`
    // but bringIntoWorld never read the flag, so a jailed player just
    // logged back in and walked out. Re-bind to the jail cell on every
    // login until `[unjail` lifts the flag.
    if (state.account?.jailed) {
      const jx = parseInt(process.env.UO_JAIL_X ?? '5276', 10);
      const jy = parseInt(process.env.UO_JAIL_Y ?? '1164', 10);
      const jz = parseInt(process.env.UO_JAIL_Z ?? '0',    10);
      const jm = parseInt(process.env.UO_JAIL_MAP ?? '0',  10);
      mob.x = jx; mob.y = jy; mob.z = jz; mob.map = jm;
      console.log(`[net#${state.id}] jailed account ${state.account.username} rebound to (${jx},${jy})`);
    } else {
      if (mob.x === 0 || mob.y === 0) {
        console.log(`[net#${state.id}] respawning ${mob.name} from invalid coords (${mob.x},${mob.y}) -> starter`);
        mob.x = STARTER_X; mob.y = STARTER_Y; mob.z = STARTER_Z; mob.map = 1;
      }
    }
    // Returning player: make sure they still have a backpack. Earlier-version
    // bugs (or any future cleanup) could have stripped it; without one the
    // user has nowhere to stash items they pick up.
    ensureBackpack(world, mob);
    // BUGFIX #138 (PHASE JG): if the existing mobile is naked (any of
    // a few canonical clothing layers missing), re-equip the default
    // newbie outfit. Without this, players whose initial creator outfit
    // never landed (cold-boot before scripts registered, save round-
    // trip dropping the layer fields, etc.) reconnected naked forever.
    // Walk only the mob's worn slots via the reverse parent index —
    // O(|worn|) instead of full 110k items walk on every login. Bug-
    // hunt #2 drobiazgi.
    let hasAnyWearable = false;
    const wornIdx = world._childrenByParent?.get?.(mob.serial);
    if (wornIdx) {
      for (const s of wornIdx) {
        const it = world.items.get(s);
        if (it && (it.layer ?? 0) > 0 && it.layer !== 21) { hasAnyWearable = true; break; }
      }
    } else {
      for (const it of world.items.values()) {
        if (it.parent !== mob.serial) continue;
        if ((it.layer ?? 0) > 0 && it.layer !== 21) { hasAnyWearable = true; break; }
      }
    }
    if (!hasAnyWearable) outfitFreshMobile(world, mob);
  } else {
    try {
      const committed = createAccountCharacter(state, state.characterSlot ?? choice.characterSlot ?? 0,
        () => createPlayerMobile(state, choice));
      if (committed && typeof committed.then === 'function') {
        return Promise.resolve(committed).then((created) => {
          if (!state._closed) finishEnterWorld(state, created);
        }, (error) => failCharacterCreation(state, null, error));
      }
      return finishEnterWorld(state, committed);
    } catch (error) { return failCharacterCreation(state, null, error); }
  }
  try { bindSelectedCharacter(state, mob); }
  catch (error) {
    console.error('[character-select] failed:', error?.message ?? error);
    state.send(loginReject(LoginRejectReason.BadCommunication));
    state.close('character binding could not be saved');
    return false;
  }
  return finishEnterWorld(state, mob);
}

function finishEnterWorld(state, mob) {
  const world = state.ctx.world;
  if (state._closed || state.stage === Stage.InWorld) return;
  state.ctx.laboratory?.prepareLogin(mob);

  mob.client = state;
  state.mobile = mob;
  state.ctx.world?.markMobileOnline?.(mob);
  syncMobileEquipmentIndex(world, mob);

  state.send(loginConfirm({
    serial: mob.serial,
    body: mob.body,
    x: mob.x,
    y: mob.y,
    z: mob.z,
    direction: mob.direction,
    mapWidth: 6144,
    mapHeight: 4096,
  }));
  // 0x15 CharacterLocale — locale stamp (Britannia=1). Vanilla CUO ignores
  // unknown values; AOS clients use it for cliloc date formatting.
  state.send(characterLocale(mob.serial, 1));
  state.send(extMapPatches());
  state.send(extMapChange(mob.map));
  // Send the CURRENT season + light + weather to the new client so they
  // walk in mid-cycle correctly. Without these reads the world entered
  // at `loginComplete` was always full bright/dry/summer until the next
  // tick of the cycle (15s later), giving every login a brief flash.
  const dn = state.ctx.dayNight;
  state.send(seasonChange(dn?.season ?? 1, 1));
  state.send(overallLightLevel(dn?.currentLevel?.() ?? 0));
  // Re-emit personal light if the player relogged while holding a
  // lit torch / lantern. The torch/lantern script's `onEquip` fires
  // only on the equip event — a saved-and-restored equipped torch
  // arrives in `mob.equipment` without re-running onEquip, so the
  // halo was lost on every relog. Use the reverse parent→children
  // index (built by `createItem`/persistence-load) so we walk only
  // the player's direct children (~12 worn items) instead of all
  // ~85k world.items.
  try {
    const world = state.ctx?.world;
    const childSerials = world?._childrenByParent?.get?.(mob.serial);
    let bestLevel = 0;
    if (childSerials) {
      for (const s of childSerials) {
        const it = world.items?.get?.(s);
        if (!it || !it.layer || !it._lit) continue;
        // Light strength by script kind — mirrors broadcast.js
        // LIGHT_LEVEL table. Torches 9, lanterns 11, candle 6.
        const k = it.script;
        const lvl = k === 'lantern' ? 11
                  : k === 'candelabra' ? 11
                  : k === 'candle' ? 6
                  : k === 'torch' ? 9
                  : 0;
        if (lvl > bestLevel) bestLevel = lvl;
      }
    }
    if (bestLevel > 0) {
      state.send(personalLightLevel(mob.serial, bestLevel));
    }
  } catch { /* advisory */ }
  if (dn?.weatherKind != null && dn.weatherKind !== 0xFE) {
    state.send(weather({
      kind: dn.weatherKind,
      intensity: dn.weatherIntensity ?? 0,
      temperature: dn.weatherTemperature ?? 0,
    }));
  }
  state.send(mobileUpdate({
    serial: mob.serial,
    body: mob.body,
    hue: mob.hue,
    flags: mob.flags,
    x: mob.x,
    y: mob.y,
    z: mob.z,
    direction: mob.direction,
  }));
  state.send(mobileIncoming({
    serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
    direction: mob.direction, hue: mob.hue, flags: mob.flags, notoriety: mob.notoriety,
    equipment: equipmentFor(state.ctx.world, mob),
  }));
  state.send(healthUpdate({ serial: mob.serial, current: mob.hp ?? 50, max: mob.hpMax ?? 50 }));
  // Push mana + stamina alongside HP on initial login — without these
  // packets the client's HealthBarGump for self renders empty M/S wells
  // until the next status request round-trip (which only happens on
  // explicit gump click). Mages would log in seeing "0 mana" and assume
  // the bar was broken. The status-request path at line ~3162 already
  // emits all three; mirror that here so the bar fills immediately.
  state.send(manaUpdate({ serial: mob.serial, current: mob.mana ?? 50, max: mob.manaMax ?? 50 }));
  state.send(staminaUpdate({ serial: mob.serial, current: mob.stam ?? 50, max: mob.stamMax ?? 50 }));
  // Stat-lock initial state — without this push the client renders the
  // 3 lock toggles (str/dex/int) on the status gump as "up" arrows
  // unconditionally; the persisted server state only applies after the
  // first 0xBF 0x1A round-trip.
  {
    const sl = mob.statLocks ?? { str: 0, dex: 0, int: 0 };
    state.send(extExtendedStats(mob.serial, sl.str | 0, sl.dex | 0, sl.int | 0));
  }
  state.send(loginComplete());
  restoreStatusIcons(state, mob);
  // Private features are offered only to a browser transport that selected
  // `nodeuo.json.v2`. Desktop/OSI/ServUO-compatible sessions stay on the
  // unmodified classic UO packet set.
  offerNodeUOSession(state);
  state.send(clientVersionRequest());
  state.send(unicodeMessage({ text: `Welcome to ${state.ctx.config.shardName}!` }));

  // Shard command catalogue — push the filtered list of chat commands
  // so the client renders the right-edge "commands" panel. Re-pushed
  // on script hot-reload via `pushCommandCatalogueToAll` below.
  // The command catalogue itself is a NodeUO extension. It is pushed after
  // the client accepts capabilities in handleExtendedCommand().

  // Stream existing nearby mobiles and items to the new player, and announce
  // the new player to them. Only read layers for visible owners.
  const visibleEquipment = equipmentWindow(state.ctx.world);
  // Reset visibility cache — login is the canonical "you know about
  // nothing yet" baseline. `streamVisibilityDelta` diffs against this.
  state._visibleItems  = new Set();
  state._visibleMobiles = new Set();
  // Seed every nearby mobile, not only connected players. Stationary NPCs
  // do not generate a movement packet just because somebody logged in, so
  // the old nearbyClients-only loop made bankers, monsters and vendors
  // invisible until the player walked or requested a resync.
  for (const other of nearbyMobiles(state.ctx.world, mob, mob, clientUpdateRange(state))) {
    if (!canQueryMobile(state, other)) continue;
    state.send(mobileIncoming({
      serial: other.serial, body: other.body, x: other.x, y: other.y, z: other.z,
      direction: other.direction, hue: other.hue, flags: other.flags, notoriety: other.notoriety,
      equipment: visibleEquipment(other),
    }));
    state.send(healthUpdate({ serial: other.serial, current: other.hp ?? 50, max: other.hpMax ?? 50 }));
    state._visibleMobiles.add(other.serial >>> 0);
  }
  // Only connected neighbours need the reciprocal announcement.
  for (const other of nearbyClients(state.ctx.world, mob, mob, MAX_UPDATE_RANGE)) {
    if (mob.hidden || !inRange(other, mob, clientUpdateRange(other.client))) continue;
    other.client.send(mobileIncoming({
      serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
      direction: mob.direction, hue: mob.hue, flags: mob.flags, notoriety: mob.notoriety,
      equipment: visibleEquipment(mob),
    }));
    other.client.send(healthUpdate({ serial: mob.serial, current: mob.hp ?? 50, max: mob.hpMax ?? 50 }));
    other.client._visibleMobiles?.add(mob.serial >>> 0);
  }
  for (const item of sceneryItems(state, clientUpdateRange(state))) {
    if (hidesPublicInterior(state, item)) continue;
    state.sendItem(item);
    state._visibleItems.add(item.serial >>> 0);
  }

  if (state._closed || mob.client !== state) return;
  state.stage = Stage.InWorld;
  // PHASE DC: push virtue snapshot so the Ctrl+V gump renders the
  // persisted values (otherwise it shows 0 on every login until the
  // next awardVirtue call).
  try {
    state.ctx?.systems?.virtues?.pushVirtues?.(mob);
  } catch (e) {
    console.error('[net] virtue push failed:', e);
  }
  // Daily login reward — first login of a UTC day gets a streak-scaled
  // gift dropped into backpack. Bug-hunt #5 NEW feature.
  try {
    const dl = state.ctx?.systems?.dailyLogin;
    if (dl?.checkAndGrantDailyReward && state.account) {
      const res = dl.checkAndGrantDailyReward(state.ctx.world, mob, state.account);
      if (res?.granted) {
        state.ctx.accounts?.saveSync?.(state.account);
      }
    }
  } catch (e) {
    console.error('[net] daily login reward failed:', e);
  }
  // Anniversary cumulative reward — account-age tier crossings drop a
  // commemorative item into pack (1y token → 30y throne). Idempotent
  // per (account, gift).
  try {
    const ann = state.ctx?.systems?.anniversary;
    if (ann?.grantPending && state.account) {
      const granted = ann.grantPending(state.ctx.world, mob, state.account);
      if (granted?.length) state.ctx.accounts?.saveSync?.(state.account);
    }
  } catch (e) {
    console.error('[net] anniversary reward failed:', e);
  }
  // Seasonal gift box — within Yule/Easter/Halloween/Anniversary window,
  // first login during that window drops the matching gift basket.
  try {
    const gg = state.ctx?.systems?.giftGiving;
    if (gg?.tryDeliver) {
      const gift = gg.tryDeliver(state.ctx.world, mob);
      if (gift) {
        const pack = mob && state.ctx.world.items.values
          ? Array.from(state.ctx.world.items.values()).find(
              (it) => it.parent === mob.serial && it.layer === 21,
            )
          : null;
        if (pack && state.ctx.world.createItem) {
          state.ctx.world.createItem({
            itemId: 0x09AA, name: gift.gift, parent: pack.serial,
          });
          mob.client?.sendSystemMessage?.(`A seasonal gift has been placed in your backpack: ${gift.gift}.`);
        }
      }
    }
  } catch (e) {
    console.error('[net] seasonal gift failed:', e);
  }
  if (state._closed || mob.client !== state) return;
  world.events?.emit?.('player:login', { mobile: mob, state });
  console.log(`[net#${state.id}] ${mob.name} (${mob.serial.toString(16)}) entered world`);
}

export const NODEUO_NEGOTIATION_TIMEOUT_MS = NODEUO_SESSION_NEGOTIATION_TIMEOUT_MS;

export function handleNodeUOText(state, text) { return handleNodeUOSessionText(state, text, { vendors, pushCommandCatalogue, pushMovementHint }); }
export function handleNodeUOFeatureRequest(state, message, rpcContext = {}) {
  return handleAdvancedNodeUOFeatureRequest(state, message, { npcDialogs, ...rpcContext });
}
function handleExtendedCommand(state, pkt) {
  if (pkt.length < 5 || ((pkt[1] << 8) | pkt[2]) !== pkt.length) return;
  const r = new PacketReader(pkt);
  r.readU8(); r.readU16(); // opcode + length
  const sub = r.readU16();
  // The canonical 0x15 choice has a response id. Older web clients sent
  // a nine-byte 0x15 request and an eleven-byte 0x16 choice instead.
  if (sub === 0x0013 || (sub === 0x0015 && pkt.length === 9)) {
    if (pkt.length !== 9) return;
    const { serial } = readContextMenuRequest(pkt);
    handleContextMenuRequest(state, serial);
    return;
  }
  if (sub === 0x0015 || sub === 0x0016) {
    if (pkt.length !== 11) return;
    const { serial, responseId } = readContextMenuResponse(pkt);
    handleContextMenuResponse(state, serial, responseId);
    return;
  }
  if (sub === 0x0006) {
    handlePartyCommand(state, pkt);
    return;
  }
  if (sub === 0x0028) {
    handleGuildMessage(state, pkt);
    return;
  }
  if (sub === 0x0005) {
    // ScreenSize is independent of 0xC8 and interaction ranges.
    if (r.remaining >= 6) {
      r.readU16();              // unknown (always 0)
      updateSceneryWindow(state, r.readU16(), r.readU16(), streamVisibilityDelta);
    }
    return;
  }
  if (sub === 0x000B) {
    // Language — 4 ASCII chars, e.g. 'ENU'. Stash on state for region
    // text dispatch (cliloc lookup).
    if (r.remaining >= 4) state.language = r.readAsciiFixed(4);
    return;
  }
  if (sub === 0x000C) {
    // CloseStatusGump (server-side echo) — client confirming it closed
    // a status window. Nothing to do server-side.
    return;
  }
  if (sub === 0x000F) {
    // Empty (heartbeat) — UO Razor pings.
    return;
  }
  if (sub === 0x0010) {
    if (r.remaining === 4) sendQueryProperties(state, r.readU32());
    return;
  }
  if (sub === 0x001A) {
    // StatLockChange — client clicking the lock-cycle button on the
    // status gump. CUO `Network/OutgoingPackets.cs::StatLockChangeRequest`
    // sends only 2 bytes after the subop: u8 stat (0=str/1=dex/2=int) +
    // u8 lock (0=up, 1=down, 2=locked). Always for the player mobile.
    if (r.remaining < 2) return;
    const stat = r.readU8();
    const lock = r.readU8();
    if (lock > 2) return;
    const mob = state.mobile;
    if (!mob) return;
    mob.statLocks ??= { str: 0, dex: 0, int: 0 };
    const k = stat === 0 ? 'str' : stat === 1 ? 'dex' : stat === 2 ? 'int' : null;
    if (!k) return;
    mob.statLocks[k] = lock;
    // Echo back so client can confirm — the 0xBF 0x19 SetStatLock packet
    // pushes all three lock states at once.
    state.send(extExtendedStats(mob.serial,
      mob.statLocks.str | 0, mob.statLocks.dex | 0, mob.statLocks.int | 0));
    return;
  }
  if (sub === 0x001C) {
    // ServUO CastSpell: mode, optional book serial, then spell number.
    // The book hint never changes server-side spell eligibility.
    if (state.stage !== Stage.InWorld || !state.mobile || r.remaining < 4) return;
    const mode = r.readU16();
    if (mode === 1 && r.remaining === 6) r.skip(4);
    else if (mode !== 2 || r.remaining !== 2) return;
    const spellId = r.readU16();
    if (!spellId) return;
    try {
      dispatchCastFromMacro(state, spellId);
    } catch (e) {
      console.error('[ext 0x1C CastSpell] failed:', e.message);
    }
    return;
  }
  if (sub === 0x002C) {
    // BandageTarget — 0xBF macro for using a bandage on a target without
    // the lift+drop dance. Layout: u32 bandageSerial + u32 targetSerial.
    if (r.remaining < 8) return;
    const bandageSerial = r.readU32() >>> 0;
    const targetSerial  = r.readU32() >>> 0;
    if (!state.mobile) return;
    const bandage = state.ctx.world.items.get(bandageSerial);
    const target  = state.ctx.world.mobiles.get(targetSerial)
                  ?? state.ctx.world.items.get(targetSerial);
    if (!bandage || !target) {
      state.sendSystemMessage?.('That bandage or target is gone.');
      return;
    }
    // Hand off to the bandage script — it owns the heal/cure/timer logic.
    try {
      dispatchItemEvent(state.ctx.world, bandage, 'onTarget',
        { user: state.mobile, target });
    } catch (e) {
      console.error('[ext 0x2C BandageTarget] failed:', e.message);
    }
    return;
  }
  if (sub === 0x0032) {
    // ToggleFlying — Gargoyle race ability. Flips the Flying flag on
    // the player mobile and broadcasts a 0x77 so observers see the
    // hover/landing animation. ServUO restricts to gargoyles only.
    const mob = state.mobile;
    if (!mob) return;
    if (mob.race !== 'gargoyle' && mob.body !== 0x029A && mob.body !== 0x029B) {
      state.sendSystemMessage?.('Only gargoyles may fly.');
      return;
    }
    mob.flying = !mob.flying;
    // CUO Mobile.cs: flying uses bit 0x04 of the *secondary* flags byte
    // exposed via 0x77's "flags" slot — easiest is to repurpose the
    // hidden 0x40 bit (already used) or stamp a custom bit visible to
    // our client only. We use bit 0x10 (Flying) which CUO recognises.
    const FLY_BIT = 0x10;
    mob.flags = mob.flying ? ((mob.flags | 0) | FLY_BIT) : ((mob.flags | 0) & ~FLY_BIT);
    try {
      const moving = mobileMoving({
        serial: mob.serial, body: mob.body,
        x: mob.x, y: mob.y, z: mob.z,
        direction: mob.direction ?? 0, hue: mob.hue ?? 0,
        flags: mob.flags ?? 0, notoriety: mob.notoriety ?? 1,
      });
      for (const o of state.ctx.world.mobiles.values()) {
        if (!o.client) continue;
        if (o.map !== mob.map) continue;
        if (Math.abs(o.x - mob.x) > 18 || Math.abs(o.y - mob.y) > 18) continue;
        o.client.send(moving);
      }
    } catch (e) {
      console.error('[ext 0x32 ToggleFlying] broadcast failed:', e.message);
    }
    return;
  }
  // Most sub-commands are either heartbeat-y (screen size, language) or
  // ===================================================================
  //  Tier-2 0xBF subop coverage. Each block is a 1-LOC handler that
  //  either echoes / records / no-ops a packet so we don't surface a
  //  "BF sub=0x.." log line for benign client chatter (Razor pings,
  //  newer-client extensions). Server→client subops (0x14, 0x19, 0x1B,
  //  0x21, 0x22, 0x25) are emitted from elsewhere — only client→server
  //  inbound subops live here.
  // ===================================================================

  if (sub === 0x0007) {
    // Razor / classic-style "request walk-cleanup" on resync. ServUO
    // ignores the payload; we mirror that behaviour. Surfacing a
    // movement-related event here just lets the AI / region tracker
    // see that the player explicitly resynced.
    return;
  }
  if (sub === 0x0008) {
    // ChangeMap (Felucca <-> Trammel travel command). Layout: u8 facet.
    if (r.remaining < 1) return;
    const facet = r.readU8() & 0xff;
    const mob = state.mobile;
    if (mob && (facet === 0 || facet === 1)) {
      mob.map = facet;
      // Re-broadcast 0x76 MapChange + 0x73 SeasonChange so the client
      // re-paints its facet. Best-effort — minor clients self-detect.
    }
    return;
  }
  if (sub === 0x0009) {
    // Wrestling Disarm — ServUO `WrestlingDisarm.cs`. Requirements: the
    // attacker must hold no weapon (bare hands) AND have Wrestling >=80
    // AND not be on a per-mob cooldown (10s). On the next successful
    // melee swing the target's wielded weapon falls into their pack.
    //
    // We stamp `_pendingDisarm` on the attacker; combat-formulas.js
    // /handleHitEvent reads the flag at hit-time and (a) consumes it,
    // (b) disarms the defender, (c) resets the 10s cooldown.
    const mob = state.mobile;
    if (!mob) return;
    const wrest = effectiveSkill(mob, 44);             // skill id 44 = Wrestling
    if (wrest < 80) {
      state.sendSystemMessage?.('You are not skilled enough to attempt this attack.');
      return;
    }
    const wielded = mob.equipment?.get?.(1) ?? mob.equipment?.get?.(2);
    if (wielded) {
      state.sendSystemMessage?.('You cannot disarm with a weapon in hand.');
      return;
    }
    const now = Date.now();
    if (mob._disarmCooldownUntil && now < mob._disarmCooldownUntil) {
      state.sendSystemMessage?.('You must wait a moment before attempting this again.');
      return;
    }
    mob._pendingDisarm = now + 4000;                    // 4s window to land the hit
    mob._disarmCooldownUntil = now + 10_000;
    state.sendSystemMessage?.('You ready your next blow as a disarming attack.');
    return;
  }
  if (sub === 0x000A) {
    // Wrestling Stun — ServUO `WrestlingStun.cs`. Same gate as Disarm
    // (bare hands + Wrestling >=80 + 10s cooldown) but the on-hit effect
    // freezes the target for 4 seconds via the existing paralyze flag.
    const mob = state.mobile;
    if (!mob) return;
    const wrest = effectiveSkill(mob, 44);
    if (wrest < 80) {
      state.sendSystemMessage?.('You are not skilled enough to attempt this attack.');
      return;
    }
    const wielded = mob.equipment?.get?.(1) ?? mob.equipment?.get?.(2);
    if (wielded) {
      state.sendSystemMessage?.('You cannot stun with a weapon in hand.');
      return;
    }
    const now = Date.now();
    if (mob._stunCooldownUntil && now < mob._stunCooldownUntil) {
      state.sendSystemMessage?.('You must wait a moment before attempting this again.');
      return;
    }
    mob._pendingStun = now + 4000;
    mob._stunCooldownUntil = now + 10_000;
    state.sendSystemMessage?.('You ready your next blow as a stunning attack.');
    return;
  }
  if (sub === 0x000E) {
    // Snoop/spy ack — client confirms it processed the snoop window.
    return;
  }
  if (sub === 0x0017) {
    // Codex of Wisdom (right-click "?" on UI elements). Layout: u32 cliloc.
    // Server may push back a 0xBF 0x17 with the help text — we just record
    // for telemetry.
    if (r.remaining >= 4) {
      const cliloc = r.readU32();
      state._lastCodexQuery = cliloc;
    }
    return;
  }
  if (sub === 0x0018) {
    // EnableMapDiff — modern client signals it understands map-patch
    // updates. We always send full-map data, so accept and ignore.
    return;
  }
  if (sub === 0x0021) {
    // ClearWeaponAbilities — client wants to drop both primary +
    // secondary special-move slots. Mirrors ServUO `WeaponAbility.ClearCurrentAbility`.
    const mob = state.mobile;
    if (mob) {
      mob._primaryAbility = null;
      mob._secondaryAbility = null;
    }
    return;
  }
  if (sub === 0x0024) {
    // UnknownF6 — modern-client interaction confirm. ServUO no-ops it.
    return;
  }
  if (sub === 0x002B) {
    // Audit #46 P2 — ChangeRace reply from client. Layout:
    //   raceId(u8) + sex(u8) + answer(u8)
    // Audit rev.9 P2 #1 — extended payload appended when the client
    // ships the full appearance picker:
    //   skinHue(u16) + hairId(u16) + hairHue(u16) + beardId(u16) + beardHue(u16)
    // The reader is length-tolerant: missing trailing fields default to 0.
    if (r.remaining < 3) return;
    const raceId = r.readU8();
    const sex    = r.readU8();
    const answer = r.readU8();
    let skinHue = 0, hairId = 0, hairHue = 0, beardId = 0, beardHue = 0;
    const appearance = r.remaining >= 10;
    if (appearance) {
      skinHue  = r.readU16();
      hairId   = r.readU16();
      hairHue  = r.readU16();
      beardId  = r.readU16();
      beardHue = r.readU16();
    }
    const mob = state.mobile;
    if (!mob || !answer) return;
    if (raceId < 1 || raceId > 3) return;
    // Pending flag: must have been server-armed (we set _pendingRaceChange
    // when sending the 0x2A prompt; without it this is a spoofed reply).
    if (!mob._pendingRaceChange) {
      state.sendSystemMessage?.('Race change is not currently available.');
      return;
    }
    const BODIES = {
      1: { male: 400, female: 401 },
      2: { male: 605, female: 606 },
      3: { male: 666, female: 667 },
    };
    const female = !!sex;
    const createRace = Math.max(0, Math.min(2, raceId - 1));
    const raceName = raceNameFromCreatorIndex(createRace);
    mob.female = female;
    assignRace(mob, raceName);
    mob.bodyId = mob.body = BODIES[raceId][female ? 'female' : 'male'];
    if (skinHue) mob.hue = normalizeCreatorSkinHue(createRace, skinHue);
    mob._pendingRaceChange = 0;
    // Audit rev.9 P2 #14 — re-equip paperdoll items into pack when they
    // no longer match the new race's slot map. Gargoyles can't wear
    // helmets / chest plate; humans/elves can't wear Wings. We move
    // mismatched items to the backpack instead of destroying them.
    try {
      const RACE_VALID_LAYERS = {
        1: new Set([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24]),
        2: new Set([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24]),
        // Gargoyle: drops helmet(6), face(12), feet(3), pants(4), legs(13).
        // Adds wings(24 reused for stomach? — keep generic full set; server
        //   side artwork filter happens in the equip path).
        3: new Set([1,2,5,7,8,9,10,11,14,15,16,17,18,19,20,21,22,23,24]),
      };
      const allowed = RACE_VALID_LAYERS[raceId] ?? RACE_VALID_LAYERS[1];
      const items = Array.from(mob.equipped?.values?.() ?? []);
      for (const it of items) {
        if (!it?.layer || allowed.has(it.layer)) continue;
        // Move to backpack — find the backpack item.
        const pack = mob.findBackpack?.();
        if (!pack) continue;
        try {
          mob.unequip?.(it.layer);
          pack.addItem?.(it);
        } catch { /* swallow item-state errors */ }
      }
    } catch { /* best-effort */ }
    applyRaceAppearance(state, createRace, female, appearance ? { hairId, hairHue, beardId, beardHue } : null);
    state.sendSystemMessage?.(`Race changed to ${['', 'Human', 'Elf', 'Gargoyle'][raceId]}.`);
    return;
  }
  if (sub === 0x002E) {
    // EquipMacro — Razor "equip last weapon" macro. Layout: u8 count +
    // count×u32 item serials. We pipe through the standard handleWearItem
    // for each (silently skips ones not in the player's pack).
    if (r.remaining < 1) return;
    const count = r.readU8();
    const mob = state.mobile;
    if (!mob) return;
    for (let i = 0; i < count; i++) {
      if (r.remaining < 4) break;
      const itemSerial = r.readU32() >>> 0;
      const item = state.ctx.world.items.get(itemSerial);
      if (item && item.parent === mob.serial && item.layer != null) {
        // Existing wear-item path — mob equips the layer.
        try { handleWearItemForce?.(state, item); }
        catch { /* fallback: stamp parent + layer */ setItemParent(state.ctx.world, item, mob.serial); }
      }
    }
    return;
  }
  if (sub === 0x002F) {
    // UnequipMacro — symmetrical to 0x2E. Strips items from the listed
    // layers + drops them into the player's pack.
    if (r.remaining < 1) return;
    const count = r.readU8();
    const mob = state.mobile;
    if (!mob) return;
    const pack = mob.equipment?.get?.(21);
    for (let i = 0; i < count; i++) {
      if (r.remaining < 1) break;
      const layer = r.readU8();
      const worn = mob.equipment?.get?.(layer);
      if (worn && pack) {
        setItemParent(state.ctx.world, worn, pack.serial >>> 0);
        worn.layer = null;
        mob.equipment.delete(layer);
      }
    }
    return;
  }
  if (sub === 0x0030) {
    // TargetByResourceMacro — equip-by-resource-type. Client sends:
    //   u16 sub=0x0030, u32 mobileSerial, u8 resourceType, u16 graphic
    // We resolve the first item in the player's pack matching
    // (graphic) and (resource hue) and equip it. Used by miners
    // who macro "equip by ore color" (valorite/agapite/gold/etc).
    if (r.remaining < 7) return;
    const _mobSer = r.readU32();
    const resourceType = r.readU8();
    const graphic = r.readU16();
    const mob = state.mobile;
    if (!mob) return;
    // ServUO `Resources` table: 0=iron, 1=dull, 2=shadow, 3=copper,
    // 4=bronze, 5=gold, 6=agapite, 7=verite, 8=valorite.
    const RESOURCE_HUE = [0, 0x0972, 0x0966, 0x097B, 0x0972, 0x08A5, 0x0979, 0x089F, 0x08AB];
    const wantHue = RESOURCE_HUE[resourceType] ?? 0;
    let found = null;
    for (const it of state.ctx.world.items.values()) {
      if (it.parent !== mob.serial) continue;
      if (it.itemId !== graphic) continue;
      if (wantHue && it.hue !== wantHue) continue;
      found = it; break;
    }
    if (found && found.layer != null) {
      // Already equipped? Bail to avoid double-equip.
      const cur = mob.equipment?.get?.(found.layer);
      if (cur !== found) {
        setItemParent(state.ctx.world, found, mob.serial);
      }
    }
    return;
  }
  if (sub === 0x002D) {
    // TargetedSpell — Razor/CUO macro that casts a spell with a target
    // pre-filled, skipping the cursor step. ServUO
    // `Misc/ProtocolExtensions.cs::OnTargetedSpell`. Layout:
    //   u16 sub=0x002D, u16 spellId, u32 targetSerial
    // Keep the intended target with this cast through the preparation
    // delay. Other skill/item cursors must not consume it.
    if (r.remaining < 6) return;
    const spellId = r.readU16();
    const targetSerial = r.readU32() >>> 0;
    try {
      dispatchCastFromMacro(state, spellId, { targetSerial });
    } catch (e) {
      console.error('[ext 0x2D TargetedSpell] failed:', e.message);
    }
    return;
  }
  if (sub === 0x0033) {
    // MultiBoatMoveRequest — modern UO clients steer a boarded multi through
    // this encoded command. Keep it on the classic protocol path; NodeUO's
    // optional channel is not required for sailing.
    if (r.remaining < 7 || !state.mobile) return;
    const playerSerial = r.readU32() >>> 0;
    const direction = r.readU8() & 0x07;
    const speedCode = r.readU8() & 0xff;
    r.readU8(); // protocol pad / movement sequence
    if (playerSerial && playerSerial !== (state.mobile.serial >>> 0)) return;

    const controller = state.ctx.boats ?? state.ctx.systems?.boatsRuntime;
    const world = state.ctx.world;
    let boat = state.mobile._boardedBoat
      ? world.items.get(state.mobile._boardedBoat >>> 0)
      : null;
    if (!boat?.boat) {
      for (const serial of world._boats ?? []) {
        const candidate = world.items.get(serial >>> 0);
        if (candidate?.boat?.riders?.has?.(state.mobile.serial >>> 0)) {
          boat = candidate;
          break;
        }
      }
    }
    if (!boat?.boat || !controller) {
      state.sendSystemMessage?.('You are not aboard a controllable boat.');
      return;
    }
    if (!controller.hasPilotRights?.(boat, state.mobile)) {
      state.sendSystemMessage?.('You lack the right to pilot this boat.');
      return;
    }
    state._supportsBoatMoving = true;
    const facing = ['N', 'N', 'E', 'E', 'S', 'S', 'W', 'W'][direction];
    if (!controller.setFacing?.(boat, facing)) {
      state.sendSystemMessage?.('The boat cannot turn in that space.');
      return;
    }
    if (speedCode === 4) return; // turn-only request
    const sailState = ({ 0: 'stop', 1: 'slow', 2: 'medium', 3: 'full' })[speedCode];
    if (!sailState || !controller.setSailState?.(boat, sailState)) {
      state.sendSystemMessage?.('Raise the anchor before making sail.');
    }
    return;
  }
  if (sub === 0x001E) {
    if (r.remaining < 4) return;
    handleHouseDesignRequest(state, r.readU32());
    return;
  }
  if (sub === 0x0040) {
    // KeyConfirm — client confirms it received our 0xC1 cliloc-key
    // packet. No-op.
    return;
  }

  // client-to-server acks we can ignore for MVP. Log unknowns when enabled.
  if (state.ctx.config.logPackets) {
    console.log(`[net#${state.id}] BF sub=0x${sub.toString(16)}`);
  }
}

// EquipMacro path: optional helper that wraps the standard wear-item
// handler when one is exported. Defensive bind — if the project ever
// stops exporting `handleWearItem`, the EquipMacro call falls back to
// just stamping the layer.
const handleWearItemForce = null;

function pushMovementHint(state, load = null) {
  if (!state?.mobile || !state.supportsNodeUO?.(NodeUOFeature.MovementHints)) return;
  const next = load ?? encumbrance(state.ctx.world, state.mobile, false);
  const signature = `${next.weight}:${next.capacity}:${Math.round(next.paceMultiplier * 1000)}:${next.overloaded ? 1 : 0}:${next.staminaCost}`;
  if (state._lastMovementHint === signature) return;
  state._lastMovementHint = signature;
  sendNodeUOEvent(state, {
    feature: NodeUOFeature.MovementHints, payload: next,
  });
}

function movementResolution(state, sequence, accepted, reason = '') {
  const mob = state.mobile;
  if (!mob) return false;
  return sendNodeUOFeature(state, {
    feature: 'movement.reconciliation', delivery: 'latest', ttlMs: 1500,
    replace: 'movement-reconciliation',
    payload: {
      inputSequence: sequence & 0xff, accepted: !!accepted,
      reason: String(reason).slice(0, 48), serverAt: Date.now(),
      position: { x: mob.x | 0, y: mob.y | 0, z: mob.z | 0,
        map: mob.map | 0, direction: mob.direction | 0 },
    },
  });
}

function rejectMovement(state, sequence, reason) {
  const mob = state.mobile;
  state.send(movementRej({ sequence, x: mob.x, y: mob.y, z: mob.z, direction: mob.direction }));
  movementResolution(state, sequence, false, reason);
}

function handleMovementReq(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) {
    trace('move', `net#${state.id}: rejected — stage=${state.stage} mobile=${!!state.mobile}`);
    return;
  }
  const r = new PacketReader(pkt);
  r.readU8();
  const direction = r.readU8();
  const sequence = r.readU8();
  r.readU32(); // fastWalk key (unused)
  trace('move', `net#${state.id} recv: dir=0x${direction.toString(16)} seq=${sequence} at=(${state.mobile.x},${state.mobile.y},${state.mobile.z})`);

  // Direction layout: low 3 bits = facing (0..7), 0x80 = running.
  // Bits 0x08/0x10/0x20/0x40 should always be zero — UO uses only the
  // facing nibble and the run flag. Any reserved bit set means a
  // previous over-reading packet drifted the framer into the middle
  // of a 0xB1 GumpResponse or similar, and what we're parsing as a
  // MovementReq is actually 7 bytes of foreign payload. Reject WITHOUT
  // snap-back so the player doesn't tele-back to their last spot every
  // time this happens (user report 2026-05-19 framer-drift wave on
  // gump button press). The framer's resync skip-1-byte path will
  // pick up the real packet on the next chunk.
  if ((direction & 0x78) !== 0) {
    if (!state._driftWarnAt || Date.now() - state._driftWarnAt > 5000) {
      console.warn(`[net#${state.id}] handleMovementReq: invalid direction byte 0x${direction.toString(16)} (reserved bits set) — likely framer drift; ignoring`);
      state._driftWarnAt = Date.now();
    }
    trace('move', `net#${state.id} REJECT: reserved bits in direction 0x${direction.toString(16)}`);
    return;
  }
  const running = (direction & 0x80) !== 0;
  const facing = direction & 0x07;

  const mob = state.mobile;
  const isGhost = !!mob.ghost;
  const load = encumbrance(state.ctx.world, mob, running);
  if (isGhost) {
    // Drop a previously negotiated overload delay on the first ghost step.
    load.paceMultiplier = 1;
    load.staminaCost = 0;
    load.overloaded = false;
    load.over = 0;
  }
  pushMovementHint(state, load);

  // Movement sequence ring-counter — ServUO uses an 8-bit sequence
  // number that increments per step (wraps 1..255, skip 0). We track
  // the last accepted seq and reject anything that's not the next in
  // sequence — replay protection. Bug-hunt #2 C3.
  const expected = ((state._lastMoveSeq | 0) + 1) & 0xff || 1;
  if (sequence !== 0 && sequence !== expected
      && state._lastMoveSeq != null) {
    // Out-of-order seq → snap-back + reset the counter. Don't disconnect
    // (a brief packet reorder over jittery WiFi can trip this).
    trace('move', `net#${state.id} REJECT seq: got=${sequence} expected=${expected}`);
    rejectMovement(state, sequence, 'sequence');
    // Recover to the incoming sequence so follow-up packets can continue
    // from `sequence + 1` instead of getting stuck in a permanent reject loop.
    state._lastMoveSeq = sequence;
    return;
  }
  state._lastMoveSeq = sequence;

  // The *previous accepted step* controls when the next one may start.
  // Using the incoming pace rejected a legal walk 200ms after a run and
  // allowed the next run to cut a 400ms walk in half. Turns and blocked
  // movement must not stamp a fresh cooldown or trigger movement effects.
  const accessLevel = state.account?.accessLevel;
  const isStaffMove = accessLevel === 'GM' || accessLevel === 'Admin' || accessLevel === 'Seer';
  const now = Date.now();
  let minDelta = 0;
  if (!isStaffMove && (mob.direction & 0x07) === facing) {
    if (now < (state._nextStepAt ?? 0)) {
      trace('move', `net#${state.id} REJECT speed: ${state._nextStepAt - now}ms early`);
      rejectMovement(state, sequence, 'speed');
      return;
    }
    const mounted = !isGhost && !!mob.mountedFrom;
    const sprinting = mounted && running && (mob._mountSprintUntil ?? 0) > now;
    const baseDelta = mounted ? (running ? (sprinting ? 65 : 90) : 180) : (running ? 180 : 380);
    const pace = !isGhost && state.supportsNodeUO?.(NodeUOFeature.MovementHints)
      ? load.paceMultiplier : 1;
    minDelta = Math.round(baseDelta * pace);
    const slowedUntil = Math.max(
      Number(mob._slowedUntil) || 0,
      Number(mob.slowedUntil) || 0,
    );
    if (slowedUntil > now) minDelta = Math.round(minDelta * 1.5);
    if ((Number(mob._chillSlowUntil) || 0) > now) {
      minDelta = Math.max(minDelta, Number(mob._chillStepMs) || 600);
    }
  }

  // Paralyzed players can't turn or move. Reject the request so the client
  // snaps back to its last known tile; the status-effects sweeper removes
  // 'paralyze' on expiry (or the player is cured).
  if (mob.effects?.some((e) => e.name === 'paralyze')
      || Math.max(Number(mob._paralyzedUntil) || 0, Number(mob.paralyzedUntil) || 0) > Date.now()) {
    trace('move', `net#${state.id} REJECT paralyzed`);
    rejectMovement(state, sequence, 'paralyzed');
    return;
  }
  // Whispering Rose daze (Mastery passive) — short 4 s mobility lock.
  // Unlike paralyze, daze doesn't block spell casting — only walking.
  if ((mob._dazedUntil ?? 0) > Date.now()) {
    trace('move', `net#${state.id} REJECT dazed`);
    rejectMovement(state, sequence, 'dazed');
    return;
  }
  // GM `[freeze` toggle — same wire effect as paralyze (rejection snaps
  // the client back) but persists until manually thawed by `[unfreeze`.
  if (mob.frozen) {
    rejectMovement(state, sequence, 'frozen');
    return;
  }
  // Audit #36 P1 #3 — ServUO `Spell.cs:346 CheckMovement` returns false
  // while the caster has an active cast bar. Was: any caster could
  // run freely during their cast — PvP kiting was trivial and PvE
  // bosses couldn't reliably hit a fleeing mage. Allow turning
  // (handled below) but reject actual displacement during the cast.
  // Staff (GM/Admin) bypass for testing.
  const isStaff = state.account?.accessLevel === 'GM'
               || state.account?.accessLevel === 'Admin';
  if (!isStaff && mob._castTimer && (mob.direction & 0x07) === facing) {
    trace('move', `net#${state.id} REJECT casting`);
    rejectMovement(state, sequence, 'casting');
    state.sendSystemMessage?.('You cannot move while casting.');
    return;
  }

  // If we're just turning in place (different facing than current), no move.
  if ((mob.direction & 0x07) !== facing) {
    mob.direction = direction;
    state.send(movementAck(sequence, mob.notoriety));
    movementResolution(state, sequence, true, 'turn');
    notifyMobileMovement(state, mob);
    trace('move', `net#${state.id} ACK turn-only: now facing ${facing}`);
    return;
  }

  // ServUO WeightOverloading: an overloaded player pays a steep stamina
  // cost per attempted step and cannot move when that would reach zero.
  // Use hundredths for ordinary movement. Pathfinder's 20% discount
  // otherwise disappears when rounding the cost of each single tile.
  let costUnits = 0;
  if (!isStaff && !isGhost) {
    const units = Math.round(load.staminaCost * 100);
    costUnits = (mob._stepStaminaUnits | 0)
      + (running && mob.specializations?.allocations ? specializations.staminaCost(mob, units) : units);
    if (load.overloaded && (mob.stam ?? 0) <= Math.floor(costUnits / 100)) {
      mob._stepStaminaUnits = 0;
      mob.stam = 0;
      state.ctx.world.markMobileVitals?.(mob);
      state.send(staminaUpdate({ serial: mob.serial, current: 0, max: mob.stamMax ?? 50 }));
      rejectMovement(state, sequence, 'overloaded');
      if (!mob._overloadMessageAt || Date.now() - mob._overloadMessageAt > 3000) {
        state.sendSystemMessage?.(`You are too fatigued to move under this load (${load.weight}/${load.capacity} stones).`);
        mob._overloadMessageAt = Date.now();
      }
      return;
    }
    if (!load.overloaded && (mob.stam ?? 0) <= 0) {
      rejectMovement(state, sequence, 'fatigued');
      state.sendSystemMessage?.(mob.mountedFrom
        ? 'Your mount is too fatigued to move.'
        : 'You are too fatigued to move.');
      return;
    }
  }

  // Compute the target tile and ask the walkability resolver what z we'd
  // land on. A null result means the step is blocked — we reject and snap
  // the client back to its last known position.
  const [dx, dy] = DIRECTION_DELTAS[facing];
  const nx = (mob.x + dx) & 0xffff;
  const ny = (mob.y + dy) & 0xffff;
  const nz = resolveStep(mob.map, mob.x, mob.y, mob.z, nx, ny);
  if (nz == null) {
    trace('move', `net#${state.id} REJECT walkability: target=(${nx},${ny}) from=(${mob.x},${mob.y},${mob.z}) blocked`);
    rejectMovement(state, sequence, 'blocked');
    return;
  }
  // Region precondition gates must run before committing the step. Running
  // them from onEnter was too late: the player had already moved, streamed
  // visibility and triggered tile scripts. Only check an actual boundary
  // crossing so ordinary movement inside a gated region stays O(1).
  const regionRegistry = state.ctx?.regions;
  const accessGates = state.ctx?.systems?.preventInaccess;
  if (regionRegistry?.primary && accessGates?.check) {
    const currentRegion = regionRegistry.primary(mob.map, mob.x, mob.y);
    const destinationRegion = regionRegistry.primary(mob.map, nx, ny);
    if (destinationRegion && destinationRegion !== currentRegion) {
      const access = accessGates.check(mob, destinationRegion);
      if (access !== true && access?.ok === false) {
        rejectMovement(state, sequence, 'region-access');
        if (access.reason) state.sendSystemMessage?.(access.reason);
        return;
      }
    }
  }
  trace('move', `net#${state.id} ACK step: (${mob.x},${mob.y},${mob.z}) -> (${nx},${ny},${nz})`);
  // PHASE BQ: capture pre-step tile so the lifecycle dispatcher can fire
  // onWalkOff for the source and onWalkOn for the destination — the
  // hooks that drive spike-traps, pressure plates, teleporter pads.
  const fromTile = { x: mob.x, y: mob.y, z: mob.z, map: mob.map };
  if (state._activeSkillUse?.interruptOnMove) interruptSkillUse(state, 'movement');
  const oldZ = mob.z;
  const prevX = mob.x;
  const prevY = mob.y;
  mob.x = nx;
  mob.y = ny;
  mob.z = nz;
  mob.direction = direction;
  mob._lastMoveAt = now;
  state._nextStepAt = now + minDelta;
  // Archery draw reset — ServUO `BaseRanged.OnSwingMobile` re-arms the
  // draw timer whenever the wielder moves. Combat tick gates ranged
  // swings on `_archeryDrawUntil`. Cheap stamp, no allocation.
  if ((mob._weapon?.range ?? 1) > 1
      && state.queuedAbility !== 'moving-shot'
      && (Number(mob._movingShotUntil) || 0) <= Date.now()) {
    mob._archeryDrawUntil = Date.now() + 1000;
  }
  // Re-bucket the mobile in the sector index. No-op when staying in the
  // same 8×8 sector (cheap key compare).
  state.ctx?.world?.sectors?.moveMobile(mob);
  // Ack the accepted step before any visibility/region/script fan-out.
  // Sector crossing can stream dozens of items/mobiles; placing 0x22 after
  // that backlog made clients hit their 3s movement watchdog even though
  // the step was already committed server-side.
  state.send(movementAck(sequence, mob.notoriety));
  checkTradeRange(state);
  movementResolution(state, sequence, true, 'step');
  // Stream items + mobs newly entering visibility range, and 0x1D
  // removeEntity for those leaving. Without this, items spawned past
  // the initial visibility window (e.g. `[createworld` decorations on
  // the horizon after a fresh login or `[go` teleport) never reach the
  // client until they teleport away and back, which made doors, signs, and
  // decorations disappear while walking beyond the initial view.
  streamVisibilityDelta(state, mob, prevX, prevY);
  // Region OnEnter / OnLeave dispatch — ServUO `Region.OnEnter` is the
  // canonical hook for town guards, region greetings, anti-PvP zones,
  // music swap, etc. Server parity #7 P1: hooks existed but `updateRegion`
  // was never called from any movement path. Fire it now.
  try {
    const regions = state.ctx?.regions;
    const dispatcher = state.ctx?.regionOnEnter;
    if (regions?.primary && dispatcher?.updateRegion) {
      dispatcher.updateRegion(
        mob,
        (m) => regions.primary(m.map, m.x, m.y)?.name ?? null,
        { world: state.ctx.world, ctx: state.ctx },
      );
    }
  } catch (e) { console.error('[net] region dispatch failed:', e); }
  // Z-correction echo: 0x22 movementAck carries no z field, and the
  // client's local standing-Z resolver may diverge from ours when
  // statics are partially loaded or tiledata flags differ. Whenever
  // the step changed elevation, push a self-targeted 0x77 mobileMoving
  // so the client snaps the avatar to authoritative z without waiting
  // for the next cross-client broadcast. Mirrors what ServUO ends up
  // doing implicitly on the next tick when the player turns.
  if (nz !== oldZ) {
    state.send(mobileMoving({
      serial: mob.serial, body: mob.body,
      x: mob.x, y: mob.y, z: mob.z,
      direction: mob.direction, hue: mob.hue,
      flags: mob.flags ?? 0, notoriety: mob.notoriety,
    }));
  }
  // Debit only accepted displacements. Pause passive regeneration while
  // actually running, never on turns or a failed attempt at zero stamina.
  if (!isStaff && !isGhost && (mob.stam ?? 0) > 0) {
    if (running) mob._staminaRecoveryAt = now + 1000;
    mob._stepStaminaUnits = costUnits % 100;
    const cost = Math.floor(costUnits / 100);
    const before = mob.stam | 0;
    mob.stam = Math.max(0, before - cost);
    if (mob.stam !== before) {
      state.ctx.world.markMobileVitals?.(mob);
      state.send(staminaUpdate({
        serial: mob.serial, current: mob.stam, max: mob.stamMax ?? 50,
      }));
    }
  }
  state.ctx.laboratory?.course?.step(mob,fromTile,running,now);
  dispatchTileWalkEvents(state.ctx.world, mob, fromTile,
    { x: nx, y: ny, z: nz, map: mob.map });

  // Stealth — if the player is moving while hidden, consume one stealth
  // step. When the budget runs out, drop the hidden flag so nearby clients
  // see them again. Without this, hide+move was permanent invisibility.
  let revealed = false;
  if (mob.hidden) {
    if ((mob.stealthSteps | 0) > 0) {
      mob.stealthSteps -= 1;
    } else {
      // Out of stealth budget — reveal. Inline the same broadcast the
      // _visibility.reveal() helper does (we can't reach that script-side
      // module from a server handler without a circular import).
      mob.hidden = false;
      mob.flags = (mob.flags | 0) & ~0x80;
      revealed = true;
      state.sendSystemMessage?.('You are no longer hidden.');
    }
  }

  notifyMobileMovement(state, mob, revealed);
}

// A stationary observer still needs a complete 0x78 on entry and a 0x1D
// on exit. Include the one-tile fringe left behind by a normal step.
function notifyMobileMovement(state, mob, revealed = false) {
  const world = state.ctx.world;
  const serial = mob.serial >>> 0;
  let incoming;
  const movingPkt = mobileMoving({
    serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
    direction: mob.direction, hue: mob.hue, flags: mob.flags, notoriety: mob.notoriety,
  });
  for (const other of nearbyClients(world, mob, mob, MAX_UPDATE_RANGE + 1)) {
    const viewer = other.client;
    const seen = viewer._visibleMobiles;
    if (mob.hidden || !inRange(other, mob, clientUpdateRange(viewer))) {
      if (seen?.delete(serial)) {
        if (viewer.sendRemove) viewer.sendRemove(serial);
        else viewer.send(removeEntity(serial));
      }
      continue;
    }
    if (revealed || (seen && !seen.has(serial))) {
      incoming ??= mobileIncoming({
        serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
        direction: mob.direction, hue: mob.hue, flags: mob.flags,
        notoriety: mob.notoriety, equipment: equipmentFor(world, mob),
      });
      viewer.send(incoming);
      seen?.add(serial);
    } else if (typeof viewer.sendEntityDelta === 'function') viewer.sendEntityDelta(serial, 1, movingPkt);
    else viewer.send(movingPkt);
  }
}

const DIRECTION_DELTAS = [
  [ 0, -1], // 0 N
  [ 1, -1], // 1 NE
  [ 1,  0], // 2 E
  [ 1,  1], // 3 SE
  [ 0,  1], // 4 S
  [-1,  1], // 5 SW
  [-1,  0], // 6 W
  [-1, -1], // 7 NW
];

function handleUnicodeSpeech(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const r = new PacketReader(pkt);
  r.readU8(); r.readU16();     // opcode + length
  const type = r.readU8();
  const hue = r.readU16();
  const font = r.readU16();
  const lang = r.readAsciiFixed(4);
  // If type has high bit set, keywords follow (ignored for MVP).
  let text;
  // Bug-hunt #8 #7: ServUO + CUO cap player speech at 128 unicode chars.
  // The reader was unbounded — a 64 KB unicode burst gets re-broadcast
  // via the sector fan-out to every nearby player (Nx amplification).
  // Cap defensively here.
  const MAX_SPEECH_CHARS = 128;
  if ((type & 0xC0) !== 0) {
    text = r.readUnicodeNull(MAX_SPEECH_CHARS);
  } else {
    text = r.readUnicodeNull(MAX_SPEECH_CHARS);
  }
  processPlayerSpeech(state, { type, hue, font, lang, text });
}

function vendorSpeechIntent(text, vendor) {
  const lcText = String(text ?? '').trim().toLowerCase();
  if (!lcText) return null;
  const name = vendor?.name ? String(vendor.name).trim().toLowerCase() : '';
  return (
    lcText.includes('vendor buy') || lcText.includes('shop buy') ||
    lcText === 'buy' || lcText.endsWith(' buy') ||
    (name && lcText.includes(`${name} buy`))
  ) ? 'buy'
    : (
      lcText.includes('vendor sell') || lcText.includes('shop sell') ||
      lcText === 'sell' || lcText.endsWith(' sell') ||
      (name && lcText.includes(`${name} sell`))
    ) ? 'sell' : null;
}

function tryOpenVendorFromSpeech(state, speaker, text, hue = 0x03B2) {
  const world = state.ctx?.world;
  // Living vendors cannot understand ghost speech and a dead player must not
  // be able to invoke the direct buy/sell fast path. NPCs which explicitly
  // understand ghosts still receive the (per-listener) speech queue below.
  if (!world || speaker?.ghost || speaker?.dead || (speaker?.hp ?? 1) <= 0) return 0;
  let best = null;
  let bestIntent = null;
  let bestDist = Infinity;
  for (const mob of nearbyMobiles(world, speaker, speaker, 18)) {
    if (mob.client) continue;
    if (!vendors.get(mob.serial)) continue;
    const intent = vendorSpeechIntent(text, mob);
    if (!intent) continue;
    const dist = Math.max(Math.abs((mob.x | 0) - (speaker.x | 0)), Math.abs((mob.y | 0) - (speaker.y | 0)));
    if (dist < bestDist) {
      best = mob;
      bestIntent = intent;
      bestDist = dist;
    }
  }
  if (!best) return 0;
  const opened = bestIntent === 'buy'
    ? vendors.openBuy(state, best.serial)
    : vendors.openSell(state, best.serial);
  if (!opened) return 0;

  const line = bestIntent === 'buy'
    ? 'Pleasure doing business — what shall I sell you?'
    : 'Show me what you have for sale.';
  const pkt = unicodeMessage({
    serial: best.serial, graphic: best.body,
    type: 0, hue, name: best.name, text: line,
  });
  for (const viewer of nearbyClients(world, best, null, 18)) {
    viewer.client.send(pkt);
  }
  return best.serial >>> 0;
}

function speechRange(type) {
  switch (type & 0x3f) {
    case 8: return 1;  // whisper
    case 9: return 18; // yell
    default: return 15;
  }
}

function mutateGhostSpeech(text, seed = 0) {
  let out = '';
  let index = seed | 0;
  for (const ch of String(text ?? '')) {
    if (/\s/u.test(ch)) out += ch;
    else out += ((index++ & 1) === 0 ? 'O' : 'o');
  }
  return out;
}

function canHearGhostSpeech(listener, now = Date.now()) {
  if (!listener) return false;
  if (listener.ghost || listener.dead || (listener.hp ?? 1) <= 0) return true;
  if (listener.canHearGhosts || (listener._spiritSpeakUntil ?? 0) > now) return true;
  // Healer templates may be spawned after the healer script's load-time
  // normalization pass. Their role alone must make ghost requests audible.
  if ([listener.kind, listener.npcKind, listener.npcRole, listener.aiBehavior]
    .some((role) => /^(?:healer|wandering-healer)$/i.test(String(role ?? '')))) return true;
  if (hasEffect(listener, 'spiritspeak')) return true;
  const access = listener.client?.account?.accessLevel ?? listener.accessLevel;
  return access === 'GM' || access === 'Admin' || access === 'Seer';
}

function processPlayerSpeech(state, { type = 0, hue = 0x03B2, font = 3, lang = 'ENU', text = '' } = {}) {
  void font; void lang;
  text = String(text ?? '').slice(0, 256);

  const mob = state.mobile;
  const ghostSpeaker = !!(mob?.ghost || mob?.dead || (mob?.hp ?? 1) <= 0);
  const range = speechRange(type);

  // Command prefix: `[cmd args` (GM) or `.cmd args` (user). Dispatch instead
  // of broadcasting as speech.
  // Never put credentials from `[account create user password` into trace
  // files. Traces are operational artefacts and are commonly attached to bug
  // reports, so redaction must happen before either speech or command logging.
  const tracedText = (text.startsWith('[') || text.startsWith('.'))
    ? `${text[0]}${redactCommandForLog(text.slice(1))}`
    : text;
  trace('speech', `net#${state.id} text=${JSON.stringify(tracedText)} type=0x${type.toString(16)}`);
  if (text && (text.startsWith('[') || text.startsWith('.'))) {
    const line = text.slice(1);
    trace('cmd', `net#${state.id} dispatch line=${JSON.stringify(redactCommandForLog(line))} access=${state.account?.accessLevel}`);
    const handled = state.ctx.commands.dispatch(line, {
      sender: mob, state, world: state.ctx.world,
    });
    trace('cmd', `net#${state.id} dispatch handled=${handled}`);
    if (!handled) state.sendSystemMessage(`Unknown command: ${line.split(/\s+/)[0]}`);
    return;
  }

  // Channel chat: `/channelName message` — fanout to channel members
  // only, no overhead text. Mirrors ServUO's `Chat.cs` send path. The
  // `/help` shortcut joins+broadcasts to the Help channel; `/list`
  // dumps available channels; `/join name` / `/leave name` toggle.
  if (text && text.startsWith('/')) {
    const handled = handleChannelCommand(state, mob, text);
    if (handled) return;
  }

  // Quest-conversation advance — server parity #6. A player who started
  // a conversation by double-clicking an MLQuest NPC carries a session
  // ref in `state.questConvo[npc.serial]`; their next utterance routes
  // to `advanceConversation` so the dialogue tree can branch. We search
  // for the nearest such NPC that has an open session.
  try {
    const convo = state.ctx?.systems?.questConversation;
    if (convo?.advanceConversation && state.questConvo) {
      for (const npcSerialStr of Object.keys(state.questConvo)) {
        const npcSerial = parseInt(npcSerialStr, 10);
        const npc = state.ctx.world.mobiles.get(npcSerial);
        if (!npc || npc.map !== mob.map) continue;
        const d = Math.max(Math.abs(npc.x - mob.x), Math.abs(npc.y - mob.y));
        if (d > 4) continue;
        if (ghostSpeaker && !canHearGhostSpeech(npc)) continue;
        const payload = convo.advanceConversation({ playerState: state, npc, input: text });
        if (payload?.text) {
          const rich = state._nodeUONpcDialog;
          if (rich?.npcSerial === (npc.serial >>> 0)
              && state.supportsNodeUO?.(NodeUOFeature.NpcDialog)) {
            npcDialogs().refreshConversation(state, npc, payload, rich.requestId);
          } else {
            state.sendSystemMessage?.(payload.text);
          }
          break;
        }
      }
    }
  } catch (e) { console.error('[net] quest-conversation advance threw:', e); }

  // Pet keyword commands — UO classic "all follow", "all stay", "all
  // attack" etc. Routes to the same `[pet <cmd>` admin command so
  // there's a single code path. We still broadcast the speech so
  // bystanders see "<player> says: all follow".
  if (!ghostSpeaker && text && /^all\s+(follow|stay|guard|attack|kill|release|come|stop|wait)\s*$/i.test(text)) {
    const spoken = text.toLowerCase().split(/\s+/)[1];
    const sub = spoken === 'come' ? 'follow'
      : (spoken === 'kill' ? 'attack' : ((spoken === 'stop' || spoken === 'wait') ? 'stay' : spoken));
    state.ctx.commands.dispatch?.(`pet ${sub}`, {
      sender: mob, state, world: state.ctx.world,
    });
  }

  const msg = unicodeMessage({
    serial: mob.serial, graphic: mob.body, type: type & 0x3F, hue, name: mob.name, text,
  });
  // Echo the original to the speaker. Every listener gets a packet chosen by
  // the server: dead listeners and living Spirit Speak users understand it;
  // other living clients receive only cadence-preserving ghost syllables.
  // Keeping this decision server-side also preserves compatibility with
  // unmodified UO clients and external emulators.
  state.send(msg);
  let ghostMsg = null;
  let ghostText = null;
  const getGhostText = () => ghostText ??= mutateGhostSpeech(text, mob.serial);
  const getGhostMessage = () => ghostMsg ??= unicodeMessage({
    serial: mob.serial, graphic: mob.body, type: type & 0x3F, hue,
    name: mob.name, text: getGhostText(),
  });
  for (const other of nearbyClients(state.ctx.world, mob, mob, range)) {
    other.client.send(ghostSpeaker && !canHearGhostSpeech(other) ? getGhostMessage() : msg);
  }
  try {
    state.ctx?.events?.emit?.('speech', { speaker: mob, state, text, hue, type });
  } catch (e) { console.error('[net] speech event threw:', e); }
  transmitCommunicationCrystals(state, mob, text);
  const handledVendorSerial = tryOpenVendorFromSpeech(state, mob, text, hue);

  // PHASE AG/AY/BH — push speech into nearby NPCs' `_heardSpeech` queue
  // so AI behaviours can react on their next tick.
  //
  // Three layers of filtering keep the broadcast cheap:
  //   1. `_listensToSpeech === true` — flag set by banker/trainer/etc
  //      to opt in. Without this, EVERY non-client mob (orcs, rats,
  //      dragons) accumulated chat with no consumer (PHASE AY #15).
  //   2. Optional keyword subscription — `_speechKeywords` array on
  //      the mob. When set, the speech is pushed only when the
  //      lower-cased text contains at least one entry (substring
  //      match). Behaviours that already do their own keyword scan
  //      can skip this by leaving the field undefined; PHASE BH wires
  //      banker/trainer/town-crier to declare their keywords so we
  //      stop pushing pure noise.
  //   3. Distance + map filter — same 18-tile bound as visibility.
  //
  // Drop OLDEST when overflowing (PHASE AT #10): AI consumes via
  // shift(), so keeping the latest 16 utterances mirrors the FIFO.
  // A single utterance may reach several bank tellers. Share one receipt
  // so only one listener can debit the account for a given request.
  const bankReceipt = /^(?:withdraw|check)\s+\d+\s*$/i.test(text) ? {} : null;
  const queueForNpc = (other) => {
    if (!other || other === mob || other.client) return;
    if ((other.serial >>> 0) === handledVendorSerial) return;
    if (!other._listensToSpeech) return;
    if (other.map !== mob.map) return;
    if (Math.abs(other.x - mob.x) > range || Math.abs(other.y - mob.y) > range) return;
    const heardText = ghostSpeaker && !canHearGhostSpeech(other) ? getGhostText() : text;
    const lcText = String(heardText ?? '').toLowerCase();
    const keywords = other._speechKeywords;
    if (Array.isArray(keywords) && keywords.length > 0) {
      let hit = false;
      for (const k of keywords) {
        if (typeof k === 'string' && lcText.includes(k)) { hit = true; break; }
      }
      if (!hit) return;
    }
    other._heardSpeech ??= [];
    other._heardSpeech.push({ speaker: mob, text: heardText, hue, receipt: bankReceipt });
    while (other._heardSpeech.length > 16) other._heardSpeech.shift();
  };
  // Sector-aware fan-out — walks only mobile buckets in the 18-tile
  // earshot radius instead of all 11.7k mobiles. Speech is one of the
  // highest-frequency events (player chat + NPC barks); the old full
  // walk dominated handler-tick on populated shards. Bug-hunt #2 B7.
  const w = state.ctx.world;
  const sectors = w.sectors;
  if (sectors?.mobileSerialsNear) {
    for (const s of sectors.mobileSerialsNear(mob.map, mob.x, mob.y, range)) {
      queueForNpc(w.mobiles.get(s));
    }
    return;
  }
  for (const other of w.mobiles.values()) {
    queueForNpc(other);
  }
}

function redactCommandForLog(line) {
  const parts = String(line ?? '').trim().split(/\s+/);
  const command = parts[0]?.toLowerCase();
  const subcommand = parts[1]?.toLowerCase();
  if (command === 'account' && ['create', 'password', 'setpassword', 'passwd'].includes(subcommand)) {
    return `${parts.slice(0, 3).join(' ')} [REDACTED]`;
  }
  return String(line ?? '');
}

function transmitCommunicationCrystals(state, speaker, text) {
  if (!speaker || !text || (text.startsWith('[') || text.startsWith('.') || text.startsWith('/'))) return;
  const world = state.ctx?.world;
  if (!world?.items) return;
  const candidates = [];
  const direct = world._childrenByParent?.get?.(speaker.serial);
  if (direct) {
    for (const serial of direct) {
      const it = world.items.get(serial);
      if (it?.crystalKind === 'broadcast') candidates.push(it);
    }
  }
  for (const it of nearbyItems(world, speaker, 2)) {
    if (it?.crystalKind === 'broadcast') candidates.push(it);
  }
  const seen = new Set();
  for (const crystal of candidates) {
    if (!crystal?.crystalActive || seen.has(crystal.serial)) continue;
    seen.add(crystal.serial);
    const receivers = Array.isArray(crystal.crystalReceivers) ? crystal.crystalReceivers : [];
    if (receivers.length === 0) continue;
    for (const serial of [...receivers]) {
      if ((crystal.crystalCharges | 0) <= 0) {
        crystal.crystalActive = false;
        crystal.itemId = 0x1ED0;
        break;
      }
      const receiver = world.items.get(serial >>> 0);
      if (!receiver) {
        crystal.crystalReceivers = receivers.filter((s) => (s >>> 0) !== (serial >>> 0));
        continue;
      }
      if (!receiver.crystalActive) continue;
      crystal.crystalCharges = Math.max(0, (crystal.crystalCharges | 0) - 1);
      const line = `Crystal: ${speaker.name ?? 'Someone'} says ${text}`;
      const root = rootMobileForItem(world, receiver);
      if (root?.client?.sendSystemMessage) {
        root.client.sendSystemMessage(line, 0x2B2);
        continue;
      }
      const pkt = unicodeMessage({
        serial: receiver.serial,
        graphic: receiver.itemId,
        type: 0,
        hue: 0x2B2,
        font: 3,
        name: 'Crystal',
        text: line,
      });
      for (const viewer of nearbyClients(world, receiver, null, 18)) viewer.client.send(pkt);
    }
  }
}

function rootMobileForItem(world, item) {
  let parent = item?.parent;
  for (let i = 0; i < 32 && parent != null; i++) {
    const mob = world.mobiles.get(parent >>> 0);
    if (mob) return mob;
    const container = world.items.get(parent >>> 0);
    if (!container) return null;
    parent = container.parent;
  }
  return null;
}

function nudgeItemProperties(state, item) {
  const provider = state?.ctx?.propertyProvider;
  if (!provider || !item) return;
  try {
    state.ctx?.world?.observeProperties?.(state, item.serial);
    const result = provider(item.serial, state);
    if (result?.entries) properties.nudge(state, item.serial, properties.computeHash(result.entries));
  } catch { /* OPL refresh is advisory; mutation already committed */ }
}

// ---- Pickup / Drop (0x07 / 0x08) -------------------------------------------
//
// Minimal ground-item pickup-and-drop. The held item lives on `state.heldItem`
// (hidden from the world; broadcast 0x1D to nearby clients when picked up and
// 0xF3 to nearby clients when dropped).

const PICKUP_RANGE = 3; // Chebyshev tile distance; ServUO uses 3 for ground.

function syncMobileEquipmentIndex(world, mob) {
  if (!world || !mob) return;
  const map = mob.equipment instanceof Map ? mob.equipment : new Map();
  map.clear();
  const arr = [];
  const idx = world._childrenByParent?.get?.(mob.serial);
  const iter = idx
    ? Array.from(idx, (s) => world.items.get(s)).filter(Boolean)
    : [...world.items.values()].filter((it) => it.parent === mob.serial);
  for (const it of iter) {
    const layer = it.layer | 0;
    if (layer <= 0) continue;
    map.set(layer, it);
    if (layer !== 21 && layer !== 0x1D) arr.push(it);
  }
  mob.equipment = map;
  mob._equipment = arr;
  const right = map.get(1);
  const left = map.get(2);
  const weapon = right?.weapon ? right : left?.weapon ? left : null;
  if (weapon) {
    mob._weapon = { ...weapon.weapon, slayer: weapon.slayer };
    mob._weaponSerial = weapon.serial;
  } else {
    mob._weapon = null;
    mob._weaponSerial = 0;
  }
  mob._hasShield = !!left?.shield;
  mob._dualWield = Boolean(right?.weapon && left?.weapon && !left?.shield);
  markAttrDirty(mob);
}

function removeEquippedIndexItem(mob, item) {
  if (!mob || !item) return;
  if (mob.equipment instanceof Map && item.layer) {
    const cur = mob.equipment.get(item.layer | 0);
    if (cur?.serial === item.serial) mob.equipment.delete(item.layer | 0);
  }
  if (Array.isArray(mob._equipment)) {
    mob._equipment = mob._equipment.filter((it) => it?.serial !== item.serial);
  }
  if ((mob._weaponSerial >>> 0) === (item.serial >>> 0)) {
    mob._weapon = null;
    mob._weaponSerial = 0;
  }
  markAttrDirty(mob);
}

function handlePickUp(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const serial = r.readU32();
  const amount = r.readU16();
  const requestedAmount = Math.max(1, amount | 0);

  const item = state.ctx.world.items.get(serial);
  if (!item || !(item.movable ?? true)) {
    state.send(bounce(0x00)); // CannotLift
    return;
  }
  if (item.accountBound) {
    const actorAccount = String(state.accountName ?? state.account?.username
      ?? state.mobile.accountName ?? '').trim().toLowerCase();
    const ownerAccount = String(item.boundAccount ?? '').trim().toLowerCase();
    if (ownerAccount && actorAccount && ownerAccount !== actorAccount) {
      state.send(bounce(0x00));
      state.sendSystemMessage?.('That item is bound to another account.');
      return;
    }
  }
  // Pickup paths:
  //   - Ground (parent == null): map+range check.
  //   - Equipped on self (parent == self mob serial && layer > 0): always
  //     allowed — the client just dragged it off their own paperdoll. Without
  //     this branch the item fell into the "container that isn't open" check
  //     below and was rejected with bounce(0x02), which is what made
  //     unequipping silently fail.
  //   - Container: must have that container open.
  const isWornBySelf = item.parent === state.mobile.serial && (item.layer ?? 0) > 0;
  // Enforce player capacity as well as per-container capacity. The old
  // drop handler guarded bank/bag limits but the lift path never checked
  // Mobile.MaxWeight, so players could pick an unlimited world pile and
  // only the status gump noticed. Moving an item already inside one's own
  // backpack/equipment does not add weight and stays allowed.
  let alreadyCarried = false;
  let ancestor = item;
  for (let hop = 0; hop < 16 && ancestor; hop++) {
    if ((ancestor.parent >>> 0) === (state.mobile.serial >>> 0)) {
      alreadyCarried = true;
      break;
    }
    ancestor = state.ctx.world.items.get(ancestor.parent);
  }
  if (!alreadyCarried) {
    const fullPileWeight = pileWeight(item);
    const stackAmount = Math.max(1, item.amount ?? 1);
    let addedWeight = fullPileWeight * (Math.min(stackAmount, requestedAmount) / stackAmount);
    if (item.gumpId) addedWeight += totalContainerWeight(state.ctx.world, item.serial);
    if (!canCarry(state.ctx.world, state.mobile, addedWeight)) {
      const load = encumbrance(state.ctx.world, state.mobile);
      state.send(bounce(0x00));
      state.sendSystemMessage?.(
        `That is too heavy. You carry ${load.weight}/${load.capacity} stones (+${Math.ceil(addedWeight)}).`,
      );
      pushMovementHint(state, load);
      return;
    }
  }
  // Both virtual windows are visible, but only the owner may withdraw
  // a top-level offer. Nested changes would bypass acceptance resets.
  const offer = enclosingTrade(state.ctx.world, item, tradeByContainer);
  if (offer) {
    const owner = item.parent === offer.containerA ? offer.a : item.parent === offer.containerB ? offer.b : null;
    if (owner !== state) {
      state.send(bounce(0x00));
      state.sendSystemMessage?.('Only the owner can withdraw an offer. Remove bags before editing them.');
      return;
    }
  }
  // House lockdown ACL — owner / co-owner can move, anyone else gets
  // bounced. ServUO BaseHouse.IsLockedDown. We check the item AND
  // walk the parent chain (an item in a bag in a secure container
  // inherits the lockdown). Bug-hunt #2 A1+A2.
  if (item.movable !== false) {
    const houseReg = state.ctx?.houses ?? state.ctx?.systems?.houses;
    if (houseReg?.canMoveLockdown) {
      let lockedHouse = null;
      let cur = item;
      for (let hop = 0; hop < 8 && cur; hop++) {
        if (cur.x != null && cur.y != null && cur.map != null) {
          const h = houseReg.houseAt?.(cur.x, cur.y, cur.map);
          if (h && (h.lockdowns?.has?.(cur.serial >>> 0)
                 || h.secures?.has?.(cur.serial >>> 0))) {
            lockedHouse = h;
            break;
          }
        }
        if (cur.parent == null) break;
        cur = state.ctx.world.items.get(cur.parent);
      }
      if (lockedHouse) {
        // canMoveLockdown only matches the item's own serial; for
        // nested children we already found the locked root via the
        // walk above, so check the role directly.
        const role = houseReg.roleOf?.(lockedHouse, state.mobile.serial);
        if (role !== 'owner' && role !== 'coowner') {
          state.send(bounce(0x00));
          state.sendSystemMessage?.('That is locked down — only the house owner may move it.');
          return;
        }
      }
    }
  }
  if (item.parent == null) {
    if (item.map !== state.mobile.map) {
      state.send(bounce(0x02));
      return;
    }
    const dx = Math.abs(item.x - state.mobile.x);
    const dy = Math.abs(item.y - state.mobile.y);
    if (Math.max(dx, dy) > PICKUP_RANGE) {
      state.send(bounce(0x01));
      return;
    }
  } else if (isWornBySelf) {
    // Allowed.
  } else if (!state.openContainers.has(item.parent)) {
    // Same exception handleDrop uses: a container worn by the player counts
    // as implicitly open. Without this, picking an item out of the docked
    // pinned backpack window — which the user never explicitly double-clicks
    // open — bounced with 0x02 and the user couldn't move ANYTHING out of
    // their backpack until they manually used it.
    const parentItem = state.ctx.world.items.get(item.parent);
    const parentWornBySelf = !!parentItem
      && parentItem.parent === state.mobile.serial
      && (parentItem.layer ?? 0) > 0;
    if (!parentWornBySelf) {
      state.send(bounce(0x02));
      return;
    }
  }

  const wasInContainer = item.parent != null && !isWornBySelf;
  // Check all containing bags once, including stale, already-open windows.
  if (wasInContainer) {
    let parent = state.ctx.world.items.get(item.parent);
    for (let hop = 0; parent; hop++) {
      if (parent.locked || hop >= 64) {
        state.send(bounce(0x05));
        state.sendSystemMessage?.('That container is locked.');
        return;
      }
      if ((parent.lootLockUntil || parent.itemId === 0x2006) && !canLootCorpse(state.ctx.world, parent, state.mobile)) {
        state.send(bounce(0x00));
        state.sendSystemMessage?.('That belongs to someone else.');
        return;
      }
      if (parent.itemId === 0x2006 && !canLiftCorpseItem(state, parent, item)) {
        state.send(bounce(0x01));
        return;
      }
      parent = parent.parent == null ? null : state.ctx.world.items.get(parent.parent);
    }
  }
  // Bind only after every range, ownership and container check has succeeded.
  if (item.accountBound && !item.boundAccount) {
    const account = state.accountName ?? state.account?.username ?? state.mobile.accountName;
    if (account) item.boundAccount = String(account).trim().toLowerCase();
  }
  const splitSourceParent = item.parent ?? null;
  const splitSourceWasGround = item.parent == null;
  const splitRemainder = (!isWornBySelf && requestedAmount < Math.max(1, item.amount | 0))
    ? splitStack(state.ctx.world, item, requestedAmount)
    : null;

  if (wasInContainer) {
    const session = tradeByContainer.get(item.parent);
    if (session) {
      const wasA = session.itemsA.has(item.serial);
      const wasB = session.itemsB.has(item.serial);
      session.itemsA.delete(item.serial);
      session.itemsB.delete(item.serial);
      if (splitRemainder) {
        if (wasA) session.itemsA.add(splitRemainder.serial);
        if (wasB) session.itemsB.add(splitRemainder.serial);
      }
      const removed = removeEntity(item.serial);
      session.a.send(removed);
      session.b.send(removed);
      if (splitRemainder) {
        const upd = containerContentUpdate({
          serial: splitRemainder.serial,
          itemId: splitRemainder.itemId,
          amount: splitRemainder.amount,
          gridX: splitRemainder.gridX ?? 0,
          gridY: splitRemainder.gridY ?? 0,
          gridLocation: splitRemainder.gridLocation ?? 0,
          hue: splitRemainder.hue ?? 0,
        }, splitSourceParent);
        session.a.send(upd);
        session.b.send(upd);
      }
      resetTradeAccept(session);
    }
    // Server parity #9 #8: track looters on corpses so Forensic Evaluation
    // (skill 38) can show the last person who took loot. Walk parent
    // chain — items nested inside a corpse count toward that corpse.
    {
      let p = state.ctx.world.items.get(item.parent);
      for (let hop = 0; hop < 8 && p; hop++) {
        if (p.kind === 'corpse' || p.itemId === 0x2006) {
          if (!Array.isArray(p.lootedBy)) p.lootedBy = [];
          p.lootedBy.push(state.mobile?.name ?? `0x${state.mobile?.serial?.toString(16)}`);
          if (p.lootedBy.length > 5) p.lootedBy = p.lootedBy.slice(-5);
          break;
        }
        if (p.parent == null) break;
        p = state.ctx.world.items.get(p.parent);
      }
    }
  }
  if (isWornBySelf) {
    // PHASE BN: dispatch onUnequip BEFORE clearing the layer so the
    // script can still see what slot it left from.
    dispatchItemEvent(state.ctx.world, item, 'onUnequip', state.mobile);
    removeEquippedIndexItem(state.mobile, item);
    // Strip layer so it stops showing on the paperdoll/in-world overlay.
    item.layer = 0;
  }
  // setItemParent maintains the _childrenByParent reverse index — A5.
  setItemParent(state.ctx.world, item, state.mobile.serial);
  // Off the ground → off the sector index (parented items aren't tile-bound).
  state.ctx?.world?.sectors?.removeItem(item.serial);
  state.heldItem = item;
  nudgeItemProperties(state, item);
  if (splitRemainder) nudgeItemProperties(state, splitRemainder);
  // PHASE BN: lifecycle hook for ground / container pickup.
  dispatchItemEvent(state.ctx.world, item, 'onPickUp', state.mobile);
  // Wave 13: auto-identify magic items at high ItemIdentification skill.
  //   skill <70 → never auto (must run [identify)
  //   skill 70..89 → 50% chance per pickup
  //   skill 90..99 → 90% chance
  //   skill 100   → always
  // Mirrors ServUO's "passive ID" behaviour where high-skill characters
  // recognise magic at a glance. The pickup hook is the natural choke
  // point — players touch every drop they take.
  if (item._unidentified) {
    const skill = effectiveSkill(state.mobile, 4);
    let chance = 0;
    if (skill >= 100) chance = 1.00;
    else if (skill >= 90) chance = 0.90;
    else if (skill >= 70) chance = 0.50;
    if (chance > 0 && Math.random() < chance) {
      item._unidentified = false;
      state.sendSystemMessage?.(
        `${item.name ?? 'The item'} reveals its properties to your trained eye.`,
      );
      // Refresh tooltip so the player sees the new prop list immediately.
      const provider = state.ctx?.propertyProvider;
      if (provider && properties?.computeHash) {
        const r = provider(item.serial, state);
        if (r?.entries) properties.nudge(state, item.serial, properties.computeHash(r.entries));
      }
    }
  }
  const rm = removeEntity(item.serial);
  // Ground items and worn items both need to vanish from observers.
  if (!wasInContainer) {
    for (const other of nearbyClients(state.ctx.world, state.mobile, state.mobile)) {
      other.client.send(rm);
    }
  }
  state.send(rm);
  if (splitRemainder) {
    if (splitSourceParent != null) {
      const upd = containerContentUpdate({
        serial: splitRemainder.serial,
        itemId: splitRemainder.itemId,
        amount: splitRemainder.amount,
        gridX: splitRemainder.gridX ?? 0,
        gridY: splitRemainder.gridY ?? 0,
        gridLocation: splitRemainder.gridLocation ?? 0,
        hue: splitRemainder.hue ?? 0,
      }, splitSourceParent);
      state.send(upd);
      for (const m of state.ctx.world.mobiles.values()) {
        if (!m.client || m === state.mobile) continue;
        if (!m.client.openContainers?.has?.(splitSourceParent)) continue;
        m.client.send(rm);
        m.client.send(upd);
      }
    } else if (splitSourceWasGround) {
      const pkt2 = worldItemSA({
        serial: splitRemainder.serial,
        itemId: splitRemainder.itemId,
        amount: splitRemainder.amount,
        x: splitRemainder.x,
        y: splitRemainder.y,
        z: splitRemainder.z,
        hue: splitRemainder.hue,
        flags: (splitRemainder.movable ?? true) ? 0x20 : 0x00,
      });
      state.send(pkt2);
      for (const other of nearbyClients(state.ctx.world, state.mobile, state.mobile)) {
        other.client.send(pkt2);
      }
    }
  }
}

function handleDrop(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const serial = r.readU32();
  const x = r.readU16();
  const y = r.readU16();
  const z = r.readI8();
  let gridLocation = 0;
  if (r.remaining > 4) gridLocation = r.readU8();
  const container = r.readU32(); // 0xFFFFFFFF = ground, else container/mobile serial

  const item = state.heldItem;
  if (!item || item.serial !== serial) {
    state.send(dropAck(false));
    return;
  }

  const protectedItem = itemsMod.containsAccountBoundItem(state.ctx.world, item);
  if (container === 0xFFFFFFFF) {
    if (protectedItem) {
      returnHeldToPack(state, item, 'Account-bound items cannot be dropped into the world.');
      return;
    }
    const dx = Math.abs((x | 0) - (state.mobile.x | 0));
    const dy = Math.abs((y | 0) - (state.mobile.y | 0));
    const standZ = findStandingZ(state.mobile.map, x, y, z);
    if (Math.max(dx, dy) > 2 || standZ == null || !lineOfSight(
      state.mobile.map,
      { x: state.mobile.x, y: state.mobile.y, z: state.mobile.z + 14 },
      { x, y, z: standZ + 2 },
    )) {
      state.send(dropAck(false));
      state.send(bounce(0x01));
      bounceHeldToFeet(state, item);
      state.sendSystemMessage?.('You cannot drop that there.');
      return;
    }
    // Drop to ground. Reset ALL container-relative fields so a later
    // pickup → container move doesn't carry stale grid coords from the
    // ground state (gridLocation carries vendor-slot hints from the
    // buy window, for example, and will collide with other items).
    item.x = x;
    item.y = y;
    item.z = standZ;
    item.map = state.mobile.map;
    setItemParent(state.ctx.world, item, null);
    item.layer = 0;
    item.gridX = 0;
    item.gridY = 0;
    item.gridLocation = 0;
    state.ctx?.world?.sectors?.moveItem(item);
    state.heldItem = null;

    state.send(dropAck(true));
    const pkt2 = worldItemSA({
      serial: item.serial, itemId: item.itemId, amount: item.amount,
      x: item.x, y: item.y, z: item.z, hue: item.hue,
      flags: (item.movable ?? true) ? 0x20 : 0x00,
    });
    state.send(pkt2);
    for (const other of nearbyClients(state.ctx.world, state.mobile, state.mobile)) {
      other.client.send(pkt2);
    }
    // PHASE BN: ground-drop lifecycle hook.
    dispatchItemEvent(state.ctx.world, item, 'onDrop', null, state.mobile);
    nudgeItemProperties(state, item);
    return;
  }

  // Container drop. Must be an actual container the sender can see (either
  // currently open or the player's own held items).
  //
  // Trade containers are virtual (no entry in world.items) so handle them
  // before the normal container-lookup path.
  const tradeSession = tradeByContainer.get(container);
  if (tradeSession) {
    if (protectedItem) {
      returnHeldToPack(state, item, 'Account-bound items cannot be traded.');
      return;
    }
    handleTradeDrop(state, item, tradeSession, container, x, y, gridLocation);
    return;
  }

  // Drop ON a mobile (target serial points at a mobile, not a container).
  // UO semantics — mirrors ServUO Mobile.OnDragDrop:
  //   - own mobile      → bounce (CUO blocks self-drops at the client too)
  //   - other player    → auto-open a trade session (or reuse the existing
  //                       one between these two) and stage the item on the
  //                       sender's side. ServUO does the same via
  //                       PlayerMobile.OnDragDrop → SecureTrade.
  //   - vendor / NPC    → bulk orders or a registered drag-drop hook.
  const targetMob = state.ctx.world.mobiles.get(container);
  if (targetMob) {
    if (protectedItem && targetMob !== state.mobile) {
      returnHeldToPack(state, item, 'Account-bound items cannot be given away.');
      return;
    }
    const mdx = Math.abs(targetMob.x - state.mobile.x);
    const mdy = Math.abs(targetMob.y - state.mobile.y);
    const outOfRange = Math.max(mdx, mdy) > 2 || targetMob.map !== state.mobile.map;
    if (item.bod && !targetMob.client && !targetMob.isPlayer) {
      const result = tryTurnInBod(state.ctx.world, targetMob, state.mobile, item, { held: state.heldItem });
      if (!result.ok) return returnHeldToPack(state, item, `Bulk order refused: ${result.reason}.`);
      state.heldItem = null;
      return state.send(dropAck(true));
    }
    if (outOfRange || targetMob === state.mobile) {
      state.send(dropAck(false));
      state.send(bounce(0x01));
      bounceHeldToFeet(state, item);
      const bouncePkt = worldItemSA({
        serial: item.serial, itemId: item.itemId, amount: item.amount,
        x: item.x, y: item.y, z: item.z, hue: item.hue,
        flags: (item.movable ?? true) ? 0x20 : 0x00,
      });
      for (const other of nearbyClients(state.ctx.world, state.mobile, state.mobile)) {
        other.client.send(bouncePkt);
      }
      return;
    }
    // Player target: open or reuse a secure-trade session.
    if (targetMob.client) {
      const otherState = targetMob.client;
      let session = findTradeSession(state, otherState);
      if (!session) session = trade.open(state, otherState);
      if (!session) {
        state.send(dropAck(false));
        bounceHeldToFeet(state, item);
        return;
      }
      const ourContainer = session.a === state ? session.containerA : session.containerB;
      // Reuse the trade-drop path so accept flags reset, both sides see
      // the 0x25 update, and the item is tracked in itemsA/itemsB.
      handleTradeDrop(state, item, session, ourContainer, x, y, gridLocation);
      return;
    }
    // NPC target — give the registered drag-drop hook (if any) a chance
    // to accept the item. Hook semantics mirror ServUO `Mobile.OnDragDrop`:
    // returning truthy = item consumed (gold tip, quest turn-in, etc.);
    // returning falsy = refuse and bounce to dropper's feet.
    const hookHandled = mobileDragDrop.dispatch(state, targetMob, item);
    if (hookHandled) {
      // Hook took ownership. Item already removed/repurposed by the
      // script; just clear our held state and ack.
      state.heldItem = null;
      state.send(dropAck(true));
      return;
    }
    state.send(dropAck(false));
    bounceHeldToFeet(state, item);
    state.sendSystemMessage?.('They refuse the offering.');
    const refusePkt = worldItemSA({
      serial: item.serial, itemId: item.itemId, amount: item.amount,
      x: item.x, y: item.y, z: item.z, hue: item.hue,
      flags: (item.movable ?? true) ? 0x20 : 0x00,
    });
    for (const other of nearbyClients(state.ctx.world, state.mobile, state.mobile)) {
      other.client.send(refusePkt);
    }
    return;
  }
  const target = state.ctx.world.items.get(container);
  if (enclosingTrade(state.ctx.world, target, tradeByContainer)) {
    return returnHeldToPack(state, item, 'Withdraw the offer before changing its contents.');
  }
  if (target?.itemId === 0x14f0 && item.itemId === target.itemId) {
    returnHeldToPack(state, item, 'Deeds and bank checks cannot be stacked.');
    return;
  }
  if (protectedItem) {
    const owner = rootMobileForItem(state.ctx.world, target);
    if (!owner || (owner.serial >>> 0) !== (state.mobile.serial >>> 0)) {
      returnHeldToPack(state, item, 'Keep account-bound items in your backpack or bank.');
      return;
    }
  }
  // A direct drop onto another scroll is a stacking attempt. Keep the
  // unique item in its owner's pack instead of bouncing it onto the ground.
  if (target && target.itemId === item.itemId
      && (itemsMod.isCustomSpellScroll(item) || itemsMod.isCustomSpellScroll(target))) {
    returnHeldToPack(state, item, 'Schema scrolls cannot be stacked.');
    return;
  }
  // The player's own equipped backpack (or any worn container) doesn't have
  // to have been double-clicked open before they can stuff items into it —
  // the paperdoll lets you drag straight onto the backpack icon. Treat any
  // container worn by `state.mobile` as implicitly open.
  const wornBySelf = !!target && target.parent === state.mobile.serial && (target.layer ?? 0) > 0;
  // Key dropped on a lockable container. ServUO `Key.cs::OnDragDrop`:
  // drop on unlocked -> bind (copy chest's KeyValue onto the key);
  // drop on locked -> if keys match unlock, else "this is not the
  // right key". Container has `keyValue` when
  // `template.kind === 'lockable-container'`.
  if (target?.lockable !== false && (target?.keyValue != null || item.key)) {
    if (item.key && target.keyValue != null) {
      if (target.locked) {
        if ((item.key.keyId | 0) === (target.keyValue | 0)) {
          target.locked = false;
          target.lockLevel = 0;
          state.send(dropAck(false));
          state.sendSystemMessage?.('You unlock it.');
          // Bounce the key back to caller so the cursor clears.
          setItemParent(state.ctx.world, item, state.mobile.serial);
          state.heldItem = null;
          return;
        }
        state.send(dropAck(false));
        state.sendSystemMessage?.('That is not the right key.');
        setItemParent(state.ctx.world, item, state.mobile.serial);
        state.heldItem = null;
        return;
      }
      // Unlocked container: blank key copies the chest's keyValue
      // (re-key); already-bound key with mismatched id locks the chest.
      if ((item.key.keyId | 0) === 0) {
        item.key.keyId = target.keyValue | 0;
        state.send(dropAck(false));
        state.sendSystemMessage?.('You bind the key to that container.');
        setItemParent(state.ctx.world, item, state.mobile.serial);
        state.heldItem = null;
        return;
      }
      if ((item.key.keyId | 0) === (target.keyValue | 0)) {
        target.locked = true;
        state.send(dropAck(false));
        state.sendSystemMessage?.('You lock it.');
        setItemParent(state.ctx.world, item, state.mobile.serial);
        state.heldItem = null;
        return;
      }
    }
  }
  // Audit #35 P1 #2 — refuse drop into a locked container. ServUO
  // `LockableContainer.OnDragDrop` gates on `Locked`. Was missing — a
  // thief who had the chest gump open from before the magic-lock or
  // stale grid-loot drag could keep stuffing items in.
  if (target?.locked) {
    state.send(dropAck(false));
    state.send(bounce(0x05));
    setItemParent(state.ctx.world, item, null);
    item.x = state.mobile.x; item.y = state.mobile.y; item.z = state.mobile.z;
    item.map = state.mobile.map;
    state.ctx?.world?.sectors?.moveItem(item);
    state.heldItem = null;
    state.sendSystemMessage?.('That container is locked.');
    return;
  }

  // ServUO parity: Item.OnDragDrop belongs to the target item.  Several
  // content scripts (runebook rune slots, key rings, trash barrels,
  // aquariums) are not plain containers; they need to inspect and often
  // consume the dropped item before the generic container path runs.
  if (target?.script) {
    const dropResult = dispatchItemEvent(state.ctx.world, target, 'onDrop', item, state.mobile);
    const handled = dropResult === true || dropResult?.handled === true;
    if (handled) {
      state.heldItem = null;
      const consumeHeld = dropResult === true || dropResult.consumeHeld !== false;
      state.send(dropAck(consumeHeld));
      if (consumeHeld && !state.ctx.world.items.has(item.serial)) {
        state.send(removeEntity(item.serial));
      }
      return;
    }
  }

  if (!target || !target.gumpId || (!state.openContainers.has(container) && !wornBySelf)) {
    state.send(dropAck(false));
    state.send(bounce(0x02));
    setItemParent(state.ctx.world, item, null);
    item.x = state.mobile.x; item.y = state.mobile.y; item.z = state.mobile.z;
    item.map = state.mobile.map;
    state.ctx?.world?.sectors?.moveItem(item);
    state.heldItem = null;
    const bouncePkt = worldItemSA({
      serial: item.serial, itemId: item.itemId, amount: item.amount,
      x: item.x, y: item.y, z: item.z, hue: item.hue,
      flags: (item.movable ?? true) ? 0x20 : 0x00,
    });
    state.send(bouncePkt);
    // Other observers also need to see the item appear at the dropper's
    // feet — without this, the item is "invisible" to nearby players until
    // they re-sync. Matches the successful ground-drop flow above.
    for (const other of nearbyClients(state.ctx.world, state.mobile, state.mobile)) {
      other.client.send(bouncePkt);
    }
    return;
  }

  // Bank box gate — ServUO caps a default player bank at 125 items +
  // 1600 stones total. If the target container chain ends at a bank
  // box (layer 0x1D worn by some player), enforce both caps before the
  // drop completes. Bypassed for non-bank containers (regular bags
  // chests, paperdoll bags) so this is zero-cost on the common path.
  if (target.layer === 0x1D || _isInsideBank(state.ctx.world, target)) {
    const bank = target.layer === 0x1D ? target : _findBankRoot(state.ctx.world, target);
    if (bank) {
      // Count current items + weight via the reverse parent index when
      // available — walks ~120 entries instead of all 110k world.items.
      // Falls back to the legacy walk for unit-test worlds that bypass
      // createItem. Bug-hunt 2026-05-12 A8.
      // Bug-hunt #9 #8: recurse into nested containers so a bag of 1500
      // stone gold doesn't pretend it's only 10 stones at the bank root.
      let count = 0, weight = 0;
      for (const it of itemsMod.containerChildrenRecursive(state.ctx.world, bank.serial)) {
        count++;
        weight += (it.weight ?? 0) * Math.max(1, it.amount ?? 1);
      }
      let incomingCount = 1;
      let incomingW = (item.weight ?? 0) * Math.max(1, item.amount ?? 1);
      for (const child of itemsMod.containerChildrenRecursive(state.ctx.world, item.serial)) {
        incomingCount++;
        incomingW += (child.weight ?? 0) * Math.max(1, child.amount ?? 1);
      }
      const BANK_MAX_ITEMS = 125;
      const BANK_MAX_WEIGHT = 1600;
      const full = count + incomingCount > BANK_MAX_ITEMS;
      if (full || (weight + incomingW) > BANK_MAX_WEIGHT) {
        returnHeldToPack(state, item, full
          ? 'Your bank box is full (125 items max).'
          : `Your bank box can't hold any more weight (${BANK_MAX_WEIGHT} stones max).`);
        return;
      }
    }
  }

  // Bug-hunt #8 #5: enforce per-container capacity / max-weight when the
  // template provides those fields (carpentry chests, pouches, trash bag
  // etc. set them via content/items/containers.js). Without this a tiny
  // 25-stone pouch could hold 4000 gold piles. Bank already covers its
  // own cap above; we only run the generic check when target.capacity
  // or target.maxWeight is set AND it's not the bank.
  if (target.layer !== 0x1D
      && (Number.isFinite(target.capacity) || Number.isFinite(target.maxWeight))) {
    let count = 0, weight = 0;
    const idx = state.ctx.world._childrenByParent;
    const set = idx?.get?.(target.serial);
    if (set) {
      for (const s of set) {
        const it = state.ctx.world.items.get(s);
        if (!it) continue;
        count++;
        weight += (it.weight ?? 0) * Math.max(1, it.amount ?? 1);
      }
    } else {
      for (const it of state.ctx.world.items.values()) {
        if (it.parent !== target.serial) continue;
        count++;
        weight += (it.weight ?? 0) * Math.max(1, it.amount ?? 1);
      }
    }
    const incomingW = (item.weight ?? 0) * Math.max(1, item.amount ?? 1);
    const cap   = Number.isFinite(target.capacity)  ? target.capacity  : Infinity;
    const wcap  = Number.isFinite(target.maxWeight) ? target.maxWeight : Infinity;
    const canMergeIntoExisting = !!findMergeableStack(state.ctx.world, target.serial, item);
    if ((count >= cap && !canMergeIntoExisting) || (weight + incomingW) > wcap) {
      state.send(dropAck(false));
      state.send(bounce(0x05));
      bounceHeldToFeet(state, item);
      state.sendSystemMessage?.(count >= cap
        ? `That container is full (${cap} items max).`
        : `That container can't hold any more weight (${wcap} stones max).`);
      return;
    }
  }

  // BUGFIX #62 (PHASE CT): auto-stack stackable items into an existing
  // pile in the same container. The previous handler always created a
  // separate slot — players ended up with twelve gold piles in their
  // pack, twelve "Iron Ingot 1" entries from a single buy session, etc.
  // Mirrors ServUO's `BaseContainer.OnDragDrop → Item.StackWith`.
  // Returns: when a merge happens we ship a removeEntity for the
  // incoming item AND a containerContentUpdate for the now-bigger pile,
  // to every client with the container open.
  const mergeTarget = findMergeableStack(state.ctx.world, container, item);
  if (mergeTarget) {
    const incomingSerial = item.serial;
    mergeStacks(state.ctx.world, mergeTarget, item);
    const remainder = state.ctx.world.items.get(incomingSerial);
    state.heldItem = null;
    state.send(dropAck(true));
    const remove = removeEntity(incomingSerial);
    const upd = containerContentUpdate({
      serial: mergeTarget.serial, itemId: mergeTarget.itemId,
      amount: mergeTarget.amount,
      gridX: mergeTarget.gridX ?? 0,
      gridY: mergeTarget.gridY ?? 0,
      gridLocation: mergeTarget.gridLocation ?? 0,
      hue: mergeTarget.hue ?? 0,
    }, container);
    if (!remainder) state.send(remove);
    state.send(upd);
    let remainderUpdate = null;
    if (remainder) {
      setItemParent(state.ctx.world, remainder, container);
      remainder.layer = 0;
      remainder.gridX = x & 0xffff;
      remainder.gridY = y & 0xffff;
      remainder.gridLocation = gridLocation;
      remainderUpdate = containerContentUpdate(remainder, container);
      state.send(remainderUpdate);
    }
    nudgeItemProperties(state, mergeTarget);
    for (const m of state.ctx.world.mobiles.values()) {
      if (!m.client || m === state.mobile) continue;
      if (m.client.openContainers?.has?.(container)) {
        if (!remainder) m.client.send(remove);
        m.client.send(upd);
        if (remainderUpdate) m.client.send(remainderUpdate);
      }
    }
    return;
  }

  // Bug-hunt #8 #6 — refuse a drop that would create a parent cycle
  // (bag onto itself / bag onto a child of itself). Without this check
  // the item becomes unreachable from any container query and persists
  // as an orphan after the next save; partitionWorld walks it into the
  // wrong bucket on reload.
  if (container === item.serial) {
    state.send(dropAck(false));
    state.send(bounce(0x02));
    bounceHeldToFeet(state, item);
    return;
  }
  {
    let cur = state.ctx.world.items.get(container);
    let cyclic = false;
    for (let hop = 0; hop < 8 && cur; hop++) {
      if (cur.serial === item.serial) { cyclic = true; break; }
      if (cur.parent == null) break;
      cur = state.ctx.world.items.get(cur.parent);
    }
    if (cyclic) {
      state.send(dropAck(false));
      state.send(bounce(0x02));
      bounceHeldToFeet(state, item);
      state.sendSystemMessage?.('You cannot put a container inside itself.');
      return;
    }
  }

  setItemParent(state.ctx.world, item, container);    // A5
  item.layer = 0;
  item.gridX = x & 0xffff;
  item.gridY = y & 0xffff;
  item.gridLocation = gridLocation;
  item.map = 0;
  state.heldItem = null;
  state.send(dropAck(true));
  const updPkt = containerContentUpdate({
    serial: item.serial, itemId: item.itemId, amount: item.amount,
    gridX: item.gridX, gridY: item.gridY, gridLocation: item.gridLocation,
    hue: item.hue,
  }, container);
  if (!trySendNodeUOContainer(state, { container, upserted: [item] })) state.send(updPkt);
  nudgeItemProperties(state, item);
  nudgeItemProperties(state, target);
  // Other players who have this same container open (corpse loot, shared
  // chest, traded backpack) also need to see the new item — without this,
  // their UI shows stale contents until they re-open the container.
  for (const m of state.ctx.world.mobiles.values()) {
    if (!m.client || m === state.mobile) continue;
    if (m.client.openContainers?.has?.(container)
        && !trySendNodeUOContainer(m.client, { container, upserted: [item] })) m.client.send(updPkt);
  }
}

// ---- Use / Double-click (0x06) --------------------------------------------
// Minimal container-open support. For an item with `gumpId` set we send the
// 0x24 DisplayContainer + 0x3C ContainerContents pair and record the serial
// on the client so subsequent pickups/drops can be authorized.

function handleUseReq(state, pkt) {
  const r = new PacketReader(pkt);
  r.readU8();
  const serial = r.readU32();
  handleUseSerial(state, serial);
}

/** Canonical use path shared by packet 0x06 and server-built context menus. */
function handleUseSerial(state, serial) {
  if (state.stage !== Stage.InWorld || !state.mobile) {
    trace('use', `net#${state.id}: rejected — stage=${state.stage} mobile=${!!state.mobile}`);
    return;
  }
  serial >>>= 0;
  if (state._island?.use(serial)) return;
  if (serial >= 0x40000000 && openPlayerMap(state, serial, chart =>
    sendNodeUOFeature(state, { feature: 'world.annotations', payload: { operation: 'read', chart } }))) return;
  trace('use', `net#${state.id} target=0x${serial.toString(16)}`);

  // Double-click on a mobile.
  //   - vendor       → open buy window (canonical UO interaction)
  //   - self         → open own paperdoll, with "can lift" flag set
  //   - other mobile → open THEIR paperdoll (read-only; no equipping
  //                    on someone else's body — the client paperdoll
  //                    distinguishes self vs. other via the flags byte)
  const mob = state.ctx.world.mobiles.get(serial);
  if (state.ctx.laboratory?.useStation?.(state, serial)) return;
  if (state.ctx.aurora?.use(state, serial)) return;
  if (state.ctx.tides?.use?.(state, serial)) return;
  if (!mob && serial < 0x40000000 && state.ctx.wards?.useGuardian?.(state, serial, gumps)) return;
  if (serial >= 0x40000000 && state.ctx.wards?.usePainting?.(state, serial, gumps)) return;
  if (mob) {
    // Standard UO 0x06 is the canonical NPC interaction for every client.
    // Publish only adjacent, same-facet interactions so quest scripts cannot
    // credit a remote mobile selected by serial.
    if (mob !== state.mobile && mob.map === state.mobile.map
        && Math.max(Math.abs(mob.x - state.mobile.x), Math.abs(mob.y - state.mobile.y)) <= 2) {
      state.ctx.world.events?.emit?.('mobile:doubleclick', { player: state.mobile, target: mob });
    }
    // ServUO Mobile.OnDoubleClick: double-clicking yourself while mounted
    // dismounts before the paperdoll path. This also gives the browser client
    // a protocol-native gesture independent of NodeUO's optional macro.
    const registry = state.ctx.commands ?? state.ctx.commandRegistry;
    if (mob === state.mobile && state.mobile.mountedFrom) {
      registry?.dispatch?.('mount', {
        sender: state.mobile, state, world: state.ctx.world, args: [],
      });
      return;
    }
    const mobileRoles = [mob.kind, mob.role, mob.npcRole, mob.vendorKind,
      mob.behavior, mob.aiBehavior, mob.ai]
      .map((value) => String(value ?? '').toLowerCase());
    const isHealerRole = mobileRoles.some((role) => /^(?:healer|wandering-healer)$/.test(role));
    if (mob !== state.mobile && isHealerRole) {
      const distance = mob.map === state.mobile.map
        ? Math.max(Math.abs(mob.x - state.mobile.x), Math.abs(mob.y - state.mobile.y))
        : Infinity;
      if (distance <= 8 && state.supportsNodeUO?.(NodeUOFeature.NpcDialog)
          && npcDialogs().isScripted(state, mob)
          && npcDialogs().open(state, mob)) {
        return;
      }
      if (distance <= 8) {
        mob._heardSpeech ??= [];
        mob._heardSpeech.push({ speaker: state.mobile, text: 'heal', hue: 0 });
        while (mob._heardSpeech.length > 16) mob._heardSpeech.shift();
        state.sendSystemMessage?.(`${mob.name ?? 'The healer'} will tend to you.`);
      } else {
        state.sendSystemMessage?.('You are too far away from the healer.');
      }
      return;
    }
    // Both clients use 0x06 for riding. Only an adjacent, owned mount
    // takes priority over dialogue. Using a different pet while mounted
    // must not toggle the rider out of the saddle.
    if (mob !== state.mobile && !state.mobile.mountedFrom && !mob.mounted
        && (mob.controlMaster >>> 0) === (state.mobile.serial >>> 0)
        && mob.map === state.mobile.map
        && Math.max(Math.abs(mob.x - state.mobile.x), Math.abs(mob.y - state.mobile.y)) <= 1
        && registry?.dispatch && registry.commands?.get('mount')?.canRide?.(mob.kind)) {
      state.mobile._requestedMountSerial = mob.serial >>> 0;
      try {
        registry.dispatch('mount', { sender: state.mobile, state, world: state.ctx.world, args: [] });
      } finally {
        delete state.mobile._requestedMountSerial;
      }
      return;
    }
    // Our negotiated browser client gets one server-authored interaction
    // surface instead of guessing whether this NPC is a vendor, banker,
    // trainer or quest giver. Other servers and classic clients never
    // negotiate NpcDialog, so their 0x06 behaviour remains untouched.
    if (mob !== state.mobile
        && state.supportsNodeUO?.(NodeUOFeature.NpcDialog)
        && npcDialogs().isScripted(state, mob)
        && npcDialogs().open(state, mob)) return;
    if (vendorRegistry.has(mob.serial)) {
      // Shopkeeper — open their buy window first; double-clicking a
      // vendor in canon UO is the "buy" gesture, not a paperdoll open.
      vendors.openBuy(state, mob.serial);
      return;
    }
    // Native quest-conversation dispatch.  Registered dialogue trees used to
    // have an advance-on-speech path but no way to begin a session, leaving
    // the entire system unreachable. Resolve both NodeUO kind ids and ServUO
    // class identities so generated NPC definitions work without aliases.
    if (mob !== state.mobile) {
      const conversations = state.ctx?.systems?.questConversation ?? state.ctx?.questConversation;
      const conversationKind = [mob.kind, mob.servuoClass, ...(mob.servuoClasses ?? [])]
        .find((kind) => kind && conversations?.getConversation?.(kind));
      if (conversationKind) {
        const payload = conversations.beginConversation?.({
          playerState: state, npc: mob, kind: conversationKind,
        });
        if (payload?.text) {
          state.sendSystemMessage?.(payload.text);
          if (payload.choices?.length) {
            state.sendSystemMessage?.(`Choices: ${payload.choices.map((choice) => choice.key).join(' / ')}`);
          }
          return;
        }
      }
    }
    // Only ClassicUO `Mobile.IsHuman` bodies own paperdoll art. Opening a
    // paperdoll for a daemon/dragon made the client render a default naked
    // human and visually changed the creature on double-click.
    if (!isPaperdollBody(mob.body)) return;
    // Re-seed the paperdoll from one authoritative equipment snapshot before
    // opening it. 0x88 carries only serial/title; relying solely on whatever
    // 0x78 happened to arrive earlier let a missed/partial equipment update
    // produce a naked body or a missing backpack on subsequent opens.
    npcDialogs().sendPaperdoll(state, mob);
    return;
  }

  const item = state.ctx.world.items.get(serial);
  if (!item) return;

  // A definition-owned lifecycle script is the item's behaviour. The art id
  // is not part of dispatch, so two definitions sharing one graphic remain
  // completely independent.
  if (item.script && dispatchItemEvent(state.ctx.world, item, 'onUse', state.mobile)) {
    return;
  }
  if (bookRegistry.has(item.serial)) {
    books.open(state, item.serial);
    return;
  }
  // Register explicitly typed spellbooks when the item template path did not
  // fire `onCreate`. The definition carries `spellbook` and its first spell
  // id; the graphic is never consulted because unrelated items may share it.
  ensureSpellbookRegisteredFromItem(item);
  if (spellbookRegistry.has(item.serial)) {
    // BUGFIX #137 (PHASE JF): the previous code sent BOTH 0xBF 0x1B
    // (NewSpellbookContent) AND 0x24 DisplayContainer, so the client
    // opened the parchment spellbook gump AND a container window for
    // the same serial — Marcin's screenshot showed the bag gump
    // surfacing instead of the spellbook because the container
    // window stacked on top. ServUO `Spellbook.cs::OnDoubleClick`
    // sends ONLY the spellbook content packet; the client opens the
    // gump from that. Do the same.
    spellbooks.sendContent(state, item.serial);
    return;
  }
  // Container items still need their lifecycle script before the generic
  // gump-open path. Treasure chests, quest reward bags and trapped
  // containers are containers visually, but behaviorally they may need to
  // reject/open/seed contents first.
  if (item.gumpId && dispatchItemEvent(state.ctx.world, item, 'onUse', state.mobile)) {
    return;
  }
  if (!item.gumpId) {
    // Not a container — dispatch to template onUse if any, else no-op reply.
    const used = useTemplateItem(state.ctx.world, item, state.mobile);
    if (!used) state.sendSystemMessage(`You see nothing special about that.`);
    return;
  }

  // BUGFIX #129 (PHASE HO): the open-container path opened locked
  // chests anyway — the `locked` flag was set by Magic Lock /
  // treasure spawns but nothing in the dispatch read it. Players
  // popped open every chest they double-clicked. Refuse the open
  // and message the player; lockpick / Unlock is the supported
  // counter-path.
  if (item.locked) {
    state.sendSystemMessage('It is locked.');
    return;
  }

  if (springContainerTrap(state, item)) return;

  // House secure / lockdown ACL on open — bug-hunt #4 A4. Without
  // this, a random visitor could double-click a secured chest in the
  // owner's house and see contents. ServUO `SecureContainer.OnUse`.
  // Walk parent chain (or check the container itself) for membership
  // in any house's lockdowns/secures set; reject non-friend/coowner.
  const houseReg = state.ctx?.houses ?? state.ctx?.systems?.houses;
  if (houseReg?.houseAt) {
    let cur = item;
    let lockedHouse = null;
    for (let hop = 0; hop < 8 && cur; hop++) {
      if (cur.x != null && cur.y != null && cur.map != null) {
        const h = houseReg.houseAt(cur.x, cur.y, cur.map);
        if (h && (h.lockdowns?.has?.(cur.serial >>> 0)
               || h.secures?.has?.(cur.serial >>> 0))) {
          lockedHouse = h;
          break;
        }
      }
      if (cur.parent == null) break;
      cur = state.ctx.world.items.get(cur.parent);
    }
    if (lockedHouse) {
      const role = houseReg.roleOf?.(lockedHouse, state.mobile.serial);
      if (role !== 'owner' && role !== 'coowner' && role !== 'friend') {
        state.sendSystemMessage('That belongs to the house owner.');
        return;
      }
    }
  }

  openContainerFor(state, item);
}

/**
 * @param {import('./net-state.js').NetState} state
 * @param {import('../world/items.js').Item} container
 */
// CUO/UO container open sound table — `ContainerData.OpenSound` per
// gumpId. Without this the bag opens silently. We ship a tight subset
// matching the most common bags + chests; everything else falls back
// to 0x48 (generic bag rustle). Mirrors `ContainerManager.txt` open IDs.
const CONTAINER_OPEN_SOUND = {
  0x003C: 0x48,  // Backpack (rustle)
  0x003D: 0x48,  // Bank box
  0x003E: 0x48,  // Pouch
  0x003F: 0x48,  // Pouch
  0x0040: 0x4F,  // Wood box (creak)
  0x0041: 0x4F,  // Wood box
  0x0042: 0x4F,  // Crate
  0x0043: 0x4F,  // Crate
  0x0044: 0x4F,  // Crate
  0x0045: 0x4F,  // Picnic basket
  0x0048: 0x4F,  // Fancy chest
  0x0049: 0x4F,  // Crystal chest
  0x004A: 0x4F,  // Heart chest
  0x004B: 0x4F,  // Drawer
  0x004C: 0x4F,  // Bookcase
  0x051A: 0x4F,  // Drawer
  0x09B7: 0x4F,  // Heart-shaped chest
  0x2006: 0x48,  // Corpse (rustle)
};

function readContainerTrap(item) {
  if (!item) return null;
  if ((item._magicTrapDmg | 0) > 0) {
    return {
      damage: Math.max(1, item._magicTrapDmg | 0),
      sourceSerial: item._magicTrapBy >>> 0,
      magic: true,
    };
  }
  const trapped = item.trapped;
  if (!trapped) return null;
  if (typeof trapped === 'object') {
    const base = Math.max(1, trapped.damage | 0);
    const level = Math.max(1, trapped.level | 0);
    return {
      damage: Math.max(1, base * level),
      sourceSerial: trapped.by >>> 0,
      magic: trapped.kind === 'magic',
    };
  }
  const power = Math.max(1, item.trapPower | 0);
  return { damage: 10 + Math.floor(power / 10), sourceSerial: 0, magic: false };
}

function clearContainerTrap(item, trap) {
  if (!item || !trap) return;
  if (trap.magic || (item._magicTrapDmg | 0) > 0) {
    item._magicTrapDmg = 0;
    item._magicTrapBy = 0;
  }
  if (item.trapped) delete item.trapped;
  if ((item.trapPower | 0) > 0) item.trapPower = 0;
}

function springContainerTrap(state, item) {
  const trap = readContainerTrap(item);
  if (!trap || !state?.mobile) return false;

  const world = state.ctx?.world;
  const victim = state.mobile;
  const source = trap.sourceSerial ? world?.mobiles?.get?.(trap.sourceSerial) : null;
  const amount = Math.max(1, trap.damage | 0);
  clearContainerTrap(item, trap);

  state.sendSystemMessage?.(trap.magic
    ? 'The magical trap explodes!'
    : 'A trap detonates!');

  const combat = state.ctx?.handlers?.combat ?? world?._combat;
  if (combat?.damage) {
    try {
      combat.damage(world, victim, amount, source ?? null, {
        damageType: trap.magic ? { energy: 100 } : { fire: 100 },
      });
      return true;
    } catch {
      // Fall through to the local packet path below.
    }
  }

  victim.hp = Math.max(0, (victim.hp ?? victim.hpMax ?? 50) - amount);
  const hp = healthUpdate({
    serial: victim.serial,
    current: victim.hp,
    max: victim.hpMax ?? 50,
  });
  const dmg = damagePacket({ serial: victim.serial, amount });
  state.send(hp);
  state.send(dmg);
  for (const other of nearbyClients(world, victim, victim)) {
    if (other === victim) continue;
    other.client?.send?.(hp);
    other.client?.send?.(dmg);
  }
  return true;
}

function openContainerFor(state, container) {
  // Repair legacy backpack art on old bank boxes during their first open.
  if ((container.layer | 0) === 0x1D && (container.gumpId | 0) === 0x003C) {
    container.gumpId = 0x004A;
  }
  // Play the open sound first so the audible cue precedes the gump
  // popping up — matches CUO `Item.OnDoubleClick` ordering.
  const snd = CONTAINER_OPEN_SOUND[container.gumpId] ?? 0x48;
  if (snd) {
    state.send(playSound({
      soundId: snd, x: container.x ?? 0, y: container.y ?? 0, z: container.z ?? 0,
    }));
  }
  state.send(displayContainer(container.serial, container.gumpId));
  const entries = [];
  for (const child of containerChildren(state.ctx.world, container.serial)) {
    entries.push({
      serial: child.serial,
      itemId: child.itemId,
      amount: child.amount,
      gridX: child.gridX ?? 0,
      gridY: child.gridY ?? 0,
      gridLocation: child.gridLocation ?? 0,
      hue: child.hue ?? 0,
    });
  }
  if (!trySendNodeUOContainer(state, { container: container.serial, snapshot: true, items: entries })) {
    state.send(containerContents(container.serial, entries));
  }
  state.openContainers.add(container.serial);
}

// ---- Status request (0x34) -----------------------------------------------
// The classic client sends 0x34 when the player double-clicks their own
// paperdoll's status button. We respond with 0x11 MobileStatus.

function handleStatusReq(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const r = new PacketReader(pkt);
  r.readU8();
  r.readU32(); // 0xEDEDEDED edit flag
  const kind = r.readU8(); // 4 = status, 5 = skills
  const serial = r.readU32();
  const mob = state.ctx.world.mobiles.get(serial);
  if ((kind !== 4 && kind !== 5) || !canQueryMobile(state, mob)) return;

  if (kind === 5) {
    // ServUO Mobile.OnSkillsQuery only answers for the requesting player.
    if (mob !== state.mobile) return;
    // Skills request — send ALL 58 ServUO skills so the gump shows
    // the full catalogue with untrained ones at 0.0. Iterating only
    // mob.skills entries (the 1-4 the creator picked) hid every
    // unpicked skill. Mirrors CUO `Mobile.OnSnoop`.
    //
    // CRITICAL: type byte. UO 0x3A type semantics:
    //   0x00 = full snapshot, no caps (legacy pre-AOS)
    //   0x02 = full snapshot, with caps (post-AOS)
    //   0xDF = single skill, with caps
    //   0xFF = single skill, no caps    (single-skill update only)
    // Sending 0xDF for the full list made the client break after the
    // first entry (decodeSkills sees `isSingle=true` and `break`s).
    // 0x02 = ServUO `Mobile.SendSkillsFull` canonical type.
    const skills = [];
    // ServUO sends skill IDs 1-indexed on the wire (Alchemy=1). The
    // client then `id - 1` to map back to the SKILL_NAMES array. Earlier
    // we wrote raw `id` (0..57) and the client interpreted `id - 1` as
    // -1 → skill misalignment + Alchemy missing from the gump.
    for (let id = 1; id <= 58; id++) {
      const v = skillValueRaw(mob, id);
      skills.push({
        id,
        value: v,
        base: v,
        lock: skillLockFor(mob, id),
        cap: skillCapRaw(mob, id),
      });
    }
    state.send(sendSkills({ skills, type: 0x02 }));
    return;
  }

  // BUGFIX #54 (PHASE CL): non-self status requests get the "brief"
  // version (name + HP/hpMax only). Sending the full extended payload
  // for any mobile leaked stats / gold / stam / mana to anyone who
  // dragged out a status bar. ServUO does the same gate.
  //
  // Tie isSelf to the REQUESTED serial, not the resolved mob object.
  // Player-mob binding can diverge across save/load (legacy slot
  // collision recovery) — the resolved `mob` object may not be
  // referentially === state.mobile even though both share the same
  // serial. The serial comparison is what UO actually keys on.
  const isSelf = serial === (state.mobile?.serial >>> 0);
  // Always echo the three attribute packets so HP/MP/ST bars fill
  // even when the v5 mobileStatus payload runs into a length mismatch
  // and the client decoder bails before reaching the v01 block.
  if (isSelf) {
    state.send(healthUpdate({ serial: mob.serial,
      current: mob.hp ?? 50, max: mob.hpMax ?? 50 }));
    state.send(manaUpdate({ serial: mob.serial,
      current: mob.mana ?? 50, max: mob.manaMax ?? 50 }));
    state.send(staminaUpdate({ serial: mob.serial,
      current: mob.stam ?? 50, max: mob.stamMax ?? 50 }));
  }
  sendMobileStatus(state, mob, isSelf);
}

function sendMobileStatus(state, mob, isSelf) {
  const statusLoad = isSelf ? encumbrance(state.ctx.world, mob) : null;
  state.send(mobileStatus({
    serial: mob.serial, name: mob.name,
    hp: mob.hp ?? 50, hpMax: mob.hpMax ?? 50,
    canRename: isSelf,
    // v5 default for self — sends resists / luck / damage / tithing.
    // v0 for non-self keeps the leak-protection from BUGFIX #54.
    version: isSelf ? 0x05 : 0x00,
    // Extended fields only matter when version >= 0x03; harmless to
    // pass for self.
    mana: mob.mana ?? 50, manaMax: mob.manaMax ?? 50,
    stam: mob.stam ?? 50, stamMax: mob.stamMax ?? 50,
    str: mob.str ?? 50, dex: mob.dex ?? 50, int: mob.int ?? 50,
    gold: mob.gold ?? 0, sex: mob.sex ?? 0,
    ar: mob.ar ?? 0,
    weight: statusLoad?.weight ?? (mob.weight | 0),
    weightMax: mob.weightMax ?? statusLoad?.capacity ?? maxWeight(mob),
    race: racePacketId(mob.race, mob.body),
    statCap: mob.statCap ?? 225,
    followers: mob.followers ?? 0,
    followersMax: mob.followersMax ?? 5,
    // v5 fields (resists + luck + damage + tithing). Default zeros so
    // a non-AOS mob simply shows "0" rather than missing rows.
    fireResist:   mob.fireResist   ?? 0,
    coldResist:   mob.coldResist   ?? 0,
    poisonResist: mob.poisonResist ?? 0,
    energyResist: mob.energyResist ?? 0,
    luck:         mob.luck         ?? 0,
    dmgMin:       mob.dmgMin       ?? 0,
    dmgMax:       mob.dmgMax       ?? 0,
    tithingPoints:mob.tithingPoints ?? 0,
  }));
}

// ---- Target cursor (0x6C response) ---------------------------------------
//
// Target requests are sent by scripts via `state.requestTarget(cb)`, which
// allocates a correlation id and stores the callback. When the client replies
// we look up the callback, resolve it with the picked target, and clear the
// slot. IDs are scoped per-NetState; stale responses are silently dropped.

function handleTargetResponse(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  let parsed;
  try { parsed = readTargetResponse(pkt); }
  catch { return; }
  const entry = state.targetCallbacks?.get(parsed.id);
  if (!entry) return;
  state.targetCallbacks.delete(parsed.id);
  const cb = typeof entry === 'function' ? entry : entry.callback;
  cancelScheduled(entry?.timer);
  if (typeof entry !== 'function') {
    if (entry.sessionToken != null && entry.sessionToken !== state.interactionToken) return;
    if (Date.now() > entry.expiresAt) {
      if (entry.skillUseId) interruptSkillUse(state, 'target timeout');
      return;
    }
    if (entry.skillUseId && state._activeSkillUse?.id !== entry.skillUseId) return;
  }
  try {
    // If the client cancelled (flags=3 or null everything), pass `null`.
    const cancelled = parsed.flags === 3 || (parsed.serial === 0 && parsed.x === 0 && parsed.y === 0 && parsed.graphic === 0);
    if (!cancelled && typeof entry !== 'function') {
      const world = state.ctx?.world;
      const entity = parsed.serial
        ? (world?.mobiles?.get?.(parsed.serial >>> 0) ?? world?.items?.get?.(parsed.serial >>> 0))
        : null;
      if (parsed.serial && !entity) {
        state.sendSystemMessage?.('That target is no longer available.');
        if (entry.skillUseId) completeSkillUse(state, 'cancelled');
        return;
      }
      if (entry.maxRange != null) {
        const tx = entity?.x ?? parsed.x;
        const ty = entity?.y ?? parsed.y;
        const distance = Math.max(Math.abs((state.mobile.x | 0) - (tx | 0)), Math.abs((state.mobile.y | 0) - (ty | 0)));
        if (distance > entry.maxRange) {
          state.sendSystemMessage?.('That is too far away.');
          if (entry.skillUseId) completeSkillUse(state, 'cancelled');
          return;
        }
      }
    }
    const result = cb(cancelled ? null : parsed);
    if (entry?.skillUseId) {
      Promise.resolve(result).then(
        () => completeSkillUse(state, cancelled ? 'cancelled' : 'completed'),
        () => completeSkillUse(state, 'cancelled'),
      );
    }
  } catch (e) {
    if (entry?.skillUseId) completeSkillUse(state, 'cancelled');
    console.error('[target] callback threw:', e);
  }
}

/**
 * Build a helper the ScriptAPI can expose to solicit a target.
 * Attaches `requestTarget(state, cb, opts?)` behavior here (kept in handlers
 * module so it stays near the 0x6C wire code).
 *
 * Exposed via `api.targeting.request(state, cb, opts?)`.
 */
export const targeting = {
  /**
   * @param {import('./net-state.js').NetState} state
   * @param {(picked: {kind:number,id:number,flags:number,serial:number,x:number,y:number,z:number,graphic:number} | null) => void} cb
   * @param {{kind?:number, flags?:number, maxRange?:number, timeoutMs?:number, targetSerial?:number}} [opts]
   */
  request(state, cb, opts = {}) {
    // 0xBF 0x2D TargetedSpell macro.
    const pre = opts.targetSerial;
    if (pre) {
      const world = state.ctx?.world;
      const m = world?.mobiles?.get(pre);
      const it = m ? null : world?.items?.get(pre);
      if (m) {
        const result = cb({ kind: 1, id: 0, flags: opts.flags ?? 0, serial: pre,
             x: m.x | 0, y: m.y | 0, z: m.z | 0, graphic: m.body | 0 });
        if (state._activeSkillUse) Promise.resolve(result).finally(() => completeSkillUse(state));
        return;
      }
      if (it) {
        const result = cb({ kind: 0, id: 0, flags: opts.flags ?? 0, serial: pre,
             x: it.x | 0, y: it.y | 0, z: it.z | 0, graphic: it.itemId | 0 });
        if (state._activeSkillUse) Promise.resolve(result).finally(() => completeSkillUse(state));
        return;
      }
      // Stale serial — fall through to cursor.
    }
    if (!state.targetCallbacks) state.targetCallbacks = new Map();
    while (state.targetCallbacks.size >= 16) {
      const [oldestId, oldest] = state.targetCallbacks.entries().next().value ?? [];
      if (oldestId == null) break;
      cancelScheduled(oldest?.timer);
      state.targetCallbacks.delete(oldestId);
    }
    const id = (state._nextTargetId = (state._nextTargetId ?? 1) + 1);
    const timeoutMs = Math.max(1000, Math.min(SKILL_TARGET_TIMEOUT_MS, opts.timeoutMs ?? SKILL_TARGET_TIMEOUT_MS));
    const entry = {
      callback: cb,
      openedAt: Date.now(),
      expiresAt: Date.now() + timeoutMs,
      maxRange: opts.maxRange == null ? null : Math.max(0, opts.maxRange | 0),
      skillUseId: attachSkillTarget(state, id),
      sessionToken: state.interactionToken,
      timer: null,
    };
    entry.timer = scheduleStateOnce(state, `target:${id}`, timeoutMs, () => {
      if (state.targetCallbacks?.get(id) !== entry) return;
      state.targetCallbacks.delete(id);
      if (entry.skillUseId) interruptSkillUse(state, 'target timeout');
      else state.sendSystemMessage?.('Target request timed out.');
    });
    entry.timer.unref?.();
    state.targetCallbacks.set(id, entry);
    state.send(targetRequest({ id, kind: opts.kind ?? 0, flags: opts.flags ?? 0 }));
  },
};

// ---------------------------------------------------------------------------
// Gump dispatch.
// ---------------------------------------------------------------------------

function scheduleGumpExpiry(state) {
  cancelScheduled(state._gumpExpiryTimer);
  state._gumpExpiryTimer = null;
  let next = Infinity;
  for (const entry of state.activeGumps?.values?.() ?? []) {
    if (entry && typeof entry !== 'function') next = Math.min(next, entry.expiresAt);
  }
  if (!Number.isFinite(next)) return;
  const delay = Math.max(1, next - Date.now());
  state._gumpExpiryTimer = scheduleStateOnce(state, 'gump-expiry', delay, () => {
    state._gumpExpiryTimer = null;
    const removed = pruneActiveGumps(state);
    if (removed) diagnostics.gumpExpired(removed);
    scheduleGumpExpiry(state);
  });
  state._gumpExpiryTimer.unref?.();
}

function handleGumpResponse(state, pkt) {
  let parsed;
  try { parsed = readGumpResponse(pkt); }
  catch {
    diagnostics.gumpRejected('malformed');
    return;
  }
  // Audit rev.9 — Virtue gump 0x1CD bypasses the activeGumps table
  // because the client opens it locally (no server-pushed layout).
  // We invoke the matching virtue server-side via `invokeVirtue`.
  if ((parsed.gumpId >>> 0) === 0x1CD) {
    try {
      const mob = state.mobile;
      if (!mob) return;
      if ((parsed.serial >>> 0) !== (mob.serial >>> 0)
        || parsed.switches.length !== 0 || parsed.textEntries.length !== 0) {
        diagnostics.gumpRejected('virtue-shape');
        return;
      }
      const now = Date.now();
      if (now - (state._lastVirtueGumpAt ?? 0) < 750) {
        diagnostics.gumpRejected('virtue-rate');
        return;
      }
      state._lastVirtueGumpAt = now;
      const VIRTUE_KEY = ['', 'honesty', 'compassion', 'valor', 'justice',
                          'sacrifice', 'honor', 'spirituality', 'humility'];
      const key = VIRTUE_KEY[(parsed.buttonId | 0)];
      if (!key) return;
      Promise.resolve().then(async () => {
        try {
          const { invokeVirtue } = await import('../systems/rewards/virtues.js');
          const result = invokeVirtue(mob, key, /* target */ null);
          if (!result?.ok) {
            state.sendSystemMessage?.(`Cannot invoke ${key}: ${result?.reason ?? 'unknown'}.`);
          } else {
            state.sendSystemMessage?.(`You invoke ${key.charAt(0).toUpperCase() + key.slice(1)}.`);
          }
        } catch (e) { console.warn('[virtue] invoke failed:', e?.message); }
      });
    } catch { /* ignore */ }
    return;
  }
  const entry = state.activeGumps?.get(parsed.gumpId);
  if (!entry) {
    diagnostics.gumpRejected('unknown-or-replay');
    return;
  }
  // Support a callback left by a pre-upgrade hot-reload only for the current
  // process lifetime. New entries always use the validated object below.
  if (typeof entry === 'function') {
    state.activeGumps.delete(parsed.gumpId);
    try { entry(parsed); }
    catch (e) { diagnostics.gumpCallbackError(); console.error('[gump] callback threw:', e); }
    return;
  }
  if (entry.sessionToken != null && entry.sessionToken !== state.interactionToken) {
    state.activeGumps.delete(parsed.gumpId);
    diagnostics.gumpRejected('stale-session');
    return;
  }
  const verdict = validateGumpResponse(entry, parsed);
  if (!verdict.ok) {
    diagnostics.gumpRejected(verdict.reason);
    if (verdict.reason === 'expired') {
      state.activeGumps.delete(parsed.gumpId);
      diagnostics.gumpExpired();
      scheduleGumpExpiry(state);
    }
    return;
  }
  // Consume before invoking user code, so a synchronous or re-entrant replay
  // cannot execute the callback twice.
  entry.consumed = true;
  state.activeGumps.delete(parsed.gumpId);
  diagnostics.gumpResponse(Date.now() - entry.openedAt);
  scheduleGumpExpiry(state);
  try {
    const result = entry.callback(parsed);
    Promise.resolve(result).catch((e) => {
      diagnostics.gumpCallbackError();
      console.error('[gump] async callback rejected:', e);
    });
  } catch (e) {
    diagnostics.gumpCallbackError();
    console.error('[gump] callback threw:', e);
  }
}

/**
 * @typedef {(resp: {serial:number, gumpId:number, buttonId:number, switches:number[], textEntries:{entryId:number,text:string}[]}) => void} GumpCallback
 */
export const gumps = {
  /**
   * Send a gump to the client. Returns the chosen gumpId.
   *
   * @param {import('./net-state.js').NetState} state
   * @param {{layout:string, texts?:string[], x?:number, y?:number, gumpId?:number, serial?:number, lifetimeMs?:number}} gump
   * @param {GumpCallback} [cb]
   */
  send(state, gump, cb) {
    if (!state.activeGumps) state.activeGumps = new Map();
    let authoredGump = gump;
    try { authoredGump = state.ctx?.systems?.resolveServerGumpOverride?.(gump) ?? gump; }
    catch (error) { console.warn('[gump] JSON override failed; using source layout:', error?.message ?? error); }
    const definition = validateGumpDefinition(authoredGump);
    const estimatedBytes = definition.metadata.bytes
      + definition.texts.reduce((sum, text) => sum + text.length * 2 + 2, 0);
    const heavyRate = allowHeavyGump(state, estimatedBytes);
    if (!heavyRate.ok) {
      diagnostics.gumpRejected('heavy-rate');
      return 0;
    }
    const gumpId = (definition.gumpId ?? (state._nextGumpId = (state._nextGumpId ?? 1) + 1)) >>> 0;
    const serial = (definition.serial ?? state.mobile?.serial ?? 0) >>> 0;
    const expired = pruneActiveGumps(state);
    if (expired) diagnostics.gumpExpired(expired);

    // Bound connection-local interaction state. If the client keeps opening
    // dialogs without replying, evict the oldest one deterministically.
    while (state.activeGumps.size >= GUMP_LIMITS.activePerConnection) {
      let oldestId = null;
      let oldestAt = Infinity;
      for (const [id, active] of state.activeGumps) {
        const at = typeof active === 'function' ? 0 : active.openedAt;
        if (at < oldestAt) { oldestAt = at; oldestId = id; }
      }
      if (oldestId == null) break;
      state.activeGumps.delete(oldestId);
      state.send(closeGump(oldestId));
      diagnostics.gumpExpired();
    }

    const refreshed = state.activeGumps.has(gumpId);
    if (cb) {
      state.activeGumps.set(gumpId, makeActiveGumpEntry({
        serial, gumpId, callback: cb, metadata: definition.metadata,
        sessionToken: state.interactionToken,
        lifetimeMs: definition.lifetimeMs,
      }));
      scheduleGumpExpiry(state);
    } else if (refreshed) {
      state.activeGumps.delete(gumpId);
      scheduleGumpExpiry(state);
    }
    diagnostics.gumpOpened(refreshed);

    const builder = estimatedBytes > PACKED_GUMP_THRESHOLD ? displayGumpPacked : displayGump;
    const packet = builder({
      serial,
      gumpId,
      x: definition.x ?? 100,
      y: definition.y ?? 100,
      layout: definition.layout,
      texts: definition.texts,
    });
    if (packet.length > 0xffff) {
      state.activeGumps.delete(gumpId);
      scheduleGumpExpiry(state);
      throw new RangeError('encoded gump packet exceeds UO u16 packet length');
    }
    state.send(packet);
    return gumpId;
  },
  close(state, gumpId) {
    const existed = state.activeGumps?.delete(gumpId >>> 0) ?? false;
    if (state._gumpExpiryTimer) scheduleGumpExpiry(state);
    state.send(closeGump(gumpId >>> 0));
    if (existed) diagnostics.gumpClosed();
    return existed;
  },
};

function handleWearItem(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  let parsed;
  try { parsed = readWearItem(pkt); }
  catch { return; }
  const world = state.ctx.world;
  const item = world.items.get(parsed.itemSerial);
  const mob = world.mobiles.get(parsed.mobileSerial);
  if (!item || !mob) { state.send(bounce(0)); return; }
  // Only the holder (state.heldItem) can equip. Reject otherwise.
  // state.heldItem is an Item *object*, not a serial — compare via .serial.
  if (!state.heldItem || state.heldItem.serial !== item.serial) {
    state.send(bounce(5));
    return;
  }
  let pack = backpackOf(world, state.mobile);
  if (!pack) {
    ensureBackpack(world, state.mobile);
    pack = backpackOf(world, state.mobile);
  }
  const moveToPackAndPush = (held) => {
    if (!held || !pack) return false;
    setItemParent(world, held, pack.serial);
    held.layer = 0;
    held.gridX = Number.isFinite(held.gridX) ? held.gridX : 24 + ((held.serial >>> 0) % 96);
    held.gridY = Number.isFinite(held.gridY) ? held.gridY : 32 + (((held.serial >>> 8) >>> 0) % 80);
    held.gridLocation = held.gridLocation ?? 0;
    state.send(containerContentUpdate({
      serial: held.serial,
      itemId: held.itemId,
      amount: held.amount ?? 1,
      gridX: held.gridX,
      gridY: held.gridY,
      gridLocation: held.gridLocation,
      hue: held.hue ?? 0,
    }, pack.serial));
    return true;
  };
  const rejectEquip = (message = '') => {
    state.send(bounce(5));
    if (message) state.sendSystemMessage?.(message);
    // Bounce alone is not enough for the web client: the optimistic lift
    // already consumed the old container entity. Re-parent and push a fresh
    // 0x25 so the item cannot disappear or leave NetState stuck holding it.
    if (state.heldItem?.serial === item.serial) {
      moveToPackAndPush(item);
      state.heldItem = null;
    }
    return false;
  };
  if (mob !== state.mobile) {
    rejectEquip('You may only equip items on yourself.');
    return;
  }
  // Audit #35 P2 #8 — ServUO `BaseArmor.CanEquip` refuses when `from.Str
  // < StrRequirement` (cliloc 500213 "You are not strong enough to use
  // this."). The armor templates ship with `strReq` fields (e.g.
  // plate=95) but no equip-time check enforced them.
  if (Number.isFinite(item.strReq) && (mob.str | 0) < (item.strReq | 0)) {
    rejectEquip('You are not strong enough to use this.');
    return;
  }
  if (Number.isFinite(item.dexReq) && (mob.dex | 0) < (item.dexReq | 0)) {
    rejectEquip('You are not dexterous enough to use this.');
    return;
  }
  if (Number.isFinite(item.intReq) && (mob.int | 0) < (item.intReq | 0)) {
    rejectEquip('You are not intelligent enough to use this.');
    return;
  }
  if ((mob._resetEquipUntil ?? 0) > Date.now()) {
    rejectEquip('You must wait a moment before equipping another weapon.');
    return;
  }
  // Consolidated layer-collision + hand-mutex scan. Bug-hunt #2 B5:
  // previously two/three separate full mobiles+items walks; now ONE
  // walk over worn slots via the reverse parent index.
  // The server owns equipment routing. A client normally derives this byte
  // from tiledata, but stale/mismatched client data used to be able to send
  // layer 1 for a robe (canonical layer 22). That made the exact-layer swap
  // below put an equipped spellbook back into the backpack. Prefer the
  // runtime/template declaration whenever one exists and use the packet only
  // for legacy emulator items which do not carry metadata.
  const namedTemplate = getTemplate(item.definitionId)
    ?? getTemplate(item.template)
    ?? getTemplate(item.tagId);
  const templateLayer = Number(namedTemplate?.equipLayer ?? 0) | 0;
  const runtimeLayer = Number(item.equipLayer) | 0;
  const declaredLayer = runtimeLayer > 0 ? runtimeLayer : templateLayer;
  const spellbookLayer = item.spellbook ? 1 : 0;
  const authoritativeLayer = declaredLayer || spellbookLayer;
  const targetLayer = authoritativeLayer >= 1 && authoritativeLayer <= 29
    ? authoritativeLayer
    : parsed.layer;
  if (targetLayer < 1 || targetLayer > 29) {
    rejectEquip('That item cannot be equipped.');
    return;
  }
  const otherLayer = targetLayer === 1 ? 2 : targetLayer === 2 ? 1 : 0;
  const wantPop = (otherLayer && item.weapon);
  const popQueue = [];
  const wornIdx = world._childrenByParent?.get?.(mob.serial);
  const wornIter = wornIdx
    ? Array.from(wornIdx, (s) => world.items.get(s)).filter(Boolean)
    : [...world.items.values()].filter((it) => it.parent === mob.serial);
  for (const it of wornIter) {
    if (it === item) continue;
    // Canonical paperdoll swap: dropping onto an occupied layer moves the
    // previous item back into the backpack atomically. The old hard reject
    // produced no useful feedback and made drag-to-paperdoll look broken.
    if (it.layer === targetLayer) {
      if (targetLayer === 21) { rejectEquip('You cannot replace your backpack this way.'); return; }
      popQueue.push(it);
      continue;
    }
    // Hand-mutex — equipping a 2-handed weapon pops the 1-handed slot
    // and vice-versa. Spellbooks (item.spellbook) and shields
    // (item.shield) coexist with a weapon in the other hand, so we
    // only displace fellow WEAPONS.
    if (wantPop && it.layer === otherLayer && it.weapon
        && (targetLayer === 2 || !it.spellbook)) {
      popQueue.push(it);
    }
  }
  for (const popped of popQueue) {
    if (!pack) { rejectEquip('You need a backpack before changing equipment.'); return; }
    removeEquippedIndexItem(mob, popped);
    const off = removeEntity({ serial: popped.serial });
    for (const c of nearbyClients(world, mob)) c.client.send(off);
    // removeEntity may also reach the owner, so publish the new container
    // placement after it to make the final client state deterministic.
    moveToPackAndPush(popped);
    nudgeItemProperties(state, popped);
  }
  setItemParent(world, item, mob.serial);
  item.layer = targetLayer;
  delete item.gridX; delete item.gridY; delete item.gridLocation;
  state.heldItem = null;
  // PHASE BN: dispatch onEquip AFTER fields settle so the script sees
  // the final layer/parent state. Returning truthy means handled but
  // we still broadcast the equip-update so observers see the layer
  // change — the script can't gate paperdoll display.
  dispatchItemEvent(world, item, 'onEquip', mob);
  syncMobileEquipmentIndex(world, mob);
  nudgeItemProperties(state, item);
  // PHASE FM: when the equipped item is a weapon, copy its combat
  // descriptor onto the mob so combat-formulas / ranged-arrow consume
  // / slayer matrix pick it up. Layer 1 (right hand) is the primary
  // weapon slot in UO. We read `item.weapon` payload — set by the
  // weapon templates (PHASE FN below).
  if (item.layer === 1 || item.layer === 2) {
    if (item.weapon) {
      mob._resetEquipUntil = Date.now() + 500; // ServUO BaseWeapon.ResetEquipTimer.
      mob._weapon = { ...item.weapon, slayer: item.slayer };
      // Track the weapon item's serial so the swing path can decay its
      // durability on hit. Pure value-copies of `item.weapon` would lose
      // the link back to the source item.
      mob._weaponSerial = item.serial;
      // Bow/crossbow draw on equip — ServUO `BaseRanged.OnEquip` arms
      // the draw timer so the wielder can't instantly fire a pre-loaded
      // arrow the frame they swap from a melee weapon. Move-time stamp
      // alone allowed an "equip + click target on same tick" first shot
      // with no draw delay. Mirrors the move-handler stamp at line 1950.
      if ((item.weapon.range ?? 1) > 1) {
        mob._archeryDrawUntil = Date.now() + 1000;
      }
    }
  }
  // PHASE HK: shield slot (layer 2) sets `_hasShield` for the parry
  // skill gate. Two-handed weapons clear it — they occupy layer 2
  // but aren't shields. ServUO `BaseShield.OnEquip` does the same.
  if (item.layer === 2) {
    if (item.shield) mob._hasShield = true;
    else if (item.weapon) mob._hasShield = false;
  }
  // PHASE HL: dual-wield detection. After this equip, scan for both
  // hand slots filled with weapons (no shield in either) and tag the
  // mob accordingly so combat-formulas can apply the swing penalty.
  // Bug-hunt #3 A3: reverse parent index — ~10 worn slots instead of
  // 110k. We can stop early once both hand slots are resolved.
  if (item.layer === 1 || item.layer === 2) {
    let layer1Weapon = null, layer2Weapon = null, layer2Shield = false;
    const wornIdx = world._childrenByParent?.get?.(mob.serial);
    const wornIter = wornIdx
      ? Array.from(wornIdx, (s) => world.items.get(s)).filter(Boolean)
      : [...world.items.values()].filter((it) => it.parent === mob.serial);
    for (const it of wornIter) {
      if (it.layer === 1 && it.weapon) layer1Weapon = it;
      else if (it.layer === 2) {
        if (it.shield) layer2Shield = true;
        else if (it.weapon) layer2Weapon = it;
      }
    }
    mob._dualWield = Boolean(layer1Weapon && layer2Weapon && !layer2Shield);
  }
  const msg = equipUpdate({
    serial: item.serial, itemId: item.itemId, layer: item.layer,
    parent: mob.serial, hue: item.hue ?? 0,
  });
  for (const c of nearbyClients(world, mob)) c.client.send(msg);
}

/**
 * Make sure `mob` has a backpack equipped on layer 21. Returning players
 * sometimes lost theirs (cursor-held during disconnect, for one) and ended
 * up unable to pick anything up. Idempotent — bails out if a backpack already
 * exists on that layer.
 *
 * @param {import('../world/world.js').World} world
 * @param {import('../world/world.js').Mobile} mob
 */
function ensureBackpack(world, mob) {
  // Reverse parent index — walks ≤10 worn items per check. Bug-hunt #3 A4.
  const idx = world._childrenByParent?.get?.(mob.serial);
  let backpack = null;
  if (idx) {
    for (const s of idx) {
      const it = world.items.get(s);
      if (it?.layer === 21 && (it.definitionId === 'backpack' || (it.artId ?? it.itemId) === 0x0E75)) {
        backpack = it;
        break;
      }
    }
  } else {
    for (const it of world.items.values()) {
      if (it.parent === mob.serial && it.layer === 21
          && (it.definitionId === 'backpack' || (it.artId ?? it.itemId) === 0x0E75)) {
        backpack = it;
        break;
      }
    }
  }
  if (backpack) {
    // One-time migration for old saves created before item definitions were
    // persisted. The graphic is only presentation; this assignment is safe
    // because the equipped layer + canonical bag graphic already identify an
    // actual legacy backpack, not an arbitrary item sharing its art.
    backpack.definitionId ||= 'backpack';
    backpack.artId = backpack.itemId = 0x0E75;
    backpack.gumpId ||= 0x003C;
    backpack.container = true;
    backpack.capacity ||= 125;
    backpack.name ||= 'a backpack';
    backpack.movable = true;
    return backpack;
  }
  return createItem(world, {
    definitionId: 'backpack',
    artId: 0x0E75,
    hue: 0,
    x: mob.x, y: mob.y, z: mob.z, map: mob.map,
    parent: mob.serial,
    layer: 21,
    gumpId: 0x003C,
    movable: true,
  });
}

function outfitFreshMobile(world, mob) {
  // Fill missing canonical slots independently. The old all-or-nothing guard
  // returned as soon as it saw layer 21, so ensureBackpack() followed by
  // outfitFreshMobile() guaranteed a returning naked player stayed naked.
  const occupiedLayers = new Set();
  const idx = world._childrenByParent?.get?.(mob.serial);
  if (idx) {
    for (const s of idx) {
      const it = world.items.get(s);
      if (it?.layer) occupiedLayers.add(it.layer | 0);
    }
  } else {
    for (const it of world.items.values()) {
      if (it.parent === mob.serial && it.layer) occupiedLayers.add(it.layer | 0);
    }
  }
  const female = (mob.body | 0) === 401;
  /** @type {Array<{definitionId:string, artId:number, layer:number, hue:number}>} */
  // Layer numbers come straight from tiledata.quality (UO Layer enum):
  //   3 = Shoes, 4 = Pants, 5 = Shirt, 21 = Backpack. The original outfit
  //   table swapped 3 and 4, which silently broke every paperdoll lift on
  //   the client: clicking the pants area routed to layer 4 (where boots
  //   were stored) and the server lifted the boots instead, so the visible
  //   pants stayed on the doll while the user was suddenly carrying shoes.
  const outfit = [
    { definitionId: 'boots',      artId: 0x170B, layer: 3, hue: 0x021C },
    { definitionId: 'long-pants', artId: 0x1539, layer: 4, hue: 0x03BA },
    { definitionId: 'shirt',      artId: 0x1517, layer: 5, hue: 0x0388 },
  ];
  if (female) {
    // Tiledata defines the skirt on its own layer 23; don't force it into the
    // pants slot merely because it is part of the same starter outfit.
    outfit[1] = { definitionId: 'skirt', artId: 0x1516, layer: 23, hue: 0x03BA };
  }

  /** @type {Record<number, {serial:number}>} */
  const created = {};
  for (const piece of outfit) {
    if (occupiedLayers.has(piece.layer)) continue;
    const it = createItem(world, {
      definitionId: piece.definitionId,
      artId: piece.artId,
      hue: piece.hue,
      x: mob.x, y: mob.y, z: mob.z, map: mob.map,
      parent: mob.serial,
      layer: piece.layer,
      movable: true,
    });
    created[piece.layer] = it;
  }

  const backpackWasMissing = !occupiedLayers.has(21);
  const backpack = ensureBackpack(world, mob);

  // Stash a handful of spare clothes inside the backpack so players can
  // dress/undress their character and watch the animation overlays swap
  // in real time. Each entry is a test-only wardrobe item placed at a
  // distinct (gridX, gridY) so they don't stack on top of each other in
  // the backpack gump.
  if (backpack && backpackWasMissing) {
    /**
     * @type {Array<{itemId:number, hue:number, gx:number, gy:number}>}
     * Gump grid positions — backpack inner bounds roughly 44..142 × 65..140.
     */
    const wardrobe = [
      { definitionId: 'robe',        artId: 0x1F03, hue: 0x0481, gx:  60, gy:  80 },
      { definitionId: 'robe',        artId: 0x1F03, hue: 0x0021, gx:  80, gy:  80 },
      { definitionId: 'shirt',       artId: 0x1517, hue: 0x0495, gx: 100, gy:  80 },
      { definitionId: 'long-pants',  artId: 0x1539, hue: 0x0386, gx: 120, gy:  80 },
      { definitionId: 'thigh-boots', artId: 0x1711, hue: 0x0000, gx:  60, gy: 110 },
      { definitionId: 'boots',       artId: 0x170B, hue: 0x0000, gx:  80, gy: 110 },
      { definitionId: 'cloak',       artId: 0x1515, hue: 0x0455, gx: 100, gy: 110 },
    ];
    for (const w of wardrobe) {
      createItem(world, {
        definitionId: w.definitionId,
        artId: w.artId,
        hue: w.hue,
        x: 0, y: 0, z: 0, map: mob.map,
        parent: backpack.serial,
        layer: 0,
        gridX: w.gx,
        gridY: w.gy,
        movable: true,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Context menu dispatch.
// ---------------------------------------------------------------------------

/**
 * Provider registry: functions that look at a (state, target) and return
 * context menu entries or null.
 *
 * @typedef {Object} ContextEntry
 * @property {number} responseId
 * @property {number} cliloc
 * @property {number} [flags]
 * @property {string} [label]       plain-text fallback for rich NodeUO UI
 * @property {string} [nodeUOLabel] optional rich-UI label override
 * @property {'talk'|'trade'|'service'|'character'} [nodeUOKind]
 * @property {() => void} onPick
 */

function handleContextMenuRequest(state, serial) {
  state.contextMenuEntries = null;
  if (state.stage !== Stage.InWorld) return;
  const target = queryTarget(state, serial);
  const provider = state.ctx.contextMenuProvider;
  if (!provider || !target) return;
  const entries = provider(state, serial)?.slice(0, 255);
  if (!entries || entries.length === 0) return;
  // One popup per player. Tie selections to the same live target, even
  // if another entity has since acquired the same serial.
  state.contextMenuEntries = { target, entries, viewer: state.mobile };
  state.send(displayContextMenu({
    serial,
    entries: entries.map((e) => ({
      responseId: e.responseId,
      cliloc: e.cliloc,
      flags: e.flags ?? 0,
    })),
  }));
}

function handleContextMenuResponse(state, serial, responseId) {
  const menu = state.contextMenuEntries;
  state.contextMenuEntries = null;
  if (!menu || state.stage !== Stage.InWorld || menu.viewer !== state.mobile
      || menu.target !== queryTarget(state, serial)) return;
  const entry = menu.entries.find((e) => e.responseId === responseId);
  if (!entry?.onPick || (entry.flags & 1)) return;
  try { entry.onPick(); }
  catch (e) { console.error('[ctxmenu] pick threw:', e); }
}

export const contextMenus = {
  /**
   * Install a provider. `fn(state, serial)` returns an array of entries or null.
   * @param {import('./net-state.js').NetState['ctx']} ctx
   * @param {(state: import('./net-state.js').NetState, serial:number) => (ContextEntry[]|null)} fn
   */
  setProvider(ctx, fn) { ctx.contextMenuProvider = fn; },

  /** Invoke exactly the same use logic as a client 0x06 double-click. */
  use(state, serial) { handleUseSerial(state, serial >>> 0); },
};

// ---------------------------------------------------------------------------
// Vendor (shop) dispatch.
// ---------------------------------------------------------------------------
//
// The server-side vendor state is owned by scripts; each vendor registers
// itself with `vendors.register(serial, {buyStock, onBuy?, onSell?})`. When a
// client double-clicks a vendor (handled in `handleUseReq`), we look up the
// registration and send 0x74 OpenBuyWindow + 0x3C container contents.

/**
 * @typedef {{serial:number, itemId:number, hue:number, amount:number, price:number, description:string}} BuyEntry
 * @typedef {Object} VendorConfig
 * @property {number} vendorSerial
 * @property {() => BuyEntry[]} listStock
 * @property {(buyer?: object) => BuyEntry[]} [quoteStock] Read-only offer with regional prices. Never used to restock.
 * @property {() => {itemId:number, price:number}[]} [listSellable]
 * @property {(state: import('./net-state.js').NetState, picks: {serial:number, amount:number}[], sessionPrices?: Map<number, number>) => void} [onBuy]
 * @property {(state: import('./net-state.js').NetState, picks: {serial:number, amount:number}[]) => void} [onSell]
 */

// ---------------------------------------------------------------------------
// Mobile drag-drop hooks — content scripts register an acceptor callback
// for an NPC's serial. When a player drops an item ON that NPC, handleDrop
// invokes the hook; truthy return = item consumed (tip vendor, give quest
// reward), falsy = refuse and bounce. Mirrors ServUO `Mobile.OnDragDrop`.
// ---------------------------------------------------------------------------

/**
 * @typedef {(state: import('./net-state.js').NetState,
 *            mob: import('../world/world.js').Mobile,
 *            item: import('../world/items.js').Item) => boolean} MobileDragDropHook
 */

/** @type {Map<number, MobileDragDropHook>} */
const mobileDragDropRegistry = new Map();

export const mobileDragDrop = {
  /** @param {number} mobileSerial @param {MobileDragDropHook} fn */
  register(mobileSerial, fn) { mobileDragDropRegistry.set(mobileSerial >>> 0, fn); },
  unregister(mobileSerial) { mobileDragDropRegistry.delete(mobileSerial >>> 0); },
  /**
   * Run the hook (if any) for `mob`. Returns the hook's truthy/falsy
   * verdict, or false when no hook is registered. Errors in the hook
   * are caught and treated as a refusal so a buggy script can't leave
   * the player's heldItem in a stuck state.
   */
  dispatch(state, mob, item) {
    const fn = mobileDragDropRegistry.get(mob.serial >>> 0);
    if (!fn) return false;
    try { return Boolean(fn(state, mob, item)); }
    catch (e) {
      console.error('[mobile-drag-drop] hook threw:', e);
      return false;
    }
  },
};

/** @type {Map<number, VendorConfig>} */
const vendorRegistry = new Map();
const VENDOR_SESSION_TTL_MS = 30_000;
const VENDOR_USE_RANGE = 3;
const VENDOR_MAX_LINES = 100;

function vendorInRange(state, serial) {
  const actor = state.mobile;
  const vendor = state.ctx.world.mobiles.get(serial >>> 0);
  return !!(actor && vendor && actor.map === vendor.map
    && !actor.dead && !actor.ghost && (actor.hp ?? 1) > 0
    && !vendor.dead && !vendor.ghost && (vendor.hp ?? 1) > 0
    && Math.max(Math.abs(actor.x - vendor.x), Math.abs(actor.y - vendor.y)) <= VENDOR_USE_RANGE);
}

function startVendorSession(state, serial, kind, entries) {
  state._vendorSession = {
    vendorSerial: serial >>> 0,
    kind,
    openedAt: Date.now(),
    entries: new Map(entries.map((entry) => [entry.serial >>> 0, Object.freeze({ ...entry })])),
  };
}

function validateVendorReply(state, serial, kind, items) {
  const session = state._vendorSession;
  state._vendorSession = null; // replies are single-use, including rejected ones
  if (!session || session.vendorSerial !== (serial >>> 0) || session.kind !== kind) return null;
  if (Date.now() - session.openedAt > VENDOR_SESSION_TTL_MS || !vendorInRange(state, serial)) return null;
  if (!Array.isArray(items) || items.length > VENDOR_MAX_LINES) return null;
  const seen = new Set();
  const accepted = [];
  for (const pick of items) {
    const key = pick.serial >>> 0;
    const offered = session.entries.get(key);
    if (!offered || seen.has(key) || !Number.isInteger(pick.amount) || pick.amount < 1) return null;
    if (pick.amount > Math.max(1, Number(offered.amount) || 1)) return null;
    seen.add(key);
    accepted.push({ serial: key, amount: pick.amount, offered });
  }
  if (kind === 'buy') {
    let addedWeight = 0;
    for (const { amount, offered } of accepted) {
      addedWeight += Math.max(0, Number(offered.weight) || 0) * amount;
    }
    if (!canCarry(state.ctx.world, state.mobile, addedWeight)) return null;
  }
  return accepted;
}

export const vendors = {
  /** @param {VendorConfig} cfg */
  register(cfg) { vendorRegistry.set(cfg.vendorSerial, cfg); },
  unregister(serial) { vendorRegistry.delete(serial); },
  get(serial) { return vendorRegistry.get(serial); },
  entries() { return vendorRegistry.entries(); },
  /**
   * Open the buy window on `state` for the vendor identified by `serial`.
   */
  openBuy(state, serial) {
    const cfg = vendorRegistry.get(serial);
    if (!cfg || !vendorInRange(state, serial)) return false;
    const stock = (cfg.quoteStock?.(state.mobile) ?? cfg.listStock()).filter((e) => Number(e.amount) > 0
      && Number.isFinite(e.price) && e.price >= 0).slice(0, 255);
    startVendorSession(state, serial, 'buy', stock);
    if (state.supportsNodeUO?.(NodeUOFeature.VendorInsights)) {
      // Supplier rebates are personal. Never show another customer's quote.
      const history = state._vendorPriceHistory ??= new Map();
      const previous = history.get(serial >>> 0) ?? new Map();
      const entries = stock.map((entry) => ({
        serial: entry.serial >>> 0,
        itemId: entry.itemId | 0,
        price: entry.price | 0,
        previousPrice: previous.get(entry.itemId | 0) ?? null,
        available: Number.isFinite(entry.amount) ? entry.amount | 0 : null,
      }));
      history.delete(serial >>> 0);
      history.set(serial >>> 0, new Map(stock.map((entry) => [entry.itemId | 0, entry.price | 0])));
      if (history.size > 32) history.delete(history.keys().next().value);
      const requestId = ((state._vendorInsightRequestId = ((state._vendorInsightRequestId ?? 0) + 1) >>> 0));
      const payload = { vendorSerial: serial >>> 0, entries };
      sendNodeUOEvent(state, {
        feature: NodeUOFeature.VendorInsights, requestId, payload,
      });
    }
    // Standard vendor flow sends the display container first, then 0x74.
    // This lets ClassicUO/browser clients pair each price/name row with the
    // stock serial/art before constructing the shop window.
    state.send(containerContents(serial, stock.map((e, i) => ({
      serial: e.serial, itemId: e.itemId, hue: e.hue,
      amount: Number.isFinite(e.amount) ? Math.min(0xffff, e.amount) : 999,
      gridX: (i % 8) * 18, gridY: Math.floor(i / 8) * 18,
      gridLocation: i,
    }))));
    state.send(openBuyWindow({
      vendorSerial: serial,
      entries: stock.map((e) => ({ price: e.price, description: e.description })),
    }));
    return true;
  },

  /**
   * Open the sell window: scans the player's backpack for items the vendor
   * will buy back and sends 0x9E. If the vendor has no `listSellable`, every
   * item in the pack is offered at half the vendor's listed price (or 1gp).
   */
  openSell(state, serial) {
    const cfg = vendorRegistry.get(serial);
    if (!cfg || !state.mobile) return false;
    const world = state.ctx.world;
    // Bug-hunt #7 B3: was iterating items with `parent === state.mobile.serial`
    // which is the parent of WORN equipment, not backpack contents — so
    // sell-windows previously listed the player's armor + weapons. ServUO
    // sell-window must scan the layer-21 backpack child set instead.
    let backpackSerial = null;
    const wornIdx = world._childrenByParent?.get?.(state.mobile.serial);
    if (wornIdx) {
      for (const s of wornIdx) {
        const it = world.items.get(s);
        if (it?.layer === 21) { backpackSerial = it.serial; break; }
      }
    }
    if (!backpackSerial) return false;
    if (!vendorInRange(state, serial)) return false;
    const stock = cfg.listStock();
    const priceByItemId = new Map();
    const sellable = cfg.listSellable?.() ?? stock.map((s) => ({
      itemId: s.itemId, price: Math.max(1, Math.floor(s.price / 2)),
    }));
    for (const s of sellable) {
      const prior = priceByItemId.get(s.itemId) ?? 0;
      if (Number.isFinite(s.price) && s.price > prior) priceByItemId.set(s.itemId, s.price);
    }
    /** @type {{serial:number, itemId:number, hue:number, amount:number, price:number, name:string}[]} */
    const entries = [];
    const packIdx = world._childrenByParent?.get?.(backpackSerial);
    const itemIter = packIdx
      ? Array.from(packIdx, (s) => world.items.get(s)).filter(Boolean)
      : Array.from(world.items.values()).filter((it) => it.parent === backpackSerial);
    for (const it of itemIter) {
      const price = priceByItemId.get(it.itemId);
      if (!price || it.insured || it.blessed || it.movable === false) continue;
      entries.push({
        serial: it.serial >>> 0,
        itemId: it.itemId, hue: it.hue ?? 0,
        amount: it.amount ?? 1, price,
        name: it.name ?? `item ${it.itemId.toString(16)}`,
      });
    }
    if (entries.length === 0) return false;
    startVendorSession(state, serial, 'sell', entries);
    state.send(vendorSellList({ vendorSerial: serial, entries }));
    return true;
  },
};

function handleBuyRequest(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  let parsed;
  try { parsed = readBuyRequest(pkt); }
  catch { return; }
  const cfg = vendorRegistry.get(parsed.vendorSerial);
  if (!cfg) return;
  if (parsed.flag !== 0x02) return;              // cancelled
  const items = validateVendorReply(state, parsed.vendorSerial, 'buy', parsed.items);
  if (!items) return;
  try {
    const picks = items.map(({ serial, amount }) => ({ serial, amount }));
    if (cfg.quoteStock) {
      // Price never comes from the client. Validation above consumes a
      // single-use, short-lived, immutable server-side offer.
      cfg.onBuy?.(state, picks, new Map(items.map(({ serial, offered }) => [serial, offered.price])));
    } else cfg.onBuy?.(state, picks);
  }
  catch (e) { console.error('[vendor] onBuy threw:', e); }
}

function handleSellReply(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  let parsed;
  try { parsed = readSellReply(pkt); }
  catch { return; }
  const cfg = vendorRegistry.get(parsed.vendorSerial);
  if (!cfg) return;
  const items = validateVendorReply(state, parsed.vendorSerial, 'sell', parsed.items);
  if (!items) return;
  try { cfg.onSell?.(state, items.map(({ serial, amount }) => ({ serial, amount }))); }
  catch (e) { console.error('[vendor] onSell threw:', e); }
}

// ---------------------------------------------------------------------------
// Books dispatch.
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} BookRecord
 * @property {string} title
 * @property {string} author
 * @property {string[][]} pages
 * @property {boolean} writable
 */

/** @type {Map<number, BookRecord>} */
const bookRegistry = new Map();

function carriedBook(state, item) {
  let parent = item?.parent;
  for (let depth=0; parent!=null && depth<32; depth++) {
    if (parent===state.mobile?.serial) return true;
    parent=state.ctx.world.items.get(parent)?.parent;
  }
  return false;
}

// Both a double-click and a direct page request use this projection.
// Hidden text never goes to the browser or a stock client.
function letterPages(state, serial, rec) {
  const item = state.ctx?.world?.items?.get(serial);
  if (item?._guildSeal) {
    const reader = state.mobile, seal = item._guildSeal;
    if (!reader || !carriedBook(state, item) || reader._guild?.name !== seal.name ||
      !reader._guild.members?.has(reader.serial)) return null;
    return rec.pages.map((page, i) => seal.pages[i]?.includes(reader.serial) ? page : ['Sealed entry']);
  }
  const letter = item?.letter;
  if (!letter) return rec.pages;
  if (!state.mobile || !carriedBook(state,item)) return null;
  if (state.mobile.serial === letter.writer || state.mobile.serial === letter.recipient) return rec.pages;
  if (letter.mode === 'secret') return rec.pages.map((page,i)=>i===rec.pages.length-1
    ? ['The ink is invisible.', 'Only the addressee', 'can read this page.'] : page);
  return letter.mode==='public'||letter.mode==='plan' ? rec.pages : null;
}

function persistBook(state, serial, rec) {
  const world = state.ctx.world;
  const item = world.items.get(serial);
  item.title = rec.title;
  item.author = rec.author;
  item.pages = rec.pages;
  item.writable = rec.writable;
  if (item.script === 'readable-book') {
    item.bookPageDetails = rec.pages.map((lines,i)=>({page:i+1,lines}));
    rec.pageDetails = item.bookPageDetails;
  }
  world.mutationJournal?.queue(serial,undefined,'item');
}

export const books = {
  /** @param {number} serial @param {BookRecord} rec */
  register(serial, rec) { bookRegistry.set(serial, rec); },
  unregister(serial) { bookRegistry.delete(serial); },
  get(serial) { return bookRegistry.get(serial); },
  open(state, serial) {
    const rec = bookRegistry.get(serial);
    if (!rec) return false;
    const pages = letterPages(state,serial,rec);
    if (!pages) {
      state.sendSystemMessage?.(state.ctx?.world?.items?.get(serial)?._guildSeal
        ? 'Carry this book as a member of its guild.'
        : 'Carry the letter. Private correspondence opens only for its writer or addressee.');
      return true;
    }
    state.send(openBookNew({
      serial, writable: rec.writable, pages: pages.length,
      title: rec.title, author: rec.author,
    }));
    // Keep multi-byte books inside the 16-bit packet limit.
    for (let start=0; start<pages.length; start+=24) {
      state.send(bookPages({ serial, pages:pages.slice(start,start+24), firstPage:start+1 }));
    }
    return true;
  },
};

/**
 * BUGFIX #40 (PHASE BX): the previous handlers happily applied a book
 * write to whichever serial the client supplied, with no proximity or
 * ownership check. Any logged-in account that knew (or guessed) a
 * book's serial could overwrite its pages and title. Now we validate
 * the writer:
 *   - book item must exist in world.items
 *   - either lives on the writer's mobile (parent === serial), OR
 *     sits on the ground within MAX_WRITE_RANGE tiles, OR
 *     lives in a container the writer has open
 * Mirrors the same access pattern handlePickUp uses for items.
 */
const MAX_BOOK_WRITE_RANGE = 3;

function bookWriteAllowed(state, serial) {
  if (state.stage !== Stage.InWorld || !state.mobile) return false;
  const world = state.ctx?.world;
  if (!world) return false;
  const item = world.items?.get?.(serial >>> 0);
  if (!item) return false;          // unknown serial — drop silently
  // (a) carried by writer (paperdoll layer or in their pack chain)
  if (carriedBook(state,item)) return true;
  if (item.letter) return false;
  // (b) on ground next to writer
  if (item.parent == null) {
    if (item.map !== state.mobile.map) return false;
    const dx = Math.abs(item.x - state.mobile.x);
    const dy = Math.abs(item.y - state.mobile.y);
    return Math.max(dx, dy) <= MAX_BOOK_WRITE_RANGE;
  }
  // (c) inside a container the writer has open
  return state.openContainers?.has?.(item.parent) === true;
}

function handleBookPagesInbound(state, pkt) {
  let parsed;
  try { parsed = readBookPages(pkt); }
  catch { return; }
  if (!bookWriteAllowed(state, parsed.serial)) return;
  const rec = bookRegistry.get(parsed.serial);
  if (!rec) return;
  if (parsed.requestedPage) {
    const page = letterPages(state,parsed.serial,rec)?.[parsed.requestedPage - 1];
    if (page) state.send(bookPages({ serial: parsed.serial, pages: [page], firstPage: parsed.requestedPage }));
    return;
  }
  // Validate the entire update before changing anything. ClassicUO usually
  // submits just one page at a time, not a full book starting at page 1.
  if (!rec.writable || parsed.pages.length > rec.pages.length
      || parsed.numbers.some(number => number > rec.pages.length)
      || parsed.pages.some(lines => lines.length > 8 || lines.some(line => line.length >= 80))) return;
  const letter = state.ctx.world.items.get(parsed.serial).letter;
  if (letter && (letter.mode!=='draft' || letter.writer!==state.mobile.serial)) return;
  for (const [i, lines] of parsed.pages.entries()) {
    rec.pages[parsed.numbers[i] - 1] = lines;
  }
  persistBook(state,parsed.serial,rec);
}

function handleBookHeaderInbound(state, pkt) {
  let parsed;
  try { parsed = readBookHeader(pkt); }
  catch { return; }
  if (!bookWriteAllowed(state, parsed.serial)) return;
  const rec = bookRegistry.get(parsed.serial);
  if (!rec?.writable || Buffer.byteLength(parsed.title) > 60 || Buffer.byteLength(parsed.author) > 30) return;
  const letter = state.ctx.world.items.get(parsed.serial).letter;
  if (letter && (letter.mode!=='draft' || letter.writer!==state.mobile.serial)) return;
  rec.title = parsed.title;
  if (!letter) rec.author = parsed.author;
  persistBook(state,parsed.serial,rec);
}

export const _bookWriteAllowedForTest = bookWriteAllowed;

// ---------------------------------------------------------------------------
// Spellbooks — an item whose `gumpId` is the spellbook gump and whose
// `spellbookOffset` + `spellbookContent` fields describe which spells the
// player knows. On double-click we send 0xBF 0x1B so the client renders the
// correct spell icons, then fall through to the normal container open flow.
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} SpellbookRecord
 * @property {number} serial
 * @property {number} offset            first spell id (1 = Magery)
 * @property {bigint} content           64-bit spell mask
 */

/** @type {Map<number, SpellbookRecord>} */
const spellbookRegistry = new Map();

const SPELLBOOK_OFFSET_BY_OPEN_TYPE = Object.freeze([
  1,    // 0 Magery
  101,  // 1 Necromancy
  201,  // 2 Chivalry
  401,  // 3 Bushido
  501,  // 4 Ninjitsu
  601,  // 5 Spellweaving
  678,  // 6 Mysticism
  700,  // 7 Mastery
]);

export const spellbooks = {
  /** @param {SpellbookRecord} rec */
  register(rec) { spellbookRegistry.set(rec.serial, rec); },
  unregister(serial) { spellbookRegistry.delete(serial); },
  get(serial) { return spellbookRegistry.get(serial); },
  /** Toggle whether a given spell is learned (spellId is absolute). */
  learn(serial, spellId, known = true) {
    const rec = spellbookRegistry.get(serial);
    if (!rec) return false;
    const bit = BigInt(spellId - rec.offset);
    if (bit < 0n || bit > 63n) return false;
    const mask = 1n << bit;
    rec.content = known ? (rec.content | mask) : (rec.content & ~mask);
    return true;
  },
  /** True if the book knows the given spell id. */
  knows(serial, spellId) {
    const rec = spellbookRegistry.get(serial);
    if (!rec) return false;
    const bit = BigInt(spellId - rec.offset);
    if (bit < 0n || bit > 63n) return false;
    return (rec.content & (1n << bit)) !== 0n;
  },
  /** Send 0xBF 0x1B to the client for the given spellbook. */
  sendContent(state, serial) {
    const rec = spellbookRegistry.get(serial);
    if (!rec) return false;
    state.send(extNewSpellbookContent({
      serial: rec.serial, offset: rec.offset, content: rec.content,
    }));
    return true;
  },
};

function ensureSpellbookRegisteredFromItem(item) {
  if (!item || spellbookRegistry.has(item.serial)) return false;
  if (!item.spellbook) return false;
  const offset = Number(item.spellbookOffset ?? item.firstSpellId ?? 1) | 0;
  if (offset <= 0) return false;
  // Default discovered books to "all spells learned" so the gump shows
  // the grid filled in. Admins can [teach to remove specific spells.
  spellbooks.register({ serial: item.serial, offset, content: 0xFFFFFFFFFFFFFFFFn });
  item.spellbook = true;
  return true;
}

function openOwnedSpellbookByType(state, type) {
  if (state.stage !== Stage.InWorld || !state.mobile) return false;
  const world = state.ctx?.world;
  if (!world) return false;
  const offset = SPELLBOOK_OFFSET_BY_OPEN_TYPE[type & 0xff] ?? 1;
  // Include equipped and nested books, even when an older container lacks
  // a gump id. Only the player's own inventory may populate this registry.
  const owner = state.mobile.serial >>> 0;
  const seen = new Set([owner]);
  let parents = [owner];
  for (let depth = 0; depth < 9 && parents.length; depth++) {
    const next = [];
    for (const parent of parents) {
      for (const item of itemsMod.containerChildren(world, parent)) {
        if (seen.has(item.serial)) continue;
        seen.add(item.serial);
        ensureSpellbookRegisteredFromItem(item);
        const rec = spellbookRegistry.get(item.serial);
        if (rec?.offset === offset) {
          spellbooks.sendContent(state, item.serial);
          return true;
        }
        if (!world._childrenByParent || world._childrenByParent.has(item.serial)) next.push(item.serial);
      }
    }
    parents = next;
  }

  state.sendSystemMessage?.('You do not have that spellbook.');
  return false;
}

// ---------------------------------------------------------------------------
// Combat atoms — warmode, damage, animation helpers.
// ---------------------------------------------------------------------------

function handleWarmodeReq(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const { warmode: on } = readWarmode(pkt);
  const mob = state.mobile;
  mob.flags = on ? (mob.flags | 0x40) : (mob.flags & ~0x40);
  // Echo to the client + nearby observers. ClassicUO `GameActions.
  // RequestWarMode` plays a random combat music track (id 38/39/40)
  // on war-enter and stops it on war-exit — handled client-side off
  // the 0x72 echo, NOT a server-emitted SFX. No PlaySound here.
  state.send(warmode(on));
  const world = state.ctx.world;
  // Compute equipment once — each mobileIncoming below carries the same
  // payload, and equipmentFor() walks all world.items each call.
  const myEquipment = equipmentFor(world, mob);
  for (const c of nearbyClients(world, mob, mob)) {
    c.client.send(mobileIncoming({
      serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
      direction: mob.direction, hue: mob.hue, flags: mob.flags,
      notoriety: mob.notoriety,
      equipment: myEquipment,
    }));
  }
  // Dropping warmode cancels any ongoing auto-attack. Bug-hunt #9 #12 —
  // also clear `nextSwingAt` so a rapid war-on/off + re-target exploit
  // can't fire the first swing without the 500ms wind-up window.
  if (!on) {
    state.combatant = 0;
    state.nextSwingAt = 0;
  }
}

// ---- Attack request (0x05) ----------------------------------------------
//
// The classic client sends 0x05 when the player single-clicks an enemy in
// war mode, or when auto-attack targets a new mobile. We mark the target
// as the combatant for subsequent swings; swing cadence is driven by the
// combat scheduler.

function handleAttackReq(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  if (state.mobile.ghost) return;
  const r = new PacketReader(pkt);
  r.readU8();
  const serial = r.readU32();
  // Damageable world item path — beacons, totems, banners. Apply one
  // weapon swing's worth of damage via the systems/housing/damageable-items.js
  // module. Items don't enter the regular combat loop (no swing timer,
  // no skill gain) — single-shot per attack.
  const item = state.ctx.world.items?.get?.(serial);
  if (item?.damageable) {
    const dmgSys = state.ctx?.systems?.damageableItems;
    if (dmgSys?.damageItem) {
      const dx = Math.abs(item.x - state.mobile.x);
      const dy = Math.abs(item.y - state.mobile.y);
      if (item.map === state.mobile.map && Math.max(dx, dy) <= 2) {
        const wpn = state.mobile._weapon;
        const dmg = wpn ? (8 + Math.floor(Math.random() * 12)) : 4;
        const r = dmgSys.damageItem(state.ctx.world, item, dmg, state.mobile);
        state.sendSystemMessage?.(r.destroyed
          ? `You destroy ${item.name ?? 'it'}!`
          : `You strike ${item.name ?? 'it'} (${r.hpLeft} HP left).`);
      }
    }
    state.combatant = 0;
    return;
  }
  const target = state.ctx.world.mobiles.get(serial);
  if (!target || target === state.mobile) { state.combatant = 0; return; }
  if ((target.hp ?? 0) <= 0) { state.combatant = 0; return; }
  // Bug-hunt #10 #8 — reject cross-facet / out-of-range targets so
  // attackers can't pin `combatant` to a mob on another map. Combat
  // tick would skip but `nextSwingAt = now+500` + the criminal flag
  // bump from notoriety wiring would still get applied.
  if (target.map !== state.mobile.map) { state.combatant = 0; return; }
  const dx = Math.abs(target.x - state.mobile.x);
  const dy = Math.abs(target.y - state.mobile.y);
  if (Math.max(dx, dy) > 12) { state.combatant = 0; return; }
  state.combatant = serial;
  state.nextSwingAt = Date.now() + 500; // brief wind-up before first swing
  publishCombatTelegraph(state.ctx, {
    source: state.mobile, target, shape: 'target', radius: 1,
    startsAt: Date.now(), durationMs: 500, label: 'Melee wind-up', danger: 'normal',
  });
}

// Friendly names for the gain-notification system message. Covers only
// the skills we currently award gains for; if more get wired up later,
// add them here. Anything not in the map falls back to "your skill".
const SKILL_NAME_FOR_GAIN = {
  [SKILL_TACTICS]: 'Tactics',
  [SKILL_ANATOMY]: 'Anatomy',
  [SKILL_PARRYING]: 'Parrying',
  [WEAPON_SKILLS.WRESTLING]: 'Wrestling',
  [WEAPON_SKILLS.SWORDSMANSHIP]: 'Swordsmanship',
  [WEAPON_SKILLS.MACE_FIGHTING]: 'Mace Fighting',
  [WEAPON_SKILLS.FENCING]: 'Fencing',
  [WEAPON_SKILLS.ARCHERY]: 'Archery',
  [WEAPON_SKILLS.THROWING]: 'Throwing',
  26: 'Magery',
  27: 'Resisting Spells',
  30: 'Musicianship',
  50: 'Necromancy',
  52: 'Chivalry',
  53: 'Bushido',
  54: 'Ninjitsu',
  55: 'Spellweaving',
  56: 'Mysticism',
};

/**
 * Try to train a skill and notify the owner of every changed value.
 * The training engine commits the gain and any atrophy in the same roll.
 */
function awardSkill(mob, skillId, difficulty, rngOrMax) {
  const result = tryGainWithDecay(mob, skillId, difficulty, rngOrMax);
  if (!result) return null;
  if (!mob.client?.send) return result.value;
  const entry = mob.client.ctx?.skills?.get?.(skillId);
  const label = entry?.name ?? SKILL_NAME_FOR_GAIN[skillId] ?? 'skill';
  // Hue 0x59 is the canonical ServUO/CUO skill-advance blue — matches
  // OSI's "You feel that you have advanced…" line so it visibly
  // separates from regular system messages.
  mob.client.sendSystemMessage?.(`You feel more confident in your ${label}.`, 0x59);
  // Visual sparkle FX — 0x375A is the ServUO "skill-up sparkle" animation
  // (small star-burst). Mirrors the "Confidence/Knowledge" feedback OSI
  // emits when a skill ticks up. Best-effort: silent if huedEffect isn't
  // available (older protocol versions).
  try {
    const fx = huedEffect?.({
      kind: 0,                                       // FixedFrom
      from: mob.serial, to: 0,
      itemId: 0x375A, hue: 0x59, renderMode: 0,
      fromX: mob.x, fromY: mob.y, fromZ: mob.z,
      toX: mob.x, toY: mob.y, toZ: mob.z,
      speed: 5, duration: 16, fixedDirection: 1, explodes: 0,
    });
    if (fx) mob.client.send(fx);
  } catch { /* huedEffect optional */ }
  // 0xDF carries exactly one skill. Send the reduction first so the client
  // never shows a total above the cap between updates.
  const sendChange = (id, value) => mob.client.send(sendSkills({
    type: 0xDF,
    skills: [{ id, value, base: value, lock: skillLockFor(mob, id), cap: skillCapRaw(mob, id) }],
  }));
  if (result.decay) sendChange(result.decay.id, result.decay.value);
  sendChange(skillId, result.value);
  if (entry?.primary) {
    const gain = tryGainStat(mob, entry.primary);
    if (gain) {
      mob.client.ctx.world?.markMobileVitals?.(mob);
      mob.client.ctx.world?.markEntityProperties?.(mob, 'mobile');
      combat.refreshStatus(mob);
      const loss = gain.donor ? `, ${gain.donor.toUpperCase()} -1` : '';
      mob.client.sendSystemMessage?.(`${entry.primary} +1${loss}.`, 0x59);
    }
  }
  return result.value;
}

function isWorldLike(value) {
  return !!value && typeof value === 'object'
    && value.mobiles instanceof Map && value.items instanceof Map;
}

function looksLikeDamageOptions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return 'attacker' in value || 'source' in value || 'caster' in value
    || 'damageType' in value || 'type' in value || 'armorPierce' in value;
}

const DAMAGE_TYPE_ALIASES = Object.freeze({
  phys: 'physical',
  physical: 'physical',
  fire: 'fire',
  cold: 'cold',
  poison: 'poison',
  pois: 'poison',
  energy: 'energy',
  engy: 'energy',
});

function normalizeDamageTypeName(type) {
  if (!type) return null;
  if (typeof type === 'string') {
    const key = type.toLowerCase();
    return DAMAGE_TYPE_ALIASES[key] ?? key;
  }
  if (typeof type !== 'object') return null;
  let best = null;
  let bestVal = -Infinity;
  for (const [key, value] of Object.entries(type)) {
    const n = Number(value) || 0;
    if (n > bestVal) {
      bestVal = n;
      best = normalizeDamageTypeName(key);
    }
  }
  return best;
}

function looksLikeDamageType(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).some((key) =>
    Object.prototype.hasOwnProperty.call(DAMAGE_TYPE_ALIASES, String(key).toLowerCase()));
}

function normalizeDamageArgs(mobArg, amountArg, attackerArg = null, extraArg = null) {
  let mob = mobArg;
  let amount = amountArg;
  let attacker = null;
  let options = {};
  let damageType = null;

  if (mobArg && typeof mobArg === 'object' && !('serial' in mobArg)
      && (('target' in mobArg) || ('victim' in mobArg) || ('mob' in mobArg))
      && amountArg == null) {
    options = { ...mobArg };
    mob = mobArg.target ?? mobArg.victim ?? mobArg.mob ?? null;
    amount = mobArg.amount ?? mobArg.damage ?? 0;
    attacker = mobArg.attacker ?? mobArg.source ?? mobArg.caster ?? null;
  } else if (typeof attackerArg === 'string') {
    damageType = attackerArg;
  } else if (looksLikeDamageOptions(attackerArg)) {
    options = { ...attackerArg };
    attacker = attackerArg.attacker ?? attackerArg.source ?? attackerArg.caster ?? null;
  } else if (looksLikeDamageType(attackerArg)) {
    damageType = attackerArg;
  } else {
    attacker = attackerArg ?? null;
  }

  if (extraArg != null) {
    if (typeof extraArg === 'string' || looksLikeDamageType(extraArg)) {
      damageType = extraArg;
    } else if (looksLikeDamageOptions(extraArg)) {
      options = { ...options, ...extraArg };
      attacker = extraArg.attacker ?? extraArg.source ?? extraArg.caster ?? attacker;
    }
  }

  damageType = damageType ?? options.damageType ?? options.type ?? null;
  return {
    mob,
    amount,
    attacker,
    damageType,
    damageTypeName: normalizeDamageTypeName(damageType),
    options,
  };
}

function broadcastMobileRefresh(world, mob) {
  const pkt = mobileMoving({
    serial: mob.serial,
    body: mob.body,
    x: mob.x,
    y: mob.y,
    z: mob.z,
    direction: mob.direction ?? 0,
    hue: mob.hue ?? 0,
    flags: mob.flags ?? 0,
    notoriety: mob.notoriety ?? 1,
  });
  for (const other of nearbyClients(world, mob, mob)) other.client.send(pkt);
  mob.client?.send?.(pkt);
}

function forceDamageDismount(world, mob) {
  const petSerial = mob?.mountedFrom >>> 0;
  if (!petSerial) return false;
  if ((mob._mountSurefootedUntil ?? 0) > Date.now()) return false;
  const pet = world?.mobiles?.get?.(petSerial);
  // New mounts keep the rider's human body and use a Layer.Mount item.
  // Retain the old-body restore only for saves created by the legacy
  // body-swap implementation.
  if (mob.mountedOriginalBody != null) mob.body = mob.mountedOriginalBody;
  let mountItem = world.items?.get?.(mob._mountItemSerial >>> 0) ?? null;
  if (!mountItem) {
    for (const item of world.items?.values?.() ?? []) {
      if ((item.parent >>> 0) === (mob.serial >>> 0) && (item.layer | 0) === 25) {
        mountItem = item;
        break;
      }
    }
  }
  if (mountItem) {
    const remove = removeEntity(mountItem.serial);
    for (const other of nearbyClients(world, mob, mob)) other.client.send(remove);
    mob.client?.send?.(remove);
    destroyItem(world, mountItem.serial);
  }
  delete mob._mountItemSerial;
  delete mob.mountedFrom;
  delete mob.mountedOriginalBody;
  mob.mounted = false;
  mob._dismountedUntil = Date.now() + 4_000;
  if (pet) {
    delete pet.mounted;
    pet.x = mob.x; pet.y = mob.y; pet.z = mob.z; pet.map = mob.map;
    world.sectors?.moveMobile?.(pet);
    const incoming = mobileIncoming({
      serial: pet.serial,
      body: pet.body,
      x: pet.x,
      y: pet.y,
      z: pet.z,
      direction: pet.direction ?? 0,
      hue: pet.hue ?? 0,
      flags: pet.flags ?? 0,
      notoriety: pet.notoriety ?? 1,
      equipment: [],
    });
    for (const other of nearbyClients(world, pet)) other.client.send(incoming);
  }
  broadcastMobileRefresh(world, mob);
  mob.client?.sendSystemMessage?.('The blow knocks you from your mount!');
  return true;
}

export const combat = {
  // Re-export the pure formula functions on the combat namespace so scripts
  // (monster AI, custom abilities) can roll a swing without importing from
  // server internals. Treat these as the canonical implementation — the
  // built-in player auto-attack and aggressive AI both go through them.
  hitChance,
  // Resolve once for players, AI and pets. The private animation feature
  // is negotiated per recipient. Classic groups 18/19 are archery, so
  // use the stock guarded stance, wince or seated pose for 0x6E instead.
  rollHit(world, attacker, defender) {
    const outcome = swingOutcome(attacker, defender);
    if (outcome === 'hit') return true;
    if (outcome === 'miss' || defender.hidden || defender.ghost || defender.dead) return false;
    const human = [400, 401, 605, 606, 666, 667].includes(defender.body ?? defender.bodyId);
    const mount = world.items?.get(defender._mountItemSerial >>> 0);
    const seated = human && mount?.parent === defender.serial && mount?.layer === 25;
    const classicAction = seated ? 25 : !human ? 13 : outcome === 'block' ? 8 : 20;
    broadcastNodeUOSemanticAnimation(world, defender, outcome, {
      classicAction, frameCount: 4, repeatCount: 1, delayMs: 92,
    });
    return false;
  },
  rollDamage,
  swingDelayMs,
  // Skill-gain helpers exposed so scripts can award gains on custom uses
  // (crafting, lockpicking, spell casts) without re-implementing the
  // bell curve. `awardSkill` is the convenience form that also pushes a
  // system message + 0x3A delta to the owning client; `tryGain` is the
  // raw form for callers that want to handle notification themselves.
  tryGain,
  awardSkill,
  refreshStatus(mob) {
    const state = mob?.client;
    if (state?.mobile === mob && state?.ctx?.world) sendMobileStatus(state, mob, true);
  },
  /**
   * Apply (tracked) damage to a mobile, broadcast 0x0B to nearby viewers and
   * update health on the target's own status bar.
   *
   * @param {import('../world/world.js').World} world
   * @param {import('../world/world.js').Mobile} mob
   * @param {number} amount
   */
  damage(world, mobArg, amountArg, attackerArg = null, extraArg = null) {
    const normalized = normalizeDamageArgs(mobArg, amountArg, attackerArg, extraArg);
    const mob = normalized.mob;
    const attacker = normalized.attacker;
    const damageType = normalized.damageType ?? 'physical';
    const damageTypeName = normalized.damageTypeName ?? 'physical';
    const damageOptions = normalized.options;
    // Delayed damage and effect cleanup can race the lethal hit. Never
    // consume another shield or dispatch a second death for that life.
    if (!mob || mob.ghost || (mob.hp ?? 1) <= 0) return 0;
    // BUGFIX #81 (PHASE DM): clamp damage at 0. Negative amounts would
    // have HEALED the victim (hp - (-5) = hp + 5) — every damage path
    // that ever passed a stale negative number (e.g. armor reduction
    // wrapping below zero) was a healing exploit waiting to happen.
    let amount = Math.max(0, normalized.amount | 0);
    if (attacker && (attacker._mountChargeUntil ?? 0) > Date.now()) {
      amount = Math.max(1, Math.round(amount * 1.25));
      attacker._mountChargeUntil = 0;
    }
    amount = specializations.modifyDamage(amount, attacker, mob, {
      damageType,
      ranged: !!damageOptions?.ranged,
    });
    if (amount === 0) return 0;
    // [invul / [god — GM invulnerability flag. Mob takes zero damage
    // from every source. ServUO `Mobile.OnDamage` short-circuits on
    // `Blessed = true`; we mirror via the existing `invulnerable` field
    // (already set by `[guards`, boat tillermen, vendors).
    if (mob.invulnerable) return 0;
    // PHASE DM: Young player PK immunity.
    // Two explicitly enlisted opponents consent to this active battlefield.
    // Neither character permanently gives up protection by joining.
    const vvvCombat = attacker?.client && mob.client && battleOpponents(attacker, mob);
    if (attacker && !vvvCombat && !canDamageYoung(attacker, mob)) {
      attacker.client?.sendSystemMessage?.('You may not harm a Young player.');
      return 0;
    }
    // Audit #37 P1 #5 — Attune Weapon absorb pool. ServUO
    // `AttuneWeapon.TryAbsorb` drains incoming melee damage. The pool
    // size = `skill/2 + 14 + focusLevel*10`. We can't cheaply
    // distinguish melee vs spell at this central hook, so the pool
    // absorbs ALL incoming damage — harsh-er than ServUO but a one-
    // touch fix vs the previous no-op flag. Buff expires when the
    // pool runs out OR the 60-s timer lapses (whichever first).
    if ((mob._attuneUntil ?? 0) > Date.now() && (mob._attuneAbsorb | 0) > 0) {
      const pool = mob._attuneAbsorb | 0;
      const absorbed = Math.min(pool, amount);
      amount -= absorbed;
      mob._attuneAbsorb = pool - absorbed;
      if (mob._attuneAbsorb <= 0) {
        mob._attuneAbsorb = 0;
        mob._attuneUntil = 0;
        mob.client?.sendSystemMessage?.('Your attuned weapon\'s ward dissipates.');
      }
      if (amount <= 0) return 0;
    }
    // Audit #38 P2 #5 — Bushido Confidence interrupt. ServUO
    // `Confidence.cs:105 StopRegenerating` cancels the regen timer
    // when the buffed mob takes damage. Was: ticked unconditionally
    // for 8 s even under sustained AOE. Cheap one-touch fix at the
    // central damage hook.
    if ((mob.confidenceUntil ?? 0) > Date.now()) {
      mob.confidenceUntil = 0;
      mob.confidenceRegen = 0;
      mob.client?.sendSystemMessage?.('Your confidence is shattered by the blow.');
    }
    if (world?._peerlessBossesSystem?.invokeBossDamaged) {
      try {
        amount = Math.max(0, world._peerlessBossesSystem.invokeBossDamaged(
          mob,
          attacker,
          amount,
          { damageType, lastDamageType: damageTypeName, options: damageOptions },
        ) | 0);
      } catch (e) {
        console.error('[combat.damage] peerless onDamaged threw:', e?.message ?? e);
      }
      if (amount === 0) return 0;
    }
    try {
      dispatchXmlAttachment(mob, 'onAttacked', {
        world, attacker, amount, damageType, damageTypeName, options: damageOptions,
      });
      if (attacker) {
        dispatchXmlAttachment(attacker, 'onAttack', {
          world, defender: mob, target: mob, amount, damageType, damageTypeName,
          options: damageOptions,
        });
      }
    } catch (e) {
      console.error('[combat.damage] xml attachment dispatch threw:', e?.message ?? e);
    }
    // Audit #34 P3 #8 — stamp last-attacker so pets in non-guard modes
    // can auto-defend their master. ServUO `BaseCreature.OnDamage`
    // propagates the aggressor; we mirror with a single field pair
    // read by `npcs/pet.js`. Skip self-damage (DoT proc on self) so
    // the pet doesn't try to attack its own master.
    if (attacker && attacker !== mob) {
      mob._lastDamageBy = attacker.serial | 0;
      mob._lastDamageAt = Date.now();
      // Damage is an event-driven AI wake-up. This closes the old gap where
      // a ranged player could hurt a hibernating creature without ever
      // entering its periodic perception radius.
      world?._ai?.wake?.(mob, attacker);
    }
    // Server audit #28 P1 #2 — criminal flag on any harmful action
    // against an innocent. ServUO `Mobile.DoHarmful` is called from
    // EVERY damage path (single-target spell, AoE splash, weapon
    // hit). Without this, Thunderstorm / Wildfire / Meteor Swarm
    // splash damage on blues never flagged the caster criminal, so
    // PK splashed guard zones without guards reacting. Innocent + a
    // human (not pet, not your own party) + alive → flag.
    if (attacker && attacker !== mob && attacker.client
        && mob.client && (mob.notoriety ?? 1) === 1
        && (!attacker._party || attacker._party !== mob._party)
        // PvP Arena suppression — combatants inside the same arena match
        // can freely damage each other without flagging. Mirrors ServUO
        // `DuelContext.AllowHarmful` returning true for paired duelists.
        && !vvvCombat && !canArenaAttack(attacker, mob)) {
      flagCriminal(attacker);
    }
    // Heat-of-Battle stamp — every successful damage application
    // refreshes the 2-minute combat window on both attacker and
    // victim. Gameplay gates (logout hold, recall/sacred-journey
    // block, stable refuse, PvP loot rights) read `_combatUntil`
    // through `aggression.isInCombat`. ServUO `Mobile.RegisterDamage`
    // is the equivalent hook.
    if (attacker && attacker !== mob) {
      try { stampAggression(world, attacker, mob); }
      catch { /* aggression is advisory — never fatal */ }
    }
    // PHASE DX: stealth break-on-attack. Hidden attackers reveal the
    // moment they land a hit — mirrors ServUO `Mobile.OnDamage` calling
    // `RevealingAction()`. Without this, a hidden mage could fire a
    // chain of mind-blasts from invisibility, which broke combat
    // economy badly.
    if (attacker?.hidden) {
      attacker.hidden = false;
      attacker.stealthSteps = 0;
      attacker.flags = (attacker.flags | 0) & ~0x80;
      const reveal = mobileIncoming({
        serial: attacker.serial, body: attacker.body,
        x: attacker.x, y: attacker.y, z: attacker.z,
        direction: attacker.direction, hue: attacker.hue,
        flags: attacker.flags, notoriety: attacker.notoriety,
        equipment: equipmentFor(world, attacker),
      });
      for (const other of nearbyClients(world, attacker, attacker)) {
        other.client.send(reveal);
      }
      attacker.client?.sendSystemMessage?.('You are no longer hidden.');
    }
    // Mana Shield (mastery 702): mana absorbs damage at 1:1 until empty.
    // ServUO `Spells/SkillMasteries/ManaShield`. Drain mana first; only
    // overflow hits HP. Auto-expires when mana hits 0.
    const manaShieldUntil = Math.max(
      Number(mob.manaShieldUntil) || 0,
      Number(mob._manaShieldUntil) || 0,
    );
    if (manaShieldUntil > Date.now() && (mob.mana | 0) > 0) {
      const absorbed = Math.min(amount, mob.mana | 0);
      mob.mana -= absorbed;
      amount -= absorbed;
      world?.markMobileVitals?.(mob);
      if (mob.client && typeof manaUpdate === 'function') {
        mob.client.send(manaUpdate({
          serial: mob.serial, current: mob.mana, max: mob.manaMax ?? 50,
        }));
      }
      if (mob.mana <= 0) {
        mob.manaShieldUntil = 0;
        mob._manaShieldUntil = 0;
      }
      if (amount <= 0) return 0;
    }
    // Body Guard (mastery 710): -30 % incoming damage while active.
    if (Math.max(
      Number(mob.bodyGuardUntil) || 0,
      Number(mob._bodyGuardUntil) || 0,
    ) > Date.now()) {
      amount = Math.max(1, Math.floor(amount * 0.7));
    }
    // Record the actual HP damage after shields and reductions. Crediting
    // the pre-shield amount inflated loot rights and death recaps for hits
    // that were wholly absorbed by mana.
    if (attacker) recordDamage(mob, attacker, amount, Date.now(), world);
    mob._lastDamageType = damageType;
    mob._lastDamageTypeName = damageTypeName;
    world?.events?.emit?.('combat:damage', {
      victim: mob,
      target: mob,
      attacker,
      source: attacker,
      amount,
      damageType,
      damageTypeName,
      options: damageOptions,
    });
    mob.hp = Math.max(0, (mob.hp ?? 0) - amount);
    world?.markMobileVitals?.(mob);
    if (mob.hp > 0 && mob.mountedFrom) {
      const threshold = Math.max(1, Math.floor((mob.hpMax ?? 50) * 0.2));
      if (mob.hp <= threshold) forceDamageDismount(world, mob);
    }
    if (mob.client?._activeSkillUse?.interruptOnDamage) {
      interruptSkillUse(mob.client, 'damage');
    }
    // ServUO Spell.Disturb on damage — interrupt the cast bar with a
    // half-mana refund (handled by disturbCast). Without this, casters
    // are immune to interrupt during the 1.5s cast bar — trivial PvP
    // exploit. Disturb runs after HP deduction so a killing blow still
    // counts but no further effect can fire.
    // Audit #40 P2 #11 — Protection spell suppresses the disrupt path
    // (its actual ServUO mechanic). Indefinite buff; toggle-off via
    // re-cast. Was: Protection had no effect on this code path so the
    // spell was a flat no-op.
    if (!((mob._protectionUntil ?? 0) > Date.now())) {
      disturbCast(mob);
    }
    // ServUO `BaseCreature.OnDamage` aggro hook — when an AI-bound mob
    // takes damage from a hostile attacker, wake its behavior to
    // pursue them. Without this an orc/dragon/whatever just stands
    // still while a mage 10 tiles away nukes it (because findNearestPlayer
    // gates on cfg.aggroRange ~6 tiles, far below typical spell range).
    // This previously let a player damage the NPC repeatedly while it stood still.
    if (attacker && attacker !== mob && (mob.hp | 0) > 0) {
      const aiBindings = world._ai?.bindings;
      const binding = aiBindings?.get?.(mob.serial);
      if (binding?.state) {
        const st = binding.state;
        const cur = st.targetSerial ? world.mobiles.get(st.targetSerial) : null;
        const noCurrent = !cur || (cur.hp ?? 0) <= 0 || cur.map !== mob.map;
        // ServUO `BaseCreature.OnDamage` updates the aggressor list and
        // re-runs `AcquireFocusMob` per think, so a 2-5 player gang on
        // one mob shares aggro instead of one player tanking forever.
        // We approximate with a closer-aggressor swap: if the new
        // attacker is materially closer to us than the current target
        // (≤ 0.7×) AND we're not already adjacent to the current
        // target (1-tile melee shouldn't break aggro lock for a
        // ranged-spell flicker), retarget. Threat decay still flows
        // through `_lastDamageBy/_lastDamageAt`; this is just the
        // immediate switch hook.
        let switchTo = null;
        if (noCurrent) {
          switchTo = attacker;
        } else if (cur && attacker !== cur) {
          const curDist = Math.max(Math.abs(cur.x - mob.x), Math.abs(cur.y - mob.y));
          const newDist = Math.max(Math.abs(attacker.x - mob.x), Math.abs(attacker.y - mob.y));
          // Only break the lock when the new aggressor is clearly closer
          // (≤ 0.7×) AND we're not already in melee with the current
          // target. The same-distance and farther cases keep the
          // existing target to avoid 4-player target ping-pong.
          if (curDist > 1 && newDist * 10 <= curDist * 7) switchTo = attacker;
        }
        if (switchTo) {
          st.targetSerial = switchTo.serial >>> 0;
          st.nextAttackAt = 0;     // swing as soon as the cooldown allows
          st.nextStepAt   = 0;     // start chasing right now
          st.path = null;          // drop stale A* route to old target
        }
      }
    }
    // BUGFIX #55 (PHASE CM): broadcast 0xA1 healthUpdate to nearby
    // observers as well as the victim — earlier code only sent it to
    // mob.client, so overhead bars and dragged-out status bars on
    // other players' screens kept the previous HP value while the
    // floating "-15" damage number flew up. The result was bars that
    // updated only on the next combat tick (0x77 mobileMoving carries
    // body/hue but no HP). Now the bar sync is monotonic with damage.
    const hp = healthUpdate({
      serial: mob.serial, current: mob.hp, max: mob.hpMax ?? 50,
    });
    const dmg = damagePacket({ serial: mob.serial, amount });
    const feedback = { target: mob, source: attacker, amount, damageType: damageTypeName, impact: damageOptions.impact };
    for (const c of nearbyClients(world, mob, mob, MAX_UPDATE_RANGE)) {
      if (!inRange(c, mob, clientUpdateRange(c.client))) continue;
      if (!trySendNodeUOCombatDamage(c.client, feedback)) {
        c.client.send(dmg); c.client.send(hp);
      }
    }
    if (mob.client && !trySendNodeUOCombatDamage(mob.client, feedback)) mob.client.send(hp);
    // ServUO `Mobile.OnDamage` calls `Kill()` from inside the Hits
    // setter whenever HP drops to ≤0. We have no setter-driven hook —
    // every call site of `combat.damage` would otherwise need to
    // remember to call `corpse.killMobile` itself. The player
    // auto-attack swing path does (main.js:731 onKill), the reflect
    // rider does (line 5520 below), but AI spell casts / DoTs /
    // mastery procs / NPC-on-NPC damage do NOT. Centralise here so
    // every damage source fires the canonical death cascade. Skip
    // ghosts (already dead) and any mob that lacks a corpse pipeline
    // (test fixtures without `world._corpse` injected).
    if (mob.hp <= 0 && !mob.ghost && world?._corpse?.killMobile) {
      // Restore both offers before the corpse takes the victim's belongings.
      if (mob.client?._trades?.size) checkTradeRange(mob.client);
      try { world._corpse.killMobile(world, mob, attacker); }
      catch (e) { console.error('[combat.damage] killMobile threw:', e?.message ?? e); }
    }
    return amount;
  },
  /**
   * Play an animation on a mobile for all viewers.
   */
  animate(world, mob, action, opts = {}) {
    const bytes = playerAnimation({ serial: mob.serial, action, ...opts });
    for (const c of nearbyClients(world, mob, mob)) {
      c.client?.send?.(bytes);
    }
    mob.client?.send?.(bytes);
  },

  /**
   * Play a sound effect at the mobile's location for every nearby viewer
   * (and the actor themselves if they're a player). Uses 0x54 PlaySound.
   * Volume is the classic 0xFF max; the client maps /100 to float gain.
   *
   * @param {import('../world/world.js').World} world
   * @param {import('../world/world.js').Mobile} mob
   * @param {number} soundId  UO sound id (see ServUO Scripts/Misc/SoundList.cs)
   */
  playSoundNear(world, mob, soundId) {
    const bytes = playSound({
      soundId: soundId & 0xFFFF, mode: 0, volume: 0xFF,
      x: mob.x, y: mob.y, z: mob.z,
    });
    // BH #14 B1 — nearbyClients(world, mob) defaults `self = null`, so
    // the `m === self` skip never triggers and the mob itself is
    // yielded. The second send was a deliberate compensation but it
    // produced a DOUBLE sound on the caster. Pass `mob` as 3rd arg.
    for (const c of nearbyClients(world, mob, mob)) c.client.send(bytes);
    if (mob.client) mob.client.send(bytes);
  },

  /**
   * Apply post-hit durability damage. ServUO `BaseWeapon.OnHit` and
   * `BaseArmor.OnHit` reduce HP on the gear piece — once durability
   * reaches zero the item shatters. Probabilities tuned to AOS:
   *   * weapon: 25 % chance, -1 hp
   *   * armour: 25 % chance, -1 hp on one random equipped piece
   * Items without a `durability` field are assumed indestructible
   * (NPC starter kits, magic-locked decor) and skipped.
   */
  _decayDurability(world, attacker, defender) {
    const decay = (item) => {
      if (!item || item.durability == null) return;
      item.durability = (item.durability | 0) - 1;
      if (item.durability > 0) {
        const owner = world.mobiles.get(item.parent >>> 0);
        if (owner?.client) nudgeItemProperties(owner.client, item);
        return;
      }
      // Shatter — broadcast removal + system message to the wearer.
      const owner = world.mobiles.get(item.parent >>> 0);
      const rm = removeEntity(item.serial);
      if (owner) {
        owner.client?.send?.(rm);
        owner.client?.sendSystemMessage?.('Your gear has worn out and broken!');
        for (const c of nearbyClients(world, owner)) c.client.send(rm);
        if (owner.equipment?.delete) owner.equipment.delete(item.layer);
        if (owner._weaponSerial === item.serial) {
          owner._weapon = null;
          owner._weaponSerial = 0;
        }
      }
      try { itemsMod.destroyItem(world, item.serial); }
      catch { /* item already gone */ }
    };
    if (Math.random() < 0.25 && attacker._weaponSerial) {
      decay(world.items.get(attacker._weaponSerial >>> 0));
    }
    if (Math.random() < 0.25) {
      const armorLayers = [4, 5, 6, 7, 13, 17, 19, 22, 23, 24]; // pants/shirt/helm/gloves/torso/tunic/arms/robe/skirt/legs
      const candidates = [];
      // Server parity #12 #3: was full world.items walk per armor-decay
      // roll (25% per hit). Use reverse parent index.
      const idx = world._childrenByParent?.get?.(defender.serial);
      const iter = idx
        ? Array.from(idx, (s) => world.items.get(s)).filter(Boolean)
        : (function* () { for (const it of world.items.values()) yield it; })();
      for (const it of iter) {
        if (!idx && it.parent !== defender.serial) continue;
        if (it.durability == null) continue;
        if (!armorLayers.includes(it.layer | 0)) continue;
        candidates.push(it);
      }
      if (candidates.length > 0) {
        decay(candidates[Math.floor(Math.random() * candidates.length)]);
      }
    }
  },

  /**
   * Process auto-attack swings for every player-controlled mobile with a
   * `combatant` set on its NetState. Call this at a steady cadence (≈100–
   * 200ms granularity is fine; per-state swing intervals gate the rate).
   *
   * @param {import('../world/world.js').World} world
   * @param {(world:import('../world/world.js').World, mob:import('../world/world.js').Mobile) => void} [onKill]
   */
  tick(world, onKill) {
    const now = Date.now();
    // ServUO processes combatants/NetStates, not every NPC in Map.Mobiles.
    // The server already maintains an authoritative online-mobile index;
    // use it here because this loop runs at 10 Hz on populated shards.
    const online = typeof world.onlineMobiles === 'function'
      ? world.onlineMobiles()
      : world.mobiles.values();
    for (const mob of online) {
      const state = mob.client;
      if (!state || state.stage !== Stage.InWorld) continue;
      const combatant = state.combatant >>> 0;
      if (!combatant) continue;
      if (mob.ghost || (mob.hp ?? 0) <= 0 || (mob.flags & 0x40) === 0) { state.combatant = 0; continue; }
      const target = world.mobiles.get(combatant);
      if (!target || target === mob || (target.hp ?? 0) <= 0) {
        state.combatant = 0; continue;
      }
      // Audit #35 P3 #14 — combat leash. ServUO `Mobile.CheckCombatants`
      // clears `Combatant` once target is unreachable (different map or
      // out of perception range). Was: the swing-distance check
      // `continue`d without ever resetting `state.combatant`, so a
      // player who war-clicked an enemy then walked 100 tiles away
      // auto-resumed attacking on re-entry. Drop combatant when target
      // exceeds 18 tiles (ServUO's perception leash) or is off-facet.
      if (target.map !== mob.map) { state.combatant = 0; continue; }
      const dx = Math.abs(target.x - mob.x);
      const dy = Math.abs(target.y - mob.y);
      if (Math.max(dx, dy) > 18) { state.combatant = 0; continue; }
      // BUGFIX #106 (PHASE FJ): the previous adjacency gate blocked
      // every ranged weapon — the only way to hit was to be on a tile
      // adjacent to the target. ServUO `BaseRanged.cs` checks the
      // wielded weapon's MaxRange before the combat tick. Read the
      // attacker's weapon range from `mob._weapon.range` (set by the
      // equipment layer when a bow is wielded). Default melee = 1.
      const weaponRange = mob._weapon?.range ?? 1;
      if (dx > weaponRange || dy > weaponRange) continue;
      // Audit #37 P3 #6 — ServUO `BaseRanged.CanFire` refuses a bow
      // swing at point-blank range (Chebyshev < 2). The bow's MaxRange
      // is the only valid range; at adjacency the bowman is meant to
      // draw a melee weapon. Was: adjacent enemies could be shot with
      // full DPS.
      if (weaponRange > 1 && Math.max(dx, dy) < 2) {
        if ((state._lastPointBlankMsg ?? 0) < now - 5000) {
          mob.client?.sendSystemMessage?.('You are too close to use that ranged weapon.');
          state._lastPointBlankMsg = now;
        }
        continue;
      }
      // Audit #36 P2 #14 — ServUO `BaseWeapon.OnSwing`/`CanFire` gates
      // every swing on `attacker.InLOS(defender)`. Was: a bowman could
      // shoot through a wall as long as the target was within 12
      // tiles; a swordsman could swing through a corner. Apply only
      // for ranged (weaponRange > 1) to keep melee permissive — at
      // adjacent range LOS is essentially guaranteed and the check
      // costs more than the bug fixes.
      if (weaponRange > 1) {
        try {
          if (!lineOfSight(mob.map, mob, target)) continue;
        } catch { /* LOS module optional */ }
      }
      // Gate before ammunition lookup/consumption. Previously each 200 ms
      // scheduler poll consumed ammo while the actual swing was cooling down.
      const attackReadyAt = Math.max(
        Number(state.nextSwingAt) || 0,
        Number(mob._nextAttackAt) || 0,
      );
      if (attackReadyAt > now) continue;
      // Check fatigue before looking up or consuming ammo. A tired archer
      // can otherwise lose a whole stack while waiting for one point.
      if ((mob.stam ?? 0) < 3) {
        if (now >= (state._fatigueNoticeAt ?? 0)) {
          mob.client?.sendSystemMessage?.('You are too tired to swing.');
          state._fatigueNoticeAt = now + 3000;
        }
        continue;
      }
      // Ranged weapons require ammunition. Consume one arrow/bolt
      // from the wielder's pack; if none, abort the swing.
      if (weaponRange > 1) {
        // Archery draw delay — ServUO BaseRanged requires the wielder
        // to stand still for ~1 s after a move before the next shot
        // fires. The move handler stamps `_archeryDrawUntil`; reject
        // the swing while it's in the future, but DON'T tick
        // `nextSwingAt` so the shot fires the moment the draw ends.
        if ((mob._archeryDrawUntil ?? 0) > now
            && state.queuedAbility !== 'moving-shot'
            && (mob._movingShotUntil ?? 0) <= now) continue;
        const ammoId = mob._weapon.ammoId ?? 0x0F3F;   // arrow default
        let ammo = null;
        // Find arrows / bolts. ServUO BaseWeapon.OnSwing pulls ammo
        // from the wielder's backpack — NOT from worn equipment. Look
        // up the backpack via reverse index, then walk its children.
        // Bug-hunt #2 A7 — previously walked only mob's direct
        // children which misses everything inside the pack.
        const idx = world._childrenByParent;
        let packSerial = null;
        let quiver = null;
        if (idx) {
          const set = idx.get(mob.serial);
          if (set) {
            for (const s of set) {
              const it = world.items.get(s);
              if (!it) continue;
              if (it.layer === 21 && packSerial == null) packSerial = it.serial;
              // Audit #35 P3 #15 — ServUO `BaseRanged.OnSwing` consults
              // the cloak/quiver layer (22) BEFORE the backpack. A
              // worn quiver loaded with arrows was dead weight; loot
              // and dragged stacks went to the pack, but the combat
              // tick never read them.
              if (it.layer === 22 && (it.tagId === 'elven-quiver'
                                   || it.tagId === 'quiver-of-infinity')) {
                quiver = it;
              }
            }
          }
        } else {
          for (const it of world.items.values()) {
            if (it.parent !== mob.serial) continue;
            if (it.layer === 21 && packSerial == null) packSerial = it.serial;
            if (it.layer === 22 && (it.tagId === 'elven-quiver'
                                 || it.tagId === 'quiver-of-infinity')) {
              quiver = it;
            }
          }
        }
        // Quiver-first ammo pull. Walk its contents (immediate
        // children only — quivers don't nest).
        if (quiver) {
          const qset = idx?.get?.(quiver.serial);
          if (qset) {
            for (const s of qset) {
              const it = world.items.get(s);
              if (it?.itemId === ammoId && (it.amount | 0) > 0) { ammo = it; break; }
            }
          } else {
            for (const it of world.items.values()) {
              if (it.parent !== quiver.serial) continue;
              if (it.itemId === ammoId && (it.amount | 0) > 0) { ammo = it; break; }
            }
          }
        }
        if (!ammo && packSerial != null) {
          // Recurse — arrows often live in a sub-bag.
          for (const it of itemsMod.containerChildrenRecursive(world, packSerial)) {
            if (it.itemId !== ammoId) continue;
            if ((it.amount | 0) <= 0) continue;
            ammo = it; break;
          }
        }
        if (!ammo) {
          mob.client?.sendSystemMessage?.('You are out of ammunition.');
          state.combatant = 0;
          continue;
        }
        // Quiver of Infinity skips the decrement; ServUO models that
        // by routing the consume through the quiver, which returns
        // `false` for `ConsumeAmmo()`. Tag-based check here.
        const infinite = quiver?.tagId === 'quiver-of-infinity'
                      && ammo.parent === quiver.serial;
        if (!infinite) ammo.amount = (ammo.amount | 0) - 1;
        if (!infinite && ammo.amount <= 0) {
          // Use the full destroyItem path so the sectors index, the
          // ticking-items set + item-history all clean up. Bug-hunt
          // 2026-05-12 A9: prior `world.items.delete()` bypassed those
          // hooks — a scripted ammo (script:'arrow.onTick') stayed in
          // `world._tickingItems`, next tick `mobiles.get(serial)`
          // returned undefined and some scripts crashed.
          try { itemsMod.destroyItem(world, ammo.serial); }
          catch { /* item already gone */ }
        }
      }
      // Pay for a genuine swing, including misses.
      mob.stam = Math.max(0, (mob.stam ?? 0) - 3);
      world.markMobileVitals?.(mob);
      if (mob.client) {
        mob.client.send(staminaUpdate({
          serial: mob.serial, current: mob.stam, max: mob.stamMax ?? 50,
        }));
      }
      state.nextSwingAt = now + swingDelayMs(mob, mob._weapon?.speed ?? 30);
      // BUGFIX #128 (PHASE HN): every weapon swung the Attack1H frame
      // (0x09) — even bows. ServUO uses 0x12 (ShootBow) / 0x13
      // (ShootCrossbow). Pick the right animation from the wielded
      // weapon's range so observers see the proper draw-and-fire.
      const race = raceOf(mob);
      const mount = world.items?.get(mob._mountItemSerial >>> 0);
      // Only a tracked Layer.Mount item selects the seated groups.
      // Old body-swap mounts and ordinary layer-25 equipment use their
      // current body animation bank.
      const mountedRider = (race === Race.HUMAN || race === Race.ELF)
        && mount?.parent === mob.serial && (mount.layer | 0) === 25;
      const swingAnimation = (() => {
        if (weaponRange > 1) {
          const crossbow = mob._weapon?.ammoId === 0x1BFB;
          if (mountedRider && (mob._weapon?.skill | 0) === WEAPON_SKILLS.ARCHERY) {
            return crossbow ? [0x1C] : [0x1B, { frameCount: 5 }];
          }
          return [crossbow ? 0x13 : 0x12];
        }
        return mountedRider ? [0x1A, { frameCount: 5 }] : [0x09];
      })();
      this.animate(world, mob, ...swingAnimation);
      if (weaponRange > 1) effects.shoot(world, mob, target, mob._weapon.ammoId);
      // Play swing sound on everyone nearby. Sound 0x23B is ServUO's
      // unarmed/sword swing. Miss and hit below add their own variants.
      this.playSoundNear(world, mob, 0x23B);
      // Roll for hit/miss using primary weapon-skill diff. A miss still
      // costs the swing's cooldown so spammers can't bypass cadence.
      // Defender's effective combat skill (weapon or parry) is the
      // task difficulty for any skill-gain rolls below.
      const defWeapon = effectiveWeaponSkill(target);
      const defParry  = effectiveSkill(target, SKILL_PARRYING);
      const difficulty = Math.max(defWeapon, defParry, 1);
      if (!this.rollHit(world, mob, target)) {
        // Miss whoosh (0x239 in ServUO).
        this.playSoundNear(world, mob, 0x239);
        if (mob.client) mob.client.sendSystemMessage?.('You miss.');
        const confidenceStam = applyConfidenceParryStamina(target);
        if (confidenceStam > 0 && target.client) {
          target.client.send(staminaUpdate({
            serial: target.serial,
            current: target.stam,
            max: target.stamMax ?? 50,
          }));
        }
        // Even a miss can teach you something — but only for the active
        // weapon skill, and at half the usual rate (we model that by
        // rolling once and discarding half the time).
        if (mob.skills && Math.random() < 0.5) {
          awardSkill(mob, primaryWeaponSkillId(mob), difficulty);
        }
        // Audit #39 P1 #6 — ServUO `Bushido/CounterAttack.cs` fires on
        // ANY successful parry (shield, Parrying skill, or Bushido)
        // within 1 tile. Was: gated to shield AND parry>weapon, so
        // ronin builds (Parrying without a shield) never countered.
        const cAttUntil = Number(target?.counterAttackUntil) || 0;
        if (cAttUntil > Date.now()) {
          target.counterAttackUntil = 0;
          const dx = Math.abs(target.x - mob.x);
          const dy = Math.abs(target.y - mob.y);
          if (Math.max(dx, dy) <= 1) {
            if (target.client) target.client.sendSystemMessage?.('You counter-attack!');
            this.animate(world, target, 0x09 /* OneHandedAttack */);
            this.playSoundNear(world, target, 0x23B);
            const counterDmg = rollDamage(target, mob);
            this.damage(world, mob, counterDmg, target);
          }
        }
        continue;
      }
      const impact = {};
      let dmg = rollDamage(mob, target, Math.random, mob, impact);
      // AOS on-hit weapon-attribute procs — Splintering / HLD / HLA /
      // Velocity / DamageEater. Bonus damage from Velocity stacks
      // before the damage() call so the floating number / death-credit
      // ledger see the post-proc total.
      const procs = onHitProcs(mob, target, mob._weapon?.range ?? 1, dmg);
      if (procs.bonusDamage) dmg += procs.bonusDamage;
      if (procs.epiphany) {
        const packets = [
          healthUpdate({ serial: target.serial, current: target.hp ?? 0, max: target.hpMax ?? 50 }),
          manaUpdate({ serial: target.serial, current: target.mana ?? 0, max: target.manaMax ?? 50 }),
          staminaUpdate({ serial: target.serial, current: target.stam ?? 0, max: target.stamMax ?? 50 }),
        ];
        for (const pkt of packets) {
          if (target.client) target.client.send(pkt);
          for (const c of nearbyClients(world, target, target)) c.client.send(pkt);
        }
        target.client?.sendSystemMessage?.('Your Epiphany armor surges with power.');
      }
      // Audit #34 P2 #5 — Hit Dispel weapon proc. ServUO destroys the
      // summoned defender outright on a successful roll (e.g. Blade
      // Spirits / Energy Vortex). Use the canonical destroyMobile path
      // so reverse-index + sectors + party/aggressor pointers clean up.
      if (procs.dispelSummon && target.summoned) {
        try { world.destroyMobile?.(target.serial); }
        catch { /* already gone */ }
      }
      // Wrestling Disarm (0xBF 0x09) — dump defender's wielded weapon
      // into their backpack. ServUO `WrestlingDisarm.cs:OnHit`. Layer 1
      // = main hand, layer 2 = off-hand / shield; we drop both.
      if (procs.disarmDefender && target.equipment) {
        const pack = target.equipment.get?.(21);
        for (const layer of [1, 2]) {
          const worn = target.equipment.get?.(layer);
          if (worn && pack) {
            setItemParent(world, worn, pack.serial >>> 0);
            worn.layer = null;
            target.equipment.delete(layer);
          }
        }
      }
      // Wrestling Stun (0xBF 0x0A) — combat-formulas stamps
      // `_paralyzedUntil`; the movement queue + AI freeze checks read
      // it. Nothing more to do here except surface the action.
      if (procs.stunDefender && target.client) {
        try { target.client.send(unicodeMessage({
          text: 'You have been stunned!', hue: 0x35, font: 3, name: 'System',
        })); } catch { /* tolerate */ }
      }
      // Mastery passive trigger — Whispering Rose / Death Strike etc.
      // Lazy-loaded module ref (top-level import would cycle with the
      // mastery → combat-formulas chain). Async import on first hit.
      try {
        const masteriesMod = state.ctx?.systems?.skillMasteries;
        masteriesMod?.firePassive?.(mob, 'onHit', { defender: target, dmg });
      } catch { /* advisory */ }
      // BUGFIX #96 (PHASE EB): combat swings called damage() without the
      // attacker parameter, so the PHASE DM young-PK guard and PHASE DX
      // stealth-break-on-attack hook never fired during real combat —
      // they only ran for spell damage paths that happened to pass it.
      const appliedDamage = this.damage(world, target, dmg, mob, {source: mob, impact}) | 0;
      if (appliedDamage > 0) {
        world.events?.emit?.('combat:hit', {
          attacker: mob,
          source: mob,
          defender: target,
          target,
          amount: appliedDamage,
          damageType: target._lastDamageType ?? null,
          damageTypeName: target._lastDamageTypeName ?? null,
        });
      }
      if (appliedDamage > 0 && (Number(mob._doubleStrikeUntil) || 0) > now
          && (target.hp ?? 0) > 0) {
        mob._doubleStrikeUntil = 0;
        this.damage(world, target, Math.max(1, Math.floor(appliedDamage * 0.8)), mob);
      }
      // Durability decay (ServUO `BaseWeapon.OnHit` + `BaseArmor.OnHit`).
      // ~25% chance per hit to drop one durability point on the
      // attacker's weapon, plus ~25% on a random equipped armour piece
      // of the defender. When durability hits zero the item shatters
      // (destroyed) — mirrors AOS behaviour.
      this._decayDurability(world, mob, target);
      // Poisoned weapon (ServUO `BaseWeapon.OnHit` poison branch).
      // 50 % proc chance per hit; consumes one charge and applies a
      // status-effect tick of poison damage scaled by level. Empty
      // charges clear the poison so the wielder must re-apply.
      const wpnItem = world.items.get(mob._weaponSerial >>> 0);
      const statusEff = state.ctx?.statusEffects;
      if (target.hp > 0 && wpnItem?.poison && (wpnItem.poison.charges | 0) > 0
          && Math.random() < 0.5 && statusEff?.apply) {
        const lvl = (wpnItem.poison.level | 0);
        wpnItem.poison.charges -= 1;
        if (wpnItem.poison.charges <= 0) wpnItem.poison = null;
        const tickDmg = 2 + lvl * 2;          // 2,4,6,8,10
        const ticks   = 6 + lvl * 2;          // 6,8,10,12,14
        statusEff.apply(target, {
          name: 'poison',
          durationMs: ticks * 1500,
          tickIntervalMs: 1500,
          data: { dmg: tickDmg, attacker: mob.serial },
          tick: (m) => { this.damage(world, m, tickDmg, mob); },
        });
      }
      // PHASE ED: Wraith Form mana-vamp. ServUO `Necromancy/WraithForm`
      // drains 5..15% of victim's mana to the attacker on every hit.
      const wraith = (mob.effects ?? []).find?.((e) => e?.name === 'wraith-form');
      if (wraith && (target.mana ?? 0) > 0) {
        const drain = Math.max(1, Math.min((target.mana | 0), Math.floor(dmg / 4)));
        target.mana -= drain;
        mob.mana = Math.min(mob.manaMax ?? 50, (mob.mana ?? 0) + drain);
        if (target.client) {
          target.client.send(manaUpdate({
            serial: target.serial, current: target.mana, max: target.manaMax ?? 50,
          }));
        }
        if (mob.client) {
          mob.client.send(manaUpdate({
            serial: mob.serial, current: mob.mana, max: mob.manaMax ?? 50,
          }));
        }
      }
      if (target.hp > 0) this.animate(world, target, 0x14 /* TakeHit */, { frameCount: 5 });
      // PHASE EB: parry skill gain when defender's parry was the active
      // defensive skill (and the defender survived the swing). The
      // gain only fires on hits (a miss already ran the weapon-skill
      // award above); attribution to parry mirrors ServUO's
      // `Mobile.OnHitParry`.
      if (target.skills && defParry > defWeapon) {
        awardSkill(target, SKILL_PARRYING, difficulty);
      }

      // PHASE CV: weapon special-ability queue. `state.queuedAbility`
      // is set by the [wpn command (and a future client packet); on
      // a successful hit we charge the mana cost and run the ability
      // handler which may apply bonus damage / debuff. Cleared whether
      // it fires or not so the player has to re-prime each swing —
      // mirrors ServUO's single-strike behaviour.
      if (state?.queuedAbility) {
        const slug = state.queuedAbility;
        state.queuedAbility = null;
        try {
          const wpnAbilities = state.ctx?.weaponAbilities;
          const def = wpnAbilities?.[slug];
          if (def) {
            const cost = def.mana | 0;
            if ((mob.mana ?? 0) >= cost) {
              mob.mana -= cost;
              if (mob.client && state.ctx?.protocol?.manaUpdate) {
                mob.client.send(state.ctx.protocol.manaUpdate({
                  serial: mob.serial, current: mob.mana,
                  max: mob.manaMax ?? 50,
                }));
              }
              const bonus = def.onHit?.({ mob, target, baseDamage: dmg, ctx: state.ctx }) ?? 0;
              if (bonus > 0) {
                const hp = healthUpdate({
                  serial: target.serial, current: target.hp ?? 0,
                  max: target.hpMax ?? 50,
                });
                if (target.client) target.client.send(hp);
                for (const c of nearbyClients(world, target)) c.client.send(hp);
              }
            } else if (mob.client) {
              mob.client.sendSystemMessage?.('You lack the mana for that ability.');
            }
          }
        } catch (e) {
          console.error('[wpn] ability handler threw:', e);
        }
      }

      // On-hit riders (PHASE AF) — read the buff/debuff plan, mutate the
      // attacker's HP for lifesteal and reflect-on-self for blood-oath,
      // then broadcast the resulting health updates.
      // BUGFIX #64 (PHASE CV): same fix as #55 in combat.damage —
      // healthUpdate must broadcast to nearby observers, not just the
      // affected mob. Without it overhead bars + dragged-out status
      // bars stayed stale on lifesteal / reflect HP swings.
      const riders = damageRiders(mob, target, dmg);
      if (riders.heal > 0) {
        const before = mob.hp ?? 0;
        mob.hp = Math.min(mob.hpMax ?? 50, before + riders.heal);
        if (mob.hp !== before) {
          const hp = healthUpdate({
            serial: mob.serial, current: mob.hp, max: mob.hpMax ?? 50,
          });
          if (mob.client) mob.client.send(hp);
          for (const c of nearbyClients(world, mob)) c.client.send(hp);
        }
      }
      if (riders.reflect > 0) {
        const before = mob.hp ?? 0;
        mob.hp = Math.max(0, before - riders.reflect);
        const dmgPkt = damagePacket({ serial: mob.serial, amount: riders.reflect });
        const hp = healthUpdate({
          serial: mob.serial, current: mob.hp, max: mob.hpMax ?? 50,
        });
        if (mob.client) { mob.client.send(dmgPkt); mob.client.send(hp); }
        for (const c of nearbyClients(world, mob)) {
          c.client.send(dmgPkt); c.client.send(hp);
        }
        // Bug-hunt #10 #1 — if reflect kills the attacker, run the
        // canonical death path. Previously a blood-oath kill produced a
        // HP=0 mob with no corpse, no notoriety, no kill credit.
        if (mob.hp <= 0 && before > 0) {
          try {
            state.ctx?.systems?.corpse?.killMobile?.(world, mob, target)
              ?? state.ctx?.corpse?.killMobile?.(world, mob, target);
          } catch (e) { console.error('[net] reflect-kill death failed:', e); }
        }
      }
      if (riders.manaLeech > 0) {
        // Hit Mana Leech — drain mana from defender, refund to attacker.
        // ServUO `BaseWeapon.OnHit` HitManaLeech roll: ~30 % of dealt
        // damage refunded, capped to defender's available mana.
        const drained = Math.min(target.mana | 0, riders.manaLeech);
        if (drained > 0) {
          target.mana = Math.max(0, (target.mana | 0) - drained);
          mob.mana = Math.min(mob.manaMax ?? 50, (mob.mana | 0) + drained);
          if (target.client) target.client.send(manaUpdate({
            serial: target.serial, current: target.mana, max: target.manaMax ?? 50,
          }));
          if (mob.client) mob.client.send(manaUpdate({
            serial: mob.serial, current: mob.mana, max: mob.manaMax ?? 50,
          }));
        }
      }
      // One-shot buffs (lightning-strike, ki-attack, focus-attack,
      // honorable-execution) consume after the swing — clearing them
      // here mirrors ServUO's "single-strike" abilities.
      for (const oneShot of ['lightning-strike','ki-attack','focus-attack','honorable-execution']) {
        if (mob.effects?.some?.((e) => e.name === oneShot)) {
          state.ctx?.statusEffects?.remove?.(mob, oneShot);
        }
      }
      // Hit-flesh thud — ServUO uses 0x135 for wrestling, 0x23C for swords.
      // Until we plumb weapon-type through the combat pipeline we go with
      // the wrestling variant (also the most common on low-level mobs).
      this.playSoundNear(world, target, 0x135);
      // Successful hit grants gain rolls on weapon skill, Tactics, and
      // Anatomy (the three that feed into damageMultiplier).
      if (mob.skills) {
        awardSkill(mob, primaryWeaponSkillId(mob), difficulty);
        awardSkill(mob, SKILL_TACTICS, difficulty);
        awardSkill(mob, SKILL_ANATOMY, difficulty);
      }
      // Defender practices Parrying just by being attacked successfully.
      if (target.skills) awardSkill(target, SKILL_PARRYING, effectiveWeaponSkill(mob));
      if ((target.hp ?? 0) <= 0) {
        state.combatant = 0;
        if (onKill) {
          // Pass the killer (the player whose state owned this swing) so
          // the kill-handler can run notoriety bookkeeping. Older handler
          // signatures that ignore the third arg keep working.
          try { onKill(world, target, mob); }
          catch (e) { console.error('[combat] onKill threw:', e); }
        }
      }
    }
  },
};

export function buildScriptCombatApi(defaultWorld, baseCombat = combat) {
  return {
    ...baseCombat,
    animateSemantic(mob, action, options) {
      return broadcastNodeUOSemanticAnimation(defaultWorld, mob, action, options);
    },
    damage(...args) {
      if (isWorldLike(args[0])) return baseCombat.damage(...args);
      return baseCombat.damage(defaultWorld, ...args);
    },
  };
}

// ---------------------------------------------------------------------------
// Prompt (0xC2) dispatch — free-form text response registry.
// ---------------------------------------------------------------------------

/** @typedef {(reply: {cancelled:boolean, text:string}) => void} PromptCallback */

function handlePromptReply(state, pkt) {
  let parsed;
  try { parsed = readUnicodePromptReply(pkt); }
  catch { return; }
  const cb = state.activePrompts?.get(parsed.promptId);
  if (!cb) return;
  state.activePrompts.delete(parsed.promptId);
  try { cb({ cancelled: parsed.cancelled, text: parsed.text }); }
  catch (e) { console.error('[prompt] callback threw:', e); }
}

export const prompts = {
  /**
   * Ask the client for a string. Returns the prompt id used.
   *
   * @param {import('./net-state.js').NetState} state
   * @param {{text?:string}} opts
   * @param {PromptCallback} cb
   */
  ask(state, opts, cb) {
    if (!state.activePrompts) state.activePrompts = new Map();
    const promptId = (state._nextPromptId = (state._nextPromptId ?? 1) + 1);
    state.activePrompts.set(promptId, cb);
    state.send(unicodePrompt({
      serial: state.mobile?.serial ?? 0,
      promptId,
      text: opts.text ?? '',
    }));
    return promptId;
  },
};

// ---------------------------------------------------------------------------
// Party dispatch — routes 0xBF subcmd 0x06 through `state.ctx.partyRegistry`.
// ---------------------------------------------------------------------------

function handlePartyCommand(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const registry = state.ctx.partyRegistry;
  if (!registry) return;
  const me = state.mobile.serial;
  let cmd;
  try { cmd = readPartyCommand(pkt); }
  catch { return; }
  switch (cmd.kind) {
    case 'add':
      if (cmd.target) {
        registry.invite(me, cmd.target);
      } else {
        targeting.request(state, (picked) => {
          const target = picked?.serial ? state.ctx.world.mobiles.get(picked.serial >>> 0) : null;
          if (!target?.client || target.serial === me) {
            state.sendSystemMessage?.('Select a player to invite.');
            return;
          }
          registry.invite(me, target.serial);
        }, { kind: 0 });
      }
      return;
    case 'remove':
      if (cmd.target === me) registry.leave(me);
      else if (registry.partyOf(me)?.leader === me && registry.partyOf(me) === registry.partyOf(cmd.target)) {
        registry.leave(cmd.target);
      }
      return;
    case 'accept':  registry.accept(me, cmd.leader); return;
    case 'decline': registry.decline(me, cmd.leader); return;
    case 'canLoot':
      if (registry.setCanLoot(me, cmd.canLoot)) {
        state.sendSystemMessage?.(cmd.canLoot
          ? 'Your party may recover your belongings during the first 10 seconds after a PvE death.'
          : 'Your belongings stay private for 10 seconds after a PvE death.');
      } else {
        state.sendSystemMessage?.('You are not in a party.');
      }
      return;
    case 'tellAll': registry.tellAll(me, cmd.text); return;
    case 'tell':    registry.tellOne(me, cmd.target, cmd.text); return;
  }
}

// ---------------------------------------------------------------------------
// Guild chat — 0xBF subcmd 0x28 (plain ASCII message from client).
// ---------------------------------------------------------------------------

function handleGuildMessage(state, pkt) {
  if (state.stage !== Stage.InWorld || !state.mobile) return;
  const reg = state.ctx.guildRegistry;
  if (!reg) return;
  let text;
  try { text = readGuildMessage(pkt).text; }
  catch { return; }
  if (!text) return;
  reg.chat(state.mobile.serial, text);
}

// ---------------------------------------------------------------------------
// Secure trade — 0x6F. We only implement close + accept/check; opening a
// trade is driven by scripts through `trade.open(...)`.
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} TradeSession
 * @property {number} containerA
 * @property {number} containerB
 * @property {import('./net-state.js').NetState} a
 * @property {import('./net-state.js').NetState} b
 * @property {boolean} acceptedA
 * @property {boolean} acceptedB
 */

/** @type {Map<number, TradeSession>} */
const tradeByContainer = new Map();
let nextTradeRequestId = 0;

function sendTradeAudit(session, status, extra = {}) {
  for (const state of [session.a, session.b]) {
    if (!state.supportsNodeUO?.(NodeUOFeature.TradeAudit)) continue;
    const payload = { transactionId: session.transactionId, status, ...extra };
    sendNodeUOEvent(state, {
      feature: NodeUOFeature.TradeAudit, requestId: session.requestId, payload,
    });
  }
}

function checkTradeRange(state) {
  if (!state._trades?.size) return;
  for (const session of state._trades) {
    if (tradeProblem(session.a, session.b, session)) trade.cancel(session);
  }
}

function handleTradeCommand(state, pkt) {
  let cmd;
  try { cmd = readTradeCommand(pkt); }
  catch { return; }
  const session = tradeByContainer.get(cmd.containerSerial);
  if (!session) return;
  // BUGFIX #52 (PHASE CJ): the previous handler routed `close` straight
  // through without checking that `state` is one of the trade
  // participants. A third party that learned the container serial
  // (e.g. via packet sniff or a leaked debug print) could spam close
  // packets and cancel any trade in progress. Same applies to `check`,
  // which already had the participant guard inline but silently
  // ignored stranger checks rather than rejecting them — stricter and
  // observable here. Bouncing on stranger commands also makes server
  // logs surface the abuse.
  if (state !== session.a && state !== session.b) return;
  if (cmd.kind === 'close' || tradeProblem(session.a, session.b, session)) {
    trade.cancel(session);
    return;
  }
  if (cmd.kind === 'check') {
    if (state === session.a) session.acceptedA = cmd.first;
    else if (state === session.b) session.acceptedB = cmd.first;
    const bytesA = tradeCheck({ containerSerial: session.containerA, first: session.acceptedA, second: session.acceptedB });
    const bytesB = tradeCheck({ containerSerial: session.containerB, first: session.acceptedB, second: session.acceptedA });
    session.a.send(bytesA); session.b.send(bytesB);
    if (session.acceptedA && session.acceptedB) trade.commit(session);
  }
}

export const trade = {
  // Exposed for net-state.js's _onClose disconnect cleanup so it can
  // enumerate active sessions without importing the module-level
  // tradeByContainer map (which would cycle the dependency graph).
  _byContainer: tradeByContainer,
  /**
   * Open a trade session between two NetStates.
   * @param {import('./net-state.js').NetState} a
   * @param {import('./net-state.js').NetState} b
   */
  open(a, b) {
    if (!a?.mobile || !b?.mobile || a === b) return null;
    checkTradeRange(a);
    const problem = tradeProblem(a, b);
    if (problem) {
      if (problem === 'range') a.sendSystemMessage?.('You are too far away to trade.');
      return null;
    }
    const existing = findTradeSession(a, b);
    if (existing?.active) return existing;
    const now = Date.now();
    a._tradeOpenTimes = (a._tradeOpenTimes ?? []).filter((at) => now - at < 10_000);
    if (a._tradeOpenTimes.length >= 3) {
      a.sendSystemMessage?.('You are opening trade windows too quickly.');
      diagnostics.recordAudit('trade.rate-limit', {
        actor: a.accountName, target: b.accountName ?? b.mobile.name, detail: 'more than 3 opens/10s', ok: false,
      });
      return null;
    }
    a._tradeOpenTimes.push(now);
    const world = a.ctx.world;
    const containerA = world.serial.allocItem();
    const containerB = world.serial.allocItem();
    const session = {
      containerA, containerB, a, b,
      ownerA: a.mobile, ownerB: b.mobile, map: a.mobile.map,
      acceptedA: false, acceptedB: false,
      itemsA: new Set(), itemsB: new Set(),
      active: true,
      requestId: (++nextTradeRequestId) >>> 0,
      transactionId: `${now.toString(36)}-${nextTradeRequestId.toString(36)}`,
      openedAt: now,
    };
    tradeByContainer.set(containerA, session);
    tradeByContainer.set(containerB, session);
    (a._trades ??= new Set()).add(session);
    (b._trades ??= new Set()).add(session);
    trackTradeContainer(world, containerA, backpackOf(world, a.mobile)?.serial ?? a.mobile.serial);
    trackTradeContainer(world, containerB, backpackOf(world, b.mobile)?.serial ?? b.mobile.serial);
    // Both sides see both windows.
    a.openContainers.add(containerA);
    a.openContainers.add(containerB);
    b.openContainers.add(containerA);
    b.openContainers.add(containerB);
    a.send(tradeOpen({
      containerSerial: containerA, otherSerial: b.mobile.serial,
      ourSerial: a.mobile.serial, partnerName: b.mobile.name,
    }));
    b.send(tradeOpen({
      containerSerial: containerB, otherSerial: a.mobile.serial,
      ourSerial: b.mobile.serial, partnerName: a.mobile.name,
    }));
    // The trade containers are virtual. Open both views explicitly on
    // both clients so that subsequent 0x25 offer updates are visible.
    const TRADE_GUMP = 0x66;
    a.send(displayContainer(containerA, TRADE_GUMP));
    a.send(containerContents(containerA, []));
    a.send(displayContainer(containerB, TRADE_GUMP));
    a.send(containerContents(containerB, []));
    b.send(displayContainer(containerA, TRADE_GUMP));
    b.send(containerContents(containerA, []));
    b.send(displayContainer(containerB, TRADE_GUMP));
    b.send(containerContents(containerB, []));
    diagnostics.recordAudit('trade.open', {
      actor: a.accountName ?? a.mobile.name,
      target: b.accountName ?? b.mobile.name,
      detail: `tx=${session.transactionId}`,
    });
    sendTradeAudit(session, 'open');
    return session;
  },
  cancel(session) {
    if (!session?.active) return false;
    session.active = false;
    const counts = { a: session.itemsA.size, b: session.itemsB.size };
    forgetTradeContainers(session);
    for (const s of [session.a, session.b]) {
      s.openContainers.delete(session.containerA);
      s.openContainers.delete(session.containerB);
    }
    // Return each side's items to its owner's inventory (parent = mobile).
    const world = session.a.ctx.world;
    transferTradeItems(world, session.itemsA, session.a, session.ownerA, session.containerA);
    transferTradeItems(world, session.itemsB, session.b, session.ownerB, session.containerB);
    session.a.send(tradeClose(session.containerA));
    session.b.send(tradeClose(session.containerB));
    diagnostics.recordAudit('trade.cancel', {
      actor: session.a.accountName ?? session.a.mobile?.name,
      target: session.b.accountName ?? session.b.mobile?.name,
      detail: `tx=${session.transactionId}; a=${counts.a}; b=${counts.b}`,
    });
    sendTradeAudit(session, 'cancelled');
    return true;
  },
  commit(session) {
    if (!session?.active) return false;
    const tx = runtimeGovernor.transactions.begin('trade', {
      correlationId: session.transactionId,
      a: session.a?.mobile?.serial >>> 0, b: session.b?.mobile?.serial >>> 0,
    });
    const verdict = validateTradeCommit(session);
    if (!verdict.ok) {
      session.a?.sendSystemMessage?.(`Trade cancelled (${verdict.reason}).`);
      session.b?.sendSystemMessage?.(`Trade cancelled (${verdict.reason}).`);
      diagnostics.recordAudit('trade.reject', {
        actor: session.a?.accountName ?? session.a?.mobile?.name,
        target: session.b?.accountName ?? session.b?.mobile?.name,
        detail: `tx=${session.transactionId}; reason=${verdict.reason}`,
        ok: false,
      });
      trade.cancel(session);
      runtimeGovernor.transactions.rollback(tx, verdict.reason);
      return false;
    }
    // Swap: A's items go to B; B's items go to A.
    const world = session.a.ctx.world;
    const counts = { a: session.itemsA.size, b: session.itemsB.size };
    for (const serial of session.itemsA) runtimeGovernor.transactions.item(tx, serial, 'transfer', { from: 'a', to: 'b' });
    for (const serial of session.itemsB) runtimeGovernor.transactions.item(tx, serial, 'transfer', { from: 'b', to: 'a' });
    itemsMod.mutateInventory(world, () => {
      transferTradeItems(world, session.itemsA, session.b);
      transferTradeItems(world, session.itemsB, session.a);
    });
    session.active = false;
    forgetTradeContainers(session);
    for (const s of [session.a, session.b]) {
      s.openContainers.delete(session.containerA);
      s.openContainers.delete(session.containerB);
    }
    session.a.send(tradeClose(session.containerA));
    session.b.send(tradeClose(session.containerB));
    session.a.sendSystemMessage?.('Trade complete.');
    session.b.sendSystemMessage?.('Trade complete.');
    diagnostics.recordAudit('trade.commit', {
      actor: session.a.accountName ?? session.a.mobile?.name,
      target: session.b.accountName ?? session.b.mobile?.name,
      detail: `tx=${session.transactionId}; a-items=${counts.a}; b-items=${counts.b}`,
    });
    sendTradeAudit(session, 'committed', { itemCounts: counts });
    runtimeGovernor.transactions.commit(tx);
    return true;
  },
};

/**
 * Handle an 0x08 drop whose target container is a trade window. Enforces
 * that the sender only drops into *their* side, reparents the item to the
 * virtual container, resets accept flags, and notifies both participants.
 */
function handleTradeDrop(state, item, session, container, x, y, gridLocation) {
  const isA = state === session.a;
  const isB = state === session.b;
  const ownContainer = isA ? session.containerA : isB ? session.containerB : null;
  // Only allow dropping into your own side.
  if (!ownContainer || ownContainer !== container) {
    state.send(dropAck(false));
    bounceHeldToFeet(state, item);
    return;
  }
  if (tradeProblem(session.a, session.b, session)) {
    trade.cancel(session);
    return returnHeldToPack(state, item, 'The trade is no longer available.');
  }
  setItemParent(state.ctx.world, item, container);  // A5
  item.layer = 0;
  item.gridX = x & 0xffff;
  item.gridY = y & 0xffff;
  item.gridLocation = gridLocation;
  item.map = 0;
  state.heldItem = null;
  (isA ? session.itemsA : session.itemsB).add(item.serial);
  state.send(dropAck(true));
  const entry = {
    serial: item.serial, itemId: item.itemId, amount: item.amount,
    gridX: item.gridX, gridY: item.gridY, gridLocation: item.gridLocation,
    hue: item.hue,
  };
  // Both sides see the item in the sender's window.
  session.a.send(containerContentUpdate(entry, container));
  session.b.send(containerContentUpdate(entry, container));
  // Gold side — compute current gold offered on each side and ship a
  // status line. ServUO renders this as a dedicated counter inside the
  // SecureTradeContainer gump; our client doesn't have the gump asset
  // yet, so a system message keeps both participants informed without
  // opening a second packet path. Drop into either side recomputes
  // both totals because reset-on-edit (resetTradeAccept) already
  // forces both viewers to re-confirm.
  resetTradeAccept(session);
  broadcastTradeGoldStatus(session, state.ctx?.world);
}

/** Sum gold piles currently staged on each trade side and notify both
 *  participants. Called whenever items change. Cheap O(|stagedItems|). */
function broadcastTradeGoldStatus(session, world) {
  if (!world?.items) return;
  const sumSide = (set) => {
    let g = 0;
    for (const serial of set) {
      const it = world.items.get(serial);
      if (!it) continue;
      if (it.itemId !== 0x0EED) continue;        // gold piles only
      g += it.amount | 0;
    }
    return g;
  };
  const goldA = sumSide(session.itemsA);
  const goldB = sumSide(session.itemsB);
  const aName = session.a.mobile?.name ?? '?';
  const bName = session.b.mobile?.name ?? '?';
  const line = `Trade gold — ${aName}: ${goldA} gp · ${bName}: ${goldB} gp`;
  session.a.sendSystemMessage?.(line);
  session.b.sendSystemMessage?.(line);
}

/** Send a reset tradeCheck to both sides and clear session accept flags. */
function resetTradeAccept(session) {
  if (!session.acceptedA && !session.acceptedB) return;
  session.acceptedA = false;
  session.acceptedB = false;
  session.a.send(tradeCheck({ containerSerial: session.containerA, first: false, second: false }));
  session.b.send(tradeCheck({ containerSerial: session.containerB, first: false, second: false }));
}

/** Find an existing trade session between two NetStates, regardless of
 *  which side opened it. Used by handleDrop's drop-on-player branch to
 *  avoid stacking duplicate sessions when the same player drops a
 *  second item before the first trade was committed/cancelled. */
function findTradeSession(stateA, stateB) {
  for (const session of stateA._trades ?? []) {
    if (session.active && (session.a === stateB || session.b === stateB)) return session;
  }
  return null;
}

/** Drop the currently held item at the player's feet (used on trade errors). */
function bounceHeldToFeet(state, item) {
  setItemParent(state.ctx.world, item, null);
  item.x = state.mobile.x; item.y = state.mobile.y; item.z = state.mobile.z;
  item.map = state.mobile.map;
  item.layer = 0;
  item.gridX = 0; item.gridY = 0; item.gridLocation = 0;
  state.ctx.world.sectors?.moveItem?.(item);
  state.heldItem = null;
  state.send(worldItemSA({
    serial: item.serial, itemId: item.itemId, amount: item.amount,
    x: item.x, y: item.y, z: item.z, hue: item.hue,
    flags: (item.movable ?? true) ? 0x20 : 0x00,
  }));
  nudgeItemProperties(state, item);
}

/** Return a held item to the backpack and clear the client's drag cursor. */
function returnHeldToPack(state, item, message) {
  const pack = backpackOf(state.ctx.world, state.mobile);
  if (!pack) {
    bounceHeldToFeet(state, item);
    state.sendSystemMessage?.(message);
    return;
  }
  setItemParent(state.ctx.world, item, pack.serial);
  item.layer = 0;
  item.gridX = 0; item.gridY = 0; item.gridLocation = 0;
  state.ctx.world.sectors?.removeItem?.(item.serial);
  state.heldItem = null;
  state.send(dropAck(false));
  state.send(bounce(0x00));
  state.send(containerContentUpdate(item, pack.serial));
  state.sendSystemMessage?.(message);
  nudgeItemProperties(state, item);
}

/**
 * Resolve the backpack container (layer 21) for a mobile. Returns the item
 * or null if the mobile has no backpack. Items without a backpack have
 * nowhere to land from a trade.
 */
function backpackOf(world, mob) {
  if (!mob) return null;
  // Fast path — cached serial. Stamped on first lookup, invalidated
  // implicitly when `world.items.get` returns undefined (pack destroyed
  // or detached). Bug-hunt #2 B3.
  const cachedSerial = mob._packSerial | 0;
  if (cachedSerial) {
    const cached = world.items.get(cachedSerial);
    if (cached && cached.parent === mob.serial && cached.layer === 21) return cached;
    mob._packSerial = 0;
  }
  // Reverse parent index walks only worn slots (~10 items).
  const idx = world._childrenByParent?.get?.(mob.serial);
  if (idx) {
    for (const s of idx) {
      const it = world.items.get(s);
      if (it?.parent === mob.serial && it.layer === 21) {
        mob._packSerial = it.serial;
        return it;
      }
    }
    return null;
  }
  for (const it of world.items.values()) {
    if (it.parent === mob.serial && it.layer === 21) {
      mob._packSerial = it.serial;
      return it;
    }
  }
  return null;
}

function forgetTradeContainers(session) {
  session.a._trades.delete(session);
  session.b._trades.delete(session);
  for (const serial of [session.containerA, session.containerB]) {
    tradeByContainer.delete(serial);
    trackTradeContainer(session.a.ctx.world, serial, null);
  }
}

/** Move a source set of items into the receiver's backpack. */
function transferTradeItems(world, serials, receiver, owner = receiver.mobile, expectedParent = null) {
  const bp = backpackOf(world, owner);
  for (const s of serials) {
    const it = world.items.get(s);
    // A failed ownership check must not reclaim a moved item on rollback.
    if (!it || (expectedParent != null && it.parent !== expectedParent)) continue;
    setItemParent(world, it, bp ? bp.serial : owner.serial);
    it.layer = 0;
    it.gridX = 0; it.gridY = 0; it.gridLocation = 0;
    if (bp && !receiver._closed && receiver.mobile === owner) {
      try { receiver.send(containerContentUpdate(it, bp.serial)); } catch { /* resync on reconnect */ }
    }
  }
  serials.clear();
}
