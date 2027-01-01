// Player journey actions only. The server owns targeting, stamina, skill
// gains, attack cadence, AI responses, death processing and quest credit.
import assert from 'node:assert/strict';
import { buildAttackReq, buildEquipReq, buildLiftReq, buildWarMode } from '../../apps/client/src/net/outgoing.js';
import { canSee, canTarget } from '../../apps/server/src/world/ai-perception.js';

const distance = (a,b) => a.map===b.map ? Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y)) : Infinity;
const last = bot => bot.messages.slice(-4).join(' / ');
const coin = bot => bot.inventory().reduce((n,i)=>n+(i.itemId===0x0eed ? i.amount : 0),0);
const order = bot => bot.inventory().find(i=>i.definitionId==='expedition-broadsword');

export async function prepareCombat(bot) {
  const who = bot.mobile;
  if (who._weaponSerial && who._weapon?.minDamage>=14 && who._weapon?.range===1) return;
  if (!order(bot)) {
    await bot.travel({map:1,x:1495,y:1628,z:10},1);
    const before = coin(bot);
    assert(before>=95,'Earn at least 95 backpack gold before the hunt, found '+before);
    await bot.command('huntgear');
    await bot.press('Buy expedition broadsword');
    assert.equal(before-coin(bot),95,'Wrong price at the expedition counter: '+last(bot));
  }
  const sword = order(bot);
  assert(sword,'Missing sword after purchase: '+last(bot));
  await bot.wait(700);
  await bot.send(buildLiftReq(sword.serial,1));
  await bot.wait(200);
  await bot.send(buildEquipReq(sword.serial,1,who.serial));
  await bot.wait(600);
  assert.equal(who._weaponSerial,sword.serial,'Could not equip sword: '+last(bot));
  return {weapon:sword.definitionId,cost:95};
}

const potions=bot=>bot.inventory().filter(it=>it.definitionId==='potion-greater-heal');
const count=bot=>potions(bot).reduce((sum,it)=>sum+(it.amount??1),0);

export async function restock(bot) {
  const available=count(bot);
  if (available>=2 || coin(bot)<80) return 0;
  await bot.travel({map:1,x:1495,y:1628,z:10},1);
  const orders=Math.min(6-available,Math.floor(coin(bot)/80));
  const balance=coin(bot);
  for (let i=0;i<orders;i++) {
    await bot.command('huntgear');
    await bot.press('Buy greater heal potion');
  }
  assert.equal(coin(bot),balance-80*orders);
  assert.equal(count(bot),available+orders);
  return orders;
}

export async function heal(bot) {
  const who=bot.mobile;
  if (who.hp>who.hpMax-20 || (who._healPotionReadyAt??0)>Date.now()) return;
  const potion=potions(bot)[0];
  if (!potion) return;
  const previous=count(bot);
  await bot.use(potion.serial);
  assert.equal(count(bot),previous-1,'Potion did not work: '+last(bot));
}

function sighting(bot,site) {
  const here = bot.position();
  let closest, best = Infinity;
  for (const serial of bot.world.sectors.mobileSerialsNear(here.map,here.x,here.y,18)) {
    const mob = bot.mobileBySerial(serial);
    if (!mob || mob.kind!=='expedition-'+site.kind || mob.controlMaster || mob.isPlayer ||
      mob.summoned || mob.hp<=0 || mob.ghost || mob.hidden || mob.invulnerable) continue;
    const d = distance(here,mob);
    if (d<=18 && d<best) {closest=mob;best=d;}
  }
  return closest;
}

async function recover(bot) {
  const p = bot.mobile;
  // Rest between encounters, never fill resources through a server API.
  for (let i=0;i<60;i++) {
    if (p.hp>=p.hpMax*0.85 && p.stam>=Math.min(16,p.stamMax)) return;
    await bot.wait(2000);
  }
  throw Error('Could not recover for hunt at '+JSON.stringify(bot.position())+' '+last(bot));
}

export async function hunt(bot,site) {
  await prepareCombat(bot);
  await bot.travel(site,3);
  await recover(bot);
  let quarry = sighting(bot,site);
  for (let n=0;!quarry && n<100;n++) {
    await bot.wait(2000);
    quarry = sighting(bot,site);
  }
  assert(quarry,'No live echo: '+JSON.stringify(site)+' '+last(bot));
  return fight(bot,quarry);
}

async function fight(bot,quarry) {
  const who = bot.mobile;
  const {serial,kind} = quarry;
  const before = {hp:who.hp,stam:who.stam,swords:who.skills?.[41],enemyHP:quarry.hp};
  const outOfReach = () => distance(who,quarry)>1 || Math.abs(who.z-quarry.z)>8 || !canSee(who,quarry);
  const approach = async () => {
    const {map,x,y,z}=quarry;
    await bot.walk({map,x,y,z},1);
  };
  try {
    if (outOfReach()) await approach();
    assert(canTarget(who,quarry) && canSee(who,quarry),'Lost sight of '+kind+' at '+JSON.stringify(bot.position()));
    await bot.send(buildWarMode(true));
    await bot.send(buildAttackReq(serial));
    // Do not resend attacks between swings. Chasing a wounded enemy costs
    // normal movement time and the next swing still observes its cooldown.
    for (let n=0;n<360;n++) {
      await bot.wait(500);
      quarry = bot.mobileBySerial(serial);
      if (!quarry || quarry.hp<=0 || quarry.ghost) {
        return {kind,serial,before,after:{hp:who.hp,stam:who.stam,swords:who.skills?.[41]}};
      }
      await heal(bot);
      if (outOfReach()) await approach();
    }
    throw Error('Combat timed out against '+kind+' ('+quarry.hp+' HP) at '+JSON.stringify(bot.position())+' '+last(bot));
  } finally {
    await bot.send(buildWarMode(false));
  }
}
