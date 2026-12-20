// Read-only authoring diagnostics. A draft may be inspected before it is
// published; no player state, rewards, or conversation callbacks are touched.
import { readContentJSON } from '../../../scripts/src/_content-layers.js';
import path from 'node:path';
import { validateQuestDraft } from './world-authoring.js';

export function registerQuestDebugRoutes(routes, scriptsDir, sharedCtx) {
  routes.push({ method: 'POST', path: '/api/quests/debug', run: ({ body }) => {
    const quest = body?.quest;
    if (!quest || typeof quest !== 'object' || Array.isArray(quest)) return { ok: false, error: 'quest draft required' };
    const validation = validateQuestDraft(quest);
    return { ok: validation.ok, errors: validation.errors, warnings: validation.warnings,
      analysis: analyzeQuestDialog(quest),
      simulation: body?.choices == null ? null : simulateQuestDialog(quest, body.choices) };
  } });
  routes.push({ method: 'GET', path: '/api/quests/chains/diagnostics', run: () => {
    const file = path.join(scriptsDir, 'data', 'world', 'quest-chains.json');
    try {
      const probe = sharedCtx?.systems?.questChains?.unavailableObjectives;
      return { ok:true, runtimeChecked:typeof probe==='function',
        ...analyzeQuestChains(readContentJSON(file), probe) };
    }
    catch (error) { return { ok: false, error: error.message }; }
  } });
}

export function analyzeQuestDialog(quest) {
  const dialog = quest?.dialog && typeof quest.dialog === 'object' && !Array.isArray(quest.dialog)
    ? quest.dialog : {};
  const ids = Object.keys(dialog).filter((id) => id !== 'stages');
  const known = new Set(ids);
  const edges = [];
  const missing = [];
  const terminal = [];
  for (const id of ids) {
    const node = dialog[id];
    const options = Array.isArray(node?.options) ? node.options : [];
    if (!options.length || options.some((option) => option?.exit || option?.complete)) terminal.push(id);
    for (const [index, option] of options.entries()) {
      if (!option || typeof option !== 'object') continue;
      const to = option.goto ?? (option.accept ? 'accepted' : option.complete ? 'done' : null);
      if (!to) continue;
      const edge = { from: id, to: String(to), option: index,
        action: option.accept ? 'accept' : option.complete ? 'complete' : 'goto' };
      edges.push(edge);
      if (!known.has(edge.to)) missing.push(edge);
    }
  }
  const visited = new Set();
  const queue = known.has('intro') ? ['intro'] : [];
  while (queue.length) {
    const id = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of edges) if (edge.from === id && known.has(edge.to) && !visited.has(edge.to)) queue.push(edge.to);
  }
  return {
    questId: String(quest?.id ?? ''), entry: known.has('intro') ? 'intro' : null,
    nodes: ids.map((id) => ({ id, text: String(dialog[id]?.text ?? ''),
      choices: Array.isArray(dialog[id]?.options) ? dialog[id].options.length : 0,
      reachable: visited.has(id), terminal: terminal.includes(id) })),
    edges, missing, unreachable: ids.filter((id) => !visited.has(id)),
    objectiveCount: Array.isArray(quest?.objectives) ? quest.objectives.length : 0,
  };
}

export function simulateQuestDialog(quest, choices = []) {
  const graph = analyzeQuestDialog(quest);
  if (!graph.entry) return { ok: false, error: 'dialog has no intro node', graph };
  if (!Array.isArray(choices) || choices.length > 32 || choices.some((x) => !Number.isInteger(x) || x < 0)) {
    return { ok: false, error: 'choices must be at most 32 non-negative option indices', graph };
  }
  const dialog = quest.dialog;
  const transcript = [];
  let id = graph.entry;
  let status = 'in-progress';
  for (let step = 0; step <= choices.length; step++) {
    const node = dialog[id];
    if (!node || typeof node !== 'object') return { ok: false, error: `missing node ${id}`, transcript, graph };
    const options = Array.isArray(node.options) ? node.options : [];
    transcript.push({ id, text: String(node.text ?? ''),
      options: options.map((option, index) => ({ index, reply: String(option?.reply ?? ''),
        action: option?.accept ? 'accept' : option?.complete ? 'complete' : option?.exit ? 'exit' : 'goto' })) });
    if (step === choices.length) break;
    const option = options[choices[step]];
    if (!option) return { ok: false, error: `node ${id} has no option ${choices[step]}`, transcript, graph };
    if (option.exit) { status = 'exit'; break; }
    if (option.accept) status = 'accepted';
    if (option.complete) status = 'completion-requested';
    const next = option.goto ?? (option.accept ? 'accepted' : option.complete ? 'done' : id);
    if (!dialog[next]) return { ok: false, error: `missing node ${next}`, transcript, graph };
    id = next;
  }
  return { ok: true, status, transcript, graph };
}

const AUTO_CHAIN_KINDS = new Set(['slay', 'collect', 'talk', 'visit', 'craft', 'tithe']);

export function analyzeQuestChains(definitions, unavailableObjectives) {
  const chains = [];
  for (const [id, def] of Object.entries(definitions ?? {})) {
    const stages = Array.isArray(def?.stages) ? def.stages : [];
    chains.push({ id, title: String(def?.title ?? id), stages: stages.map((stage, index) => ({
      id: stage.id ?? index + 1, title: String(stage.title ?? ''), next: stages[index + 1]?.id ?? null,
      objectives: (stage.objectives ?? []).map((objective) => ({
        kind: String(objective.kind ?? ''), target: String(objective.target ?? objective.resource
          ?? objective.npc ?? objective.region ?? objective.spell ?? ''),
        automatic: typeof unavailableObjectives==='function'
          ? unavailableObjectives({stages:[{objectives:[objective]}]}).length === 0
          : AUTO_CHAIN_KINDS.has(objective.kind),
      })),
    })) });
  }
  const unsupported = chains.flatMap((chain) => chain.stages.flatMap((stage) =>
    stage.objectives.filter((objective) => !objective.automatic)
      .map((objective) => ({ chain: chain.id, stage: stage.id, ...objective }))));
  return { chains, chainCount: chains.length, unsupported };
}
