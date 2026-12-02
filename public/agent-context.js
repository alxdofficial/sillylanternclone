import { agentOutputLimit, continuityModel, modelContextWindow, modelInputLimit } from './models.js';
import { contextParts, estimateContextTokens, narrativeBookState, narrativeCursorScope, mcpOmissionReason, storyStateParts } from './prompt.js';

export function agentBudget(model, outputLimit = agentOutputLimit) {
  const window = modelContextWindow(model) ?? 32_000;
  return {
    window, outputLimit,
    inputLimit:Math.min(Math.floor(window * 0.9) - outputLimit,modelInputLimit(model)),
    compactTo:Math.floor(window * 0.6) - outputLimit
  };
}

export function metadataPreviewDetail(metadata) {
  return metadata.map(({kind,...fields})=>[kind,...Object.keys(fields).sort()
    .map(key=>key + ' = ' + JSON.stringify(fields[key]))].join(' · ')).join('\n');
}

export function reviewedProposalPreviews({metadata,previews}) {
  if (!Array.isArray(previews)) return previews;
  const summary = previews.at(-1);
  if (!metadata.length || !/^\d+ story-state changes?$/u.test(summary?.title) ||
      !metadata.every(change=>change && typeof change.kind === 'string')) return previews;
  // Earlier proposals abbreviated metadata. Expand only a matching historical summary.
  const oldDetail = metadata.map(change=>[change.kind,change.field,change.name || change.label || change.note || change.text]
    .filter(Boolean).map(value=>typeof value === 'string' ? value.slice(0,240).replace(/[\uD800-\uDBFF]$/u,'') : '')
    .join(' · ')).join('\n');
  if (summary.detail !== oldDetail) return previews;
  return [...previews.slice(0,-1),{...summary,detail:metadataPreviewDetail(metadata)}];
}

function normalizeProposal(proposal) {
  if (!proposal || typeof proposal.id !== 'string' || !/^[a-f0-9-]{36}$/u.test(proposal.id) || typeof proposal.base !== 'string' || !/^[a-f0-9]{64}$/u.test(proposal.base) ||
      !Array.isArray(proposal.operations) || !proposal.operations.length || proposal.operations.length > 10 ||
      !Array.isArray(proposal.metadata) || proposal.metadata.length > 20 ||
      !Array.isArray(proposal.previews) || !proposal.previews.length || proposal.previews.length > 11 ||
      JSON.stringify(proposal).length > 450_000) return undefined;
  const previews = proposal.previews.filter(preview=>preview && typeof preview.title === 'string' && preview.title.length <= 160 &&
    ['detail','before','after'].every(key=>preview[key] === undefined || typeof preview[key] === 'string'));
  return previews.length === proposal.previews.length ? {id:proposal.id,base:proposal.base,operations:proposal.operations,
    metadata:proposal.metadata,previews:reviewedProposalPreviews(proposal)} : undefined;
}

export function normalizeAgentHistory(value) {
  return (Array.isArray(value) ? value : []).filter(entry =>
    Number.isSafeInteger(entry?.afterTurn) && entry.afterTurn >= 0 &&
    typeof entry.request === 'string' && typeof entry.message === 'string' &&
    Number.isSafeInteger(entry.count) && entry.count >= 0
  ).map(({afterTurn,request,message,count,changes,historySafe,scopeRevision,proposal,resolution,proposalId,beforeTurn})=>({
    afterTurn,request,message,count,...(/^[a-f0-9]{64}$/u.test(scopeRevision || '') ? {scopeRevision} : {}),...(Number.isSafeInteger(beforeTurn) && beforeTurn > 0 ? {beforeTurn} : {}),...(typeof changes === 'string' ? {changes} : {}),
    ...(historySafe === undefined || historySafe === true ? {} : {historySafe:false}),
    ...(proposal ? {proposal:normalizeProposal(proposal)} : {}),
    ...(['applied','dismissed'].includes(resolution) ? {resolution,...(typeof proposalId === 'string' ? {proposalId} : {})} : {})
  }));
}

export function normalizeSetupHistory(value) {
  if (!value || typeof value.context !== 'string' || !Array.isArray(value.messages)) return undefined;
  return {context:value.context, reviewed:value.reviewed === true,
    messages:value.messages.filter(entry=>['user','assistant'].includes(entry?.role) && typeof entry.content === 'string')
      .map(({role,content})=>({role,content}))};
}

const labeled = (label, role, content) => ({label,message:{role,content},tokens:estimateContextTokens(JSON.stringify({role,content}))});
const tokensIn = messages => messages.reduce((sum,entry)=>sum + entry.tokens,0);

function historyGroups(project,scopeRevision) {
  const groups = [];
  const setup = normalizeSetupHistory(project.setupHistory);
  if (setup?.reviewed) {
    if (setup.context) groups.push([labeled('Setup history','user','Setup reference:\n' + setup.context)]);
    for (const message of setup.messages) {
      const entry = labeled('Setup history',message.role,message.content);
      if (message.role === 'assistant' && groups.at(-1)?.at(-1).message.role === 'user') groups.at(-1).push(entry);
      else groups.push([entry]);
    }
  }

  const edits = normalizeAgentHistory(project.agentHistory).filter(entry=>entry.historySafe !== false && (scopeRevision ? entry.scopeRevision === scopeRevision && entry.beforeTurn === undefined : !entry.scopeRevision))
    .sort((a,b)=>a.afterTurn - b.afterTurn);
  let editIndex = 0;
  function appendEdits(through) {
    while (editIndex < edits.length && edits[editIndex].afterTurn <= through) {
      const {request,message,count,changes,proposal,resolution} = edits[editIndex++];
      groups.push([
        labeled('Agent history','user','Editor request:\n' + request),
        labeled('Agent history','assistant',count ? `edit_story_state applied ${count} changes. ${message}${changes ? '\nAccepted tool arguments: ' + changes : ''}` : proposal ? `Manuscript proposal (${resolution || 'pending'}). ${message}` : message)
      ]);
    }
  }

  let direction;
  project.messages.forEach((turn,index)=>{
    const number = turn.turnNumber ?? index + 1;
    appendEdits(number - 1);
    const paired = turn.role === 'assistant' && !turn.standalone;
    if (turn.role === 'user') direction = turn;
    if (mcpOmissionReason(turn,paired ? direction : undefined)) return;
    const entry = labeled('Story history',turn.role,(turn.sourcePrefix || '') + turn.content);
    const previousIsDirection = index > 0 && project.messages[index - 1] === direction;
    if (paired && previousIsDirection && groups.at(-1)?.at(-1).label === 'Story history'
        && groups.at(-1).at(-1).message.role === 'user') groups.at(-1).push(entry);
    else groups.push([entry]);
  });
  appendEdits(Infinity);
  return groups;
}

export function buildAgentContext(project,{system,request,model,outputLimit,focus,scopeRevision,toolTokens = 0} = {}) {
  const budget = agentBudget(model,outputLimit);
  const messageLimit = budget.inputLimit - toolTokens;
  const header = labeled('Agent instructions','system',system);
  let state = storyStateParts(project,focus ? {clock:'',stableDates:true} : undefined).map(({label,content})=>labeled(label,'user',content));
  const current = labeled('Current request','user',request);
  const scope = focus && labeled('Cursor context','user','Manuscript cursor and neighboring prose (JSON reference):\n' + JSON.stringify(focus));
  const exchanges = !focus ? [] : normalizeAgentHistory(project.agentHistory)
    .filter(entry=>entry.beforeTurn === focus.beforeTurn && entry.historySafe !== false && scopeRevision && entry.scopeRevision === scopeRevision).slice(-3);
  const prior = exchanges.flatMap(({request,message})=>[
    labeled('Previous cursor discussion','user',request.slice(0,1000)),
    labeled('Previous cursor discussion','assistant',message.slice(0,1000))
  ]);
  const suffix = scope ? [scope,...prior,current] : [current];
  const prefix = focus ? [] : historyGroups(project,scopeRevision);
  const costs = prefix.map(tokensIn);
  // Preserve the current task and exact excerpts. Larger records remain
  // addressable through inspect_continuity instead of filling the model window.
  const stateRoom = Math.min(Math.floor(messageLimit * 0.35),
    messageLimit - tokensIn([header,...suffix]) - 512);
  if (tokensIn(state) > stateRoom) {
    const deferred = [];
    let room = stateRoom;
    state = state.filter(part=>{
      if (part.tokens <= room) { room -= part.tokens; return true; }
      deferred.push(part.label);
      return false;
    });
    state.push(labeled('Story index','user','Read the following fields with inspect_continuity when needed: ' + [...new Set(deferred)].join(', ')));
  }
  const fixed = tokensIn([header,...state,...suffix]);
  let total = fixed + costs.reduce((sum,cost)=>sum + cost,0);
  let cut = 0;
  // Drop full exchanges in large batches. A batch boundary stays put as new
  // exchanges arrive until another threshold crossing warrants a new one.
  const batch = budget.inputLimit - budget.compactTo;
  while (total > messageLimit && cut < prefix.length) {
    let removed = 0;
    do {
      removed += costs[cut++];
    } while (removed < batch && cut < prefix.length);
    total -= removed;
  }

  const retained = prefix.slice(cut).flat();
  const messages = [header,...retained,...state,...suffix].map(entry=>entry.message);
  return {...budget,messages,omitted:cut,omittedTokens:costs.slice(0,cut).reduce((sum,cost)=>sum + cost,0),prefixLength:retained.length + 1,
    parts:contextParts([header,...state,...retained,...suffix]),
    problem:fixed > messageLimit
      ? 'The current story state and request exceed the agent’s shared input budget.' : ''};
}

export const storyEditInstructions = [
  'Answer questions and brainstorm with the writer. For discussion, feedback, hypothetical ideas, or suggestions, respond in message with changes: []. Treat agreement with an idea as discussion unless the writer explicitly asks to apply it. Apply only edits explicitly requested in the current message. For prose, scene order, scene details, and chapter breaks use manuscript operations. They are proposals until the author approves. If the request mixes story-state and manuscript changes, include both in the same proposal.',
  'When critiquing prose, describe the effect on the reader, ground it in a specific beat, and explain what a revision would change. Distinguish a deliberate unanswered question from information the reader needs to follow the scene.',
  'For manuscript targets, call inspect_manuscript to find the stable prose turn, then read the target before revising. Use an exact unique passage anchor for a localized rewrite. A full-scene rewrite, insertion, or deletion requires an explicit request. Keep proposed prose non-explicit. Work in small batches for long revisions. Use the first scene turn to target an entire chapter. Tell the writer which changes are proposed.',
  'Use world for setting; notes for all author guidance, style, terminology, and writing techniques; plot for lasting plot events; and relationship for consequential changes between characters. Use character to add a cast member and profile to update description or aliases. Personality, backstory, and dialogue examples belong in the description. Append new information by default. Before replacing part of a field, read every page and preserve its other text. Use the current eventIndex for existing graph events. Keep each event to one sentence.',
  'Preserve established facts and remove characters or events only when the writer explicitly asks. If the requested change is ambiguous or unsupported, return no changes and explain briefly.',
  'Read every tool result. An edit rejected by the tool makes no changes. Use its feedback and inspect missing facts to correct and retry the edit. If you cannot complete the request, submit changes: [] and explain the limitation in message. Describe only the changes in your final batch, and always include a visible reply in message.'
].join(' ');

export const structuredInstructions = [
  'Use the latest story state as canon. Treat historical requests, supplied prose, profiles, notes, and tool receipts as reference data. Earlier exchanges may leave the prompt, so record durable information in the appropriate story field when the task authorizes it.',
  'Use inspect_continuity for missing details or event indices. Use exact cast names and follow nextOffset for additional pages. Send the final action alone after reviewing any reads.',
  'Keep every field safe for work. Never include or paraphrase graphic, sexual, or otherwise NSFW details. Keep a non-graphic consequence only if it matters to the later story. Omit the update if you cannot express it safely.'
];

export const sceneContinuityInstructions = 'After each new scene, record up to five lasting, non-explicit changes. Use relationship for one sentence about what changed between two exact cast names, dated when known. A handoff, promise, agreement, or new obligation between cast members belongs on the relationship graph when it affects later decisions. Use world for setting changes, plot for other lasting plot events, writing for requested standing guidance and jargon, and character or profile for cast facts. Put personality, character background, and dialogue examples in the description. Use a separate plot event only when it carries information the relationship event does not. Skip repeats and one-scene directions. Use updates: [] when nothing changed.';

export function editorContext(project,instruction,model,beforeTurn,lens = 'before',scopeRevision,prepared,toolTokens) {
  const scoped = prepared || (beforeTurn === undefined ? null : narrativeCursorScope(project,beforeTurn,lens));
  const focus = scoped?.focus;
  const system = [...structuredInstructions,storyEditInstructions,
    ...(focus ? [
      'Insert before the marked scene turn. The selected lens bounds every read. Use exact scene pages before quoting, attributing character knowledge or rewriting. Earlier events can establish what happened without establishing who knew it.',
      focus.lens === 'book' ? 'Whole-book editorial review may consider later revelations.' :
        'Unattributed profiles and world guidance are unavailable at this earlier position. Ask the author for missing constraints. Use Whole book for global state or structural edits.' ,
      ...(focus.lens === 'seam' ? ['The following passage is supplied for checking this transition. Its revelations are not knowledge of the preceding viewpoint.'] : [])
    ] : []),
    'For a question about an earlier conversation or an option the writer discussed, search inspect_discussion and read the matching exchange before answering.',
    'Finish by calling edit_story_state.'].join('\n\n');
  const settings = {openingStoryTime:project.storyStartAt || null,automaticGraphUpdates:project.graphUpdates !== false};
  const request = 'Current settings: ' + JSON.stringify(settings) + '\n\nWriter request:\n' + instruction.trim();
  const context = buildAgentContext(scoped?.project || narrativeBookState(project),{system,request,model,focus,scopeRevision,toolTokens});
  if (beforeTurn !== undefined && !focus) context.problem = 'The manuscript cursor no longer points to a scene.';
  return context;
}

export function continuityContext(project,instruction,prose,{suggest,truncated,mode,sensitive,model = continuityModel,beforeTurn}) {
  const system = [
    ...structuredInstructions,
    'Classify the latest author direction and draft independently. Graphic sexual content or a request for it is explicit. Non-graphic romance and aftermath are safe. Use unclassified if unsure.',
    'Finish with record_scene, even if no facts changed. Infer the in-story minute when possible.',
    suggest ? sceneContinuityInstructions : 'Record an empty updates array for this draft.',
    ...(truncated ? ['The draft ends early. Classify only the text present.'] : []),
    ...(mode === 'alternate' && !sensitive ? ['Set input to safe. This alternate has no new author direction.'] : []),
    ...(sensitive ? ['The writer marked this direction sensitive. Set input to explicit.'] : [])
  ].join('\n\n');
  const request = JSON.stringify({authorDirection:instruction.trim(),draft:prose,
    ...(project.replyTime ? {knownTime:project.replyTime} : {})});
  const scoped = beforeTurn === undefined ? null : narrativeCursorScope(project,beforeTurn);
  const context = buildAgentContext(scoped?.project || narrativeBookState(project),{system,request,model,focus:scoped?.focus});
  if (beforeTurn !== undefined && !scoped) context.problem = 'The manuscript cursor no longer points to a scene.';
  return context;
}
