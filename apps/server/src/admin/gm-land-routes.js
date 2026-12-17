import { LabSupervisor } from '../lab/supervisor.js';
import { zones } from '../lab/green-acres.js';
import { isLaboratory } from '../lab/runtime.js';
import { serializeMobile } from '../world/persistence.js';
import { inspectNpc, npcProfile } from '../lab/npc-trace.js';
import { projectMarket } from '../lab/market-trial.js';
import { getTemplate } from '../world/templates.js';
import { calendarRequest } from '../systems/realm-calendar.js';
import { directEvent, suspendDirection } from '../systems/event-direction.js';
import { unpackProject } from '../systems/atelier.js';

export function rehearsalProfile(ctx, serial) {
  const m = ctx.world.mobiles.get(Number(serial));
  if (!m?.isPlayer) throw Error('Choose a player on the main shard.');
  const saved = serializeMobile(m);
  // Never send a live serial, ownership reference, bank, credential, script,
  // quest progress or access level to the second process.
  const items = [];
  const templates = [];
  for (const item of ctx.items.childrenOf(ctx.world, m.serial)) {
    if (item.layer < 1 || item.layer > 24 || item.layer === 21 || !item.layer) continue;
    items.push({ itemId: item.itemId, hue: item.hue });
    const template = getTemplate(item.definitionId ?? item.template);
    templates.push(
      template?.equipLayer === item.layer && template.artId === item.itemId ? template.definitionId : null,
    );
    if (items.length === 24) break;
  }
  const { str, dex, int, hpMax, stamMax, manaMax } = saved;
  const skills = Object.fromEntries(
    Array.from({ length: 58 }, (_, i) => [i + 1, Number(saved.skills?.[i + 1]) || 0]),
  );
  return {
    str,
    dex,
    int,
    hpMax,
    stamMax,
    manaMax,
    skills,
    items,
    templates,
    tithingPoints: Number(saved.tithingPoints) || 0,
  };
}
export function registerLabRoutes(routes, ctx, { saveDir, scriptsDir, signal }) {
  if (!ctx || !saveDir || !scriptsDir) return;
  const controller = () => {
    if (isLaboratory) throw Error('Use the main admin panel to manage GM Land.');
    if (!ctx.gmLand) {
      ctx.gmLand = new LabSupervisor({ saveDir, scriptsDir });
      signal?.addEventListener(
        'abort',
        () => ctx.gmLand?.dispose().catch((e) => console.error('[GM Land]', e.message)),
        { once: true },
      );
    }
    return ctx.gmLand;
  };
  const safe = (fn) => async (input) => {
    try {
      return await fn(input);
    } catch (error) {
      return { error: error.message };
    }
  };
  signal?.addEventListener('abort',()=>suspendDirection(ctx),{once:true});
  routes.push({
    method:'POST',path:'/api/gm-land/calendar',
    run:safe(async ({body,session})=>{
      if(session?.accessLevel!=='Admin')throw Error('Admin access required.');
      const {target,...input}=body;
      if(target==='lab')return isLaboratory ? calendarRequest(ctx.world,input) : await controller().request('calendar',input);
      if(target!=='main'||isLaboratory)throw Error('Choose a valid server.');
      if(input.op==='set'&&input.confirm!=='APPLY CALENDAR')throw Error('Live calendars require explicit confirmation.');
      return calendarRequest(ctx.world,input);
    }),
  });
  routes.push({
    method:'POST',path:'/api/gm-land/direction',
    run:safe(async ({body,session})=>{
      if(session?.accessLevel!=='Admin')throw Error('Admin access required.');
      const {target,...input}=body;
      if(input.op==='preview')return directEvent(ctx,input);
      if(target==='lab')return isLaboratory ? directEvent(ctx,input) : await controller().request('direction',input);
      if(target!=='main'||isLaboratory)throw Error('Choose a valid server.');
      if(input.op==='start'&&input.confirm!=='RUN LIVE')throw Error('Live events require explicit confirmation.');
      return directEvent(ctx,input);
    }),
  });
  routes.push({
    method: 'POST',
    path: '/api/gm-land/atelier',
    run: safe(async ({ body, session }) => {
      if (session?.accessLevel !== 'Admin') throw Error('Admin access required.');
      const { target, ...input } = body;
      if (target === 'lab') {
        const result = isLaboratory ? ctx.atelier.request(input) : await controller().request('atelier', input);
        return input.op === 'status' ? { ...result, local: isLaboratory } : result;
      }
      if (isLaboratory) throw Error('Publish from the main server panel.');
      if (target === 'publish' && ['preview','apply'].includes(input.op)) {
        const pkg = await controller().request('atelier', { op: 'export', id: input.id });
        const data = unpackProject(pkg);
        if (input.destination) data.origin = input.destination;
        return ctx.atelier.request({ op: input.op, data, hash: input.hash, revision: input.revision });
      }
      if (target !== 'main') throw Error('Choose a destination first.');
      return ctx.atelier.request(input);
    }),
  });
  routes.push({
    method: 'GET',
    path: '/api/gm-land/status',
    run: safe(async ({ session }) => {
      const staff = { account: session.account, role: session.accessLevel, canManage: session.accessLevel === 'Admin' };
      if (isLaboratory) return {
        local: true, zones, staff, ports: ctx.laboratory?.ports,
        info: staff.canManage ? ctx.laboratory?.status() : undefined,
      };
      const lab = controller(),
        state = await lab.status();
      if (!staff.canManage) {
        const { phase, busy, ports, layout, world } = state;
        return { phase, busy, ports, layout, world: !!world, zones, staff };
      }
      const profiles = [];
      for (const m of ctx.world.mobiles.values()) {
        if (m.isPlayer) profiles.push({ name: m.name, serial: m.serial });
        if (profiles.length >= 500) break;
      }
      return { ...state, zones, profiles, staff };
    }),
  });
  routes.push({
    method: 'POST',
    path: '/api/gm-land/launch',
    run: safe(async ({ body, session, authorizeLab }) => {
      const lab = controller();
      if (!authorizeLab()) throw Error('GM or Admin access required.');
      if (body?.target === 'start') return lab.run('start');
      return lab.launch(session, authorizeLab, body?.target);
    }),
  });
  routes.push({
    method: 'POST',
    path: '/api/gm-land/compare',
    run: safe(async ({ body, session }) => {
      if (session?.accessLevel !== 'Admin') throw Error('Admin access required.');
      return controller().compare(body?.before, body?.after);
    }),
  });
  routes.push({
    method: 'POST',
    path: '/api/gm-land/control',
    run: safe(async ({ body }) => {
      const { action, ...data } = body ?? {};
      if (isLaboratory && action === 'invite') return ctx.laboratory.action('invite', { name: data.name });
      const lab = controller();
      if (['start', 'stop', 'snapshot', 'restore', 'reset', 'refresh-scripts', 'archive'].includes(action))
        return lab.run(action, data);
      if (lab.busy || lab.phase !== 'online') throw Error('Start GM Land first.');
      if (action === 'credentials') return { username: 'architect', password: lab.pass };
      if (action === 'light') return lab.request('light', { lit: data.lit });
      if (action === 'copy-npc') return lab.request('copy-npc', npcProfile(ctx, Number(data.source)));
      if (action === 'clone')
        return lab.request(action, { serial: data.serial, profile: rehearsalProfile(ctx, data.source) });
      if (
        ![
          'poll',
          'inspect',
          'trial-run',
          'scenario',
          'trace-ward',
          'climate',
          'spawn',
          'clear',
          'invite',
          'stats',
          'kit',
          'wardrobe',
          'gear',
          'build',
          'go',
          'heal',
          'role',
          'die',
          'resurrect',
          'rebuild',
        ].includes(action)
      )
        throw Error('Unknown action.');
      return lab.request(action, data);
    }),
  });
  routes.push({
    method: 'GET',
    path: '/api/gm-land/life',
    run: safe(({ query }) => {
      const system = ctx.systems?.livingWorld;
      const num = (id) => (query.has(id) ? Number(query.get(id)) : undefined);
      const mobile = ctx.world.mobiles.get(num('serial'));
      if (mobile && !mobile.isPlayer)
        return {
          local: isLaboratory,
          ...inspectNpc(ctx, mobile, { stock: num('stock'), hour: num('hour') }),
        };
      if (query.has('project')) {
        const row = system
          ?.overview()
          ?.markets.find((r) => r.town === query.get('town') && r.resource === query.get('good'));
        if (!row) throw Error('Select a market and commodity first.');
        return projectMarket(row, {
          stock: num('stock'),
          production: num('production'),
          demand: num('demand'),
          price: num('price'),
          cost: num('cost'),
          shipment: num('shipment'),
        });
      }
      return {
        life: system?.forecast(num('serial'), num('stock'), num('hour')),
        overview: system?.overview(),
      };
    }),
  });
}
