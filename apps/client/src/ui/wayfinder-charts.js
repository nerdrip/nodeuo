import { profile } from '../managers/profile-manager.js';
import { world } from '../world/world.js';
import { duration } from '../managers/field-notes.js';
import { Echo, modes, nameOf, range, rendezvous, route, shortest, survey, valid } from '../managers/wayfinder-navigation.js';
import { FACETS } from './gumps/hud-frame.js';
import {
  add, block, button, confirm, form, input, library, metric, named, note, number,
  place, row, select, send, title, write,
} from './wayfinder-controls.js';

const facet = id => FACETS[id] ?? 'Facet ' + id;
function svg(parent, tag, attributes, text = '') {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k,v] of Object.entries(attributes)) shape.setAttribute(k, v);
  shape.textContent = text;
  parent.append(shape);
  return shape;
}

function chart(parent, points, caption) {
  const canvas = svg(parent, 'svg', { viewBox: '0 0 310 205', role: 'img', 'aria-label': caption });
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const width = Math.max(...xs) - x, height = Math.max(...ys) - y;
  const scale = Math.min(256 / Math.max(1,width), 146 / Math.max(1,height));
  svg(canvas,'text',{x:12,y:19},'N ↑');
  return {
    canvas, scale,
    coords: p => ({ cx: 155 + (p.x - x - width / 2) * scale, cy: 101 + (p.y - y - height / 2) * scale }),
  };
}
function dot(c, p, color, radius, label) {
  const shape = svg(c.canvas,'circle',{ ...c.coords(p), fill: color, r: radius });
  if (label) svg(shape,'title',{},label);
  return shape;
}
function drawRoute(parent, path) {
  const c = chart(parent, path, 'Route sketch. North is up. Gold marks the start.');
  const points = path.map(p => Object.values(c.coords(p)).join(',')).join(' ');
  svg(c.canvas,'polyline',{points,stroke:'var(--wf-mint)','stroke-width':2,fill:'none'});
  path.forEach((p,i) => {
    if (i && p === path[0]) return;
    const { cx,cy } = c.coords(p);
    dot(c, p, 'var(--wf-mint)', 3, p.name);
    if (path.length <= 11) svg(c.canvas,'text',{x:cx+6,y:cy-6},String(i+1));
  });
  dot(c, path[0], 'var(--wf-gold)', 6, 'Start');
}

export function routes(v, root) {
  const r = v.book.route, points = r.points;
  const here = v.tile();
  const map = points[0]?.map ?? here.map;
  const summary = route(points, r.loop, r.pace, r.stop, r.budget);
  const set = (next, message = '') => {
    if (next.length > 64 || next.some(p => !valid(p) || p.map !== next[0].map))
      return v.say('Choose up to 64 valid points on one facet.');
    v.undo = points;
    r.points = next;
    v.change(message);
  };
  const top = add(root, 'div', '', 'wf-grid');
  const sketch = block(top);
  const info = block(top);
  title(info, r.name || 'Chart a course');
  if (points.length) {
    drawRoute(sketch, summary.legs.map(l => l.point));
    note(sketch, facet(map) + ' · ' + points.length + ' sites · north up');
    const metrics = row(info);
    metric(metrics, 'Tiles', summary.length);
    metric(metrics, 'Time', duration(summary.spent * 1000));
    metric(metrics, 'Longest leg', summary.longest);
    const stop = summary.legs[summary.within].point;
    note(info, summary.within === summary.legs.length - 1 ? 'Inside your time budget.' :
      'Last affordable stop incl. breaks · ' + stop.name + ' (' + place(stop) + ')');
    const meet = rendezvous(points);
    note(info, 'Rendezvous · ' + place(meet) + ' · at most ' + meet.distance + ' tiles from any site.');
    const tools = row(info);
    button(tools,'Optimize', () => {
      const best = shortest(points,r.loop);
      if (!best) return;
      const saved = summary.length - route(best,r.loop,r.pace,r.stop,r.budget).length;
      if (!saved) return v.say('Already shortest with these endpoints.');
      set(best, saved + ' tiles saved.');
    },true).disabled = points.length > 11 || points.length < 3;
    button(tools,r.loop ? 'One way' : 'Round trip', () => { r.loop = !r.loop; v.change(); });
    const pass = (name, steps) => {
      if (v.field.notes?.guide?.target) return v.say('Stop your active Field notes route first.');
      v.field.showNotes(null, { name, points: steps });
    };
    button(tools, 'Guide group', () => pass('Rendezvous',[meet]));
    button(tools, 'Guide route', () => pass(r.name || 'Wayfinder',summary.legs.map(l => l.point)));
  } else {
    add(sketch, 'div', 'N', 'wf-star');
    note(sketch, 'Add a first site or survey a grid.');
    note(info, 'Build an itinerary, then find a shorter order. A one-way plan keeps its endpoints. A round trip returns to the first stop.');
    note(info, 'Use 3–11 sites to optimize, or draft up to 64 stops. Hand the result to Field notes for directions.');
  }
  const ops = row(root);
  button(ops, 'Add my tile', () => set([...points, { ...v.tile(), name: 'Site ' + (points.length + 1) }], 'Confirmed tile added.'), true);
  button(ops, 'Undo edit', () => {
    const earlier = v.undo;
    v.undo = null; r.points = earlier; v.change();
  }).disabled = !v.undo;
  if (points.length) confirm(ops,'Clear sites',() => set([]));
  const pins = profile.get('worldmap.markers');
  const list = (Array.isArray(pins) ? pins : []).filter(p => p?.facet === map && valid({ x:p.x, y:p.y, map })).slice(0,512);
  if (list.length) {
    const choices = select(ops,'Atlas pin',list.map((p,i)=>[i,p.label || place(p)]));
    button(ops,'Add pin',() => {
      const p = list[+choices.value];
      set([...points,{ x:p.x, y:p.y, map, name:nameOf(p.label) || 'Pin' }]);
    });
  }
  const path = profile.get('worldmap.routes.' + map);
  if (Array.isArray(path) && path.length) button(ops,'Append atlas path',() =>
    set([...points,...path.map((p,i)=>({ x:p?.x, y:p?.y, name:'Atlas ' + (i+1), map }))]));
  const custom = form(root, () => {
    const item = { x:+x.value, y:+y.value, map, name:name.value.trim() || 'Site ' + (points.length + 1) };
    set([...points,item]);
  });
  const name = input(custom,'Stop on ' + facet(map));
  const x = number(custom,'X',here.x), y = number(custom,'Y',here.y);
  send(custom,'Add stop',false);
  const draft = form(root, () => {
    const generated = survey(v.tile(), pattern.value, +size.value, +gap.value);
    if (!generated) return v.say('Grid exceeds coordinate limits.');
    set([...points, ...generated], 'Survey sites appended around your tile.');
  });
  const pattern = select(draft,'Survey',named(['Sweep','Spiral']));
  const size = select(draft,'Grid',[3,5,7].map(n => [n,n+' × '+n]));
  const gap = number(draft,'Spacing',6,1,1000);
  send(draft,'Add grid',false);
  const timing = form(root, () => {
    r.pace = +pace.value; r.stop = +pause.value; r.budget = +budget.value;
    v.change();
  });
  const pace = number(timing,'Tiles / s',r.pace,1,20);
  const pause = number(timing,'Break · s',r.stop,0,3600);
  const budget = number(timing,'Budget · min',r.budget,1,1440);
  send(timing,'Recalculate',false);
  note(root,'Estimates assume eight-way movement without obstacles or map wraps. Meetings and generated sites may require adjustment. No auto-walk.');
  library(v,root,'route','charts','Chart');
  if (!summary) return;
  title(root,'Passage plan');
  summary.legs.forEach(({ point:p,tiles,direction,arrival,saved },i) => {
    const slot = row(root,'wf-line');
    const label = (i+1) + '. ' + p.name;
    const desc = add(slot, 'div','','wf-grow');
    add(desc,'strong',label + ' · ' + place(p));
    add(desc,'small', direction + ' · ' + tiles + ' tiles · ' + duration(arrival * 1000) +
      (saved ? ' · skip saves ' + saved : '') + (i > summary.within ? ' · over budget' : ''));
    button(slot,'Map',() => {
      if (p.map >= FACETS.length) return v.say('Atlas unavailable for this facet.');
      v.close();
      v.field.scene._voyage?.locate({ x:p.x, y:p.y, map:p.map });
    });
    if (i >= points.length) return;
    if (i) button(slot,'Earlier',() => {
      const next = points.slice();
      [next[i-1],next[i]] = [next[i],next[i-1]];
      set(next);
    }).setAttribute('aria-label','Earlier · '+label);
    button(slot,'Skip',() => set(points.filter((_,idx)=>idx!==i))).setAttribute('aria-label','Skip · '+label);
  });
}

function drawEcho(parent, hunt) {
  const p = hunt.origin;
  const r = hunt.mode.radius;
  const c = chart(parent,[{x:p.x-r,y:p.y-r},{x:p.x+r,y:p.y+r}],
    'Sounding chart. Mint squares are possible sites, gold circle your tile, white cross the start.');
  for (const possible of hunt.cells) {
    const { cx,cy } = c.coords(possible);
    const size = c.scale * .72;
    svg(c.canvas, 'rect', { x:cx - size/2, y:cy - size/2, width:size, height:size, fill:'var(--wf-mint)' });
  }
  svg(c.canvas, 'text', { x:150, y:105 }, '+');
  for (const sample of hunt.samples) {
    const { cx,cy } = c.coords(sample);
    const reach = sample.tiles * c.scale;
    svg(c.canvas,'rect',{x:cx-reach,y:cy-reach,width:2*reach,height:2*reach,
      fill:'none',stroke:'#d7d4ff','stroke-dasharray':'4 4',opacity:.68});
  }
  if (hunt.end) dot(c,hunt.target,'var(--wf-gold)',6);
  const player = dot(c,hunt.last,'none',5);
  player.setAttribute('stroke','var(--wf-gold)');
  player.setAttribute('stroke-width',2);
  return tile => {
    const { cx,cy } = c.coords(tile);
    player.setAttribute('cx',String(cx)); player.setAttribute('cy',String(cy));
  };
}

export function echo(v, root) {
  const h = v.hunt;
  const begin = level => {
    if (world.player.isDead) return v.say('Return alive to play.');
    v.hunt = new Echo(v.tile(),level,performance.now());
    v.draw();
  };
  title(root,'Hunt the lost echo');
  if (!h || h.end) {
    note(root,'Local navigation game. Find an imaginary cache by sounding the distance from different tiles. Recover within the stated radius. No server treasure or rewards.');
    const list = add(root,'div','','wf-levels');
    modes.forEach((mode,i)=>{
      const box = block(list);
      title(box,mode.name);
      note(box,mode.radius + ' tile field · ' + mode.charges + ' pings · reach ±' + mode.tolerance);
      const best = v.book.records.find(r=>r.level===i);
      note(box,best ? 'Best ' + best.score + ' · ' + duration(best.ms) + ' · '+best.pings+' pings · '+best.walked+' tiles' : 'No recoveries yet.');
      button(box,'Start ' + mode.name, () => begin(i), i===0);
    });
  }
  if (!h) return;
  const top = add(root,'div','','wf-grid');
  const map = block(top);
  const move = drawEcho(map,h);
  const here = note(map,'');
  const box = block(top);
  title(box,h.end || h.mode.name);
  const metrics = row(box);
  const elapsed = metric(metrics,'Time');
  const travel = metric(metrics,'Tiles');
  metric(metrics,'Possible',h.cells.length);
  if (h.end) {
    note(box,'Cache · ' + place(h.target) + ' · ' + range(h.last,h.target) + ' tiles away.');
    note(box,h.score + ' points · ' + h.samples.length + ' soundings' + (h.record ? ' · New best' : ''));
    button(box,'Retry difficulty',()=>begin(h.level),true);
  } else {
    note(box,'Recover within ' + h.mode.tolerance + ' tiles. Remaining pings · ' + (h.mode.charges - h.samples.length));
    const controls = row(box);
    const update = () => h.move(v.tile(),world.player.isDead,performance.now());
    const finish = message => {
      if (h.score && !v.book.records.some(r=>r.level===h.level && r.score>=h.score)) {
        const { level,score,ms,walked } = h;
        v.book.records = [{ level,score,ms,walked,pings:h.samples.length },...v.book.records.filter(r=>r.level!==level)];
        h.record = true;
        v.save();
      }
      v.draw('Echo',message);
    };
    button(controls,'Ping',()=>{update();finish(h.ping(performance.now()));},true).disabled = h.samples.length>=h.mode.charges;
    confirm(controls,'Recover',()=>{update();h.recover(performance.now());finish();});
    if (h.level!==2 && !h.hinted) button(controls,'Hint −150',()=>{h.hint();v.draw();});
    button(controls,v.hud?'Unpin':'Pin echo',()=>v.pin());
    confirm(controls,'Abandon',()=>{h.finish('Abandoned',performance.now());v.draw();});
    if (h.hinted) note(box,h.target.x>=h.origin.x?'East of the cross or on its meridian.':'West of the cross.');
    note(box,'Walk manually. A death or travel break ends the hunt. Save pings and steps, and recover quickly to score higher.');
  }
  note(root,'Mint squares · possible sites. Dashed squares · measured ranges. Gold ring · you. Each range is the larger of the two coordinate differences.');
  for (const s of h.samples) note(root,place(s) + '  /  ' + s.tiles + ' tiles · ' + s.trend);
  if (h.cells.length <= 10) note(root,'Candidates · ' + h.cells.map(place).join('   /   '));
  const ended = !!h.end;
  return (tile,now)=>{
    if (ended !== !!h.end) { v.draw(); return; }
    move(h.last);
    write(elapsed,duration(h.ms ?? now-h.started));
    write(travel,h.walked);
    write(here,place(h.last) + ' · ' + (range(h.origin,h.last)>h.mode.radius ? 'Outside field' : 'Origin ' + place(h.origin)));
  };
}
