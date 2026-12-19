// Banker NPC — listens for the word "bank" within range and opens the
// speaker's personal bank box. Mirrors ServUO `Banker.OnSpeech`. Both
// speech and the bank command use the equipped bank layer so clients
// see the same chest after a restart.

import { spawnNPC } from './_spawn.js';
import { restoreService, serviceKeywords } from './_service-speech.js';
import { bankBox, bankGold, issueCheck, showBank, withdraw } from '../../_bank.js';
import { findBackpack } from '../../_inventory.js';
import { allMobiles } from '../../_spatial.js';

const HEAR_RANGE = 12;

export default function register(api) {
  if (!api.commands || !api.protocol) return () => {};

  // The network speech dispatcher performs the range/listener checks and
  // appends intelligible lines to each NPC's bounded `_heardSpeech`. The
  // banker behavior consumes that queue, so it never scans all players and
  // never patches a packet handler or global event chain.

  // Banker behaviour — stays at the counter and greets nearby
  // speakers when they utter "bank".
  api.ai?.registerBehavior?.({
    name: 'banker',
    initState() {
      return { lastGreetBySpeaker: new Map() };
    },
    tick(ctx, mob, state) {
      // No movement — bankers stay at their counter.
      // Listen via `mob._heardSpeech` queue if any speech hook fills it.
      const queue = mob._heardSpeech;
      if (!queue || queue.length === 0) return;
      const now = ctx.now;
      // Audit #33 P2 #6 — ServUO `Banker.cs:314-460` honours four
      // keywords (`bank`, `balance`, `withdraw <n>`, `check <n>`) and
      // refuses every one of them when the speaker is criminally
      // flagged. Earlier impl only matched substring "bank" and let
      // criminals access their bank box freely.
      while (queue.length > 0) {
        const entry = queue.shift();
        if (!entry || !entry.text || !entry.speaker) continue;
        if (Math.abs(entry.speaker.x - mob.x) > HEAR_RANGE) continue;
        if (Math.abs(entry.speaker.y - mob.y) > HEAR_RANGE) continue;
        if (entry.speaker.map !== mob.map) continue;
        const text = String(entry.text).trim().toLowerCase();
        const speaker = entry.speaker;
        let kind = null;
        let amount = 0;
        const withdrawM = text.match(/^withdraw\s+(\d+)\s*$/);
        const checkM = text.match(/^check\s+(\d+)\s*$/);
        if (withdrawM) {
          kind = 'withdraw';
          amount = Number(withdrawM[1]);
        } else if (checkM) {
          kind = 'check';
          amount = Number(checkM[1]);
        } else if (text === 'balance' || text === 'bank balance') kind = 'balance';
        else if (text.includes('bank')) kind = 'bank';
        if (!kind || !speaker.client || speaker.client._closed || entry.receipt?.handled) continue;
        if (entry.receipt) entry.receipt.handled = true;
        // Criminal lockout — applies to every keyword.
        if ((speaker.criminalUntil ?? 0) > Date.now()) {
          speaker.client?.sendSystemMessage?.('Thou art a criminal and cannot access thy bank box.');
          continue;
        }
        const box = bankBox(api, speaker);
        if (!box) {
          speaker.client.sendSystemMessage?.('Your bank box is unavailable.');
          continue;
        }
        if (kind === 'bank') {
          showBank(api, speaker.client, box);
          speaker.client.sendSystemMessage?.(`${mob.name ?? 'The banker'} opens your bank box.`);
          // Throttle the public greeting, never a request to reopen the box.
          const greetings = state.lastGreetBySpeaker;
          const key = speaker.serial >>> 0;
          if (now - (greetings.get(key) ?? -Infinity) >= 4_000) {
            greetings.delete(key);
            greetings.set(key, now);
            if (greetings.size > 256) greetings.delete(greetings.keys().next().value);
            ctx.broadcastSpeech?.(mob, 'I will safeguard your wares.', 0x35);
          }
          continue;
        }
        const balance = bankGold(api, box);
        if (kind === 'balance') {
          speaker.client.sendSystemMessage?.(`Thy bank balance is ${balance} gold.`);
          continue;
        }
        if (kind === 'withdraw') {
          if (!Number.isSafeInteger(amount) || amount <= 0) {
            speaker.client.sendSystemMessage?.('Withdraw how much?');
          } else if (!findBackpack(api, speaker)) {
            speaker.client.sendSystemMessage?.('You have no backpack.');
          } else if (amount > balance) {
            speaker.client.sendSystemMessage?.('Thou hast not the gold in thy account.');
          } else if (!withdraw(api, speaker, box, amount)) {
            speaker.client.sendSystemMessage?.('The transaction could not be completed.');
          } else {
            speaker.client.sendSystemMessage?.(`Withdrawn ${amount} gold.`);
          }
          continue;
        }
        if (kind === 'check') {
          const fee = 30;
          if (!Number.isSafeInteger(amount) || amount < 5000 || amount > 1_000_000) {
            speaker.client.sendSystemMessage?.(
              'A check may only be written for an amount between 5000 and 1,000,000 gold.',
            );
            continue;
          }
          if (balance < amount + fee) {
            speaker.client.sendSystemMessage?.(
              `You need ${amount + fee} gold (including a 30 gold fee) in your bank box.`,
            );
            continue;
          }
          if (!issueCheck(api, speaker, box, amount, fee)) {
            speaker.client.sendSystemMessage?.('The transaction could not be completed.');
            continue;
          }
          speaker.client?.sendSystemMessage?.(
            `A bank check for ${amount} gold has been placed in your bank box.`,
          );
          continue;
        }
      }
    },
  });

  // Migrate bankers already present in a persisted world. Older saves kept
  // only `aiBehavior: banker`, displayed the literal name "Banker", and
  // lost the speech-listener metadata after restart. Name is presentation;
  // the separate role fields remain the authoritative service identity.
  for (const mob of allMobiles({ world: api.world })) {
    const roles = [mob.kind, mob.npcKind, mob.npcRole, mob.vendorKind, mob.behavior, mob.aiBehavior].map(
      (v) => String(v ?? '').toLowerCase(),
    );
    if (!roles.includes('banker') || !restoreService(api, mob, 'banker')) continue;
    mob.kind ??= 'banker';
    mob.npcKind ??= 'banker';
    mob.npcRole ??= 'banker';
    mob.title ||= 'the banker';
    if (/^(?:a |an |the )?banker$/i.test(String(mob.name ?? '').trim())) {
      mob.name = api.names?.pickForMob?.({ body: mob.body }) ?? 'Aldwin';
    }
  }

  api.commands.register({
    name: 'banker',
    help: '[banker — admin: spawn a banker NPC at your feet.',
    access: 'Admin',
    run(ctx) {
      // BUGFIX #44 (PHASE CB): the previous body of this command did
      // `createMobile(api, api.world, ...)` but never broadcast `mobileIncoming`,
      // so the banker was invisible to every player until a re-stream.
      // It also spawned naked. `spawnNPC` centralises both fixes.
      const mob = spawnNPC(api, ctx.sender, {
        name: 'a banker',
        title: 'the banker',
        body: 0x0190,
        hue: 0x83ea,
        kind: 'banker',
        outfit: 'noble',
        keywords: serviceKeywords('banker'),
        behavior: 'banker',
      });
      ctx.state.sendSystemMessage(
        `${mob.name}, ${mob.title} (0x${mob.serial.toString(16)}) spawned at your feet.`,
      );
    },
  });

  return () => {
    api.ai?.unregisterBehavior?.('banker');
    api.commands.unregister('banker');
  };
}
