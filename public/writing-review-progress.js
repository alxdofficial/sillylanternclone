import { academicAuditPages, breakdownFindingKey, breakdownPages, captureModeWritingScope, resolveModeWritingFinding } from './mode-writing.js';
import { isAgentModel, modelProvider } from './models.js';

// Bump the affected recipe when the prompt, finding schema, or batching rules change.
const recipes={'academic-evidence':'claim-evidence-v1','theatrical-breakdown':'scene-breakdown-v1'};
const key='story-studio.paged-reviews.v1';
const maxEntries=8, maxChars=480_000;
const maxAge=7*24*3600*1000;
function tabStorage() { try { return globalThis.sessionStorage; } catch { return null; } }

function storedEntries(storage) {
  try {
    const raw=storage?.getItem(key);
    if (!raw || raw.length>maxChars) return [];
    const value=JSON.parse(raw);
    return Array.isArray(value) ? value.filter(item=>item && item.time>Date.now()-maxAge).slice(-maxEntries) : [];
  } catch { return []; }
}

async function hashScope(scope) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(scope)));
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
}

// Checkpoints keep offsets and model findings. Source text is re-read from the project on resume.
function pack(task,scope,row) {
  const hit=resolveModeWritingFinding(task,scope,row);
  if (!hit) throw Error('A review finding no longer matches its source.');
  if (task==='theatrical-breakdown') {
    const {elementId,category,name,notes,expected,result,start,end}=hit;
    return {elementId,category,name,notes,expected,result,start,end};
  }
  const {evidenceId,revisionId,relation,warrant,quoteField}=hit;
  const source=scope.evidence.find(item=>item.evidenceId===evidenceId);
  const start=quoteField ? source[quoteField].indexOf(hit.quote) : 0;
  return {evidenceId,revisionId,relation,warrant,quoteField,start,end:start+hit.quote.length};
}

function unpack(task,scope,row) {
  if (!Number.isInteger(row.start) || !Number.isInteger(row.end) || row.start<0 || row.end<row.start || row.end-row.start>600) return null;
  let source;
  if (task==='theatrical-breakdown') {
    if ([row.name,row.notes,row.expected,row.result].some(value=>typeof value!=='string') || !row.name.trim()) return null;
    source=scope.elements.find(item=>item.elementId===row.elementId)?.text;
  } else {
    if (typeof row.warrant!=='string' || !row.warrant.trim()) return null;
    const evidence=scope.evidence.find(item=>item.evidenceId===row.evidenceId && item.revisionId===row.revisionId);
    source=['value','passage'].includes(row.quoteField) ? evidence?.[row.quoteField] : '';
  }
  if (typeof source!=='string' || row.end>source.length) return null;
  return resolveModeWritingFinding(task,scope,{...row,quote:source.slice(row.start,row.end)});
}

export function pagedWritingReview(projectId,task,target,storage=tabStorage()) {
  const recipe=recipes[task];
  if (!recipe) throw Error('Unknown paged review.');
  const same=entry=>entry.projectId===projectId && entry.task===task && entry.target===target;
  function save(record) {
    const entries=storedEntries(storage).filter(entry=>!same(entry));
    if (record) {
      const entry={...record,projectId,task,target,recipe,time:Date.now()};
      if (JSON.stringify([entry]).length>maxChars) return false;
      entries.push(entry);
    }
    while (entries.length>maxEntries || (entries.length>1 && JSON.stringify(entries).length>maxChars)) entries.shift();
    try {
      const serialized=JSON.stringify(entries);
      if (entries.length) storage?.setItem(key,serialized);
      else storage?.removeItem(key);
      return Boolean(storage);
    } catch { return false; }
  }
  function receipt() {
    const found=storedEntries(storage).find(same);
    if (!found) return;
    if (found.recipe===recipe && isAgentModel(found.model) && modelProvider(found.model)===found.provider &&
        (found.selection?.claimId || found.selection?.sceneId)===target && Number.isInteger(found.next) && found.next>0 &&
        found.next<=found.count && Array.isArray(found.rows) && /^[0-9a-f]{64}$/.test(found.hash)) return found;
    save();
  }
  async function prepare(project,selection) {
    const scope=captureModeWritingScope(project,task,selection);
    const pages=task==='academic-evidence' ? academicAuditPages(scope) : breakdownPages(scope);
    const hash=await hashScope(scope);
    let found=receipt();
    let findings=[];
    if (found) {
      if (found.count===pages.length && found.hash===hash) {
        try {
          findings=found.rows.map(row=>unpack(task,scope,row));
          if (findings.some(item=>!item)) throw Error();
          if (task==='academic-evidence') {
            const expected=pages.slice(0,found.next).flatMap(page=>page.evidence.map(item=>item.evidenceId));
            const actual=new Set(findings.map(item=>item.evidenceId));
            if (findings.length!==expected.length || expected.some(id=>!actual.has(id))) throw Error();
          }
        } catch { found=undefined; }
      } else found=undefined;
      if (!found) { save(); findings=[]; }
    }
    return {scope,count:pages.length,hash,findings,rows:found?.rows || [],next:found?.next || 0,model:found?.model};
  }
  async function resume(project) {
    const found=receipt();
    if (!found) return;
    try {
      const {next,model,count}=await prepare(project,found.selection);
      if (next) return {selection:found.selection,next,model,count};
    } catch { save(); }
  }
  async function run({project,selection,signal,requestWritingProposal,status}) {
    const prepared=await prepare(project,selection);
    const {scope,hash,count,findings}=prepared;
    const seen=new Set(task==='theatrical-breakdown' ? findings.map(breakdownFindingKey) : []);
    signal.throwIfAborted();
    const result=await requestWritingProposal(task,selection,signal,{
      resumeModel:prepared.model,
      runPages:async(readPage,model)=>{
        if (!isAgentModel(model) || (prepared.model && model!==prepared.model)) throw Error('The review model changed. Restart this review to choose another model.');
        for (let page=prepared.next;page<count;page++) {
          signal.throwIfAborted();
          status(page,count);
          const hashField=task==='academic-evidence'?'scopeHash':'sceneHash';
          const response=await readPage({...selection,[hashField]:hash,page});
          signal.throwIfAborted();
          if (response.page!==page || response.pageCount!==count || !Array.isArray(response.findings)) throw Error('The review pages changed. Reopen the source.');
          for (const row of response.findings) {
            const packed=pack(task,scope,row);
            if (task==='theatrical-breakdown') {
              const id=breakdownFindingKey(packed);
              if (seen.has(id)) continue;
              seen.add(id);
            }
            prepared.rows.push(packed);
            findings.push(row);
          }
          save({model,provider:modelProvider(model),selection,hash,count,next:page+1,rows:prepared.rows});
        }
        return {findings};
      }
    });
    return {scope,selection,findings:result.findings};
  }
  return {receipt,resume,run,clear:()=>save()};
}
