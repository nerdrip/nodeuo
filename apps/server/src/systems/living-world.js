import { createMarkets } from './living-markets.js';
import { createLegends } from './living-legends.js';
import { createFestivals } from './living-festivals.js';
import { createGalleries } from './living-galleries.js';
import { onCriminalFlag } from '../notoriety.js';
import { wildDeath, wildReport } from './wild-frontier.js';

// The notoriety service is process-wide. Only witnesses on this shard
// observe each crime and a discarded simulation world can be collected.
const witnesses = new WeakMap();
onCriminalFlag((actor, now) => witnesses.get(actor._world)?.(actor, now));

// Keep one set of event listeners per shard, independent of script reloads.
export function createLivingWorld({ world, dayNight, houses, rng }) {
  const { injured, tick, witness, ...markets } = createMarkets({ world, dayNight });
  witnesses.set(world, witness);
  const galleries = createGalleries({ world, houses });
  const { craft, reforge, transfer, killed, ...legends } = createLegends({ world, galleries, publicEvent: markets.publicEvent });
  const { retire, ...festivals } = createFestivals({ world, dayNight, rng });
  const subscriptions = [
    world.events.on('combat:damage', injured),
    world.events.on('craft:completed', craft),
    world.events.on('craft:reforged', reforge),
    world.events.on('legend:transfer', transfer),
    world.events.on('mobile:killed', killed),
    world.events.on('mobile:killed', event => wildDeath(world, event)),
  ];
  return {
    ...markets,
    ...legends,
    gallery: galleries.gallery, curate: galleries.curate, visit: galleries.visit,
    ...festivals,
    frontierReport(now = Date.now()) {
      return { economy: markets.minocStatus(now), ...wildReport(world, now) };
    },
    tick(now = Date.now()) {
      tick(now);
      retire(now);
      galleries.refresh();
    },
    resetDistricts() {
      // WipeWorld separately removes every NPC and ground item. The
      // personal record and carried items stay with their characters.
      world._livingWorld = undefined;
      world._festivals = undefined;
      if (world._museum) {
        delete world._museum.venues;
        delete world._museum.stones;
      }
      world.mutationJournal?.markMetaDirty?.();
    },
    dispose() {
      if (witnesses.get(world) === witness) witnesses.delete(world);
      for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
    },
  };
}
