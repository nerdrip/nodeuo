import { itemBySerial, mobileBySerial } from '../../../_entities.js';
import { isRuby } from '../../../_gem-art.js';
import { destroyItemBySerial } from '../../../_items.js';
import { allMobiles } from '../../../_spatial.js';
import { consumeOne } from '../_shared/consume.js';
import { checkRecallCast, travelAllowed } from '../../../spells/rune-helpers.js';

function canTransform(api, user, item) {
  if (!user || !item || item.parent != null || item.visible === false || item.multiId != null
      || item._multiAnchor || item.door || item._customHouseId || item.container || item.gumpId) return false;
  const houses = api.houses ?? user.client?.ctx?.houses;
  const house = houses?.houseAt?.(item.x, item.y, item.map);
  return !!house && house.ownerSerial === user.serial && house.lockdowns?.has(item.serial)
    && !house.secures?.has(item.serial);
}

function castDeps(api) {
  return {
    damage: (world, target, amount, options) => api.combat?.damage?.(world, target, amount, options),
    statusEffects: api.statusEffects,
    animate: (world, mobile, action, options) => api.combat?.animate?.(world, mobile, action, options),
    playSoundNear: (world, mobile, sound) => api.combat?.playSoundNear?.(world, mobile, sound),
    broadcastSpellWords: () => {},
    gameHour: () => api.dayNight?.hourOfDay?.(),
    canTransform: (user, item) => canTransform(api, user, item),
  };
}

const CODEX_ART_ID = 0x0FF0;
const MAX_CODEX_SPELLS = 128;

function accountOf(user) {
  return String(user?.accountName ?? user?.client?.accountName
    ?? user?.client?.account?.username ?? '').trim().toLowerCase();
}

function discoveryMessage(user, result) {
  const discovery = result.discovered ? ' You discovered a new spellcraft block.' : '';
  const rank = result.leveledUp ? ` Your rank advances to ${result.profile.rank}.` : '';
  user?.client?.sendSystemMessage?.(
    `You gain ${result.xpGained} arcane research.${discovery}${rank}`,
  );
}

function normalizeCodexArt(api, item, user = null) {
  if (!item || (item.artId | 0) === CODEX_ART_ID) return;
  item.artId = CODEX_ART_ID;
  item.itemId = CODEX_ART_ID;
  if (user?.client && item.parent != null && api.protocol?.containerContentUpdate) {
    user.client.send(api.protocol.containerContentUpdate(item, item.parent));
  }
}

function learnedIds(item) {
  return [...new Set((Array.isArray(item?.schemaSpells) ? item.schemaSpells : [])
    .filter(id => Number.isSafeInteger(id) && id > 0))];
}

function codexError(api, item, user, world = api.world) {
  if (!user?.client || !item || (item.script !== 'spell-schema-codex' && item.definitionId !== 'spell-schema-codex')
      || (world && itemBySerial(world, item.serial) !== item)
      || !api.game?.inventory?.isInPack?.(item, user)) {
    return 'Place the Arcane Schema Codex in your backpack first.';
  }
  if (item.boundAccount && String(item.boundAccount).toLowerCase() !== accountOf(user)) {
    return 'This Arcane Schema Codex is bound to another account.';
  }
  return null;
}

function bindCodex(world, item, user) {
  const account = accountOf(user);
  if (account && !item.boundAccount) item.boundAccount = account;
  item.newbied = true;
  item.blessed = true;
  item.accountBound = true;
  item.schemaSpells = learnedIds(item);
  world.markEntityProperties?.(item, 'item');
}

function published(api, spellId) {
  if (!Number.isSafeInteger(spellId) || spellId <= 0) return null;
  const draft = api.spellComposer?.getPublished?.(spellId);
  return draft?.spellId === spellId ? draft : null;
}

// A rejected scripted drop clears the cursor in the network handler. Put
// the held item (or the rest of its stack) back in a real backpack slot.
function returnHeld(api, world, user, dropped) {
  if (!dropped || user?.client?.heldItem !== dropped || dropped.parent !== user.serial
      || itemBySerial(world, dropped.serial) !== dropped) return;
  const pack = api.game?.inventory?.findBackpack?.(user);
  if (!pack || !api.game.item?.setParent?.(dropped, pack)) return;
  if (api.protocol?.containerContentUpdate) {
    user.client.send?.(api.protocol.containerContentUpdate(dropped, pack.serial));
  }
}

const castErrors = {
  'low-skill': 'You do not have the skill to read this schema.',
  'low-mana': 'You do not have enough mana to power this schema.',
  'out-of-range': 'That target is too far away.',
  'no-los': 'That target cannot be seen.',
  'different-map': 'That target is on another facet.',
  'region-blocks-spell': 'This schema cannot be invoked here.',
  'spellcraft-rank': 'Your spellcraft rank is too low to invoke this schema.',
};

// A scroll supplies the program, not the energy. Both sources use the
// normal spell dispatcher for skill, region, mana, targeting, LOS and delay.
function invokeSchema(api, world, item, user, spellId, fromBook) {
  const state = user?.client;
  const unavailable = 'This schema is no longer available.';
  const draft = published(api, spellId);
  const spells = api.systems?.spells;
  const spell = draft && spells?.getSpell?.(spellId);
  const check = () => {
    if (!state || state._closed || user.client !== state || (state.mobile && state.mobile !== user)
        || mobileBySerial(world, user.serial) !== user) return unavailable;
    if (fromBook) {
      const error = codexError(api, item, user, world);
      if (error) return error;
      if (!learnedIds(item).includes(spellId)) return 'That spell is not recorded in this Codex.';
    } else if (itemBySerial(world, item.serial) !== item || item.customSpellId !== spellId
        || !api.game?.inventory?.isInPack?.(item, user)) {
      return 'Place the schema scroll in your backpack first.';
    }
    const active = published(api, spellId);
    if (!draft || !spell || !spells.castSpell || !active || active.id !== draft.id
        || active.updatedAt !== draft.updatedAt || (spell.customDraftId != null
          && (spell.customDraftId !== draft.id || spells.getSpell(spellId) !== spell))) return unavailable;
    const profile = api.spellComposer.profile?.(user);
    if (!profile) return 'Arcane research is currently unavailable.';
    const rank = draft.requiredRank ?? spell.requiredSpellcraftRank ?? 1;
    if (!profile.admin && !(profile.level >= rank)) return `This schema requires spellcraft rank ${rank}.`;
    if (!profile.admin && ((user._castReadyAt ?? 0) > Date.now() || user._castTimer)) {
      return 'You must wait before invoking another schema.';
    }
    return null;
  };
  const error = check();
  if (error) return { ok: false, error };
  const cast = target => {
    const result = spells.castSpell({
      caster: user, spellId, world, target, scroll: false, schemaScroll: !fromBook,
      instant: false, deps: castDeps(api), accessLevel: state.account?.accessLevel,
    });
    if (!result?.ok) return { ok: false, error: castErrors[result?.reason] ?? 'The schema refuses to activate.' };
    if (!api.spellComposer.profile(user).admin) user._castReadyAt = Date.now() + Math.max(250, draft.cooldownMs | 0);
    if (!fromBook) consumeOne(api, world, item, user);
    return { ok: true };
  };
  if (!spell.requiresTarget) return cast(user);
  if (!api.targeting?.request) return { ok: false, error: 'Targeting is currently unavailable.' };
  const location = spell.targetKind === 'location';
  const transform = draft.graph?.nodes?.some(node => node.type === 'transform');
  state.sendSystemMessage?.('Select a target for the schema spell.');
  api.targeting.request(state, picked => {
    if (!picked || user.client !== state || state._closed) return;
    const stale = check();
    if (stale) { state.sendSystemMessage?.(stale); return; }
    const serial = picked.serial >>> 0;
    let target;
    if (transform) {
      const decoration = itemBySerial(world, serial);
      if (!canTransform(api, user, decoration)) {
        state.sendSystemMessage?.('Choose a locked-down decoration in your house.');
        return;
      }
      target = decoration;
    } else if (location) {
      const point = serial ? mobileBySerial(world, serial) ?? itemBySerial(world, serial) : picked;
      if (point && point.parent == null && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        target = { x: point.x | 0, y: point.y | 0, z: point.z | 0, map: point.map ?? user.map };
      }
    } else target = mobileBySerial(world, serial);
    if (!target) { state.sendSystemMessage?.('That is not a valid target.'); return; }
    const result = cast(target);
    if (!result.ok) state.sendSystemMessage?.(result.error);
  }, { kind: location && !transform ? 1 : 0 });
  return { ok: true, targeting: true };
}

function openClassicCodex(api, world, item, user, page = 0) {
  const state = user.client;
  if (!api.gumps?.send) {
    state.sendSystemMessage?.('Drop a written Schema Scroll onto this Codex to record its spell.');
    return;
  }
  const ids = learnedIds(item);
  const pages = Math.max(1, Math.ceil(ids.length / 7));
  page = Math.min(page, pages - 1);
  const rows = ids.slice(page * 7, page * 7 + 7);
  const height = 152 + Math.max(1, rows.length) * 46;
  const layout = [`{ resizepic 0 0 2620 502 ${height} }`];
  const texts = [];
  const label = (x, y, text, hue = 1153, width = 446) => {
    layout.push(`{ croppedtext ${x} ${y} ${width} 22 ${hue} ${texts.length} }`);
    texts.push(text);
  };
  const button = (x, y, id) => layout.push(`{ button ${x} ${y} 4005 4006 1 0 ${id} }`);
  label(25, 16, item.title || 'Arcane Schema Codex', 2313);
  label(25, 43, 'Drop a Schema Scroll onto the book to learn its spell.');
  if (!rows.length) label(25, 90, 'No spells recorded yet.', 2419);
  else {
    label(26, 74, 'Cast', 2313);
    label(77, 74, 'Spell', 2313);
    label(304, 74, 'Mana', 2313);
    label(364, 74, 'Rank', 2313);
    label(425, 74, 'Scribe', 2313);
  }
  const scribe = new Set();
  rows.forEach((id, index) => {
    const y = 101 + 46 * index;
    const draft = published(api, id);
    if (!draft) { label(77, y, 'Unavailable schema', 2419); return; }
    button(28, y, 100 + index);
    label(77, y, draft.name, 1153, 214);
    label(77, y+20, `#${id} · ${draft.creatorName ?? 'Unknown'}${draft.studyAllowed ? ' · Study' : ''}`, 2419, 340);
    label(307, y, String(draft.mana ?? 0));
    label(370, y, String(draft.requiredRank ?? 1));
    if (draft.ownerAccount && draft.ownerAccount === accountOf(user) && api.spellComposer.scribeDraft) {
      scribe.add(id);
      button(432, y, 200 + index);
    }
  });
  const y = height - 42;
  label(201, y, `Page ${page + 1} of ${pages}`, 2419);
  if (page > 0) { button(28, y, 1); label(62, y, 'Previous'); }
  if (page + 1 < pages) { button(387, y, 2); label(423, y, 'Next'); }
  api.gumps.send(state, {
    definitionId: 'server:items-scripts-functional-spell-schema:open-classic-codex',
    x: 100, y: 80, layout: layout.join(' '), texts,
  }, reply => {
    if (user.client !== state || !reply.buttonId) return;
    const error = codexError(api, item, user, world);
    if (error) { state.sendSystemMessage?.(error); return; }
    if (reply.buttonId === 1 || reply.buttonId === 2) {
      openClassicCodex(api, world, item, user, page + (reply.buttonId === 1 ? -1 : 1));
      return;
    }
    if (reply.buttonId >= 200) {
      const id = rows[reply.buttonId - 200];
      const draft = published(api, id);
      if (!scribe.has(id) || !learnedIds(item).includes(id) || draft?.ownerAccount !== accountOf(user)) return;
      const result = api.spellComposer.scribeDraft(state, 0, { sourceSerial: item.serial, spellId: id });
      state.sendSystemMessage?.(result.ok ? `You inscribe ${draft.name}.` : result.errors?.[0] ?? 'Scribing failed.');
      return;
    }
    const result = invokeSchema(api, world, item, user, rows[reply.buttonId - 100], true);
    if (!result.ok) state.sendSystemMessage?.(result.error);
  });
}

export function buildSpellSchemaCodexScript(api) {
  return {
    name: 'spell-schema-codex',
    checkWardTravel(user, steps) {
      const restriction = checkRecallCast(api, user, user.client);
      if (restriction) return restriction;
      return steps.every(p => travelAllowed(api, p.map, p.x, p.y))
        ? null : 'A magical force blocks the passage.';
    },
    onCreate(_world, item) {
      normalizeCodexArt(api, item);
      item.newbied = true;
      item.blessed = true;
      item.accountBound = true;
      item.schemaSpells = learnedIds(item);
    },
    castLearned(world, item, user, spellId) {
      return invokeSchema(api, world, item, user, spellId, true);
    },
    onUse(world, item, user) {
      if (!user?.client) return true;
      const error = codexError(api, item, user);
      if (error) { user.client.sendSystemMessage?.(error); return true; }
      // Only migrate and rehydrate a Codex its owner actually carries.
      normalizeCodexArt(api, item, user);
      bindCodex(world, item, user);
      for (const discovery of item.schemaDiscoveries ?? []) {
        api.spellComposer?.learn?.(user, discovery, 0);
      }
      if (!api.spellComposer?.open?.(user.client, { sourceSerial: item.serial })) {
        openClassicCodex(api, world, item, user);
      }
      return true;
    },
    onDrop(world, item, dropped, user) {
      const reject = message => {
        returnHeld(api, world, user, dropped);
        user?.client?.sendSystemMessage?.(message);
        return { handled: true, consumeHeld: false };
      };
      if (!user?.client || !dropped || itemBySerial(world, dropped.serial) !== dropped) {
        return reject('That item is no longer available.');
      }
      const scroll = dropped.script === 'custom-spell-scroll' || dropped.definitionId === 'custom-spell-scroll';
      if (scroll || api.game?.inventory) {
        const error = codexError(api, item, user, world);
        if (error) return reject(error);
        const held = user.client.heldItem === dropped && dropped.parent === user.serial;
        if (!held && !api.game.inventory.isInPack(dropped, user)) {
          return reject('You must carry the item you want to record.');
        }
      } else if (item.boundAccount && String(item.boundAccount).toLowerCase() !== accountOf(user)) {
        return reject('This Arcane Schema Codex is bound to another account.');
      }

      if (scroll) {
        const draft = published(api, dropped.customSpellId);
        if (!draft) return reject('That scroll does not contain a published schema.');
        const ids = learnedIds(item);
        if (ids.includes(draft.spellId)) return reject('That spell is already recorded in this Codex.');
        if (ids.length >= MAX_CODEX_SPELLS) {
          return reject(`This Codex holds ${MAX_CODEX_SPELLS} spells and is full. Use another Codex for this scroll.`);
        }
        // The scroll is transferable. Its author need not own the receiving
        // book. Spellcraft rank is enforced at casting time.
        bindCodex(world, item, user);
        item.schemaSpells = [...ids, draft.spellId];
        if ((dropped.amount ?? 1) > 1) {
          returnHeld(api, world, user, dropped);
          consumeOne(api, world, dropped, user);
        } else {
          destroyItemBySerial({ ...api, world }, dropped.serial);
        }
        world.markEntityProperties?.(item, 'item');
        user.client.sendSystemMessage?.(`${draft.name} is now recorded in your Arcane Schema Codex.`);
        return true;
      }
      if (!dropped.spellcraftUnlock || dropped.category !== 'spellcraft-knowledge') {
        return reject('This Codex accepts Arcane Schema blocks and written Schema Scrolls.');
      }
      const before = api.spellComposer?.profile?.(user);
      if (!before || before.admin) {
        return reject(before?.admin
          ? 'Administrators already understand every spellcraft schema.'
          : 'Arcane research is currently unavailable.');
      }
      const result = api.spellComposer.learn(user, dropped.spellcraftUnlock, dropped.spellcraftXp ?? 0);
      if (!result?.ok) return reject('That block is already recorded in this Codex.');
      bindCodex(world, item, user);
      item.schemaDiscoveries = [...new Set([
        ...(Array.isArray(item.schemaDiscoveries) ? item.schemaDiscoveries : []),
        dropped.spellcraftUnlock,
      ])];
      if ((dropped.amount ?? 1) > 1) {
        returnHeld(api, world, user, dropped);
        consumeOne(api, world, dropped, user);
      } else destroyItemBySerial({ ...api, world }, dropped.serial);
      world.markEntityProperties?.(item, 'item');
      discoveryMessage(user, result);
      return true;
    },
  };
}

const PEDESTAL_MAX_CHARGE = 1_000_000;
const PEDESTAL_TARGET_RANGE = 12;

function pedestalOwner(world, item) {
  const ownerAccount = String(item.schemaOwnerAccount ?? '').trim().toLowerCase();
  if (!ownerAccount) return null;
  // An account can have several characters in the save. Prefer the one
  // actually playing, without materialising a copy of the world's mobiles.
  let offline = null;
  for (const mobile of allMobiles({ world })) {
    const account = accountOf(mobile) || (mobile.client && accountOf({ client: mobile.client }));
    if (account !== ownerAccount) continue;
    if (mobile.client && !mobile.client._closed) return mobile;
    offline ??= mobile;
  }
  return offline;
}

export function buildSpellSchemaPedestalScript(api) {
  const wrongOwner = 'This Arcane Schema Pedestal answers to another account.';
  const inPack = 'Place the pedestal in the world before activating it.';
  const ownerAccount = item => String(item.schemaOwnerAccount ?? '').trim().toLowerCase();
  const onAccount = (item, account) => account && (!item.schemaOwnerAccount || ownerAccount(item) === account);
  const resolveTarget = (world, serial) => mobileBySerial(world, serial) ?? itemBySerial(world, serial);
  const transforms = draft => draft.graph?.nodes?.some(node => node.type === 'transform');
  const sameProgram = (item, draft) => {
    const active = published(api, item.schemaSpellId);
    return active && active.spellId === draft.spellId && active.id === draft.id
      && active.updatedAt === draft.updatedAt;
  };
  function rankError(user, draft) {
    const rank = draft.requiredRank ?? api.systems?.spells?.getSpell?.(draft.spellId)?.requiredSpellcraftRank;
    // Older unranked programs may have neither a rank nor a registered spell.
    if (rank == null) return null;
    const profile = api.spellComposer.profile?.(user);
    if (!profile) return 'Arcane research is currently unavailable.';
    return profile.admin || profile.level >= rank ? null : `This schema requires spellcraft rank ${rank}.`;
  }
  function targetError(world, item, draft, user, target) {
    if (item.parent != null) return inPack;
    const range = draft.target === 'self' ? PEDESTAL_TARGET_RANGE
      : Math.min(PEDESTAL_TARGET_RANGE, draft.range ?? PEDESTAL_TARGET_RANGE);
    if (!target || target.parent != null || target.map !== item.map
        || !(Math.max(Math.abs(target.x - item.x), Math.abs(target.y - item.y)) <= range)) {
      return `Choose a world target within ${range} tiles of the pedestal.`;
    }
    if (transforms(draft)) {
      if (itemBySerial(world, target.serial) !== target || !canTransform(api, user, target)) {
        return 'Choose a locked-down decoration in your house.';
      }
    } else if (draft.target === 'self' && target !== user) {
      return 'This schema can only target its caster.';
    } else if (draft.target === 'mobile' && mobileBySerial(world, target.serial) !== target) {
      return 'This schema requires a mobile target.';
    }
    return null;
  }
  function clearTarget(item) {
    item.schemaActive = false;
    item.schemaTargetSerial = 0;
  }
  return {
    name: 'spell-schema-pedestal',
    hasTick: true,
    onCreate(_world, item) {
      item.schemaCharge ??= 0;
      item.schemaActive ??= false;
    },
    onDrop(world, item, dropped, user) {
      const account = accountOf(user);
      const reject = message => {
        user?.client?.sendSystemMessage?.(message);
        returnHeld(api, world, user, dropped);
        return { handled: true, consumeHeld: false };
      };
      if (!onAccount(item, account)) return reject(wrongOwner);

      if (dropped?.customSpellId || dropped?.script === 'custom-spell-scroll') {
        const draft = published(api, dropped.customSpellId);
        if (!draft) return reject('That scroll does not contain a published schema.');
        const error = rankError(user, draft);
        if (error) return reject(error);
        item.schemaOwnerAccount = account;
        item.schemaSpellId = draft.spellId;
        item.schemaSpellName = draft.name;
        clearTarget(item);
        item.schemaNextRunAt = 0;
        destroyItemBySerial({ ...api, world }, dropped.serial);
        user?.client?.sendSystemMessage?.(
          `${draft.name} is installed. Double-click the pedestal to activate it.`,
        );
        return true;
      }

      if (isRuby(dropped)) {
        if ((item.schemaCharge ?? 0) >= PEDESTAL_MAX_CHARGE) {
          return reject('The pedestal is already fully charged.');
        }
        item.schemaOwnerAccount = account;
        const added = Math.max(1, dropped.amount | 0) * 100;
        item.schemaCharge = Math.min(PEDESTAL_MAX_CHARGE, (item.schemaCharge ?? 0) + added);
        destroyItemBySerial({ ...api, world }, dropped.serial);
        user?.client?.sendSystemMessage?.(
          `The rubies dissolve into the pedestal. Charge: ${item.schemaCharge}/${PEDESTAL_MAX_CHARGE} mana.`,
        );
        return true;
      }

      return reject('The pedestal accepts Schema scrolls and rubies.');
    },
    onUse(world, item, user) {
      const account = accountOf(user);
      const state = user?.client;
      if (!onAccount(item, account)) {
        state?.sendSystemMessage?.(wrongOwner);
        return true;
      }
      item.schemaOwnerAccount = account;
      const draft = published(api, item.schemaSpellId);
      if (!draft) {
        clearTarget(item);
        user?.client?.sendSystemMessage?.(
          `Arcane Schema Pedestal: no program installed; charge ${item.schemaCharge ?? 0}.`,
        );
        return true;
      }
      if (item.schemaActive) {
        item.schemaActive = false;
        state?.sendSystemMessage?.(`${draft.name}: paused; charge ${item.schemaCharge ?? 0}.`);
        return true;
      }
      const error = item.parent != null ? inPack : rankError(user, draft);
      if (error) {
        state?.sendSystemMessage?.(error);
        return true;
      }
      const activate = serial => {
        const target = resolveTarget(world, serial);
        const invalid = targetError(world, item, draft, user, target);
        if (invalid) {
          clearTarget(item);
          state?.sendSystemMessage?.(invalid);
          return;
        }
        item.schemaTargetSerial = serial;
        item.schemaActive = true;
        state?.sendSystemMessage?.(`${draft.name}: running; charge ${item.schemaCharge ?? 0}.`);
      };
      if (draft.target === 'self' && !transforms(draft)) {
        activate(user.serial);
        return true;
      }
      if (item.schemaTargetSerial) {
        activate(item.schemaTargetSerial);
        return true;
      }
      if (!state || !api.targeting?.request) {
        user?.client?.sendSystemMessage?.('Targeting is currently unavailable.');
        return true;
      }
      state.sendSystemMessage?.(transforms(draft) ? 'Choose a locked-down decoration in your house.'
        : draft.target === 'mobile' ? 'Choose a nearby mobile.' : 'Choose a nearby mobile or world decoration.');
      api.targeting.request(state, (picked) => {
        if (!picked || state._closed || user.client !== state || (state.mobile && state.mobile !== user)
            || mobileBySerial(world, user.serial) !== user || itemBySerial(world, item.serial) !== item
            || accountOf(user) !== account || item.schemaOwnerAccount !== account
            || item.schemaTargetSerial || item.schemaActive || !sameProgram(item, draft)) return;
        const stale = rankError(user, draft);
        if (stale) { state.sendSystemMessage?.(stale); return; }
        activate(picked.serial >>> 0);
      }, { kind: 0 });
      return true;
    },
    onTick(world, item) {
      if (!item.schemaActive || !item.schemaSpellId) return;
      const now = Date.now();
      if ((item.schemaNextRunAt ?? 0) > now) return;
      const draft = published(api, item.schemaSpellId);
      if (!draft || item.parent != null) { clearTarget(item); return; }
      const cost = Math.max(1, draft.mana | 0);
      if ((item.schemaCharge ?? 0) < cost) return;
      const caster = pedestalOwner(world, item);
      if (!caster || (caster.hp ?? 0) <= 0) return;
      if (rankError(caster, draft)) { item.schemaActive = false; return; }
      const target = resolveTarget(world, item.schemaTargetSerial);
      if (targetError(world, item, draft, caster, target)) { clearTarget(item); return; }
      const result = api.spellComposer?.executePublished?.(draft.spellId, {
        world, caster, target, deps: castDeps(api),
        gameHour: api.dayNight?.hourOfDay?.(),
        // A graph can schedule effects long after the pedestal paid for it.
        validateTarget: (actor, current) => actor === caster && current === target
          && item.schemaActive && item.schemaTargetSerial === target.serial
          && itemBySerial(world, item.serial) === item && sameProgram(item, draft)
          && !!item.schemaOwnerAccount && accountOf(actor) === ownerAccount(item)
          && !rankError(actor, draft) && !targetError(world, item, draft, actor, current),
      });
      if (!result?.ok) return;
      item.schemaCharge -= cost;
      item.schemaNextRunAt = now + Math.max(1_000,
        (draft.castTimeMs | 0) + (draft.cooldownMs | 0));
    },
  };
}

export function buildCustomSpellScrollScript(api) {
  return {
    name: 'custom-spell-scroll',
    onUse(world, item, user) {
      const result = invokeSchema(api, world, item, user, item.customSpellId, false);
      if (!result.ok) user?.client?.sendSystemMessage?.(result.error);
      return true;
    },
  };
}

export function buildSpellcraftKnowledgeScript(api) {
  return {
    name: 'spellcraft-knowledge',
    onUse(world, item, user) {
      if (!user?.client || !api.game?.inventory?.isInPack?.(item, user)) {
        user?.client?.sendSystemMessage?.('Place the arcane knowledge in your backpack first.');
        return true;
      }
      const before = api.spellComposer?.profile?.(user);
      if (!before || before.admin) {
        user.client.sendSystemMessage?.(before?.admin
          ? 'Administrators already understand every spellcraft schema.'
          : 'Arcane research is currently unavailable.');
        return true;
      }
      const result = api.spellComposer.learn(
        user, item.spellcraftUnlock ?? null, item.spellcraftXp ?? 0,
      );
      if (!result?.ok) {
        user.client.sendSystemMessage?.('There is nothing new to learn from this fragment.');
        return true;
      }
      consumeOne(api, world, item, user);
      discoveryMessage(user, result);
      return true;
    },
  };
}
