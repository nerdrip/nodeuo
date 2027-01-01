// Town dispatches, private consignments and the last mile of a journey.
// No new packet type or save field. The character's ML row owns every step.
import { mobileBySerial } from '../_entities.js';
import { extractedSource } from './_extracted.js';
import { dugan, posts, readStories, sourcePath } from './_restored-catalog.js';
import { storyPage } from './_restored-page.js';
import { ferries, scriptName, storyWorld } from './_restored-world.js';
import { dispatchFromPage } from '../commands/system/_venture-page.js';

const record = (who, id) => who.mlQuests?.find(q => q.id === id);
const where = p => (p.map === 5 ? 'Ter Mur' : 'Trammel') + ' / ' + p.x + ', ' + p.y + ' / Z ' + p.z;
const rewardText = rewards => rewards.map(r => r.type === 'item'
  ? (r.definitionId ?? r.itemType).replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('-', ' ')
  : r.amount + ' ' + r.type).join(' + ');
const owns = (q, who) => q?.story?.owner === who.serial && q.story.id === q.id &&
  q.story.acceptedAt === q.acceptedAt;
const seal = (story, who) => ({ ...story.cargo, owner: who.serial, id: story.id, recipient: story.recipient });
function sealed(story, who, q) {
  const parcel = q.story?.parcel;
  return parcel && Object.entries(seal(story, who)).every(([key,v]) => parcel[key] === v);
}
const progress = (q, s) => q?.progress?.['slay:' + s.hunt?.kind] ?? 0;
const status = q => !q ? 'New' : q.turnedIn ? 'Claimed' : q.completed ? 'Ready' : 'Active';

export default function register(api) {
  const ml = api.mlQuests ?? api.systems?.mlQuests;
  if (!ml?.registerQuest || !ml?.getQuest) return () => {};
  const catalog = readStories();
  const owned = new Map();
  for (const story of catalog.values()) {
    const prior = ml.getQuest(story.id);
    if (story.id === dugan) {
      // Keep the existing escort, its giver and its payout. Add a scoped
      // receipt so the old empty shell or a generic escort event cannot pay.
      if (prior?.sourcePath || prior?.giverKind !== 'neville-brightwhistle' ||
          !prior.objectives.some(o => o.type === 'escort' && o.toRegion === 'npc-encampment')) continue;
      const def = ml.replaceQuest({ ...prior, sourcePath, description: story.brief,
        objectives: [...prior.objectives, {type:'story', kind:'Escort', destination:story.route[1].id}] });
      owned.set(story.id, {prior,def});
      continue;
    }
    if (prior && !(prior.sourcePath === extractedSource && prior.unavailableReason)) continue;
    const def = prior ? ml.replaceQuest(story.definition) : ml.registerQuest(story.definition);
    owned.set(story.id, { prior, def });
  }
  const world = storyWorld(api);
  const sessions = new WeakMap();
  function has(id) {
    const def = ml.getQuest(id);
    return !!def && owned.get(id)?.def === def;
  }
  function locations(id) {
    const s = has(id) && catalog.get(id);
    if (!s) return [];
    const points = s.hunt ? [s.route[0], s.hunt, s.route[1]] : s.route;
    return points.map(({name,map,x,y,z}) => ({name,map,x,y,z}));
  }
  function canClaim(who, id) {
    const q = record(who, id);
    if (!has(id) || !q?.completed || q.turnedIn) return false;
    if (id === dugan && !q.progress?.escort) return false;
    const s = catalog.get(id);
    // The former escort script saves a bound NPC and an actual arrival.
    // Only that complete record qualifies for a replacement receipt.
    if (id === dugan && !q.story && q.progress.escort === true &&
        Number.isSafeInteger(q.escortSerial) && q.escortSerial > 0 &&
        q.acceptedAt > 0 && q.completedAt >= q.acceptedAt) {
      q.story = { id, owner: who.serial, acceptedAt: q.acceptedAt, step: 1, legacyEscort: true };
      q.progress.story = s.route.at(-1).id;
      save(who);
    }
    return owns(q, who) && q.progress?.story === s.route.at(-1).id && !q.story.parcel;
  }
  const controller = { open, has, locations, canClaim, dismiss: world.dismiss };
  api.systems.restoredStories = controller;
  const alive = (state, who) => api.systems.restoredStories === controller && state && !state._closed &&
    who?.isPlayer && state.mobile === who && who.client === state && who.hp > 0 && !who.dead && !who.ghost &&
    mobileBySerial(api, who.serial) === who;
  const playing = (state, who) => alive(state, who) && !state.ctx?.turnCombat?.active?.(who);
  const save = who => api.world.markEntityProperties?.(who,'mobile');
  const ready = story => story.route.every(p => world.find(p)) && (!story.hunt || world.installed(story.hunt)) &&
    (story.role !== 'Escort' || !!api.ai?.attach);

  function next(who, story, q) {
    if (!q || q.turnedIn || !owns(q, who)) return story.route[0];
    if (story.guest && !world.guest(who,q)) return story.route[0];
    if (story.hunt && progress(q,story) < 12) return story.hunt;
    return story.route[q.story.step] ?? story.route.at(-1);
  }

  function begin(who, story, q) {
    const say = s => who.client.sendSystemMessage(s);
    if (!q || q.turnedIn) {
      const offered = ml.offer(who, story.id, owned.get(story.id).def);
      if (!offered.ok) return say('This assignment cannot begin: ' + offered.reason);
      q = record(who, story.id);
    }
    if (!owns(q, who)) {
      // Reissue only on explicit acceptance at the dispatch post. Preserve
      // counters from pre-restoration saves without treating them as proof.
      if (q.completed || Object.keys(q.progress ?? {}).some(k => q.progress[k])) {
        q.previousAssignment = { progress: { ...q.progress }, completed: q.completed, completedAt: q.completedAt };
      }
      q.acceptedAt ??= Date.now();
      q.completed = false;
      delete q.completedAt;
      q.progress = story.id === dugan ? { escort: false } : { story: null };
      if (story.hunt) q.progress['slay:' + story.hunt.kind] = 0;
      q.story = { id: story.id, owner: who.serial, acceptedAt: q.acceptedAt, step: 1, round: 0 };
      if (story.cargo) q.story.parcel = seal(story, who);
    }
    if (story.guest) {
      if (world.enlist(who, q, story)) say(story.guest + ' will follow you. Stay within sight.');
      else say('Your guest could not step out. Meet them again at dispatch.');
    } else if (story.cargo) say('The sealed consignment is recorded in your journal.');
    save(who);
  }

  function finish(who, story, q) {
    const destination = story.route.at(-1);
    if (story.guest && !world.close(who, q, destination)) {
      return 'Wait for your guest or meet again at dispatch.';
    }
    if (story.cargo && !sealed(story, who, q)) return 'No matching seal. Abandon and restart this job.';
    if (story.id === dugan) ml.trackEscortArrive(who, 'npc-encampment', story.id);
    const done = ml.trackStoryArrival(who, story.id, destination.id);
    if (!done) return 'This assignment still has work outstanding.';
    if (story.guest) world.dismiss(who, q);
    delete q.story.parcel;
    if (story.role === 'Collection') q.story.donation = story.cargo.type;
    save(who);
    if (who.client._questArrow) api.quest?.hide?.(who.client);
    return story.recipient ? story.recipient + ' signed the receipt.' : 'The register bears your seal.';
  }

  function open(state, id, context = {}) {
    const who = state?.mobile;
    const say = message => state?.sendSystemMessage?.(message);
    if (!alive(state,who)) return say('Return alive to visit the Night Post.');
    if (id && !has(id)) return say('That dispatch is unavailable. Try [stories.');
    const ticket = {};
    sessions.set(state,ticket);
    const page = (heading, title, caption) => storyPage(api, state, heading, title, caption, () => {
      if (sessions.get(state) !== ticket || !alive(state,who)) return false;
      sessions.delete(state);
      return true;
    });
    const index = (opts = {}) => open(state, null, opts);
    if (!id) {
      const { post, role } = context;
      const routes = [...catalog.values()].filter(s => {
        if (!has(s.id) || (role && role !== s.role)) return false;
        const q = record(who,s.id);
        return !post || next(who,s,q) === post || (s.guest && s.route[0] === post);
      });
      routes.sort((a,b) => {
        const order = s => { const q = record(who,s.id); return !q ? 1 : q.turnedIn ? 2 : 0; };
        return order(a) - order(b);
      });
      const boats = ferries.get(post?.id) ?? [];
      const size = Math.min(6, Math.max(1, Math.floor((330 - 32*boats.length) / 44)));
      const n = Math.max(1, Math.ceil(routes.length / size));
      const i = Math.max(0, Math.min(n-1, context.page ?? 0));
      const p = page('REGISTER', post?.name ?? (role ? role + ' assignments' : 'Letters in the lamplight'),
        routes.length + ' stories   /   Page ' + (i+1) + ' of ' + n + '   /   Active first');
      routes.slice(i*size, i*size+size).forEach((story,j) => {
        const q = record(who,story.id);
        const y = 116 + 44*j;
        p.button(28,y,ml.getQuest(story.id).title,()=>open(state,story.id,{back:context}),428);
        p.text(467,y,status(q),53,100);
        p.text(62,y+20,story.role + '   /   ' + next(who,story,q).name,70);
      });
      if (!routes.length) p.paragraph(150,'No dispatches here right now. Browse all stories to find the next departure.');
      if (!post) {
        ['All','Courier','Escort','Collection','Trial','Hunt'].forEach((r,j) => {
          p.button(28+182*(j%3),393+31*Math.floor(j/3),r,()=>index({role: j ? r : undefined}),176);
        });
      } else {
        for (const [j,key] of boats.entries()) {
          const dest = posts.get(key);
          p.button(28,450-(boats.length-j)*32,'Packet boat to ' + dest.name,()=>{
            if (playing(state,who)) world.ferry(state,post,dest);
          });
        }
        p.nav(0,'All stories',()=>index());
      }
      if (i) p.nav(1,'Previous',()=>index({...context, page:i-1}));
      if (i+1<n) p.nav(2,'Next',()=>index({...context, page:i+1}));
      if (state._questArrow) p.nav(3,'Hide arrow',()=>{api.quest?.hide?.(state); index(context);});
      return p.send();
    }

    const story = catalog.get(id), def = ml.getQuest(id), q = record(who,id);
    const again = message => open(state,id,{back:context.back, message});
    const earned = canClaim(who,id), final = q?.turnedIn && def.unique;
    const running = q && !q.turnedIn && owns(q,who) && !earned;
    const point = next(who, story, q);
    const prop = point === story.hunt ? null : world.find(point);
    const p = page(story.role.toUpperCase(), def.title, 'Reward   /   ' + rewardText(def.rewards));
    p.paragraph(118, story.brief);
    p.nav(0,'Register',()=>index(context.back));
    p.nav(3,'Refresh',()=>again());
    const current = () => has(id) && ml.getQuest(id) === def && q === record(who,id) && playing(state,who);
    function act(site, item, fn) {
      return () => {
        if (!current() || !ready(story) || !world.at(who,site,item) || (site === point && next(who,story,q) !== point)) {
          return say('Return to the marked post and open your journal again.');
        }
        const message = fn();
        if (message) say(message);
        again(message);
      };
    }
    const action = (label, fn, n = 0) => p.button(28,333+n*32,label,act(point,prop,fn));
    if (context.message) p.text(28,431,context.message,53);
    if (earned || final) {
      p.text(28,207,final ? 'Recorded in the town ledger.' : 'Delivery confirmed. Your reward is waiting.',70);
      if (earned) p.button(28,319,'Claim reward',()=>{
        if (!current() || !canClaim(who,id)) return;
        dispatchFromPage(api,state,'mlquest turn ' + id);
        again();
      });
      if (q.story?.donation) p.text(28,247,'Donated   /   ' + story.cargo.label);
      return p.send();
    }
    p.text(28,201,point.name + ' / ' + where(point),53);
    if (!ready(story)) {
      p.paragraph(251,'This route is closed. A post or encounter is missing from this world.');
      return p.send();
    }
    if (api.quest?.show && point.map === who.map) p.nav(1,'Track',()=>{
      if (current() && next(who,story,q) === point) api.quest.show(state,point.x,point.y,prop?.serial);
      again();
    });
    if (!running) {
      const detail = story.cargo ? story.cargo.amount + ' x ' + story.cargo.label + '   /   ' + story.recipient
        : story.guest ?? (story.hunt ? '12 x ' + story.hunt.name : 'Three decisions at the receiving desk.');
      p.text(28,237,detail,70);
      p.text(28,265,'Then visit ' + (story.hunt ?? story.route[1]).name + '.');
      if (world.at(who,point,prop)) {
        action(q && !q.turnedIn ? 'Reissue assignment' : q ? 'Begin again' : 'Accept assignment',
          ()=>begin(who,story,q));
      } else {
        p.paragraph(302,'Go within two tiles of dispatch, then double-click the post or refresh this page.');
        if (ferries.get('britain').includes(point.id)) {
          p.text(28,373,'Packet boat from Britain dispatch (1491, 1626).',70);
          if (who.map === 1) p.nav(2,'Britain',()=>{
            const port = posts.get('britain');
            if (current()) api.quest?.show?.(state,port.x,port.y);
          });
        } else if (story.id === dugan) {
          p.paragraph(370,'Use the expedition compass in Britain (1493, 1628). On Fire Island walk two tiles north.',70);
        }
      }
      return p.send();
    }
    if (story.guest) {
      const guest = world.guest(who,q);
      const origin = story.route[0];
      p.text(28,242,story.guest + (guest ? '   /   ' + guest.x + ', ' + guest.y : '   /   Waiting at dispatch'),70);
      p.paragraph(273,'Walk together. Your guest waits if you run ahead. Return to dispatch to meet again.');
      if (guest && world.at(who,point,prop)) action('Sign in together',()=>finish(who,story,q));
      if (world.at(who,origin)) p.button(28,372,'Meet guest again',act(origin,world.find(origin),()=>begin(who,story,q)));
    } else if (story.hunt) {
      p.text(28,239,story.hunt.name + '   /   ' + progress(q,story) + ' of 12',70);
      p.paragraph(271,point === story.hunt ? 'Hunt near the marked clearing. Other wild creatures of this species also count.'
        : 'Bring your field report to the receiving hall.');
      if (point !== story.hunt && world.at(who,point,prop)) action('Submit field report',()=>finish(who,story,q));
    } else if (story.role === 'Courier') {
      p.text(28,240,'Sealed   /   ' + story.cargo.amount + ' x ' + story.cargo.label,70);
      p.text(28,268,'Addressed to ' + story.recipient + '.');
      if (world.at(who,point,prop)) {
        p.text(28,298,'Which signature matches the seal?');
        const choices = [story.recipient, 'Night watch clerk', 'Harbour porter'];
        const offset = (who.serial + id.length) % choices.length;
        for (let i=0; i<choices.length; i++) {
          const choice = choices[(i + offset) % choices.length];
          action(choice,()=>choice === story.recipient ? finish(who,story,q) : 'The seal does not match. Keep the parcel.',i);
        }
      }
    } else if (story.role === 'Collection' && q.story.step === 2) {
      p.text(28,241,'Verified exhibit   /   ' + story.cargo.label,70);
      p.paragraph(276,'Return to dispatch to deposit the exhibit with ' + story.recipient + '.');
      if (world.at(who,point,prop)) action('Donate exhibit',()=>finish(who,story,q));
    } else if (world.at(who,point,prop)) {
      const round = q.story.round;
      const [question,answers,right] = story.rounds[round];
      p.text(28,236,'Decision ' + (round+1) + ' of ' + story.rounds.length,70);
      p.paragraph(263,question);
      answers.forEach((answer,i) => action(answer,()=>{
        if (q.story.round !== round || right !== i) return 'Try again. Read the clue carefully.';
        if (story.role === 'Collection') {
          if (!sealed(story,who,q)) return 'Missing consignment. Abandon and restart this job.';
          q.story.step = 2;
        } else if (round+1 < story.rounds.length) q.story.round++;
        else return finish(who,story,q);
        save(who);
      },i));
    } else {
      p.paragraph(239,story.role === 'Collection' ? 'Take the ' + story.cargo.label + ' to the appraiser, then bring it back here.'
        : 'The remaining clues are waiting for you at the receiving hall.');
    }
    if (point !== story.hunt && !world.at(who,point,prop) && !context.message) {
      p.text(28,431,'Approach the marked post and double-click or refresh.',70);
    }
    p.send();
  }

  api.commands?.register?.({ name: 'stories', access: 'Player', help: '[stories [id] — open the Night Post and track your next assignment.',
    run: ({state}, args = []) => open(state, args[0]?.toLowerCase()) });
  api.itemScripts?.register?.({ name: scriptName, onUse(map, item, who) {
    const state = who?.client;
    if (api.world !== map || !alive(state,who)) return false;
    const post = posts.get(item.data?.post);
    if (!post || !world.at(who,post,item)) state.sendSystemMessage('Stand within two tiles of the post.');
    else open(state,null,{post});
    return true;
  } });
  return () => {
    world.dispose();
    if (api.systems.restoredStories === controller) {
      delete api.systems.restoredStories;
      api.commands?.unregister?.('stories');
      api.itemScripts?.unregister?.(scriptName);
    }
    for (const [id, {prior,def}] of owned) {
      if (ml.getQuest(id) !== def) continue;
      if (prior) ml.replaceQuest(prior);
      else ml.unregisterQuest(id);
    }
  };
}
