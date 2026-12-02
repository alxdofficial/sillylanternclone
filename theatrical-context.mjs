import { createHash } from 'node:crypto';
import { z } from 'zod';
import { continuityCoverage, continuityItemKey, scriptReviewCoverage, cueCallOrder, evidenceState, scriptScenes, scriptSignature, formatOptions } from './public/theatrical.js';

const collections = ['outline','elements','element','beats','cues','cue','requirements','requirement','continuity','timing','review'];
const beatTypes = new Set(['action','direction','dialogue','transition']);
export const theatricalReadSchema = z.strictObject({
  collection:z.enum(collections),
  id:z.string().min(1).max(128).optional(),
  query:z.string().trim().min(1).max(160).optional(),
  wholeScript:z.boolean().optional(),
  throughId:z.string().min(1).max(128).optional(),
  offset:z.number().int().min(0).max(1_000_000).optional()
});
export const theatricalReadDescription = 'Read saved script records. Page outline for acts and scenes. elements lists script elements. beats pages action, stage direction, dialogue and transition sources in audience order, with governing speakers and source versions. Use a scene or act ID for elements or beats, omit ID for the current scene or act, or omit ID and set wholeScript to true for the entire script. A project-level target searches the whole script by default. For beats, set throughId to the last element the audience has reached (inclusive). element takes an element ID and pages its exact words by character offset. cues and requirements list records for a scene (omit ID for the whole script). cue and requirement open production records and source anchors. continuity with a requirement ID pages its same-item state chain (using prop labels when present) in confirmed story order. Omit ID for whole-script findings and coverage gaps. timing with a scene ID shows that scene. Omit ID for script totals and per-scene timings. Optional query filters outline, elements, beats, cues and requirements. Use nextOffset to resume any paged read. review gives whole-script coverage and paginated cue, continuity, order and timing observations. Cue callOrder uses running script order. Raw Fountain material is withheld.';
const digest = text => createHash('sha256').update(text).digest('hex');
const cleanName = value => value.trim().toLocaleLowerCase();
const unavailable = () => ({error:'This script record is unavailable. Use a listed ID and its matching collection.'});
const fail = (message,status) => { throw Object.assign(new Error(message),{status}); };

function indexScript(payload) {
  const elements = new Map(payload.elements.map(row=>[row.id,row]));
  const scenes = scriptScenes(payload);
  const byScene = new Map(scenes.map(scene=>[scene.id,scene]));
  const details = new Map(payload.sceneDetails.map(row=>[row.id,row]));
  const sceneFor = new Map();
  const actFor = new Map();
  const ranks = new Map();
  let act;
  for (const row of payload.elements) {
    if (row.type === 'act') act = row;
    if (act) actFor.set(row.id,act);
  }
  for (const [i,scene] of scenes.entries()) {
    scene.scriptPosition = i + 1;
    const order = details.get(scene.id)?.storyOrder;
    if (order != null) ranks.set(order,(ranks.get(order) || 0)+1);
    for (const [j,row] of scene.elements.entries()) sceneFor.set(row.id,{scene,position:j});
  }
  return {payload,elements,scenes,byScene,details,sceneFor,actFor,ranks,positions:new Map(payload.elements.map((row,i)=>[row.id,i]))};
}

function clipElement(row,limit=500) {
  const text=row.text.slice(0,limit);
  return {id:row.id,type:row.type,text,...(text.length<row.text.length && {length:row.text.length,nextOffset:text.length})};
}

function versionedPreview(row) {
  return {...clipElement(row),version:digest(row.text)};
}

function coordinates(index,id) {
  const place=index.sceneFor.get(id);
  const scene=place?.scene;
  const storyOrder=index.details.get(scene?.id)?.storyOrder ?? null;
  return {actId:index.actFor.get(id)?.id,sceneId:scene?.id,scriptPosition:scene?.scriptPosition,
    elementPosition:place?.position,storyOrder,storyOrderStatus:storyOrder===null?'unplaced':index.ranks.get(storyOrder)===1?'confirmed':'ambiguous'};
}

function anchor(index,record,{runningOrder=false}={}) {
  if (!record) return null;
  const row=index.elements.get(record.elementId);
  if (!row || row.type==='raw') return {elementId:record.elementId,status:'Missing passage'};
  const status=evidenceState(record,index.elements);
  const excerpt=record.quote || record.text?.slice(0,500) || '';
  const place=coordinates(index,row.id);
  if (runningOrder) {
    delete place.storyOrder;
    delete place.storyOrderStatus;
  }
  return {elementId:row.id,type:row.type,status,...place,recorded:excerpt,
    ...(record.quote ? {start:record.start,end:record.end} : {recordedLength:record.text?.length}),
    ...(status === 'Passage changed' && {current:row.text.slice(0,500),currentLength:row.text.length}),
    version:digest(row.text)};
}

function cueRecord(index,row) {
  return {id:row.id,number:row.number,department:row.department,description:row.description,
    go:anchor(index,row.go,{runningOrder:true}),standby:anchor(index,row.standby,{runningOrder:true}),orderBasis:'running script order',callOrder:cueCallOrder(row,index.elements,index.positions)};
}

function requirementRecord(index,row) {
  return {id:row.id,category:row.category,name:row.name,...(row.propLabel && {propLabel:row.propLabel}),
    notes:row.notes,expected:row.expected,result:row.result,
    evidence:anchor(index,row.evidence)};
}

function timing(index,scene) {
  const record=index.details.get(scene.id);
  const measured=record?.measured;
  return {...coordinates(index,scene.id),shootNotes:record?.shoot || '',roughSeconds:record?.rough || null,
    measured:measured ? {seconds:measured.seconds,source:measured.source,
      status:measured.signature===scriptSignature(scene)?'current':'script changed since read-through'} : null};
}

function productionAnchor(index,record,storyOrder=false) {
  if (!record) return null;
  const row=index.elements.get(record.elementId);
  if (!row || row.type==='raw') return {elementId:record.elementId,status:'Missing passage'};
  const {sceneId,storyOrderStatus}=coordinates(index,row.id);
  return {elementId:row.id,sceneId,status:evidenceState(record,index.elements),
    ...(storyOrder && {storyOrderStatus})};
}

function cuePreview(index,row) {
  return {id:row.id,department:row.department,number:row.number,
    callOrder:cueCallOrder(row,index.elements,index.positions),
    go:productionAnchor(index,row.go),standby:productionAnchor(index,row.standby)};
}

function requirementPreview(index,row) {
  const evidence=productionAnchor(index,row.evidence,true);
  return {id:row.id,category:row.category,name:row.name,...(row.propLabel && {propLabel:row.propLabel}),evidence,
    ...(evidence.status==='Current' && {expected:row.expected,result:row.result})};
}

function production(index,id,wholeScene=false) {
  const touches=elementId=>wholeScene ? index.sceneFor.get(elementId)?.scene.id===id : elementId===id;
  const cues=index.payload.cues.filter(row=>touches(row.go.elementId) || row.standby && touches(row.standby.elementId));
  const requirements=index.payload.requirements.filter(row=>touches(row.evidence.elementId));
  return {cueCount:cues.length,requirementCount:requirements.length,
    cues:cues.slice(0,4).map(row=>cuePreview(index,row)),
    requirements:requirements.slice(0,4).map(row=>requirementPreview(index,row))};
}

function dialogueSpeaker(rows,position) {
  if (!['dialogue','parenthetical'].includes(rows[position]?.type)) return null;
  for (let i=position-1;i>=0;i--) {
    const row=rows[i];
    if (row.type==='speaker') return row;
    if (row.type==='raw') continue;
    if (!['parenthetical','dialogue'].includes(row.type)) break;
  }
  return null;
}

function contextAround(index,item) {
  const scene=index.sceneFor.get(item.id)?.scene;
  const act=index.actFor.get(item.id);
  const section=scene?.elements || index.payload.elements;
  const position=section.indexOf(item);
  let start=position, end=position+1;
  while (start>0 && position-start<3 && !['scene','act'].includes(section[start].type)) start--;
  while (end<section.length && end-position<=3 && !['scene','act'].includes(section[end].type)) end++;
  const sceneExcerpt=section.slice(start,end).filter(row=>row.type!=='raw').map(row=>clipElement(row));
  const speaker=dialogueSpeaker(section,position);
  return {act:act && clipElement(act),scene:scene && clipElement(scene.elements[0]),...coordinates(index,item.id),
    speaker:speaker && clipElement(speaker),sceneExcerpt,production:production(index,item.id,item.type==='scene'),
    ...(scene && {timing:timing(index,scene)})};
}

function page(rows,offset,project,limit=8) {
  const end=Math.min(offset+limit,rows.length);
  return {offset,total:rows.length,rows:rows.slice(offset,end).map(project),nextOffset:end<rows.length?end:null};
}

function filtered(rows,query,values) {
  if (!query) return rows;
  const term=cleanName(query);
  return rows.filter(row=>values(row).some(value=>value && cleanName(value).includes(term)));
}

function chain(index,record,offset) {
  const key=continuityItemKey(record);
  const rows=index.payload.requirements.filter(row=>continuityItemKey(row)===key);
  const {checkpoints,findings,...coverage}=continuityCoverage(index.payload,rows);
  return {coverage,...page(checkpoints,offset,({item,previous,mismatch})=>({...requirementRecord(index,item),priorResultId:previous?.id,mismatch}),4)};
}

function beatPreview(index,row) {
  const position=index.positions.get(row.id);
  const speaker=dialogueSpeaker(index.payload.elements,position);
  const {sceneId,actId,scriptPosition,elementPosition}=coordinates(index,row.id);
  return {...versionedPreview(row),actId,sceneId,scriptPosition,elementPosition,scriptElementPosition:position+1,
    speaker:speaker && versionedPreview(speaker)};
}

export function theatricalScope(project,targetId,targetKind) {
  if (project?.mode!=='theatrical') fail('Choose a Theatrical project.',400);
  const index=indexScript(project.payload), kind=targetKind || 'element';
  const scope={mode:'theatrical',medium:project.payload.medium,title:project.title,kind};
  if (targetKind && !targetId) fail('Choose an item to discuss.',400);
  if (kind==='element' || kind==='scene') {
    const item=index.elements.get(targetId);
    if (targetId && (!item || item.type==='raw' || kind==='scene' && item.type!=='scene')) fail('The selected draft item has changed. Select it again.',409);
    const units=project.payload.elements;
    const selected=item ? {id:item.id,type:item.type,text:item.text} : null;
    const draft={...scope,selected,empty:!units.some(row=>row.type!=='raw'),allowedTypes:formatOptions[scope.medium]};
    if (item) return {...draft,...contextAround(index,item)};
    const headings=units.filter(row=>['scene','act'].includes(row.type));
    return {...draft,outline:headings.slice(0,20).map(row=>({id:row.id,type:row.type,title:row.text.slice(0,160)})),outlineCount:headings.length};
  }
  const row=(kind==='cue'?project.payload.cues:kind==='requirement'?project.payload.requirements:[]).find(row=>row.id===targetId);
  if (!row) fail('This item is unavailable in the active project.',409);
  return {...scope,readOnly:true,source:kind==='cue'?cueRecord(index,row):requirementRecord(index,row)};
}

export function readTheatricalContext(project,scope,args) {
  if (project?.mode!=='theatrical' || scope?.mode!=='theatrical') return unavailable();
  const parsed=theatricalReadSchema.safeParse(args);
  if (!parsed.success) return {error:'Choose a script collection and a valid ID or page offset.'};
  const {collection,id,offset=0,query,wholeScript,throughId}=parsed.data;
  if (wholeScript && (!['elements','beats'].includes(collection) || id)) return {error:'Use wholeScript with elements or beats and omit the scene or act ID.'};
  if (throughId && collection!=='beats') return {error:'Use throughId with beats.'};
  const index=indexScript(project.payload), {payload}=index;
  if (collection==='outline') {
    const rows=filtered(payload.elements.filter(row=>['act','scene'].includes(row.type)),query,row=>[row.text]);
    return page(rows,offset,row=>({...clipElement(row,240),...coordinates(index,row.id)}));
  }
  if (collection==='element') {
    const row=index.elements.get(id);
    if (!row || row.type==='raw') return unavailable();
    const text=row.text.slice(offset,offset+2400);
    return {id:row.id,type:row.type,...coordinates(index,row.id),version:digest(row.text),offset,total:row.text.length,text,
      nextOffset:offset+text.length<row.text.length?offset+text.length:null};
  }
  if (collection==='elements' || collection==='beats') {
    const sectionId=wholeScript ? undefined : id || scope.sceneId || scope.actId;
    const scene=index.byScene.get(sectionId);
    const rows=scene?.elements || (sectionId===undefined ? payload.elements : index.elements.get(sectionId)?.type==='act'
      ? payload.elements.filter(row=>index.actFor.get(row.id)?.id===sectionId) : undefined);
    if (!rows) return unavailable();
    if (collection==='beats') {
      const through=throughId ? rows.findIndex(row=>row.id===throughId && row.type!=='raw') : rows.length-1;
      if (throughId && through===-1) return {error:'Choose a script element ID within the selected scene, act, or whole-script scope.'};
      const beats=filtered(rows.slice(0,through+1).filter(row=>beatTypes.has(row.type)),query,row=>[row.text]);
      return {orderBasis:'audience order',...(throughId && {throughId}),...page(beats,offset,row=>beatPreview(index,row))};
    }
    return page(filtered(rows.filter(row=>row.type!=='raw'),query,row=>[row.text]),offset,row=>wholeScript
      ? {...clipElement(row),...coordinates(index,row.id)} : clipElement(row));
  }
  if (collection==='continuity' && !id) {
    const {findings,...coverage}=scriptReviewCoverage(payload).continuity;
    return {coverage,...page(findings,offset,({item,previous})=>({item:requirementRecord(index,item),
      previous:requirementRecord(index,previous)}),3)};
  }
  if (collection==='cue' || collection==='requirement' || collection==='continuity') {
    const cue=collection==='cue';
    const row=(cue?payload.cues:payload.requirements).find(row=>row.id===id);
    if (!row) return unavailable();
    if (collection==='continuity') return chain(index,row,offset);
    return cue?cueRecord(index,row):requirementRecord(index,row);
  }
  if (collection==='timing') {
    if (id) {
      const scene=index.byScene.get(id);
      return scene ? timing(index,scene) : unavailable();
    }
    const {coverage,scenes}=scriptReviewCoverage(payload);
    return {coverage,...page(scenes,offset,row=>row)};
  }
  if (collection==='review') {
    const {coverage,scenes,cues,requirements,continuity}=scriptReviewCoverage(payload);
    const items=[
      ...continuity.findings.map(({item,previous})=>({kind:'stateMismatch',id:item.id,previousId:previous.id})),
      ...requirements.filter(row=>row.status!=='confirmed').map(({item,status})=>({kind:'unverifiedRequirement',id:item.id,status})),
      ...cues.filter(cue=>cue.crossScene || cue.go.status!=='Current' || cue.standby && cue.standby.status!=='Current' ||
        ['Standby after GO','Order unresolved within passage'].includes(cue.callOrder)).map(cue=>({kind:'cue',id:cue.id,
          department:cue.department,number:cue.number,crossScene:cue.crossScene,callOrder:cue.callOrder,go:cue.go.status,standby:cue.standby?.status})),
      ...scenes.filter(row=>row.orderStatus!=='confirmed' || row.measurement?.status!=='current').map(row=>({kind:'scene',id:row.id,
        orderStatus:row.orderStatus,measurement:row.measurement?.status || 'untimed'}))
    ];
    return {coverage:{...coverage,comparedRequirements:continuity.compared,stateMismatches:continuity.findings.length},...page(items,offset,row=>row)};
  }
  if (id && !index.byScene.has(id)) return unavailable();
  const inScene=elementId=>!id || index.sceneFor.get(elementId)?.scene.id===id;
  if (collection==='cues') {
    const rows=payload.cues.filter(row=>inScene(row.go.elementId) || row.standby && inScene(row.standby.elementId));
    return page(filtered(rows,query,row=>[row.department,row.number,row.description]),offset,
      row=>({...cuePreview(index,row),description:row.description}));
  }
  const rows=payload.requirements.filter(row=>inScene(row.evidence.elementId));
  return page(filtered(rows,query,row=>[row.category,row.name,row.notes,row.propLabel]),offset,
    row=>requirementPreview(index,row));
}
