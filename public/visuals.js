import { projectMode } from './project-mode.js';
import { getCast, isStoryTime } from './prompt.js';
import { sceneIndex } from './revision.js';
import { scriptScenes, evidenceState } from './theatrical.js';

const kinds = {
  'story-timeline':{mode:'narrative',title:'Story timeline',source:'Dated plot and relationship events',
    empty:'Record dated events in the story graph to create a timeline.'},
  'argument-map':{mode:'academic',title:'Argument map',source:'Structure graph',
    empty:'Add nodes to the project’s argument graph to create a map.'},
  'evidence-map':{mode:'academic',title:'Claim and evidence map',source:'Claim links and recorded evidence versions',
    empty:'Link claims to evidence in the ledger to create a map.'},
  'script-timeline':{mode:'theatrical',title:'Scene sequence',source:'Scene headings in script order',
    empty:'Add a scene heading to the script.'},
  'script-storyboard':{mode:'theatrical',title:'Storyboard beats',source:'Scene actions in script order',
    empty:'Add action or stage directions within a scene to create storyboard beats.'},
  'prop-timeline':{mode:'theatrical',title:'Prop timeline',source:'Current prop evidence and confirmed story order',
    empty:'Set the story order and add props with current evidence.'},
  'cue-timeline':{mode:'theatrical',title:'Cue timeline',source:'Cue anchors in script order',
    empty:'Save at least one cue with a current GO anchor.'},
  'stage-plan':{mode:'theatrical',title:'Stage layout',source:'Current set and prop records',stage:true,
    empty:'Record a set or prop with current script evidence to start a stage layout.'}
};

const maxNodes = 32, maxEdges = 80, maxVisuals = 40;
const record = value=>Boolean(value && typeof value === 'object' && !Array.isArray(value));
const onlyKeys = (value,keys)=>record(value) && Object.keys(value).every(key=>keys.includes(key));
const string = (value,max,min = 0)=>typeof value === 'string' && value.length >= min && value.length <= max;
const range = value=>typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
const visualId = value=>string(value,190,1) && !/[\u0000-\u001f]/u.test(value);
const short = (value,max)=>typeof value === 'string' ? value.trim().replace(/\s+/gu,' ').slice(0,max) : '';
const unique = items=>new Set(items).size === items.length;
const join = values=>values.filter(Boolean).join(' · ');

export function availableVisuals(project) {
  const mode = projectMode(project);
  const stage = project.payload?.medium === 'stage';
  return Object.entries(kinds).filter(([,item])=>item.mode === mode && (!item.stage || stage))
    .map(([kind,item])=>({kind,...item}));
}

function node(id,label,detail,origin) {
  return {id,label:short(label,100) || 'Untitled item',detail:short(detail,350),origin:short(origin,240)};
}

function sequence(nodes,label) {
  return nodes.slice(1).map((item,index)=>({
    id:`edge-${index}`,from:nodes[index].id,to:item.id,label
  }));
}

function narrativeSource(project) {
  const eligible = new Set(sceneIndex(project).filter(scene=>scene.eligible).map(scene=>scene.turn));
  const names = new Map(getCast(project).map(person=>[person.id,person.name]));
  const source = [
    ...(project.plotEvents || []).map((event,index)=>({...event,id:`plot-${index}`,label:event.note,detail:event.note})),
    ...(project.relationships || []).map((event,index)=>({...event,id:`relationship-${index}`,
      label:join([names.get(event.from),names.get(event.to)]) || 'Relationship event',detail:event.label}))
  ];
  const events = source.filter(event=>isStoryTime(event.storyTime) && (!event.turn || eligible.has(event.turn)))
    .sort((a,b)=>a.storyTime.localeCompare(b.storyTime) || (a.turn || 0) - (b.turn || 0));
  const nodes = events.map(event=>node(event.id,join([event.storyTime.slice(11,16),event.label]),event.detail,
    join([event.storyTime.replace('T',' '),event.turn ? `Story graph · Turn ${event.turn}` : 'Story graph · Opening state'])));
  return {nodes,edges:sequence(nodes,'Next recorded event'),unavailable:source.length-events.length};
}

function academicSource(payload,kind) {
  if (kind === 'argument-map') {
    const graph = payload.graph;
    if (!graph) return {nodes:[],edges:[]};
    return {
      nodes:graph.nodes.map(item=>node(item.id,item.title || item.kind.replaceAll('-',' '),item.text,
        item.anchor ? `Argument node · ${payload.files?.find(file=>file.id === item.anchor.fileId)?.name || 'Attached manuscript'}` : 'Argument node')),
      edges:graph.edges.map(item=>({id:item.id,from:item.from,to:item.to,label:short(item.kind,90)}))
    };
  }
  const evidence = new Map((payload.evidence || []).map(item=>[item.id,item]));
  const claims = new Map((payload.claims || []).map(item=>[item.id,item]));
  const nodes = new Map(), edges = [];
  for (const link of payload.links || []) {
    const claim = claims.get(link.claimId), item = evidence.get(link.evidenceId);
    const revision = item?.revisions.find(entry=>entry.id === link.revisionId);
    if (!claim || !revision) continue;
    const claimId = 'claim:' + claim.id, versionId = `evidence:${item.id}:${revision.id}`;
    if (!nodes.has(claimId)) nodes.set(claimId,node(claimId,claim.text,claim.kind,'Claim ledger'));
    if (!nodes.has(versionId)) nodes.set(versionId,node(versionId,item.title,
      join([revision.value,revision.scope,revision.id !== item.revisions.at(-1).id && 'Superseded version']),
      join([revision.locator,`Evidence revision ${revision.id}`])));
    edges.push({id:link.id,from:versionId,to:claimId,label:link.relation});
  }
  return {nodes:[...nodes.values()],edges};
}

function theatricalSource(payload,kind) {
  const scenes = scriptScenes(payload);
  const byId = new Map(payload.elements.map((item,index)=>[item.id,{...item,index}]));
  const sceneByElement = new Map(scenes.flatMap(scene=>scene.elements.map(item=>[item.id,scene.id])));
  const details = new Map(payload.sceneDetails.map(item=>[item.id,item]));
  if (kind === 'script-timeline') {
    const nodes = scenes.map((scene,index)=>{
      const detail = details.get(scene.id);
      return node(scene.id,scene.title,detail?.storyOrder ? `Story position ${detail.storyOrder}` : '',
        `Scene heading · Script position ${index+1}`);
    });
    return {nodes,edges:sequence(nodes,'Next in script')};
  }
  if (kind === 'script-storyboard') {
    const nodes = scenes.flatMap(scene=>scene.elements.filter(item=>['action','direction'].includes(item.type) && item.text.trim())
      .map(item=>node(item.id,item.text,scene.title,`Script element ${byId.get(item.id).index+1}`)));
    return {nodes,edges:sequence(nodes,'Next beat')};
  }
  if (kind === 'cue-timeline') {
    const cues = payload.cues.filter(cue=>evidenceState(cue.go,byId) === 'Current')
      .sort((a,b)=>byId.get(a.go.elementId).index - byId.get(b.go.elementId).index);
    const nodes = cues.flatMap(cue=>{
      const go = node(cue.id,`${cue.department} ${cue.number} · GO`,cue.description,
        `Script element ${byId.get(cue.go.elementId).index+1}`);
      const standby = cue.standby && evidenceState(cue.standby,byId) === 'Current' &&
        byId.get(cue.standby.elementId).index <= byId.get(cue.go.elementId).index;
      return standby ? [node(`standby:${cue.id}`,`${cue.department} ${cue.number} · Standby`,'',
        `Script element ${byId.get(cue.standby.elementId).index+1}`),go] : [go];
    });
    nodes.sort((a,b)=>Number(a.origin.split(' ').at(-1)) - Number(b.origin.split(' ').at(-1)));
    const unavailable = payload.cues.length - cues.length + cues.filter(cue=>cue.standby && !nodes.some(item=>item.id === `standby:${cue.id}`)).length;
    return {nodes,edges:sequence(nodes,'Next in script'),unavailable};
  }
  const stage = kind === 'stage-plan';
  const ranks = new Map();
  for (const scene of scenes) {
    const rank = details.get(scene.id)?.storyOrder;
    if (rank) ranks.set(rank,(ranks.get(rank) || 0) + 1);
  }
  const requirements = payload.requirements.filter(item=>item.category === 'Prop' || stage && item.category === 'Set');
  const uses = requirements.filter(item=>evidenceState(item.evidence,byId) === 'Current')
    .map(item=>({item,rank:details.get(sceneByElement.get(item.evidence.elementId))?.storyOrder,
      index:byId.get(item.evidence.elementId).index}))
    .filter(({rank})=>stage || ranks.get(rank) === 1)
    .sort((a,b)=>stage ? a.index-b.index : a.rank-b.rank || a.index-b.index);
  const nodes = uses.map(({item,rank,index})=>node(item.id,item.name,stage ? item.category :
    join([item.expected && `In ${item.expected}`,item.result && `Out ${item.result}`]),
    join([rank && `Story position ${rank}`,`Script element ${index+1}`])));
  const edges = [], latest = new Map();
  if (!stage) for (const {item} of uses) {
    const key = item.name.normalize('NFKC').toLocaleLowerCase();
    if (latest.has(key)) edges.push({id:`prop-edge-${edges.length}`,from:latest.get(key),to:item.id,label:'Next recorded use'});
    latest.set(key,item.id);
  }
  return {nodes,edges,unavailable:requirements.length-uses.length};
}

export function visualSource(project,kind) {
  const chosen = availableVisuals(project).find(item=>item.kind === kind);
  if (!chosen) throw Error('This visual type is unavailable in the project.');
  const full = chosen.mode === 'narrative' ? narrativeSource(project)
    : chosen.mode === 'academic' ? academicSource(project.payload,kind) : theatricalSource(project.payload,kind);
  const nodes = full.nodes.slice(0,maxNodes), ids = new Set(nodes.map(item=>item.id));
  const edges = full.edges.filter(edge=>ids.has(edge.from) && ids.has(edge.to)).slice(0,maxEdges);
  return {kind,title:chosen.title,nodes,edges,omitted:full.nodes.length - nodes.length,
    omittedEdges:full.edges.length - edges.length,unavailable:full.unavailable || 0};
}

export function visualFingerprint(source) {
  // Same lightweight change detector as the local manuscript index. Remote tasks
  // must also compare the authoritative project revision.
  const text = JSON.stringify(source);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index),16777619);
  return text.length.toString(36) + '-' + (hash >>> 0).toString(36);
}

export function applyVisualProposal(source,proposal) {
  if (!onlyKeys(proposal,['title','nodeIds','edgeIds']) || !string(proposal.title,100,1) || !proposal.title.trim() || !Array.isArray(proposal.nodeIds) ||
      !proposal.nodeIds.length || proposal.nodeIds.length > maxNodes || !unique(proposal.nodeIds) ||
      !Array.isArray(proposal.edgeIds) || proposal.edgeIds.length > maxEdges || !unique(proposal.edgeIds)) {
    throw Error('The model did not return a valid diagram proposal.');
  }
  const nodes = new Map(source.nodes.map(item=>[item.id,item]));
  const edges = new Map(source.edges.map(item=>[item.id,item]));
  const selected = new Set(proposal.nodeIds);
  if (proposal.nodeIds.some(id=>!nodes.has(id)) || proposal.edgeIds.some(id=>{
    const item = edges.get(id);
    return !item || !selected.has(item.from) || !selected.has(item.to);
  })) throw Error('The proposed diagram contains references outside the selected project data.');
  return {...source,title:proposal.title.trim(),nodes:proposal.nodeIds.map(id=>({...nodes.get(id)})),
    edges:proposal.edgeIds.map(id=>({...edges.get(id)}))};
}

export function validateVisuals(value) {
  if (!Array.isArray(value) || value.length > maxVisuals || !unique(value.map(item=>item?.id))) return false;
  return value.every(item=>{
    if (!onlyKeys(item,['id','version','kind','title','sourceHash','nodes','edges','placedTurn']) || !visualId(item.id) || item.version !== 1 || !Object.hasOwn(kinds,item.kind) ||
        (item.placedTurn !== undefined && (!Number.isSafeInteger(item.placedTurn) || item.placedTurn < 1)) ||
        !string(item.title,100,1) || !item.title.trim() || !string(item.sourceHash,40,1) ||
        !Array.isArray(item.nodes) || !item.nodes.length || item.nodes.length > maxNodes ||
        !Array.isArray(item.edges) || item.edges.length > maxEdges) return false;
    const ids = new Set(item.nodes.map(entry=>entry?.id));
    return ids.size === item.nodes.length && unique(item.edges.map(entry=>entry?.id)) &&
      item.nodes.every(entry=>onlyKeys(entry,['id','label','origin','detail','x','y']) && visualId(entry.id) && string(entry.label,100,1) && Boolean(entry.label.trim()) &&
        string(entry.origin,240) && string(entry.detail,350) &&
        (entry.x === undefined || range(entry.x)) && (entry.y === undefined || range(entry.y))) &&
      item.edges.every(entry=>onlyKeys(entry,['id','from','to','label']) && visualId(entry.id) && ids.has(entry.from) &&
        ids.has(entry.to) && entry.from !== entry.to && string(entry.label,90));
  });
}

export function newVisual(source,sourceHash = visualFingerprint(source)) {
  return {id:globalThis.crypto.randomUUID(),version:1,kind:source.kind,title:source.title,sourceHash,
    nodes:source.nodes.map(item=>({...item})),edges:source.edges.map(item=>({...item}))};
}

function coordinates(visual) {
  const stage = visual.kind === 'stage-plan';
  const columns = Math.min(3,visual.nodes.length);
  const rows = Math.ceil(visual.nodes.length/columns);
  const height = stage ? 570 : 70 + rows*125;
  const width = 770;
  const positions = new Map(visual.nodes.map((item,index)=>{
    const x = item.x ?? (columns === 1 ? 50 : (index%columns)*100/(columns-1));
    const y = item.y ?? (rows === 1 ? 50 : Math.floor(index/columns)*100/(rows-1));
    return [item.id,{x:126 + x*(width-252)/100,y:stage ? 113 + y*(height-193)/100 : 78 + y*(height-140)/100}];
  }));
  return {height,width,positions};
}

const xml = value=>value.replace(/[<>&"']/gu,character=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'})[character])
  .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'');

function splitLabel(text) {
  const tokens = text.trim().split(/\s+/u);
  const lines = [''];
  for (const token of tokens) {
    const word = [...token].length > 27 ? [...token].slice(0,26).join('')+'…' : token;
    if ((lines.at(-1)+' '+word).trim().length <= 27) lines[lines.length-1] = (lines.at(-1)+' '+word).trim();
    else if (lines.length < 2) lines.push(word);
    else { lines[1] = lines[1].replace(/…$/u,'')+'…'; break; }
  }
  return lines;
}

export function visualSvg(visual) {
  if (!validateVisuals([visual])) throw Error('This visual cannot be rendered.');
  const {height,width,positions} = coordinates(visual);
  const marker = 'visual-arrow-' + visual.id.replace(/[^\w-]/gu,'');
  const stage = visual.kind === 'stage-plan'
    ? `<rect x="25" y="51" width="${width-50}" height="${height-101}" rx="8" fill="#f0eee9" stroke="#9b8c97" stroke-dasharray="5 5"/><text x="42" y="73">Upstage</text><text x="42" y="${height-62}">Downstage</text><text x="${width/2}" y="${height-24}" text-anchor="middle">Audience</text>` : '';
  const lines = visual.edges.map(edge=>{
    const a = positions.get(edge.from), b = positions.get(edge.to);
    const dx = b.x-a.x, dy = b.y-a.y;
    const steps = Math.max(Math.abs(dx)/103,Math.abs(dy)/27);
    if (steps <= 2.15) return '';
    return `<path d="M${a.x+dx/steps},${a.y+dy/steps} L${b.x-1.1*dx/steps},${b.y-1.1*dy/steps}" stroke="#6a4560" fill="none" stroke-width="1.6" marker-end="url(#${marker})"><title>${xml(edge.label)}</title></path>`;
  }).join('');
  const nodes = visual.nodes.map(item=>{
    const {x,y} = positions.get(item.id);
    const lines = splitLabel(item.label);
    const text = lines.map((part,index)=>`<text x="${x}" y="${y + (lines.length === 1 ? 5 : -3 + 18*index)}" text-anchor="middle">${xml(part)}</text>`).join('');
    return `<g><title>${xml(item.label)}</title><rect x="${x-103}" y="${y-27}" width="206" height="54" rx="9" fill="#fffdf9" stroke="#9b8c97"/>${text}</g>`;
  }).join('');
  const description = [
    ...visual.nodes.map(item=>join([item.label,item.detail,item.origin])),
    ...visual.edges.map(edge=>join([visual.nodes.find(item=>item.id === edge.from)?.label,edge.label,
      visual.nodes.find(item=>item.id === edge.to)?.label]))
  ].join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"><title>${xml(visual.title)}</title><desc>${xml(description)}</desc><defs><marker id="${marker}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#6a4560"/></marker></defs><rect width="${width}" height="${height}" fill="#faf7f3"/><g fill="#302631" font-family="system-ui, sans-serif" font-size="14"><text x="26" y="31" font-size="18" font-weight="600">${xml(splitLabel(visual.title).join(' '))}</text>${stage}${lines}${nodes}</g></svg>`;
}

function element(tag,text,attributes = {}) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  for (const [key,value] of Object.entries(attributes)) item.setAttribute(key,value);
  return item;
}

function button(label,action,primary = false) {
  const item = element('button',label,{type:'button',class:primary ? 'button primary' : 'button subtle'});
  item.onclick = action;
  return item;
}

function field(label,input) {
  const wrapper = element('label',label);
  wrapper.append(input);
  return wrapper;
}

function exportVisual(visual) {
  const link = element('a');
  const url = URL.createObjectURL(new Blob([visualSvg(visual)],{type:'image/svg+xml'}));
  link.href = url;
  link.download = (visual.title.replace(/[^\p{L}\p{N}-]+/gu,'-').replace(/^-|-$/gu,'').slice(0,90) || 'visual') + '.svg';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function mountVisuals(root,{project,save,openArtwork,place,suggestVisual,returnLabel,returnToProject}) {
  let visuals = Array.isArray(project.visuals) && validateVisuals(project.visuals) ? project.visuals.slice() : [];
  let level = visuals.length ? 'view' : 'gallery', selected = visuals[0]?.id, draft, draftSource, editingNode,
    activeKind = availableVisuals(project)[0]?.kind, destroyed = false, busy = false;
  const board = element('section',undefined,{class:'visuals-workspace','aria-label':'Visuals workspace'});
  const header = element('header',undefined,{class:'visuals-heading'});
  const main = element('div',undefined,{class:'visuals-main'});
  const status = element('p',undefined,{role:'status',class:'visuals-status',hidden:''});
  board.append(header,status,main);
  root.append(board);

  function say(message,failure = false) {
    status.hidden = !message;
    status.textContent = message;
    status.toggleAttribute('data-error',failure);
  }

  function sourceChanged(visual) {
    try { return visual.sourceHash !== visualFingerprint(visualSource(project,visual.kind)); }
    catch { return true; }
  }

  function navigate(next) {
    level = next;
    say('');
    render();
    main.querySelector('h3')?.focus({preventScroll:true});
  }

  function open(visual) {
    draft = undefined;
    selected = visual.id;
    navigate('view');
  }

  function edit(visual) {
    draft = structuredClone(visual);
    draftSource = sourceChanged(visual) ? undefined : visualSource(project,visual.kind);
    editingNode = draft.nodes[0]?.id;
    navigate('edit');
  }

  function create(kind) {
    try {
      const source = visualSource(project,kind);
      if (!source.nodes.length) {
        say(kinds[kind].empty,true);
        return;
      }
      edit(newVisual(source));
      const notes = [
        (source.omitted || source.omittedEdges) && `${source.omitted} items and ${source.omittedEdges} connections exceed the preview limit.`,
        source.unavailable && `${source.unavailable} source records are unavailable or have unresolved anchors or order.`
      ].filter(Boolean);
      if (notes.length) say(notes.join(' '));
    } catch (error) { say(error.message,true); }
  }

  function lockControls() {
    busy = true;
    board.setAttribute('aria-busy','true');
    const controls = [...board.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')];
    controls.forEach(item=>{item.disabled = true;});
    return ()=>{
      busy = false;
      board.removeAttribute('aria-busy');
      controls.forEach(item=>{item.disabled = false;});
    };
  }

  async function suggest() {
    if (busy || !draft || !draftSource) return;
    const source = draftSource;
    const sourceHash = visualFingerprint(source);
    const unlock = lockControls();
    say('Getting a diagram suggestion…');
    try {
      const proposal = await suggestVisual({kind:source.kind,sourceHash});
      if (destroyed || !draft || draftSource !== source) return;
      if (visualFingerprint(visualSource(project,source.kind)) !== sourceHash) {
        throw Error('The source changed. Create a new preview from current project data.');
      }
      draft = {...newVisual(applyVisualProposal(source,proposal),sourceHash),id:draft.id,
        ...(draft.placedTurn === undefined ? {} : {placedTurn:draft.placedTurn})};
      editingNode = draft.nodes[0]?.id;
      render();
      say('Suggestion ready for review.');
    } catch (error) {
      if (!destroyed) say(error?.message || 'The suggestion could not be completed.',true);
    } finally { unlock(); }
  }

  async function store() {
    if (busy || !draft) return;
    if (sourceChanged(draft)) {
      say('Source changed. Create a new visual from the current project data.',true);
      return;
    }
    const saved = structuredClone(draft);
    const next = visuals.some(item=>item.id === saved.id)
      ? visuals.map(item=>item.id === saved.id ? saved : item) : [...visuals,saved];
    if (!validateVisuals(next)) {
      say('Enter a title and labels within their length limits and check the gallery limit.',true);
      return;
    }
    const unlock = lockControls();
    try {
      if (await save(next) === false) throw Error('The project did not accept the save. Refresh it and try again.');
      if (destroyed) return;
      visuals = next;
      open(saved);
      say('Visual saved.');
    } catch (error) {
      if (!destroyed) say(error?.message || 'The visual could not be saved.',true);
    } finally { unlock(); }
  }

  function gallery() {
    const list = element('ul',undefined,{class:'visuals-gallery','aria-label':'Saved visuals'});
    for (const item of visuals) {
      const entry = element('li');
      const label = [item.title,kinds[item.kind].title,sourceChanged(item) && 'Source changed'].filter(Boolean);
      const control = button(label[0],()=>open(item));
      control.className = 'visuals-gallery-item';
      control.append(element('small',label.slice(1).join(' · ')));
      entry.append(control);
      list.append(entry);
    }
    if (!visuals.length) {
      list.append(element('li','No saved visuals yet.',{class:'visuals-empty'}));
    }
    return list;
  }

  function preview(visual,target) {
    const svg = new DOMParser().parseFromString(visualSvg(visual),'image/svg+xml').documentElement;
    target.replaceChildren(svg);
  }

  function inspect(visual) {
    const list = element('dl',undefined,{class:'visuals-sources'});
    for (const item of visual.nodes) {
      list.append(element('dt',item.label));
      list.append(element('dd',join([item.detail,item.origin])));
    }
    const labels = new Map(visual.nodes.map(item=>[item.id,item.label]));
    const connections = element('ul',undefined,{class:'visuals-connections'});
    for (const edge of visual.edges) connections.append(element('li',
      `${labels.get(edge.from)} → ${labels.get(edge.to)}${edge.label ? ' · ' + edge.label : ''}`));
    const details = element('details',undefined,{class:'visuals-inspect'});
    details.append(element('summary','Source items and connections'),list);
    if (visual.edges.length) details.append(connections);
    return details;
  }

  function view(visual) {
    const panel = element('section',undefined,{class:'visuals-detail'});
    panel.append(element('h3',visual.title,{tabindex:'-1'}));
    const changed = sourceChanged(visual);
    panel.append(element('p',changed ? 'Source changed since this visual was saved.' : kinds[visual.kind].source,{class:'visuals-meta'}));
    const viewer = element('div',undefined,{class:'visuals-preview'});
    preview(visual,viewer);
    const actions = element('div',undefined,{class:'visuals-actions'});
    if (changed) actions.append(button('Create from current source',()=>create(visual.kind),true));
    else actions.append(button('Edit visual',()=>edit(visual)));
    actions.append(button('Export SVG',()=>exportVisual(visual)));
    if (place) {
      const insertion = button(visual.placedTurn ? 'Change manuscript placement' : 'Place in manuscript',async()=>{
        if (busy || sourceChanged(visual)) return;
        try {
          busy = insertion.disabled = true;
          const updated = await place(visual);
          if (!destroyed && updated) {
            visuals = visuals.map(item=>item.id === updated.id ? updated : item);
            open(updated);
            say(updated.placedTurn ? 'Visual placed.' : 'Visual removed from the manuscript.');
          }
        } catch (error) { if (!destroyed) say(error?.message || 'The visual could not be placed.',true); }
        finally { busy = insertion.disabled = false; }
      });
      insertion.disabled = changed;
      actions.append(insertion);
    }
    panel.append(viewer,inspect(visual),actions);
    return panel;
  }

  function createPanel() {
    const type = element('select');
    for (const option of availableVisuals(project)) type.append(element('option',option.title,{value:option.kind}));
    type.value = activeKind;
    const hint = element('p',kinds[activeKind]?.source,{class:'visuals-meta'});
    type.onchange = ()=>{
      activeKind = type.value;
      hint.textContent = kinds[activeKind].source;
      say('');
    };
    const panel = element('section',undefined,{class:'visuals-detail visuals-create'});
    panel.append(element('h3','Create visual',{tabindex:'-1'}),field('Visual type',type),hint);
    if (activeKind) panel.append(button('Preview from project data',()=>create(type.value),true));
    return panel;
  }

  function editPanel() {
    const visual = draft;
    const panel = element('section',undefined,{class:'visuals-detail'});
    const form = element('div',undefined,{class:'visuals-fields'});
    const title = element('input',undefined,{maxlength:'100',required:''});
    title.value = visual.title;
    const selection = element('select');
    const label = element('input',undefined,{maxlength:'100',required:''});
    const origin = element('p',undefined,{class:'visuals-meta'});
    const x = element('input',undefined,{type:'number',min:'0',max:'100',step:'1',placeholder:'Auto'});
    const y = element('input',undefined,{type:'number',min:'0',max:'100',step:'1',placeholder:'Auto'});
    const wrap = element('div',undefined,{class:'visuals-preview'});
    function updateInputs() {
      const current = visual.nodes.find(item=>item.id === editingNode);
      label.value = current.label;
      origin.textContent = join([current.detail,current.origin]);
      x.value = current.x ?? '';
      y.value = current.y ?? '';
    }
    for (const item of visual.nodes) selection.append(element('option',item.label,{value:item.id}));
    selection.value = editingNode;
    selection.onchange = ()=>{ editingNode = selection.value; updateInputs(); };
    updateInputs();
    function updatePreview() {
      if (validateVisuals([visual])) {
        preview(visual,wrap);
        confirm.disabled = false;
      } else confirm.disabled = true;
    }
    title.oninput = ()=>{ visual.title = title.value; updatePreview(); };
    label.oninput = ()=>{
      visual.nodes.find(item=>item.id === editingNode).label = label.value;
      selection.selectedOptions[0].textContent = label.value;
      updatePreview();
    };
    for (const [key,input] of [['x',x],['y',y]]) input.oninput = ()=>{
      const current = visual.nodes.find(item=>item.id === editingNode);
      if (!input.value) delete current[key];
      else if (range(input.valueAsNumber)) current[key] = input.valueAsNumber;
      updatePreview();
    };
    preview(visual,wrap);
    const positions = element('div',undefined,{class:'visuals-position'});
    positions.append(field('Horizontal position (0–100)',x),field('Vertical position (0–100)',y));
    form.append(field('Visual title',title),field('Source item',selection),field('Display label',label),origin,positions);
    const content = element('div',undefined,{class:'visuals-edit-sections'});
    content.append(form,wrap);
    const actions = element('div',undefined,{class:'visuals-actions'});
    const confirm = button('Save visual',store,true);
    actions.append(button('Cancel',()=>{
      if (busy) return;
      draft = undefined;
      navigate(selected ? 'view' : 'gallery');
    }),confirm);
    panel.append(element('h3','Review visual',{tabindex:'-1'}),content);
    if (visual.kind === 'stage-plan') panel.append(element('p','Initial positions are automatic. Set positions to record your blocking.',{class:'visuals-meta'}));
    panel.append(inspect(visual),actions);
    if (suggestVisual && draftSource) {
      const alternative = element('details',undefined,{class:'visuals-inspect'});
      alternative.append(element('summary','Suggest a layout with AI'),
        element('p','Sends these diagram labels and details to the selected text model. Review the reduced or rearranged diagram before saving.',{class:'visuals-meta'}),
        button('Request AI suggestion',suggest));
      panel.append(alternative);
    }
    return panel;
  }

  function render() {
    header.replaceChildren(element('h2','Visuals'));
    const actions = element('div',undefined,{class:'visuals-actions'});
    if (returnToProject) actions.append(button(returnLabel,returnToProject));
    if (openArtwork) actions.append(button('Illustration and comics',openArtwork));
    actions.append(button('Create visual',()=>{ if (!busy) navigate('create'); },true));
    header.append(actions);
    const aside = element('aside',undefined,{class:'visuals-list'});
    aside.append(element('h3','Saved visuals'),gallery());
    main.replaceChildren(aside);
    if (level === 'create') main.append(createPanel());
    else if (level === 'edit' && draft) main.append(editPanel());
    else if (selected) {
      const visual = visuals.find(item=>item.id === selected);
      if (visual) main.append(view(visual));
    }
  }

  render();
  return ()=>{destroyed = true; board.remove();};
}
