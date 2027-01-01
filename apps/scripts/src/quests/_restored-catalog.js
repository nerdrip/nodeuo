// The Night Post is NodeUO's continuation for records that have no generic
// event producer. Names and routes below are original scenario content.
import { readContentJSON } from '../_content-layers.js';
import { buildExtractedQuest } from './_extracted.js';
import { expeditionKind } from './_expedition.js';

export const seedId = 'restored-stories';
export const sourcePath = 'quests/restored-stories.js';
export const dugan = 'escort-to-dugan';
export const posts = new Map();
const stories = [];
const start = town => posts.get(town);
const end = town => posts.get(town + '-hall');
function town(key, name, a, b, guest, reason, map = 1) {
  const place = (id, label, [x, y, z], hall) => {
    posts.set(id, { id, name: label, map, x, y, z, hall });
  };
  place(key, name + ' dispatch', a, false);
  place(key + '-hall', key === 'dugan' ? "Elder Dugan's camp" : name + ' receiving hall', b, true);
  stories.push({ id: 'escort-to-' + key, role: 'Escort', guest, brief: reason, route: [start(key), end(key)] });
}

town('britain', 'Britain', [1491,1626,12], [1467,1626,20], 'Meret the bell ringer',
  'Meret has the names of the lost crews. Walk beside her to the memorial roll before the bells ring.');
town('yew', 'Yew', [543,977,0], [567,977,0], 'Orrin the novice',
  'A late witness may spare an innocent man. Help Orrin reach the clerks before the seal is set.');
town('trinsic', 'Trinsic', [1820,2723,3], [1844,2723,0], 'Dame Sarra',
  'Sarra is turning in her sword after forty winters. Give her an honour guard for the last stretch.');
town('moonglow', 'Moonglow', [4456,1091,0], [4456,1115,0], 'Pell the stargazer',
  'Pell walks with his eye to the eclipse glass. Steer him clear of the street carts.');
town('vesper', 'Vesper', [2870,670,0], [2894,670,0], 'Tess the sailmaker',
  'Tess carries the first sail sewn since the fire. Walk her to the guild for the stamp of seaworthiness.');
town('minoc', 'Minoc', [2492,415,15], [2516,415,15], 'Hobb the surveyor',
  'Hobb found a crack above the deep shaft. See him safely to the clerk who can halt the next shift.');
town('magincia', 'New Magincia', [3758,2235,20], [3734,2235,20], 'Maris the gardener',
  'Salt took the old orchard. Maris carries its last living graft to the new gardens.');
town('skara', 'Skara Brae', [594,2153,0], [570,2153,0], 'Alma of the ferry',
  'Alma is ashore for the first time in years. Show her the way to the records of her family.');
town('cove', 'Cove', [2233,1195,0], [2257,1195,0], 'Evan the medic',
  'Evan is carrying a glass lung for a diver. Walk with him until the night shift takes over.');
town('jhelom', 'Jhelom', [1412,3817,0], [1388,3817,0], 'Bren the second',
  'Two rivals have called off a duel. Help Bren deliver their articles of peace in person.');
town('nujelm', "Nujel'm", [3763,1295,0], [3787,1295,0], 'Selka the perfumer',
  'Selka can identify a sleeping draught by scent. Take her to the council before they drink.');
town('serpents-hold', "Serpent's Hold", [2896,3472,15], [2896,3496,10], 'Rosk the signalman',
  'The watch has mistaken a fishing flotilla for raiders. Hurry Rosk to the signalling desk.');
town('dugan', 'Underworld', [1098,1158,-33], [1098,1134,-47], 'Neville Brightwhistle',
  'Neville slipped past the goblin patrol. Bring him up the last rise to the elder at the camp.', 5);

// Each consignment has its own addressee. The number and type of pieces
// come from the import, including Sledge's five crates.
function dispatch(id, from, to, recipient, brief) {
  stories.push({ id, role: 'Courier', route: [start(from), end(to)], recipient, brief });
}
dispatch('aemaeth-one', 'yew', 'yew', 'Sister Rill',
  'The old spring has begun to reflect a face. Keep the surface still until the abbey can examine it.');
dispatch('aemaeth-two', 'yew', 'britain', 'Aemaeth',
  'The face is a child looking up through the glass. Take the second basin to the maker of mirrors.');
dispatch('lost-and-found', 'britain', 'britain', 'The well keeper',
  'A child fished a battered pail out of the canal. Its scratches record the level of the water before the flood.');
dispatch('mistaken-identity', 'moonglow', 'moonglow', 'Aernya',
  'Two apprentices share a name and a tuition bill. Get the clerk to open a second file.');
dispatch('fooling-aernya', 'moonglow', 'britain', 'Dean Edrik',
  'The signature turns blue under moonlight. Only the dean can tell whether the ink is enchanted.');
dispatch('not-quite-that-easy', 'britain', 'moonglow', 'Registrar Fenn',
  'A duplicate signature is lawful for twins. File the proof with the college registrar.');
dispatch('tuition-reimbursement', 'moonglow', 'moonglow', 'Bursar Nel',
  'Both names finally have a number. Hand the corrected account to the bursar for payment.');
dispatch('vile-poison', 'yew', 'skara', 'Mira the herbalist',
  'The saplings are bleeding violet. Have the island herbalist test a cutting away from the nursery.');
dispatch('eureka', 'skara', 'yew', 'Jamal',
  'The blight lives in iron tools. Return the treatment notes before another row of trees is pruned.');
dispatch('time-is-of-the-essence', 'britain', 'trinsic', 'Sir Geoffrey',
  'The crown has ordered the southern road reopened for refugees. Riders are waiting at the gate.');
dispatch('friends-of-the-library', 'britain', 'britain', 'Librarian Alys',
  'A child wants to borrow the star charts. Lodge the application with the keeper of the reading room.');
dispatch('bureaucratic-delay', 'britain', 'minoc', 'Master Wick',
  'The archive has run out of sealing wax. Take its order to the chandlers in the high country.');
dispatch('special-delivery', 'minoc', 'britain', 'Notary Osric',
  'Warm the wax in your hands at the desk. A brittle seal would void a whole month of applications.');
dispatch('access-to-the-stacks', 'britain', 'britain', 'Librarian Alys',
  'The notary has pressed the owl seal. Carry the signed application to the head librarian.');
dispatch('close-enough', 'minoc', 'vesper', 'Cartographer Tove',
  'A miner drew a river underground. Let a coastal chart maker match its bends to the old delta.');
dispatch('ghost-of-covetous', 'vesper', 'minoc', 'Warden Joss',
  'A voice inside this bottle knows a way out of the mine. Deliver it with the stopper intact.');
dispatch('save-his-dad', 'cove', 'britain', 'Surgeon Vale',
  'The sailmaker has fallen from the mast. A single thread of spider silk may save his hand.');
dispatch('fathers-gratitude', 'britain', 'cove', 'Andros',
  'The stitches held. The surgeon sends a dressing that will loosen in salt water.');
dispatch('honest-beggar', 'britain', 'britain', 'Regina',
  'Someone found a gold ring beneath a begging bowl. Take it back to the woman whose name is inside.');
dispatch('reginas-thanks', 'britain', 'britain', 'The honest beggar',
  'The ring belonged to a sailor lost at sea. Carry a letter of thanks to the finder.');
dispatch('jack-the-villain', 'vesper', 'trinsic', 'Marshal Edra',
  'A smuggler hid the stolen stones in a sack of barley. Deliver them to the court before his hearing.');
dispatch('saved-honor', 'trinsic', 'jhelom', 'Captain DeBoor',
  'The family shield is free of its false crest. Return it before the tournament rolls are read.');
dispatch('heave-ho', 'minoc', 'vesper', 'Sledge',
  'The five chests carry pieces of the same winch. Send the whole lot to the harbour engineer together.');
dispatch('token-of-friendship', 'magincia', 'magincia', 'Arielle',
  'The orchard has borne its first fruit. A small parcel is reserved for the woman who saved the rootstock.');
dispatch('the-golden-horn', 'jhelom', 'trinsic', 'Hornblower Kell',
  'The last strip of a battle map has notes along the edge. A horn player might recognise the signal.');
dispatch('unfading-memories-two', 'skara', 'yew', 'Brother Hale',
  'Rain erased the name on a wedding portrait. Take it to the abbey where the marriage was witnessed.');
dispatch('unfading-memories-three', 'yew', 'skara', 'Elara',
  'The abbey found a letter sewn into the frame. Return it to the bride at the ferry.');

function donation(place, town, curator, brief, question, answers, right) {
  stories.push({ id: 'community-service-' + place, role: 'Collection', recipient: curator,
    route: [start(town), end(town), start(town)], brief, rounds: [[question, answers, right]] });
}
donation('museum', 'vesper', 'Keeper Hester',
  'A shepherd has left his crook to the museum. Verify its provenance and register the gift.',
  'Which detail proves years of daily use rather than a fresh copy?', ['A silver ribbon', 'A worn grip', 'A fresh label'], 1);
donation('zoo', 'moonglow', 'Keeper Tam',
  'Retire the sash of a keeper who led the animals to safety in the fire. Preserve it for future apprentices.',
  'Which case protects dyed cloth from fading?', ['Shaded drawer', 'South window', 'Open railing'], 0);
donation('library', 'britain', 'Archivist Eda',
  'Catalogue a rare printing of Virtue. The press used three leaves folded once, each side printed.',
  'Each unfolded sheet carries four pages. How many pages should be present?', ['Six', 'Nine', 'Twelve'], 2);

// Each choice is checked by the server, without putting the answer in a
// packet. A wrong answer repeats just that round.
function trial(id, town, brief, rounds) {
  stories.push({ id, role: 'Trial', brief, route: [start(town), end(town)], rounds });
}
trial('wielding-the-sonic-blade', 'jhelom',
  'The fencing master asks for three silent cuts. Read the marks in the sand, then call each move.',
  [['A high guard leaves the feet open. Where is the cut?', ['Low', 'High', 'At the guard'], 0],
   ['Each cut mirrors the last across the belt. After low comes...?', ['Low', 'Thrust', 'High'], 2],
   ['The final cut splits the space between the first two.', ['High', 'Middle', 'Low'], 1]]);
trial('the-beacon-of-harmony', 'moonglow',
  'Three lamps answer one another on the observatory roof. Work out the signals for the watch.',
  [['Amber follows blue. White follows amber. Which is first?', ['White', 'Blue', 'Amber'], 1],
   ['The lamps blink once, twice, four times. Double again.', ['Eight', 'Six', 'Ten'], 0],
   ['Reverse the first cycle. Which colour now opens it?', ['Blue', 'Amber', 'White'], 2]]);
trial('indoctrination-of-abattle-rouser', 'trinsic',
  'A drummer lost the rally code. Reconstruct the watch calls before the recruits march.',
  [['Two taps mean go. One means wait. What follows a single tap?', ['Run', 'Go', 'Wait'], 2],
   ['Three marching calls take how many taps?', ['Three', 'Six', 'Nine'], 1],
   ['Go, wait, go. Count the taps.', ['Five', 'Four', 'Six'], 0]]);
trial('getting-even', 'minoc',
  'A dice sharp cheated the miners. Demonstrate all three tricks at the assay desk to recover their winnings.',
  [["Chuckles' Luck. Two dice show nine in total. One is four. The other?", ['Three', 'Five', 'Six'], 1],
   ['High, middle, low. Order 2, 6 and 4. Which is in the middle?', ['Six', 'Two', 'Four'], 2],
   ['Dice Rider. Opposite faces add to seven. Which face is below six?', ['One', 'Three', 'Two'], 0]]);
trial('empty-nest', 'yew',
  'Three eggs were blown out of a tree. Match each to its nest using the markings in the field book.',
  [['A pale egg goes in the only empty nest. Oak and ash are full.', ['Oak', 'Elm', 'Ash'], 1],
   ['A speckled shell belongs to the tree with acorns.', ['Oak', 'Elm', 'Ash'], 0],
   ['The blue shell must use the one remaining tree.', ['Elm', 'Oak', 'Ash'], 2]]);
trial('responsibility', 'cove',
  'A storm has broken the harbour light. Put the rescue steps in order. The lantern still holds hot oil.',
  [['Before touching the lantern, warn the inbound ships.', ['Raise a flare', 'Refill it', 'Open the lid'], 0],
   ['The oil is still burning. What comes before repairs?', ['Add more oil', 'Smother the flame', 'Move the lamp'], 1],
   ['The new lens is in place and the oil is cool. Restore the light.', ['Close the pier', 'Drain it', 'Light the wick'], 2]]);
trial('journey-to-the-athenaeum-isle', 'moonglow',
  'A pilot left a route to the Athenaeum in the margins of a book. Trace his course on the chart table.',
  [['Face sunrise. Which way does the bow point?', ['West', 'South', 'East'], 2],
   ['From east, turn a quarter circle left.', ['North', 'South', 'West'], 0],
   ['The island lies behind the northbound ship. Turn to face it.', ['East', 'South', 'North'], 1]]);
trial('catch-me-if-you-can', 'skara',
  'A dream serpent sheds a scale at the end of its trail. Follow the little riddles carved into the ferry rail.',
  [['Take the one trail that water cannot wash away.', ['Sand', 'Carved stone', 'Dust'], 1],
   ['Follow my shadow at sunrise. Which way?', ['East', 'North', 'West'], 2],
   ['Find the coiled shape among the carvings.', ['Spiral', 'Cross', 'Arrow'], 0]]);

export const hunts = [
  { id: 'atangled-web', town: 'britain', kind: 'blood-elemental', name: 'Blood elementals', map: 1, x: 1280, y: 1280, z: 0 },
  { id: 'untangling-the-web', town: 'cove', kind: 'acid-elemental', name: 'Acid elementals', map: 1, x: 1970, y: 974, z: 0 },
];
for (const hunt of hunts) stories.push({ id: hunt.id, role: 'Hunt', hunt,
  route: [start(hunt.town), end(hunt.town)], brief: hunt.kind === 'acid-elemental'
    ? 'Acid is eating through the lake nets. Kill twelve acid elementals and report the clear water.'
    : 'Red threads have begun to pulse inside the wool. Cull twelve blood elementals and report back.' });

export function readStories() {
  const rows = readContentJSON(new URL('../data/world/quests-extracted.json', import.meta.url));
  const imports = new Map(rows.map(row => {
    const def = buildExtractedQuest(row);
    return [def.id, { def, goals: row.objectives }];
  }));
  const result = new Map();
  for (const story of stories) {
    if (story.id === dugan) { result.set(dugan, story); continue; }
    const entry = imports.get(story.id);
    if (!entry?.def.unavailableReason) continue;
    const { def, goals } = entry;
    if (!Array.isArray(goals) || def.unavailableReason === 'invalid reward') continue;
    const goal = goals[0];
    if (story.role === 'Escort' && goals.length) continue;
    if (story.role === 'Trial' && (story.id === 'getting-even'
      ? goals.length !== 3 || !goals.every(o => o?.kind === 'InternalObjective') : goals.length > 0)) continue;
    if (story.hunt && (goals.length !== 1 || goal?.qty !== 12 || goal?.kind !==
      (story.hunt.kind === 'acid-elemental' ? 'AcidCreaturesObjective' : 'BloodCreaturesObjective'))) continue;
    const parcel = story.role === 'Courier' || story.role === 'Collection';
    const expected = story.role === 'Courier' ? 'DeliverObjective' : 'CollectionsObtainObjective';
    if (parcel && (goals.length !== 1 || goal?.kind !== expected || typeof goal.type !== 'string' ||
      !goal.type.trim() || !Number.isSafeInteger(goal.qty) || goal.qty < 1)) continue;
    const cargo = parcel && { type: goal.type, amount: goal.qty,
      label: goal.type.replace(/([a-z])([A-Z])/g, '$1 $2') };
    const rewards = def.rewards.map(r => r.definitionId === 'Gold' ? { type: 'gold', amount: r.amount } : r);
    if (!rewards.length) {
      const local = story.route[0].id + '-hall' === story.route[1].id;
      const amount = story.role === 'Collection' ? 400 : local ? 180 : 320;
      rewards.push({ type: 'gold', amount }, { type: 'fame', amount: amount === 400 ? 75 : 25 });
    }
    const objectives = [{ type: 'story', kind: story.role, destination: story.route.at(-1).id }];
    if (story.hunt) objectives.push({ type: 'slay', kind: story.hunt.kind,
      variants: [expeditionKind(story.hunt.kind)], count: 12 });
    const definition = {
      id: def.id, title: def.title, servuoClass: def.className, sourcePath,
      giverKind: 'night-post', description: story.brief, objectives, rewards,
      // These trophies are also consumed by other stories. A lost copy must be replaceable.
      unique: !['getting-even', 'empty-nest', 'catch-me-if-you-can'].includes(def.id),
    };
    result.set(def.id, { ...story, cargo, definition });
  }
  return result;
}
