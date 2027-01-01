// Player-only Night Post walkthrough. Use the actual journal for waypoints,
// quantities and letters. The script catalogue and its answer keys are never
// queried. Character and inventory reads below verify the effects of play.
import assert from 'node:assert/strict';

// Named answers derived from the clues. A shuffled button order should not
// change the outcome. A changed puzzle needs a fresh review by the tester.
const answers = new Map([
  ['community-service-museum', ['A worn grip']],
  ['community-service-zoo', ['Shaded drawer']],
  ['community-service-library', ['Twelve']],
  ['wielding-the-sonic-blade', ['Low', 'High', 'Middle']],
  ['the-beacon-of-harmony', ['Blue', 'Eight', 'White']],
  ['indoctrination-of-abattle-rouser', ['Wait', 'Six', 'Five']],
  ['getting-even', ['Five', 'Four', 'One']],
  ['empty-nest', ['Elm', 'Oak', 'Ash']],
  ['responsibility', ['Raise a flare', 'Smother the flame', 'Light the wick']],
  ['journey-to-the-athenaeum-isle', ['East', 'North', 'South']],
  ['catch-me-if-you-can', ['Carved stone', 'West', 'Spiral']],
]);
const species = new Map([['Blood elementals','blood-elemental'], ['Acid elementals','acid-elemental']]);
const coord = ({map,x,y,z}) => ({map,x,y,z});
const distance = (a,b) => a.map !== b.map ? Infinity : Math.max(Math.abs(a.x-b.x), Math.abs(a.y-b.y));
const near = (a,b,r) => distance(a,b)<=r && Math.abs(a.z-b.z)<=8;
const clean = label => label.toLowerCase().replace(/[- ]/g,'');
const lines = bot => bot.text().split('\n').map(s=>s.trim());
const context = bot => [bot.text(), ...bot.messages.slice(-3)].join(' | ');
function visible(bot, pattern) {
  for (const line of lines(bot)) {
    const m = pattern.exec(line);
    if (m) return m;
  }
  assert.fail('Missing ' + pattern + ' on ' + context(bot));
}
function waypoint(bot) {
  const [,name,facet,x,y,z] = visible(bot,/^(.+?)\s+\/\s+(Trammel|Ter Mur)\s+\/\s+(\d+),\s*(\d+)\s+\/\s+Z\s+(-?\d+)$/);
  return {name,map:facet==='Ter Mur'?5:1,x:+x,y:+y,z:+z};
}

async function accompany(bot, origin, destination, serial) {
  const npc = () => {
    const guest = bot.mobileBySerial(serial);
    assert(guest && guest.hp>0 && !guest.ghost, 'The passenger is missing or dead.');
    assert.equal(guest.escortMasterSerial, bot.mobile.serial, 'Wrong passenger');
    return guest;
  };
  const guest = npc();
  const proof = { name:guest.name, serial, from:coord(guest), waits:0, steps:0 };
  assert(near(guest,origin,2),'Passenger did not meet us at dispatch.');
  async function catchUp(last) {
    for (let n=0;n<40;n++) {
      const current = npc();
      if (near(current,bot.mobile,3) && (!last || near(current,destination,3))) return;
      await bot.wait(500);
      proof.waits++;
    }
    assert.fail('Escort fell behind: ' + JSON.stringify({player:coord(bot.mobile),guest:coord(npc()),destination}));
  }
  // Every move is a player movement request. Waiting after individual steps
  // gives the NPC time to take its own terrain-checked steps through the AI.
  const len = distance(origin,destination);
  assert.equal(len, 24, 'Review changed escort route');
  await bot.walk(destination,1,async ()=>{
    proof.steps++;
    await catchUp(false);
  });
  await catchUp(true);
  proof.to = coord(npc());
  assert(near(bot.mobile,destination,2),'Guide did not reach the register.');
  assert(distance(proof.from,proof.to)>=len-3,'Passenger never walked the route.');
  return proof;
}

function balance(bot) {
  const items = new Map();
  let gold = 0;
  for (const item of bot.inventory()) {
    if (item.itemId===0x0eed) gold += item.amount ?? 1;
    else if (item.definitionId) {
      const key = clean(item.definitionId);
      items.set(key,(items.get(key) ?? 0)+(item.amount ?? 1));
    }
  }
  return {items,gold,fame:bot.mobile.fame ?? 0};
}
function verifyPayment(quoted, before, after) {
  const paid = [];
  for (const part of quoted.split(' + ')) {
    const number = /^(\d+) (gold|fame)$/.exec(part);
    if (number) {
      const type = number[2], expected = +number[1];
      const delta = after[type]-before[type];
      assert.equal(delta,type==='fame'?Math.min(expected,10_000-before.fame):expected,part);
      paid.push({type,amount:delta,...(delta<expected && {capped:true})});
    } else {
      const key = clean(part);
      const delta = (after.items.get(key) ?? 0)-(before.items.get(key) ?? 0);
      assert.equal(delta,1,'Expected one ' + part + ' in the backpack');
      paid.push({type:'item',name:part,amount:delta});
    }
  }
  assert(paid.length, 'Empty reward');
  return paid;
}

export async function playStory(bot,id) {
  const log = () => bot.mobile.mlQuests?.find(q => q.id===id);
  assert(!log(), 'Expected a fresh assignment: ' + id);
  const journal = async () => {
    await bot.command('stories '+id);
    assert.equal(bot.panel?.gumpId,0x4e505354,'Night Post journal unavailable: ' + context(bot));
  };
  const press = async label => {
    assert(lines(bot).includes(label),'Missing action ' + label + ': ' + context(bot));
    await bot.press(label);
  };
  const route = [], actions = [];
  await journal();
  const role = visible(bot,/^THE NIGHT POST\s*\/\s*([A-Z]+)$/)[1];
  const quoted = visible(bot,/^Reward\s*\/\s*(.+)$/)[1];
  const departure = waypoint(bot);
  route.push(departure);
  await bot.travel(departure,1);
  await journal();
  await press('Accept assignment');
  assert(log()?.story && !log().completed, 'Assignment not accepted: '+context(bot));

  const proof = { id, role, route, actions };
  if (role==='HUNT') {
    const clearing = waypoint(bot);
    const kind = species.get(clearing.name);
    assert(kind, 'Unknown hunting target: '+clearing.name);
    const count = +visible(bot,/\b\d+ of (\d+)$/)[1];
    route.push(clearing);
    await bot.travel(clearing,2);
    const killed = () => log().progress['slay:'+kind] ?? 0;
    const serials = [];
    for (let n=0;killed()<count && n<count;n++) {
      const old = killed();
      const enemy = await bot.hunt({...clearing,kind});
      serials.push(enemy.serial);
      assert(killed()>old,'No credit for killing '+kind);
    }
    assert.equal(killed(),count);
    assert.equal(new Set(serials).size,count,'Each kill must be a different monster');
    proof.kills = {kind,count:killed(),serials};
    await journal();
  }
  const destination = waypoint(bot);
  route.push(destination);
  if (role==='ESCORT') {
    proof.escort = await accompany(bot,departure,destination,log().story.guestSerial);
  } else await bot.travel(destination,1);
  await journal();
  if (role==='HUNT') {
    await press('Submit field report');
  } else if (role==='ESCORT') {
    await press('Sign in together');
    assert(!bot.mobileBySerial(proof.escort.serial),'Passenger remained after arrival.');
  } else if (role==='COURIER') {
    const recipient = visible(bot,/^Addressed to (.+)\.$/)[1];
    proof.cargo = visible(bot,/^Sealed\s*\/\s*(.+)$/)[1];
    actions.push(recipient);
    await press(recipient);
    assert(!log().story.parcel,'Recipient did not take the consignment.');
  } else {
    const choices = answers.get(id);
    assert(choices,'Review new assignment '+id);
    for (const [i,answer] of choices.entries()) {
      assert(lines(bot).includes('Decision '+(i+1)+' of '+choices.length),context(bot));
      actions.push(answer);
      await press(answer);
    }
    if (role==='COLLECTION') {
      const office = waypoint(bot);
      route.push(office);
      await bot.travel(office,1);
      await journal();
      await press('Donate exhibit');
      assert(log().story.donation,'Unrecorded gift');
      proof.donation = log().story.donation;
    }
  }
  assert(log().completed && !log().turnedIn,'No receipt: '+context(bot));
  const before = balance(bot);
  await press('Claim reward');
  assert(log().turnedIn,'Payment failed: '+context(bot));
  proof.paid = verifyPayment(quoted,before,balance(bot));
  proof.claimed = true;
  return proof;
}
