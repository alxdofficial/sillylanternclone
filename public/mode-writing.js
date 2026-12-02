export const academicAuditRelations = ['supports','qualifies','contradicts','tests','insufficient'];
export const breakdownCategories = ['Prop','Cast','Set','Wardrobe','Makeup','Sound','Lighting','Other'];
export const modeWritingTasks = ['academic-evidence','theatrical-breakdown'];
const modeFor = {'academic-evidence':'academic','theatrical-breakdown':'theatrical'};
export const academicAuditLimit = 120;
const maxScope = 20_000;

function exactSpan(text, quote) {
  if (typeof text !== 'string' || typeof quote !== 'string' || !quote.trim()) return null;
  const start = text.indexOf(quote);
  return start >= 0 && start === text.lastIndexOf(quote) ? {start,end:start+quote.length} : null;
}

export function captureModeWritingScope(project,task,selection) {
  if (!modeFor[task] || project?.mode !== modeFor[task]) throw Error('Choose a tool for this project mode.');
  const payload = project.payload;
  let scope;
  if (task === 'academic-evidence') {
    const claim = payload.claims?.find(item=>item.id === selection?.claimId);
    if (!claim || !Array.isArray(selection.evidenceIds) || !selection.evidenceIds.length || selection.evidenceIds.length > academicAuditLimit ||
        new Set(selection.evidenceIds).size !== selection.evidenceIds.length) throw Error('Choose a claim and at least one distinct evidence item.');
    const evidence = selection.evidenceIds.map(id=>{
      const record = payload.evidence?.find(item=>item.id === id);
      const version = record?.revisions.at(-1);
      if (!version) throw Error('An evidence item is no longer available.');
      return {evidenceId:id,title:record.title,revisionId:version.id,value:version.value,locator:version.locator,scope:version.scope,
        ...(version.anchor ? {passage:version.anchor.quote} : {})};
    });
    scope = {claim:{id:claim.id,text:claim.text,kind:claim.kind,purpose:claim.purpose},evidence};
  } else {
    const index = payload.elements.findIndex(item=>item.id === selection?.sceneId && item.type === 'scene');
    if (index < 0) throw Error('Choose a script scene.');
    const elements = [];
    for (const element of payload.elements.slice(index)) {
      if (elements.length && ['scene','act'].includes(element.type)) break;
      if (element.type === 'raw' || !element.text.trim()) continue;
      elements.push({elementId:element.id,type:element.type,text:element.text});
    }
    if (!elements.length || elements[0].elementId !== selection.sceneId) throw Error('Give the selected scene a heading before requesting a breakdown.');
    scope = {medium:payload.medium,sceneId:selection.sceneId,elements};
  }
  return scope;
}

// Each result is auditable only with its claim, source passage and qualifications intact.
export function academicAuditPages(scope) {
  const pages=[];
  let batch;
  for (const evidence of scope.evidence) {
    if (!batch || batch.evidence.length>=4 ||
        JSON.stringify({...batch,evidence:[...batch.evidence,evidence]}).length>maxScope) {
      batch={claim:scope.claim,evidence:[]};
      pages.push(batch);
    }
    batch.evidence.push(evidence);
  }
  return pages;
}

// Keep every accepted quote verifiable across a page boundary, including inside one long element.
// The original immutable scene is used to validate uniqueness and locate the final span.
export function breakdownPages(scope) {
  const pages=[];
  let page, size=0, speaker;
  for (const element of scope.elements) {
    if (element.type==='speaker') speaker=element;
    else if (!['dialogue','parenthetical'].includes(element.type)) speaker=undefined;
    let start=0;
    while (start<element.text.length) {
      let end=Math.min(element.text.length,start+1600);
      if (end<element.text.length && /[\uD800-\uDBFF]/u.test(element.text[end-1])) end--;
      const slice={elementId:element.elementId,type:element.type,text:element.text.slice(start,end)};
      if (start || end<element.text.length) slice.start=start;
      const cost=JSON.stringify(slice).length+1;
      if (!page || size+cost>12000) {
        page={sceneId:scope.sceneId,medium:scope.medium,elements:[]};
        if (speaker && speaker!==element) page.speakerAtStart={elementId:speaker.elementId,text:speaker.text.slice(0,240)};
        size=JSON.stringify(page).length;
        pages.push(page);
      }
      page.elements.push(slice);
      size+=cost;
      if (end===element.text.length) break;
      start=end-600;
      if (/[\uDC00-\uDFFF]/u.test(element.text[start])) start--;
    }
  }
  return pages;
}

export function resolveModeWritingFinding(task,scope,row) {
  if (task === 'academic-evidence') {
    const evidence = scope.evidence.find(item=>item.evidenceId === row.evidenceId && item.revisionId === row.revisionId);
    if (!evidence || !academicAuditRelations.includes(row.relation)) return null;
    if (row.relation === 'insufficient' && row.quote === '') return row;
    const field = exactSpan(evidence.value,row.quote) ? 'value' : exactSpan(evidence.passage,row.quote) ? 'passage' : null;
    return field ? {...row,quoteField:field} : null;
  }
  const element = scope.elements.find(item=>item.elementId === row.elementId);
  const span = exactSpan(element?.text,row.quote);
  if (!span || !breakdownCategories.includes(row.category)) return null;
  return {...row,...span};
}

export function breakdownFindingKey({elementId,category,name,start,end}) {
  return JSON.stringify([elementId,category,name.trim().toLocaleLowerCase(),start,end]);
}

export function isSavedBreakdownFinding(payload,scope,row) {
  const text=scope.elements.find(item=>item.elementId===row.elementId)?.text;
  const key=breakdownFindingKey(row);
  return payload.requirements.some(({category,name,evidence})=>evidence.text===text &&
    breakdownFindingKey({elementId:evidence.elementId,category,name,start:evidence.start ?? 0,
      end:evidence.end ?? evidence.text.length})===key);
}

export function approvedAcademicAuditLink(payload,scope,row,id,replace) {
  const captured=scope.evidence.find(item=>item.evidenceId===row.evidenceId && item.revisionId===row.revisionId);
  if (!captured) throw Error('This finding does not belong to the selected evidence.');
  const live=captureModeWritingScope({mode:'academic',payload},'academic-evidence',
    {claimId:scope.claim.id,evidenceIds:[row.evidenceId]});
  if (JSON.stringify(live.claim)!==JSON.stringify(scope.claim) || JSON.stringify(live.evidence[0])!==JSON.stringify(captured)) {
    throw Error('The selected claim or evidence changed. Run the audit again.');
  }
  const checked = resolveModeWritingFinding('academic-evidence',live,row);
  if (!checked || checked.relation === 'insufficient') throw Error('Only grounded evidence findings can be saved as links.');
  const claimId = scope.claim.id;
  const existing = payload.links || [];
  const previous=existing.find(item=>item.claimId===claimId && item.evidenceId===checked.evidenceId && item.relation===checked.relation);
  if (previous) {
    if (!replace || previous.revisionId===checked.revisionId) throw Error('This evidence and relationship are already linked.');
    if (JSON.stringify(previous)!==JSON.stringify(replace)) throw Error('The saved evidence link changed. Reopen the audit.');
  } else if (replace) throw Error('The saved evidence link changed. Reopen the audit.');
  const {evidenceId,revisionId,relation,warrant,quote,quoteField} = checked;
  const link={id:previous?.id || id,claimId,evidenceId,revisionId,relation,warrant,quote,quoteField};
  return {...payload,links:previous?existing.map(item=>item===previous?link:item):[...existing,link]};
}

export function approvedTheatricalBreakdownItem(payload,scope,row,id) {
  const live = captureModeWritingScope({mode:'theatrical',payload},'theatrical-breakdown',{sceneId:scope.sceneId});
  if (JSON.stringify(live) !== JSON.stringify(scope)) throw Error('The saved scene changed. Run the breakdown again.');
  const checked = resolveModeWritingFinding('theatrical-breakdown',live,row);
  if (!checked) throw Error('The breakdown source no longer matches.');
  const {elementId,category,name,notes,expected,result,quote,start,end} = checked;
  const element = scope.elements.find(item=>item.elementId === elementId);
  const evidence = {elementId,text:element.text,quote,start,end};
  if (isSavedBreakdownFinding(payload,scope,checked)) throw Error('This breakdown item already exists for the quoted span.');
  return {...payload,requirements:[...payload.requirements,{id,category,name,notes,expected,result,evidence}]};
}
