import {pagedWritingReview} from './writing-review-progress.js';
import {inlineDrafts} from './inline-drafts.js';
import { approvedTheatricalBreakdownItem, isSavedBreakdownFinding, breakdownCategories as categories } from './mode-writing.js';
import { createModeBook, moveScriptGroup, organizerRows, scriptOrganization } from './mode-documents.js';

const types = {
  act: 'Act', scene: 'Scene heading', action: 'Action', speaker: 'Character', dialogue: 'Dialogue',
  parenthetical: 'Parenthetical', transition: 'Transition', direction: 'Stage direction', raw: 'Fountain source'
};
const maxSource = 500_000;
const maxElement = 32_000;
const maxElements = 10_000;
const maxPropLabel = 80;
const newId = () => globalThis.crypto.randomUUID();
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value, limit, min = 0) => typeof value === 'string' && value.length >= min && value.length <= limit;
const id = value => string(value, 128, 1) && /^[A-Za-z0-9_-]+$/.test(value);
const anchorValid = anchor => record(anchor) && id(anchor.elementId) && string(anchor.text,maxElement) &&
  (anchor.quote === undefined && anchor.start === undefined && anchor.end === undefined ||
    string(anchor.quote,600,1) && Number.isSafeInteger(anchor.start) && Number.isSafeInteger(anchor.end) &&
    anchor.start >= 0 && anchor.end <= anchor.text.length && anchor.end === anchor.start + anchor.quote.length &&
    anchor.text.slice(anchor.start,anchor.end) === anchor.quote);
const seconds = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86_400;

export function createTheatricalPayload(medium = 'screenplay') {
  if (medium !== 'screenplay' && medium !== 'stage') throw Error('Choose Screenplay or Stage play.');
  return {medium, elements:[], requirements:[], cues:[], sceneDetails:[], lineEnding:'\n'};
}

export function validateTheatricalPayload(payload) {
  if (!record(payload) || !['screenplay','stage'].includes(payload.medium) ||
      !['\n','\r\n','\r'].includes(payload.lineEnding)) return false;
  const {elements,requirements,cues,sceneDetails} = payload;
  if (!listValid(elements,maxElements,element=>id(element.id) && Object.hasOwn(types,element.type)
    && string(element.text,maxElement) && (element.source === undefined || string(element.source,maxElement)))) return false;
  if (elements.reduce((length,item)=>length + (item.source?.length || 0) + item.text.length,0) > 2 * maxSource) return false;
  if (!listValid(requirements,3000,item=>id(item.id) && categories.includes(item.category) &&
    string(item.name,180,1) && string(item.notes,1000) && string(item.expected,300) && string(item.result,300) &&
    (item.propLabel === undefined || item.category === 'Prop' && string(item.propLabel,maxPropLabel,1) && Boolean(item.propLabel.trim())) &&
    anchorValid(item.evidence))) return false;
  if (!listValid(cues,3000,item=>id(item.id) && categories.includes(item.department) && string(item.number,32,1) &&
    string(item.description,1000,1) && anchorValid(item.go) && (!item.standby || anchorValid(item.standby)))) return false;
  return listValid(sceneDetails,3000,item=>id(item.id) && (item.storyOrder === null ||
    Number.isSafeInteger(item.storyOrder) && item.storyOrder > 0 && item.storyOrder <= 10_000) &&
    typeof item.shoot === 'string' && item.shoot.length <= 1000 && (item.rough === null ||
    Array.isArray(item.rough) && item.rough.length === 2 && item.rough.every(seconds) && item.rough[0] <= item.rough[1]) &&
    (item.measured === null || record(item.measured) && seconds(item.measured.seconds) &&
    string(item.measured.signature,maxSource) && string(item.measured.source,180,1)));
}

function listValid(items,limit,test) {
  return Array.isArray(items) && items.length <= limit && items.every(item=>record(item) && test(item))
    && new Set(items.map(item=>item.id)).size === items.length;
}

const sceneHeading = /^(?:(?:INT|EXT|EST|INT\.?\s*\/\s*EXT|I\s*\/\s*E)(?:\.|\s|\/)|\.(?!\.))/i;
const speakerLine = /[A-Z]/;
const knownTitle = /^(?:title|credit|author(?:s)?|source|draft date|date|contact|copyright|notes):/i;

export function parseFountain(source) {
  if (!string(source,maxSource)) throw Error('Fountain imports are limited to 500,000 characters.');
  const payload = createTheatricalPayload();
  payload.lineEnding = source.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const lines = source.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) || [];
  const content = lines.map(line=>line.replace(/(?:\r\n|\n|\r)$/,''));
  let inDialogue = false, rawClosing, title = knownTitle.test(content[0]?.replace(/^\uFEFF/,'') || '');
  function push(type,text,raw) {
    const last = payload.elements.at(-1);
    if (type === 'raw' && last?.type === 'raw' && last.source.length + raw.length <= maxElement) {
      last.source += raw;
      return;
    }
    payload.elements.push({id:newId(),type,text,source:raw});
  }
  lines.forEach((raw,index)=>{
    const line = content[index].replace(index === 0 ? /^\uFEFF/ : /$^/,'');
    const value = line.trim();
    const following = content[index + 1]?.trim();
    if (rawClosing || value.startsWith('/*') || value.startsWith('[[')) {
      rawClosing ??= value.startsWith('/*') ? '*/' : ']]';
      if (value.includes(rawClosing)) rawClosing = undefined;
      push('raw','',raw);
      return;
    }
    if (title && (!value || knownTitle.test(value) || /^[ \t]/.test(line))) {
      push('raw','',raw);
      title = Boolean(value);
      return;
    }
    title = false;
    if (!value) { inDialogue = false; push('raw','',raw); return; }
    if (/^[#=]|^>.*<$/.test(value)) { inDialogue = false; push('raw','',raw); return; }
    if (sceneHeading.test(value)) {
      inDialogue = false;
      push('scene',value.replace(/^\./,''),raw);
    } else if (value.startsWith('>') || (value === value.toUpperCase() && /\bTO:$/.test(value))) {
      inDialogue = false;
      push('transition',value.replace(/^>\s*/,''),raw);
    } else if (inDialogue) {
      push(value.startsWith('(') && value.endsWith(')') ? 'parenthetical' : 'dialogue',line,raw);
    } else if (value.startsWith('@') || (following && !sceneHeading.test(following) &&
        speakerLine.test(value) && value === value.toUpperCase() && value.length <= 65 && !/[.!?]$/.test(value) && !value.startsWith('!'))) {
      inDialogue = true;
      push('speaker',value.replace(/^@/,''),raw);
    } else {
      push('action',line.replace(/^!/,''),raw);
    }
  });
  if (!validateTheatricalPayload(payload)) throw Error('This Fountain file has too many elements or an oversized line.');
  return payload;
}

function fountainText(element,eol) {
  if (element.source !== undefined) return element.source;
  switch (element.type) {
    case 'raw': return element.text;
    case 'scene': return (sceneHeading.test(element.text) ? '' : '.') + element.text + eol + eol;
    case 'act': return '# ' + element.text + eol + eol;
    case 'speaker': return '@' + element.text + eol;
    case 'dialogue': return element.text + eol + eol;
    case 'parenthetical': return '(' + element.text.replace(/^\(|\)$/g,'') + ')' + eol;
    case 'transition': return '>' + element.text + eol + eol;
    case 'action': return element.text.split(/\r\n|\r|\n/).map(line=>'!' + line).join(eol) + eol + eol;
    default: return element.text + eol + eol;
  }
}

export function exportFountain(payload) {
  if (payload.elements.every(element=>element.source !== undefined)) {
    let source = '';
    for (const element of payload.elements) {
      // An imported terminal line can follow a different scene after a move.
      if (source && element.source && !/[\r\n]$/u.test(source)) source += payload.lineEnding;
      source += element.source;
    }
    return source;
  }
  const eol = payload.lineEnding;
  let output = '';
  let previous;
  for (const element of payload.elements) {
    if (element.type !== 'raw') {
      if (output && !/[\r\n]$/.test(output)) output += eol;
      const continuesDialogue = ['speaker','parenthetical','dialogue'].includes(previous?.type) &&
        ['parenthetical','dialogue'].includes(element.type);
      if (!continuesDialogue && previous?.type !== 'raw' &&
        (previous?.source === undefined || element.source === undefined) && output && !/[\r\n]{2}$/.test(output.replaceAll('\r\n','\n'))) {
        output += eol;
      }
      if (continuesDialogue && previous?.source === undefined && previous?.type === 'dialogue' && output.endsWith(eol + eol)) {
        output = output.slice(0,-eol.length);
      }
    }
    output += fountainText(element,eol);
    previous = element;
  }
  return output;
}

export function scriptScenes(payload) {
  let scene;
  const scenes = [];
  for (const element of payload.elements) {
    if (element.type === 'act') scene = undefined;
    if (element.type === 'scene') {
      scene = {id:element.id,title:element.text,elements:[]};
      scenes.push(scene);
    }
    scene?.elements.push(element);
  }
  return scenes;
}

export function evidenceState(anchor,elements) {
  const element = elements.get(anchor.elementId);
  if (!element || element.type==='raw') return 'Missing passage';
  return element.text === anchor.text ? 'Current' : 'Passage changed';
}

const normalized = value => value.trim().toLocaleLowerCase();
export const continuityItemKey = item => JSON.stringify([item.category,normalized(item.name),
  item.category === 'Prop' && item.propLabel ? normalized(item.propLabel) : '']);
const requirementLabel = item => item.propLabel ? `${item.name} (${item.propLabel})` : item.name;
export const scriptSignature = scene => JSON.stringify(scene.elements.map(({id,type,text})=>[id,type,text]));

function checkContinuity(payload,requirements) {
  const scenes = scriptScenes(payload);
  const order = new Map(payload.sceneDetails.filter(row=>row.storyOrder !== null).map(row=>[row.id,row.storyOrder]));
  const ranks = new Map();
  for (const scene of scenes) {
    const rank = order.get(scene.id);
    if (rank !== undefined) ranks.set(rank,(ranks.get(rank) || 0) + 1);
  }
  const sceneByElement = new Map(scenes.flatMap(scene=>scene.elements.map((element,index)=>[element.id,{scene,index}])));
  const elements = new Map(payload.elements.map(element=>[element.id,element]));
  const ordered = [], statusById = new Map();
  const coverage = {unplaced:0,ambiguous:0,stale:0};
  for (const item of requirements) {
    const address = sceneByElement.get(item.evidence.elementId);
    const rank = address && order.get(address.scene.id);
    const status = evidenceState(item.evidence,elements);
    if (status !== 'Current') {
      coverage.stale++;
      statusById.set(item.id,status);
    } else if (rank === undefined) {
      coverage.unplaced++;
      statusById.set(item.id,'unplaced');
    } else if (ranks.get(rank) !== 1) {
      coverage.ambiguous++;
      statusById.set(item.id,'ambiguous');
    } else {
      ordered.push({item,rank,index:address.index,key:continuityItemKey(item),
        start:item.evidence.start ?? 0,end:item.evidence.end ?? item.evidence.text.length});
    }
  }
  ordered.sort((left,right)=>left.rank - right.rank || left.index - right.index || left.start - right.start);
  const byPassage = new Map(), unresolved = new Set();
  for (const row of ordered) {
    const address = row.item.evidence.elementId + '\0' + row.key;
    const earlier = byPassage.get(address);
    if (earlier && (row.start < earlier.end || row.start === earlier.start)) {
      unresolved.add(earlier.item.id);
      unresolved.add(row.item.id);
    }
    if (!earlier || row.end > earlier.end) byPassage.set(address,row);
  }
  const previous = new Map(), findings = [], checkpoints = [];
  for (const {item,key} of ordered) {
    if (unresolved.has(item.id)) {
      coverage.ambiguous++;
      statusById.set(item.id,'overlappingAnchors');
      previous.delete(key);
      continue;
    }
    statusById.set(item.id,'confirmed');
    const last = previous.get(key);
    const mismatch = Boolean(last && item.expected && normalized(item.expected) !== normalized(last.result));
    checkpoints.push({item,previous:last,mismatch});
    if (mismatch) findings.push({item,previous:last});
    if (item.result) previous.set(key,item);
  }
  return {coverage:{...coverage,compared:checkpoints.length,findings},checkpoints,statusById};
}

export function continuityCoverage(payload,requirements=payload.requirements) {
  const {coverage,checkpoints}=checkContinuity(payload,requirements);
  return requirements===payload.requirements ? coverage : {...coverage,checkpoints};
}

export function cueCallOrder(cue,elements,positions) {
  if (!cue.standby) return 'GO only';
  if ([cue.standby,cue.go].some(point=>evidenceState(point,elements)!=='Current')) return 'Verify anchors';
  const from=positions.get(cue.standby.elementId), to=positions.get(cue.go.elementId);
  if (from<to) return 'Standby before GO';
  if (from>to) return 'Standby after GO';
  if (Number.isSafeInteger(cue.standby.end) && Number.isSafeInteger(cue.go.start) && cue.standby.end<=cue.go.start) return 'Standby before GO';
  if (Number.isSafeInteger(cue.go.end) && Number.isSafeInteger(cue.standby.start) && cue.go.end<=cue.standby.start) return 'Standby after GO';
  return 'Order unresolved within passage';
}

export function scriptReviewCoverage(payload) {
  const scenes=scriptScenes(payload);
  const active=new Map(payload.elements.filter(row=>row.type!=='raw').map(row=>[row.id,row]));
  const positions=new Map(payload.elements.map((row,i)=>[row.id,i]));
  const details=new Map(payload.sceneDetails.map(row=>[row.id,row]));
  const places=new Map(), ranks=new Map();
  for (const scene of scenes) {
    for (const row of scene.elements) if (row.type!=='raw') places.set(row.id,scene.id);
    const rank=details.get(scene.id)?.storyOrder;
    if (rank!=null) ranks.set(rank,(ranks.get(rank) || 0)+1);
  }
  const sceneRows=scenes.map((scene,i)=>{
    const row=details.get(scene.id), order=row?.storyOrder;
    const measured=row?.measured;
    return {id:scene.id,title:scene.title,scriptPosition:i+1,storyOrder:order ?? null,
      orderStatus:order==null?'unplaced':ranks.get(order)>1?'ambiguous':'confirmed',
      rough:row?.rough || null,measurement:measured ? {seconds:measured.seconds,source:measured.source,
        status:measured.signature===scriptSignature(scene)?'current':'stale'} : null};
  });
  const byScene=new Map(sceneRows.map(row=>[row.id,row]));
  function endpoint(point,role) {
    const sceneId=places.get(point.elementId);
    return {role,anchor:point,sceneId,sceneTitle:byScene.get(sceneId)?.title,status:evidenceState(point,active)};
  }
  const cues=payload.cues.map(cue=>{
    const go=endpoint(cue.go,'GO'), standby=cue.standby && endpoint(cue.standby,'Standby');
    return {id:cue.id,number:cue.number,department:cue.department,go,standby,callOrder:cueCallOrder(cue,active,positions),
      crossScene:Boolean(standby?.sceneId && go.sceneId && standby.sceneId!==go.sceneId)};
  });
  const {coverage:continuity,statusById}=checkContinuity(payload,payload.requirements);
  const requirements=payload.requirements.map(item=>{
    const point=endpoint(item.evidence,'Passage');
    return {item,point,status:statusById.get(item.id)};
  });
  const endpoints=cues.flatMap(row=>row.standby?[row.standby,row.go]:[row.go]);
  const measured=sceneRows.filter(row=>row.measurement?.status==='current');
  return {scenes:sceneRows,cues,requirements,continuity,coverage:{
    scenes:sceneRows.length,unplaced:sceneRows.filter(row=>row.orderStatus==='unplaced').length,
    ambiguous:sceneRows.filter(row=>row.orderStatus==='ambiguous').length,
    currentMeasuredScenes:measured.length,staleMeasuredScenes:sceneRows.filter(row=>row.measurement?.status==='stale').length,
    untimedScenes:sceneRows.filter(row=>!row.measurement).length,
    currentMeasuredSeconds:measured.reduce((sum,row)=>sum+row.measurement.seconds,0),
    cues:cues.length,reversedStandbys:cues.filter(row=>row.callOrder==='Standby after GO').length,unresolvedStandbys:cues.filter(row=>row.callOrder==='Order unresolved within passage').length,crossSceneCues:cues.filter(row=>row.crossScene).length,
    endpoints:endpoints.length,currentEndpoints:endpoints.filter(row=>row.status==='Current').length,
    changedEndpoints:endpoints.filter(row=>row.status==='Passage changed').length,missingEndpoints:endpoints.filter(row=>row.status==='Missing passage').length
  }};
}

export const continuityFindings = payload => continuityCoverage(payload).findings;

export const formatOptions = {
  screenplay:['scene','action','speaker','dialogue','parenthetical','transition'],
  stage:['act','scene','direction','speaker','dialogue']
};

function el(name,text,attributes = {}) {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  return node;
}

function button(label,action,className = 'button subtle') {
  const item = el('button',label,{type:'button',class:className});
  item.onclick = action;
  return item;
}

function field(label,control) {
  const wrap = el('div',undefined,{class:'theatrical-field'});
  control.id = 'theatrical-field-' + newId();
  wrap.append(el('label',label,{for:control.id}),control);
  return wrap;
}

function textInput(value = '',maxLength = 180) {
  const input = el('input',undefined,{type:'text',maxlength:maxLength});
  input.value = value;
  return input;
}

function numberInput(value = '',min = 0,max = 86_400,step = 1) {
  const input = el('input',undefined,{type:'number',min,max,step});
  input.value = value;
  return input;
}

function choose(values,value) {
  const list = el('select');
  for (const [key,label] of values) list.append(el('option',label,{value:key}));
  list.value = value;
  return list;
}

function actions(...nodes) {
  const row = el('div',undefined,{class:'theatrical-actions'});
  row.append(...nodes);
  return row;
}

function saveButton(label) {
  return el('button',label,{type:'submit',class:'button primary'});
}

function paragraph(text) {
  return el('p',text,{class:'theatrical-note'});
}

function emptySceneDetails(id) {
  return {id,storyOrder:null,shoot:'',rough:null,measured:null};
}

function replaceEntry(rows,next) {
  return rows.some(item=>item.id === next.id)
    ? rows.map(item=>item.id === next.id ? next : item)
    : [...rows,next];
}

function printProject(title,sections) {
  document.querySelector('.theatrical-print-area')?.remove();
  const page = el('main',undefined,{class:'theatrical-print-area'});
  page.append(el('h1',title));
  for (const section of sections) page.append(section);
  document.body.append(page);
  document.body.classList.add('theatrical-printing');
  window.addEventListener('afterprint',()=>{
    page.remove();
    document.body.classList.remove('theatrical-printing');
  },{once:true});
  window.print();
}

function download(filename,text,mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text],{type:mime + ';charset=utf-8'}));
  const anchor = el('a',undefined,{href:url,download:filename});
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),10_000);
}

function csvCell(value) {
  const text = String(value ?? '');
  return '"' + (/^\s*[=@+\-]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"';
}

export function exportBreakdown(payload) {
  const elements = new Map(payload.elements.map(element=>[element.id,element]));
  const scenes = new Map(scriptScenes(payload).flatMap(scene=>scene.elements.map(element=>[element.id,scene.title])));
  const rows = [['Scene','Category','Item','Expected state','Resulting state','Notes','Passage status','Passage']];
  const hasPropLabels = payload.requirements.some(item=>item.propLabel);
  if (hasPropLabels) rows[0].push('Prop label');
  for (const item of payload.requirements) {
    rows.push([scenes.get(item.evidence.elementId) ?? '',item.category,item.name,item.expected,item.result,item.notes,
      evidenceState(item.evidence,elements),item.evidence.quote || item.evidence.text]);
    if (hasPropLabels) rows.at(-1).push(item.propLabel ?? '');
  }
  return rows.map(row=>row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function mountTheatrical(root,{project,save,requestWritingProposal,view:surface,
  onNavigate,onTargetChange,onAskAgent,initialTarget} = {}) {
  let payload = validateTheatricalPayload(project?.payload) ? project.payload : createTheatricalPayload();
  const startingElement=['element','scene'].includes(initialTarget?.targetKind) &&
    payload.elements.some(item=>item.id === initialTarget.targetId && item.type !== 'raw') ? initialTarget.targetId : undefined;
  const drafts=inlineDrafts('theatrical',project?.id);
  let active = startingElement || drafts.latest() || (surface ? payload.elements.findLast(item=>item.type !== 'raw') :
    payload.elements.find(item=>item.type !== 'raw'))?.id;
  let stageSection = surface ? 'relationships' : 'breakdown', selectedScene, currentRequirement, currentCue, newElementType;
  let editing = !surface || drafts.has(active), scoped = !surface || Boolean(startingElement);
  let pending = false, proposal, proposalRequest;
  const workspace = el('section',undefined,{class:'theatrical-workspace','aria-label':'Theatrical workspace','data-ui':'theatrical'});
  const status = el('p','',{role:'status',class:'theatrical-status'});
  const title = el('h2',project?.title || 'Untitled script');
  const header = el('header',undefined,{class:'theatrical-header'});
  const identity = el('div');
  identity.append(el('p',payload.medium === 'stage' ? 'Stage play' : 'Screenplay',{class:'theatrical-medium'}),title);
  header.append(identity);
  const view = el('div',undefined,{class:'theatrical-grid'});
  workspace.append(header,status,view);
  root.replaceChildren(workspace);

  function report(message = '',error = false) {
    status.textContent = message;
    status.classList.toggle('theatrical-error',error);
  }

  function ask(kind,item,label) {
    return onAskAgent && button('Ask Agent',()=>onAskAgent({targetKind:kind,targetId:item.id,label}),'text-button');
  }

  function focusElement(id,{edit=true,scroll=true} = {}) {
    const item=payload.elements.find(element=>element.id === id && element.type !== 'raw');
    if (!item) return false;
    active=id;
    selectedScene=currentRequirement=currentCue=undefined;
    editing=edit || drafts.has(id);
    scoped=true;
    onTargetChange?.({targetKind:'element',targetId:id,label:item.text.trim().slice(0,80) || types[item.type]});
    render();
    if (scroll) {
      const row=[...root.querySelectorAll('[data-element-id]')].find(entry=>entry.dataset.elementId === id);
      row?.scrollIntoView({block:'nearest'});
      row?.querySelector('button')?.focus({preventScroll:true});
    }
    return true;
  }

  async function commit(next,message) {
    if (!validateTheatricalPayload(next)) {
      report('This change exceeds the script limits. Shorten the text or reduce the number of entries.',true);
      return false;
    }
    if (pending) return false;
    pending = true;
    const origin=surface;
    workspace.setAttribute('aria-busy','true');
    try {
      if (await save(next) === false) throw Error('The save was not accepted. Try again after refreshing the script.');
      payload = next;
      if (!workspace.isConnected) return true;
      if (surface === origin) report(message);
      render();
      return true;
    } catch (error) {
      if (surface === origin) report(error.message || 'Unable to save the script.',true);
      return false;
    } finally {
      pending = false;
      workspace.removeAttribute('aria-busy');
    }
  }

  const filename = (project?.title || 'script').replace(/[^\w.-]+/g,'-').slice(0,90) || 'script';
  const headerActions = actions();
  const file = el('input',undefined,{type:'file',accept:'.fountain,.txt,text/plain',hidden:''});
  file.onchange = async ()=>{
    const chosen = file.files[0];
    file.value = '';
    if (!chosen) return;
    if (payload.elements.length || payload.requirements.length || payload.cues.length) {
      report('Open a new Screenplay project to import a Fountain file.',true);
      return;
    }
    try {
      if (chosen.size > 4 * maxSource) throw Error('This Fountain file is too large to import.');
      const source = await new TextDecoder('utf-8',{ignoreBOM:true,fatal:true}).decode(await chosen.arrayBuffer());
      const imported = parseFountain(source);
      active = imported.elements.find(item=>item.type !== 'raw')?.id;
      await commit(imported,`Imported ${scriptScenes(imported).length} scenes.`);
    } catch (error) { report(error.message,true); }
  };
  if (payload.medium === 'screenplay') headerActions.append(
    button('Import Fountain',()=>file.click()),file,
    button('Export Fountain',()=>download(filename + '.fountain',exportFountain(payload)))
  );
  function printScript() {
    const script = el('article',undefined,{class:'theatrical-printed-script'});
    for (const item of payload.elements) {
      if (item.type !== 'raw') script.append(el(['act','scene'].includes(item.type) ? 'h2' : 'p',item.text,{'data-script-type':item.type}));
    }
    printProject(title.textContent,[script]);
  }
  headerActions.append(button('Print script',printScript));
  header.append(headerActions);

  function insertElement(type,text) {
    const entry = {id:newId(),type,text};
    const elements = [...payload.elements];
    // Keep comments and whitespace following the selected line with that line.
    const index = elements.findIndex(item=>item.id === active);
    let boundary = index + 1;
    while (boundary > 0 && boundary < elements.length && elements[boundary].type === 'raw') boundary++;
    elements.splice(index < 0 ? elements.length : boundary,0,entry);
    return commit({...payload,elements},'Script element added.').then(ok=>{
      if (ok) focusElement(entry.id,{edit:!text,scroll:true});
      return ok;
    });
  }

  function organizer(scenes,scene) {
    const section=el('section',undefined,{class:'mode-organizer','aria-label':'Script organizer'});
    section.append(el('h2','Organizer'));
    const groups=scriptOrganization(payload.elements);
    const controls=type=>({
      open(id){
        onNavigate?.('write');
        focusElement(id,{edit:false});
      },
      async move(id,step){
        const elements=moveScriptGroup(payload.elements,type,id,step);
        if (elements !== payload.elements && await commit({...payload,elements},
          type === 'act' ? 'Act moved in script order.' : 'Scene moved in script order.')) {
          root.querySelector(`[data-organizer-id="${id}"] button`)?.focus({preventScroll:true});
        }
      }
    });
    const acts=groups.filter(item=>item.id);
    if (acts.length) {
      section.append(el('h3','Act order'),organizerRows(acts,controls('act')));
    }
    for (const group of groups) {
      if (!group.entries.length) continue;
      section.append(el('h3',group.id ? group.title : acts.length ? 'Scenes before the first act' : 'Scene order'),
        organizerRows(group.entries,controls('scene')));
    }
    if (!acts.length && !scenes.length) section.append(paragraph('Add a scene in Write to start organizing the script.'));
    if (scenes.length) {
      const timing=el('details',undefined,{class:'mode-structure-controls'});
      timing.append(el('summary','Story order and runs'));
      schedule(timing,scenes,scene);
      section.append(timing);
    }
    return section;
  }

  function relationshipOverview(panel,scenes,map,scene) {
    panel.append(el('h2','Scene relationships'));
    if (!scenes.length) {
      panel.append(paragraph('Add a scene in Write to see who appears and what the scene uses.'));
      return;
    }
    const picker=choose(scenes.map(item=>[item.id,item.title || 'Untitled scene']),scene.id);
    picker.onchange=()=>{
      selectedScene=picker.value;
      render();
      root.querySelector('[data-theatrical-relationship-scene]')?.focus();
    };
    picker.dataset.theatricalRelationshipScene='';
    const sceneControls=actions(field('Scene',picker));
    panel.append(sceneControls);
    const sceneAction=ask('scene',scene,scene.title || 'Untitled scene');
    if (sceneAction) sceneControls.append(sceneAction);
    const sceneIds=new Set(scene.elements.map(item=>item.id));
    const cast=new Map(), requirements=[], cues=[];
    for (const item of scene.elements) {
      if (item.type === 'speaker' && item.text.trim()) {
        const name=normalized(item.text);
        if (!cast.has(name)) cast.set(name,item);
      }
    }
    for (const item of payload.requirements) {
      if (sceneIds.has(item.evidence.elementId)) requirements.push(item);
    }
    for (const item of payload.cues) {
      if (sceneIds.has(item.standby?.elementId)) cues.push({item,role:'Standby'});
      if (sceneIds.has(item.go.elementId)) cues.push({item,role:'GO'});
    }
    function link(anchorValue,label,description) {
      const row=el('li',undefined,{class:'mode-relation'});
      row.append(el('strong',label),paragraph(description),evidenceLink(anchorValue,map));
      return row;
    }
    const empty=[];
    for (const [label,related] of [
      ['Speaking characters',[...cast.values()].map(item=>link(anchor(item),item.text,'Speaks in this scene'))],
      ['Set and locations',requirements.filter(item=>item.category === 'Set').map(item=>link(item.evidence,item.name,item.category))],
      ['Production requirements',requirements.filter(item=>item.category !== 'Set').map(item=>link(item.evidence,requirementLabel(item),item.category))],
      ['Cues',cues.map(({item,role})=>link(role === 'GO' ? item.go : item.standby,`${item.department} ${item.number}`,role))]
    ]) {
      if (related.length) {
        panel.append(el('h3',label));
        const list=el('ul',undefined,{class:'mode-relation-list'});
        list.append(...related);
        panel.append(list);
      } else empty.push(label);
    }
    if (empty.length) {
      const details=el('details');
      details.append(el('summary',empty.length+' empty '+(empty.length===1?'category':'categories')),paragraph(empty.join(' · ')));
      panel.append(details);
    }
  }

  function render() {
    const scenes = scriptScenes(payload);
    const content = payload.elements.filter(item=>item.type !== 'raw');
    if (!content.some(item=>item.id === active)) active = (surface ? content.at(-1) : content[0])?.id;
    const map = new Map(payload.elements.map(item=>[item.id,item]));
    const scene = scenes.find(item=>item.id === selectedScene) ?? scenes.find(item=>item.elements.some(element=>element.id === active)) ?? scenes[0];
    workspace.dataset.modeView=surface || 'standalone';
    if (surface === 'book') {
      view.replaceChildren(actions(button('Print script',printScript,'text-button')),createModeBook({title:project.title,entries:content,
        empty:'Write or import a script to read it here.',script:true}));
      return;
    }
    if (surface === 'board') {
      view.replaceChildren(organizer(scenes,scene));
      return;
    }
    const source = el('section',undefined,{class:'theatrical-script','aria-labelledby':'theatrical-script-title'});
    const sidebar = el('aside',undefined,{class:'theatrical-sidebar','aria-label':'Script tools'});
    const rowList = el('div',undefined,{class:'theatrical-elements'});
    const sourceHead = el('h3','Script',{id:'theatrical-script-title'});
    const choices = formatOptions[payload.medium];
    const defaultType = surface ? (payload.medium === 'stage' ? 'direction' : 'action') :
      payload.medium === 'stage' && !content.length ? 'act' : 'scene';
    const nextType = choose(choices.map(key=>[key,types[key]]),choices.includes(newElementType) ? newElementType : defaultType);
    nextType.onchange = ()=>{ newElementType = nextType.value; };
    source.append(sourceHead,actions(field('New element type',nextType),button('Add element',()=>{
      void insertElement(nextType.value,'').then(ok=>{ if (ok) root.querySelector('.theatrical-editor textarea')?.focus(); });
    })),rowList);
    if (content.length === 0) rowList.append(paragraph(payload.medium === 'stage'
      ? 'Add an act or scene to begin your stage play.'
      : 'Import a Fountain file or add a scene heading to start your screenplay.'));
    for (const item of content) {
      const row = el('div',undefined,{class:'theatrical-element','data-script-type':item.type,'data-element-id':item.id});
      const label = button('',()=>{
        focusElement(item.id,{scroll:false});
        root.querySelector('.theatrical-editor textarea')?.focus();
      },'theatrical-select-element');
      label.append(el('span',types[item.type],{class:'theatrical-kind'}),el('span',item.text || 'Empty element',{class:'theatrical-element-text'}));
      label.setAttribute('aria-pressed',String(active === item.id && scoped));
      row.append(label);
      if (drafts.has(item.id) && !(active===item.id && editing)) row.append(el('span','Unsaved draft'));
      if (active === item.id && editing) row.append(elementEditor(item,content));
      rowList.append(row);
    }

    if (surface === 'write') {
      view.replaceChildren(source);
      return;
    }
    const navigation = el('div',undefined,{class:'theatrical-tool-nav',role:'group','aria-label':'Script tools'});
    const sections = surface === 'graph'
      ? [['relationships','Relationships'],['breakdown','Breakdown']]
      : [['breakdown','Breakdown'],['schedule','Timing & order']];
    if (payload.medium === 'stage') sections.push(['cues','Cue sheet']);
    sections.push(['review','Script review']);
    for (const [key,label] of sections) {
      const tab = button(label,()=>{ stageSection = key; render(); root.querySelector(`[data-script-tool="${key}"]`)?.focus(); });
      tab.setAttribute('aria-pressed',String(stageSection === key));
      tab.dataset.scriptTool = key;
      navigation.append(tab);
    }
    sidebar.append(navigation);
    if (stageSection === 'relationships') relationshipOverview(sidebar,scenes,map,scene);
    else if (stageSection === 'breakdown') breakdown(sidebar,map,scene);
    else if (stageSection === 'schedule') schedule(sidebar,scenes,scene);
    else if (stageSection === 'review') scriptReview(sidebar,map);
    else cueSheet(sidebar,map);
    if (surface === 'graph') view.replaceChildren(sidebar);
    else view.replaceChildren(source,sidebar);
  }

  function elementEditor(item,content) {
    const form = el('form',undefined,{class:'theatrical-editor'});
    const textarea = el('textarea',undefined,{rows:3,maxlength:maxElement});
    textarea.value = item.text;
    const type = choose(formatOptions[payload.medium].map(key=>[key,types[key]]),item.type);
    const controls = actions(saveButton('Save element'));
    for (const [step,label] of [[-1,'Move earlier'],[1,'Move later']]) {
      const other = content[content.findIndex(entry=>entry.id === item.id) + step];
      const move = button(label,()=>{
        if (!other) return;
        const elements = [...payload.elements];
        const from = elements.indexOf(item), to = elements.indexOf(other);
        [elements[from],elements[to]] = [elements[to],elements[from]];
        // Reordered chunks are serialized with typed separators.
        const moved = elements.map(element=>element.id === item.id || element.id === other.id ? {...element,source:undefined} : element);
        void commit({...payload,elements:moved},'Script order updated.');
      });
      move.disabled = !other;
      controls.append(move);
    }
    controls.append(button('Remove element',async ()=>{
      const confirmed = window.confirm('Remove this script element? Linked cues and breakdown entries will be marked missing.');
      if (!confirmed) return;
      const elements = payload.elements.filter(element=>element.id !== item.id);
      await commit({...payload,elements},'Element removed.');
    }));
    const indicator=el('div','Unsaved draft',{role:'status'});
    drafts.bind(item.id,{type,text:textarea},indicator);
    controls.append(button('Discard edit',()=>{
      if (drafts.has(item.id) && !window.confirm('Discard this element draft and restore the saved text?')) return;
      drafts.clear(item.id);
      editing=false;
      render();
    }));
    form.append(indicator,field('Element type',type),field('Script text',textarea),controls);
    form.onsubmit = event=>{
      event.preventDefault();
      if (textarea.value === item.text && type.value === item.type) return;
      if (!drafts.confirmSave(item.id,{type:item.type,text:item.text})) return;
      const submitted={type:type.value,text:textarea.value};
      const elements = replaceEntry(payload.elements,{id:item.id,...submitted});
      void commit({...payload,elements},'Script element saved.').then(ok=>{
        if (ok) { drafts.finishSave(item.id,submitted); if (workspace.isConnected) render(); }
      });
    };
    return form;
  }

  const anchor = element=>({elementId:element.id,text:element.text});
  function evidenceLink(anchorValue,map,caption='Show passage') {
    const element = map.get(anchorValue.elementId);
    const state = evidenceState(anchorValue,map);
    const label = el('span',state,{class:state === 'Current' ? 'theatrical-note' : 'theatrical-warning'});
    const wrap = el('div',undefined,{class:'theatrical-evidence'});
    if (element && element.type!=='raw') wrap.append(button(caption,()=>{
      if (surface && surface !== 'write') onNavigate?.('write');
      focusElement(element.id);
      const editor=root.querySelector('.theatrical-editor textarea');
      editor?.focus({preventScroll:true});
      if (!drafts.has(element.id) && state === 'Current' && anchorValue.quote) editor?.setSelectionRange(anchorValue.start,anchorValue.end);
    },'text-button'));
    if (anchorValue.quote) wrap.append(el('blockquote',anchorValue.quote));
    wrap.append(label);
    return wrap;
  }

  function scriptReview(panel,map) {
    const {scenes,cues,requirements,continuity,coverage}=scriptReviewCoverage(payload);
    const count=(n,one,many=one+'s')=>`${n} ${n===1?one:many}`;
    panel.append(el('h2','Whole-script review'),paragraph(`${count(coverage.scenes,'scene')} · ${count(requirements.length,'production requirement')} · ${count(coverage.cues,'cue')}`));
    if (!scenes.length && !cues.length && !requirements.length) {
      panel.append(paragraph('Add a scene heading in Write to begin checking the script.'));
      return;
    }
    // Materialize records only when their group is open and page large reports.
    function group(title,summary,rows,renderRow) {
      const section=el('section',undefined,{class:'theatrical-review-group'});
      section.append(el('h3',title),paragraph(summary));
      if (rows.length) {
        const detail=el('details'), body=el('div');
        let count=0;
        const more=button('Show more',load);
        function load() {
          for (const row of rows.slice(count,count+12)) body.append(renderRow(row));
          count=Math.min(count+12,rows.length);
          more.hidden=count===rows.length;
        }
        detail.append(el('summary',`Show ${rows.length} ${rows.length===1?'record':'records'}`),body,more);
        detail.ontoggle=()=>{ if (detail.open && !count) load(); };
        section.append(detail);
      }
      panel.append(section);
    }
    function record(name,description) {
      const node=el('article',undefined,{class:'theatrical-record'});
      node.append(el('strong',name),paragraph(description));
      return node;
    }
    group('Production continuity',
      `${continuity.compared} of ${requirements.length} requirements in confirmed story order · ${count(continuity.findings.length,'state mismatch','state mismatches')}`,
      [...continuity.findings.map(finding=>({finding})),...requirements.filter(row=>row.status!=='confirmed')],row=>{
        if (row.finding) {
          const {previous,item}=row.finding;
          const node=record(requirementLabel(item),`Previously “${previous.result}”. This passage expects “${item.expected}”.`);
          node.append(evidenceLink(previous.evidence,map),evidenceLink(item.evidence,map));
          return node;
        }
        const desc={ambiguous:'Scenes share a story position',unplaced:'Story position is unassigned',
          overlappingAnchors:'Same-item evidence overlaps within this passage'}[row.status] || row.status;
        const node=record(requirementLabel(row.item),desc);
        node.append(evidenceLink(row.item.evidence,map));
        return node;
      });
    // A cue with no assigned standby has just one expected endpoint.
    group('Cue anchors',
      `${coverage.currentEndpoints} of ${coverage.endpoints} endpoints current · ${coverage.changedEndpoints} changed · ${coverage.missingEndpoints} missing · ${count(coverage.crossSceneCues,'cross-scene cue')} · ${count(coverage.reversedStandbys,'standby','standbys')} after GO`,
      cues.toSorted((a,b)=>Number([b.go,b.standby].some(x=>x && x.status!=='Current'))-Number([a.go,a.standby].some(x=>x && x.status!=='Current'))),row=>{
        const node=record(`${row.department} ${row.number}`,row.callOrder+(row.crossScene?' · Cross-scene cue':''));
        for (const point of [row.standby,row.go].filter(Boolean)) {
          node.append(el('span',`${point.role} · ${point.sceneTitle || 'Unplaced'}`,{class:'theatrical-kind'}),evidenceLink(point.anchor,map));
        }
        return node;
      });
    function openSceneTiming(id) {
      selectedScene=id;
      onNavigate?.('board');
      render();
      const control=root.querySelector('details.mode-structure-controls');
      if (control) {
        control.open=true;
        control.querySelector('summary')?.focus();
      }
    }
    group('Story order',
      `${coverage.scenes-coverage.ambiguous-coverage.unplaced} of ${coverage.scenes} scenes in confirmed story order · ${coverage.ambiguous} tied · ${coverage.unplaced} unplaced`,
      scenes.filter(row=>row.orderStatus!=='confirmed'),row=>{
        const node=record(row.title || 'Untitled scene', row.orderStatus==='ambiguous'?`Shares story position ${row.storyOrder}.`:'Story position is unassigned.');
        node.append(button('Edit story order',()=>openSceneTiming(row.id),'text-button'));
        return node;
      });
    group('Read-through timing',
      `${coverage.currentMeasuredScenes} of ${coverage.scenes} current measurements · ${coverage.currentMeasuredSeconds.toFixed(1)} seconds measured · ${coverage.staleMeasuredScenes} stale · ${coverage.untimedScenes} untimed`,
      scenes,row=>{
        const measured=row.measurement;
        const node=record(row.title || 'Untitled scene',measured?`${measured.seconds}s · ${measured.source} · ${measured.status==='current'?'Current':'Script changed since read-through'}`:
          row.rough?`Rough estimate ${row.rough[0]}–${row.rough[1]}s. No read-through recorded.`:'No read-through recorded.');
        node.append(button(measured ? 'Update read-through' : 'Record read-through',()=>openSceneTiming(row.id),'text-button'));
        return node;
      });
  }

  function breakdown(panel,map,scene) {
    panel.append(el('h3','Continuity breakdown'));
    const {findings,compared,unplaced,ambiguous,stale} = continuityCoverage(payload);
    if (payload.requirements.length) {
      panel.append(paragraph([
        `${compared} current breakdown ${compared === 1 ? 'item' : 'items'} in confirmed story order`,
        unplaced ? `${unplaced} without story order` : '',
        ambiguous ? `${ambiguous} with ambiguous order or overlapping passages` : '',
        stale ? `${stale} with changed or missing passages` : ''
      ].filter(Boolean).join(' · ')));
    }
    if (findings.length) {
      const notices = el('section',undefined,{class:'theatrical-findings','aria-label':'Continuity findings'});
      for (const {item,previous} of findings) {
        const finding = el('div',undefined,{class:'theatrical-finding'});
        finding.append(el('strong',requirementLabel(item) + ' · state mismatch'),
          paragraph(`Previous passage leaves it “${previous.result}”. This passage expects “${item.expected}”.`));
        for (const [name,entry] of [['Previous passage',previous],['Current passage',item]]) {
          finding.append(el('span',name,{class:'theatrical-kind'}),evidenceLink(entry.evidence,map));
        }
        notices.append(finding);
      }
      panel.append(notices);
    }
    const eligible = [...map.values()].filter(item=>item.type !== 'raw' && item.text.trim());
    if (eligible.length) panel.append(discloseRecordForm('Add breakdown item',currentRequirement,form=>breakdownForm(form,map,eligible)));
    else panel.append(paragraph('Write or import a passage to link a breakdown item.'));
    if (payload.requirements.length) panel.append(button('Export breakdown CSV',()=>download(filename + '-breakdown.csv',exportBreakdown(payload),'text/csv')));
    for (const item of payload.requirements) {
      const row = el('section',undefined,{class:'theatrical-record'});
      row.append(el('h4',requirementLabel(item)),paragraph(item.category + (item.notes ? ' · ' + item.notes : '')),
        evidenceLink(item.evidence,map));
      const controls = actions(button('Remove',()=>{ void commit({...payload,requirements:payload.requirements.filter(entry=>entry.id !== item.id)},'Breakdown item removed.'); }));
      if (eligible.length) controls.prepend(button('Edit',()=>{ currentRequirement = item.id; render(); root.querySelector('.production-record-form input')?.focus(); }));
      const action=ask('requirement',item,requirementLabel(item));
      if (action) controls.prepend(action);
      row.append(controls);
      panel.append(row);
    }
    if (requestWritingProposal && scene?.title.trim()) panel.append(breakdownProposal(scene));
  }

  function breakdownProposal(scene) {
    const section=el('section',undefined,{class:'theatrical-record','aria-label':'AI scene breakdown'});
    section.append(el('h4','AI scene breakdown'),paragraph(`The selected model receives only the saved elements of “${scene.title}”.`));
    const review=pagedWritingReview(project.id,'theatrical-breakdown',scene.id);
    const run=button('Suggest breakdown items',async()=>{
      try {
        const selection={sceneId:scene.id};
        const controller=new AbortController();
        proposalRequest=controller;
        run.disabled=true;
        cancel.disabled=false;
        discard.hidden=true;
        report('Preparing scene breakdown…');
        try {
          const result=await review.run({project:{...project,payload},selection,signal:controller.signal,requestWritingProposal,
            status:(page,count)=>report(`Reviewing scene page ${page+1} of ${count}…`)});
          if (!workspace.isConnected || controller.signal.aborted) return;
          proposal=result;
          review.clear();
          proposalRequest=undefined;
          report('Scene breakdown ready for review.');
          render();
        } finally {
          if (proposalRequest === controller) proposalRequest=undefined;
          run.disabled=false;
          if (run.isConnected) void refreshResume();
          cancel.disabled=true;
          if (workspace.isConnected && !run.isConnected && controller.signal.aborted) render();
        }
      } catch (error) {
        if (workspace.isConnected && error.name !== 'AbortError') report(error.message,true);
      }
    },'button primary');
    const cancel=button('Cancel breakdown',()=>{
      proposalRequest?.abort();
      report('Scene breakdown canceled.');
    });
    run.disabled=Boolean(proposalRequest);
    cancel.disabled=!proposalRequest;
    const discard=button('Discard saved breakdown',()=>{
      review.clear();
      run.textContent='Suggest breakdown items';
      discard.hidden=true;
    });
    discard.hidden=true;
    async function refreshResume() {
      const saved=await review.resume({...project,payload});
      if (!section.isConnected || proposalRequest) return;
      run.textContent=saved?'Resume scene breakdown':'Suggest breakdown items';
      discard.hidden=!saved;
    }
    section.append(actions(run,cancel,discard));
    if (review.receipt()) void refreshResume();
    if (proposal?.selection.sceneId !== scene.id) return section;
    if (!proposal.findings.length) section.append(paragraph('The model returned no grounded breakdown items.'));
    for (const finding of proposal.findings) {
      const card=el('article',undefined,{class:'theatrical-record'});
      card.append(el('strong',`${finding.category} · ${finding.name}`),el('blockquote',finding.quote));
      if (finding.notes) card.append(paragraph(finding.notes));
      if (finding.expected) card.append(paragraph(`Expected state: ${finding.expected}`));
      if (finding.result) card.append(paragraph(`Resulting state: ${finding.result}`));
      const exists=isSavedBreakdownFinding(payload,proposal.scope,finding);
      if (!exists) card.append(button('Approve breakdown item',()=>{
        try {
          void commit(approvedTheatricalBreakdownItem(payload,proposal.scope,finding,newId()),'Breakdown item approved.');
        } catch (error) { report(error.message,true); }
      }));
      section.append(card);
    }
    section.append(button('Dismiss breakdown',()=>{proposal=undefined;render();}));
    return section;
  }

  function breakdownForm(panel,map,eligible) {
    panel.append(paragraph('Set scene order under Timing & order to check item states in story order.'));
    const entry = payload.requirements.find(item=>item.id === currentRequirement);
    const form = el('form',undefined,{class:'theatrical-form'});
    const category = choose(categories.map(key=>[key,key]),entry?.category || 'Prop');
    const name = textInput(entry?.name);
    name.required = true;
    const propLabel = textInput(entry?.propLabel,maxPropLabel);
    const propField = field('Prop label (optional)',propLabel);
    const propHelp = paragraph('Give each distinct prop with the same name a different label. Reuse the label in every appearance of that prop.');
    propHelp.id = `${propLabel.id}-help`;
    propLabel.setAttribute('aria-describedby',propHelp.id);
    const updatePropField = ()=>{ propField.hidden=propHelp.hidden=category.value!=='Prop'; };
    category.onchange = updatePropField;
    updatePropField();
    const expected = textInput(entry?.expected,300), result = textInput(entry?.result,300), notes = textInput(entry?.notes,1000);
    const passage = choosePassage(passageChoices(eligible),entry?.evidence,active,map);
    if (!passage.value && !entry) passage.value = eligible[0].id;
    passage.required = true;
    const controls = actions(saveButton(entry ? 'Save breakdown item' : 'Add breakdown item'));
    if (entry) controls.append(button('Cancel edit',()=>{ currentRequirement = undefined; render(); }));
    form.append(field('Category',category),field('Item',name),propField,propHelp,field('Evidence passage',passage),field('Expected state',expected),
      field('Resulting state',result),field('Notes',notes),controls);
    form.onsubmit = event=>{
      event.preventDefault();
      const evidence = pickedAnchor(passage,map,entry?.evidence);
      if (!evidence) return;
      const item = {...entry,id:entry?.id ?? newId(),category:category.value,name:name.value.trim(),evidence,
        expected:expected.value.trim(),result:result.value.trim(),notes:notes.value.trim()};
      const label = propLabel.value.trim();
      if (item.category==='Prop' && label) item.propLabel=label;
      else delete item.propLabel;
      currentRequirement = undefined;
      void commit({...payload,requirements:replaceEntry(payload.requirements,item)},'Breakdown item saved.');
    };
    panel.append(form);
  }

  function passageChoices(elements) {
    return elements.map((element,index)=>[element.id,`${index+1}. ${types[element.type]} · ${element.text.replace(/\s+/g,' ').slice(0,75)}`]);
  }

  const savedAnchorOption='@saved';
  function choosePassage(choices,saved,fallback,map) {
    if (!saved) return choose(choices,fallback);
    const recorded=(saved.quote || saved.text).replace(/\s+/g,' ').slice(0,75);
    return choose([[savedAnchorOption,`Keep saved anchor · ${evidenceState(saved,map)} · ${recorded}`],...choices],savedAnchorOption);
  }

  function pickedAnchor(select,map,saved) {
    if (select.value===savedAnchorOption) return saved;
    const element=map.get(select.value);
    return element && anchor(element);
  }

  function schedule(panel,scenes,scene) {
    panel.append(el('h3','Timing & order'));
    if (!scene) {
      panel.append(paragraph('Add a scene heading to record its story order or timing.'));
      return;
    }
    const details = payload.sceneDetails.find(item=>item.id === scene.id) || emptySceneDetails(scene.id);
    const sceneSelect = choose(scenes.map((item,index)=>[item.id,`${index+1}. ${item.title || 'Untitled scene'}`]),scene.id);
    sceneSelect.onchange = ()=>{ selectedScene = sceneSelect.value; render(); root.querySelector('[data-timing-scene]')?.focus(); };
    sceneSelect.dataset.timingScene = '';
    const storyOrder = numberInput(details.storyOrder ?? '',1,10_000);
    const shoot = textInput(details.shoot,1000);
    const lower = numberInput(details.rough?.[0] ?? '',0,86_400,.1), upper = numberInput(details.rough?.[1] ?? '',0,86_400,.1);
    const measured = numberInput(details.measured?.seconds ?? '',0,86_400,.1), measurementSource = textInput(details.measured?.source);
    const form = el('form',undefined,{class:'theatrical-form'});
    const numbers = actions(field('Minimum estimate (sec)',lower),field('Maximum estimate (sec)',upper));
    const measuredIsCurrent = details.measured?.signature === scriptSignature(scene);
    if (details.measured && !measuredIsCurrent) {
      form.append(el('p','The script changed after the read-through. Enter a new time to refresh it.',{class:'theatrical-warning'}));
      measured.value = '';
      measurementSource.value = '';
    }
    form.append(field('Scene in script order',sceneSelect),field('Position in story order',storyOrder),
      field('Shoot placements',shoot),numbers,field('Read-through duration (sec)',measured),
      field('Measurement source',measurementSource),saveButton('Save timing and order'));
    form.onsubmit = event=>{
      event.preventDefault();
      const rough = lower.value || upper.value ? [lower.valueAsNumber,upper.valueAsNumber] : null;
      const measuredSeconds = measured.value ? measured.valueAsNumber : undefined;
      if (rough && (!rough.every(seconds) || rough[0] > rough[1])) return report('Enter both estimates with the minimum first.',true);
      if (measuredSeconds !== undefined && !measurementSource.value.trim()) return report('Give the read-through measurement a source.',true);
      const next = {...details,storyOrder:storyOrder.value ? storyOrder.valueAsNumber : null,shoot:shoot.value.trim(),rough,
        measured:measuredSeconds === undefined ? measuredIsCurrent ? null : details.measured :
          {seconds:measuredSeconds,source:measurementSource.value.trim(),signature:scriptSignature(scene)}};
      void commit({...payload,sceneDetails:replaceEntry(payload.sceneDetails,next)},'Scene timing and order saved.');
    };
    panel.append(form);
    const activeScenes = new Map(scenes.map(item=>[item.id,item]));
    const timed = payload.sceneDetails.filter(item=>item.measured && activeScenes.has(item.id) &&
      scriptSignature(activeScenes.get(item.id)) === item.measured.signature);
    if (timed.length) panel.append(paragraph(`Measured coverage · ${timed.length} of ${scenes.length} scenes · ${timed.reduce((sum,item)=>sum+item.measured.seconds,0).toFixed(1)} sec`));
  }

  function discloseRecordForm(label,editing,renderForm) {
    const section=el('details',undefined,{class:'production-record-form'});
    section.open=Boolean(editing);
    section.append(el('summary',editing ? 'Edit saved item' : label));
    renderForm(section);
    return section;
  }

  function cueSheet(panel,map) {
    panel.append(el('h3','Cue sheet'));
    const usable = [...map.values()].filter(item=>item.type !== 'raw' && item.text.trim());
    if (usable.length) panel.append(discloseRecordForm('Add cue',currentCue,form=>cueForm(form,map,usable)));
    else panel.append(paragraph('Add a line or stage direction to use as a cue.'));
    if (payload.cues.length) panel.append(button('Print cue sheet',()=>{
      const sheet = el('section',undefined,{class:'theatrical-printed-cues'});
      sheet.append(el('h2','Cue sheet'));
      for (const entry of payload.cues) {
        const row = el('section');
        row.append(el('h3',`${entry.department} ${entry.number}`),el('p',entry.description));
        for (const [name,value] of [['Standby',entry.standby],['GO',entry.go]]) {
          if (value) row.append(el('p',`${name} · ${value.quote || value.text} (${evidenceState(value,map)})`));
        }
        sheet.append(row);
      }
      printProject(title.textContent,[sheet]);
    }));
    const sceneNames=new Map(scriptScenes(payload).flatMap((scene,index)=>scene.elements.map(element=>[element.id,'Scene '+(index+1)])));
    for (const item of payload.cues) {
      const row = el('section',undefined,{class:'theatrical-record'});
      row.append(el('h4',`${item.department} ${item.number}`),paragraph(item.description));
      for (const [label,point] of [['Standby',item.standby],['GO',item.go]]) {
        if (point) {
          const at=sceneNames.get(point.elementId);
          const excerpt=point.quote || point.text.trim();
          row.append(el('span',label,{class:'theatrical-kind'}));
          if (!point.quote && excerpt) row.append(el('blockquote',excerpt.length>150 ? excerpt.slice(0,147)+'…' : excerpt,{class:'cue-anchor-copy'}));
          row.append(evidenceLink(point,map,at ? at+' passage' : 'Show passage'));
        } else if (label==='Standby') {
          row.append(el('p','No standby recorded.',{class:'theatrical-note'}));
        }
      }
      const controls = actions(button('Remove',()=>{ void commit({...payload,cues:payload.cues.filter(entry=>entry.id !== item.id)},'Cue removed.'); }));
      if (usable.length) controls.prepend(button('Edit',()=>{ currentCue = item.id; render(); root.querySelector('.production-record-form input')?.focus(); }));
      const action=ask('cue',item,`${item.department} ${item.number}`);
      if (action) controls.prepend(action);
      row.append(controls);
      panel.append(row);
    }
  }

  function cueForm(panel,map,usable) {
    const existing = payload.cues.find(item=>item.id === currentCue);
    const number = textInput(existing?.number,32), description = textInput(existing?.description,1000);
    const department = choose(categories.map(key=>[key,key]),existing?.department || 'Lighting');
    const choices = passageChoices(usable);
    const standby = choosePassage([['','None'],...choices],existing?.standby,'',map);
    const go = choosePassage(choices,existing?.go,active || choices[0][0],map);
    if (!go.value && !existing) go.value = choices[0][0];
    number.required = description.required = go.required = true;
    const form = el('form',undefined,{class:'theatrical-form'});
    const controls = actions(saveButton(existing ? 'Save cue' : 'Add cue'));
    if (existing) controls.append(button('Cancel edit',()=>{ currentCue = undefined; render(); }));
    form.append(actions(field('Department',department),field('Cue number',number)),field('Description or blocking note',description),
      field('Standby passage',standby),field('GO passage',go),controls);
    form.onsubmit = event=>{
      event.preventDefault();
      const trigger = pickedAnchor(go,map,existing?.go);
      if (!trigger) return;
      const wait = pickedAnchor(standby,map,existing?.standby);
      const entry = {id:existing?.id ?? newId(),department:department.value,number:number.value.trim(),description:description.value.trim(),go:trigger};
      if (wait) entry.standby = wait;
      if (payload.cues.some(item=>item.id !== entry.id && item.department === entry.department &&
        normalized(item.number) === normalized(entry.number))) return report('This department already has that cue number.',true);
      currentCue = undefined;
      void commit({...payload,cues:replaceEntry(payload.cues,entry)},'Cue saved.');
    };
    panel.append(form);
  }

  render();
  const dispose=()=>{ proposalRequest?.abort(); workspace.remove(); };
  dispose.setView=next=>{
    if (surface === next) return;
    surface=next;
    report();
    render();
  };
  dispose.focusTarget=id=>focusElement(id,{edit:false});
  dispose.clearTarget=()=>{
    active=undefined;
    editing=scoped=false;
    render();
  };
  dispose.insertText=text=>insertElement(newElementType || (payload.medium === 'stage' ? 'direction' : 'action'),text);
  return dispose;
}
