import { academicDemoId, academicDemoPaper } from './academic-demo-paper.js';
import { convertToLatex, latexBodyProblem, latexLimit, latexReadingText, latexSource, parseLatex, validLatexManuscript } from './academic-latex.js';
import {pagedWritingReview} from './writing-review-progress.js';
import {inlineDrafts} from './inline-drafts.js';
import { approvedAcademicAuditLink } from './mode-writing.js';
import { createModeBook, moveDocumentItem, organizerRows } from './mode-documents.js';

const documentDrafts = new Map();
const maxFileBytes = 300_000;
const maxSourceBytes = 1_200_000;
const maxFiles = 12;
const maxRows = 120;
const idPattern = /^[a-z0-9-]{1,80}$/iu;
const hashPattern = /^[a-f0-9]{64}$/u;
const fieldLimit = 4000;
const sectionLimit = 32_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const kinds = ['Finding','Hypothesis','Interpretation','Limitation','Contribution'];
const relations = ['supports','qualifies','contradicts','tests'];
const graphTypeNames = {
  scenario:'Application scenario',challenge:'Challenge','related-work':'Related work','preliminary-result':'Preliminary result',
  insight:'Core insight','design-component':'Design component','design-interview':'Design interview',ablation:'Ablation',result:'Result',
  point:'Point',evidence:'Evidence',significance:'Importance or relevance'
};
const graphTypes = {
  'systems-paper':['scenario','challenge','related-work','preliminary-result','insight','design-component','design-interview','ablation','result'],
  'argumentative-essay':['point','evidence','significance']
};
const edgeTypes = ['identifies','raises','addresses','supports','informs','motivates','tests','explains'];
const nodeTitle = node => node.title || graphTypeNames[node.kind];
const graphLimits = {nodes:60,edges:160};
const purposes = ['State a finding','Explain a result','Qualify a claim','Establish a gap','Motivate a method','Compare prior work','Other'];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value,max=fieldLimit) => typeof value === 'string' && value.length <= max;
const nonempty = (value,max=fieldLimit) => isText(value,max) && Boolean(value.trim());
const onlyKeys = (value,keys) => isRecord(value) && Object.keys(value).every(key=>keys.includes(key));
const isId = value => typeof value === 'string' && idPattern.test(value);
const isHash = value => typeof value === 'string' && hashPattern.test(value);
const isFileName = name => nonempty(name,240) && !/[\/\\\x00-\x1f]/u.test(name) && /\.(?:tex|bib)$/iu.test(name);
const entries = (value,limit) => Array.isArray(value) && value.length <= limit;
const unique = values => new Set(values).size === values.length;
const nextId = () => globalThis.crypto.randomUUID();
const digest = async bytes => [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes))]
  .map(byte=>byte.toString(16).padStart(2,'0')).join('');
const bytesEqual = (a,b) => a.length === b.length && a.every((value,index)=>value === b[index]);

export function academicReplacement(text,edits) {
  const replacement=edits.find(edit=>edit.operation==='replace');
  const spans=edits.filter(edit=>edit.operation==='replaceSpan');
  if (replacement) {
    if (spans.length) throw Error('Use either a section replacement or exact passage edits in one proposal.');
    return replacement.after;
  }
  const ranges=spans.map(({before,after})=>{
    const start=text.indexOf(before);
    if (start<0 || text.indexOf(before,start+1)>=0) throw Error('Quote an exact passage that occurs once in the selected section.');
    return {start,end:start+before.length,after};
  }).sort((a,b)=>a.start-b.start);
  let cursor=0, updated='';
  for (const range of ranges) {
    if (range.start<cursor) throw Error('The proposed passages overlap. Combine them or select separate passages.');
    updated+=text.slice(cursor,range.start)+range.after;
    cursor=range.end;
  }
  return updated+text.slice(cursor);
}

function validFile(file) {
  if (!onlyKeys(file,['id','name','hash','text']) || !isId(file.id) || !isFileName(file.name) ||
      !isHash(file.hash) || !isText(file.text,maxFileBytes)) return false;
  return encoder.encode(file.text).length <= maxFileBytes;
}

function validAnchor(anchor,files) {
  if (!onlyKeys(anchor,['fileId','hash','start','end','quote']) || !isId(anchor.fileId) ||
      !isHash(anchor.hash) || !Number.isSafeInteger(anchor.start) || !Number.isSafeInteger(anchor.end) ||
      anchor.start < 0 || anchor.start >= anchor.end || !nonempty(anchor.quote)) return false;
  const file = files.get(anchor.fileId);
  return file?.hash === anchor.hash && file.text.slice(anchor.start,anchor.end) === anchor.quote;
}

function validRevision(revision,files) {
  return onlyKeys(revision,['id','value','locator','scope','anchor']) && isId(revision.id) &&
    nonempty(revision.value) && nonempty(revision.locator,500) && isText(revision.scope) &&
    (revision.anchor === undefined || validAnchor(revision.anchor,files));
}

function validSectionIds(ids,sections) {
  return ids === undefined || entries(ids,256) && unique(ids) && ids.every(id=>sections.has(id));
}

function validGraph(graph,files,sections) {
  if (!onlyKeys(graph,['template','nodes','edges']) || !Object.hasOwn(graphTypes,graph.template) ||
      !entries(graph.nodes,graphLimits.nodes) || !entries(graph.edges,graphLimits.edges)) return false;
  if (!graph.nodes.every(node=>onlyKeys(node,['id','kind','title','text','hint','anchor','sectionIds']) && isId(node.id) && validSectionIds(node.sectionIds,sections) &&
      (node.title === undefined || nonempty(node.title,90)) &&
      (node.hint === undefined || isText(node.hint,500)) && graphTypes[graph.template].includes(node.kind) && isText(node.text) &&
      (node.anchor === undefined || validAnchor(node.anchor,files))) || !unique(graph.nodes.map(node=>node.id))) return false;
  const nodes=new Set(graph.nodes.map(node=>node.id));
  return graph.edges.every(edge=>onlyKeys(edge,['id','from','to','kind','text']) && isId(edge.id) &&
    nodes.has(edge.from) && nodes.has(edge.to) && edge.from !== edge.to && nonempty(edge.kind,60) && (edge.text===undefined || isText(edge.text))) &&
    unique(graph.edges.map(edge=>edge.id)) &&
    unique(graph.edges.map(edge=>[edge.from,edge.to,edge.kind].join(':')));
}

export function validateAcademicPayload(payload) {
  if (!onlyKeys(payload,['files','claims','evidence','links','graph','sections','latex','readerGuide'])) return false;
  const {files=[],claims=[],evidence=[],links=[],graph,sections=[]} = payload;
  if (!entries(sections,256) || !sections.every(section=>onlyKeys(section,['id','title','text','prefix','suffix']) &&
      isId(section.id) && nonempty(section.title,160) && isText(section.text,sectionLimit)) ||
      !unique(sections.map(section=>section.id)) ||
      sections.reduce((length,section)=>length + section.text.length,0) > latexLimit || !validLatexManuscript(payload)) return false;
  if (!entries(files,maxFiles) || !entries(claims,maxRows) || !entries(evidence,maxRows) ||
      !entries(links,maxRows*2) || !files.every(validFile) || !unique(files.map(file=>file.id)) ||
      files.reduce((sum,file)=>sum+encoder.encode(file.text).length,0) > maxSourceBytes) return false;
  const filesById = new Map(files.map(file=>[file.id,file]));
  const sectionIds=new Set(sections.map(section=>section.id));
  const {readerGuide}=payload;
  if (readerGuide!==undefined && (!onlyKeys(readerGuide,['audience','takeaway','sections']) ||
      !isText(readerGuide.audience,600) || !isText(readerGuide.takeaway,600) ||
      !entries(readerGuide.sections,256) || !readerGuide.sections.every(row=>
        onlyKeys(row,['sectionId','question','goal']) && sectionIds.has(row.sectionId) &&
        isText(row.question,300) && isText(row.goal,400)) ||
      !unique(readerGuide.sections.map(row=>row.sectionId)))) return false;
  if (graph !== undefined && !validGraph(graph,filesById,sectionIds)) return false;
  if (!claims.every(claim=>onlyKeys(claim,['id','text','kind','purpose','anchor','sectionIds']) &&
      isId(claim.id) && validSectionIds(claim.sectionIds,sectionIds) && nonempty(claim.text) && kinds.includes(claim.kind) &&
      purposes.includes(claim.purpose) && (claim.anchor === undefined || validAnchor(claim.anchor,filesById))) ||
      !unique(claims.map(claim=>claim.id))) return false;
  if (!evidence.every(record=>onlyKeys(record,['id','title','revisions']) && isId(record.id) &&
      nonempty(record.title,250) && entries(record.revisions,24) && record.revisions.length &&
      record.revisions.every(revision=>validRevision(revision,filesById)) &&
      unique(record.revisions.map(revision=>revision.id))) || !unique(evidence.map(record=>record.id))) return false;
  const claimIds = new Set(claims.map(claim=>claim.id));
  const evidenceById = new Map(evidence.map(record=>[record.id,new Map(record.revisions.map(revision=>[revision.id,revision]))]));
  return links.every(link=>{
    if (!onlyKeys(link,['id','claimId','evidenceId','revisionId','relation','warrant','quote','quoteField'])) return false;
    const revision = evidenceById.get(link.evidenceId)?.get(link.revisionId);
    if (!revision || !isId(link.id) || !claimIds.has(link.claimId) || !relations.includes(link.relation) || !nonempty(link.warrant)) return false;
    if (link.quote === undefined && link.quoteField === undefined) return true;
    const source = link.quoteField === 'value' ? revision.value : link.quoteField === 'passage' ? revision.anchor?.quote : '';
    return nonempty(link.quote,600) && Boolean(source?.includes(link.quote));
  }) &&
    unique(links.map(link=>link.id)) && unique(links.map(link=>[link.claimId,link.evidenceId,link.relation].join(':')));
}

export async function decodeAcademicFile(name,bytes,id=nextId()) {
  if (!isFileName(name)) throw Error('Choose a .tex or .bib source file.');
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > maxFileBytes) {
    throw Error('Each source file must contain 1–300,000 bytes.');
  }
  let text;
  try { text = decoder.decode(bytes); } catch { throw Error('Use UTF-8 encoded source files.'); }
  if (!bytesEqual(encoder.encode(text),bytes) || text.includes('\0')) throw Error('Use a plain UTF-8 source file.');
  return {id,name,hash:await digest(bytes),text};
}

function safeProse(text) {
  return Boolean(text.trim()) && !/[\\%$#&_^{}~\[\]\x00-\x09\x0b\x0c\x0e-\x1f]/u.test(text) &&
    !text.includes('^^') && !/\n[^\S\n]*\n/u.test(text.replace(/\r\n|\r/gu,'\n'));
}

function approvedCommands(line) {
  return /^\\(?:documentclass|usepackage)(?:\[[a-z0-9=, .-]*\])?\{[a-z0-9, .-]+\}$/iu.test(line) ||
    /^\\(?:begin|end)\{(?:document|abstract)\}$/u.test(line) ||
    /^\\(?:title|author|date)\{[^\\{}%$]*\}$/u.test(line) ||
    /^\\(?:section|subsection|subsubsection|paragraph|chapter)\*?\{[^\\{}%$]*\}$/u.test(line) ||
    /^\\(?:maketitle|tableofcontents)$/u.test(line) ||
    /^\\label\{[a-z0-9:._-]+\}$/iu.test(line);
}

export function academicPassages(file) {
  if (!file?.name.toLowerCase().endsWith('.tex')) return [];
  const passages=[];
  let offset=0, begin=-1, end=-1, syntaxKnown=true, inDocument=false;
  const flush=()=>{
    if (begin<0) return;
    const quote=file.text.slice(begin,end);
    if (nonempty(quote)) {
      passages.push({fileId:file.id,hash:file.hash,start:begin,end,quote,
        editable:syntaxKnown && inDocument && safeProse(quote)});
    }
    begin=end=-1;
  };
  for (const chunk of file.text.match(/[^\r\n]*(?:\r\n|\n|\r|$)/gu) || []) {
    const raw=chunk.replace(/(?:\r\n|\n|\r)$/u,'');
    const line=raw.trim();
    if (!line || line.startsWith('%') || approvedCommands(line)) {
      flush();
      if (line==='\\begin{document}') inDocument=true;
      else if (line==='\\end{document}') inDocument=false;
    } else {
      const withoutInlineCommands=line.replace(/\\(?:cite|citep|citet|ref|eqref|autoref|emph|textit|textbf)\{[^{}\\%$]*\}/gu,'');
      const known=safeProse(withoutInlineCommands) || !withoutInlineCommands.trim();
      if (begin<0) begin=offset+raw.indexOf(line);
      end=offset+raw.lastIndexOf(line)+line.length;
      if (!known) syntaxKnown=false;
    }
    offset+=chunk.length;
  }
  flush();
  return passages.filter(passage=>/\p{L}{2}/u.test(passage.quote.replace(/\\[a-z]+/giu,'')));
}

export function academicBookEntries(payload) {
  const sections=(payload.sections || []).map(section=>({...section,type:'section',
    text:payload.latex ? latexReadingText(section.text) : section.text}));
  if (sections.length) return sections;
  const files=(payload.files || []).filter(file=>file.name.toLowerCase().endsWith('.tex'));
  const versions=[...new Map(files.map(file=>[file.name,file])).values()];
  return versions.flatMap(file=>{
    const passages=academicPassages(file).map(passage=>passage.quote
      .replace(/\\(?:emph|textit|textbf)\{([^{}]+)\}/gu,'$1')
      .replace(/\\(?:cite|citep|citet|ref|eqref|autoref)\{([^{}]+)\}/gu,'[$1]'))
      .filter(text=>!/[\\{}%$&]/u.test(text));
    return passages.length ? [{id:file.id,title:file.name,text:passages.join('\n\n'),type:'section'}] : [];
  });
}

export async function createAcademicPatch(file,target,replacement) {
  if (!validFile(file) || !target || !isText(replacement) || !safeProse(replacement)) {
    throw Error('Use a plain prose replacement without TeX commands or new paragraph breaks.');
  }
  const verified = academicPassages(file).find(passage=>passage.editable && passage.hash === target.hash &&
    passage.fileId === target.fileId && passage.start === target.start && passage.end === target.end &&
    passage.quote === target.quote);
  if (!verified || await digest(encoder.encode(file.text)) !== file.hash) {
    throw Error('The source no longer matches the selected passage.');
  }
  const delimiter = /\r\n|\n|\r/u.exec(target.quote)?.[0] || /\r\n|\n|\r/u.exec(file.text)?.[0] || '\n';
  const insert = replacement.replace(/\r\n|\r|\n/gu,delimiter);
  if (insert === target.quote) throw Error('Make a change before previewing the patch.');
  const before = file.text.slice(0,target.start), after = file.text.slice(target.end);
  return {
    patch:{
      format:'story-studio-tex-patch-v1',file:file.name,baseSha256:file.hash,
      byteStart:encoder.encode(before).length,byteEnd:encoder.encode(before+target.quote).length,
      expected:target.quote,replacement:insert
    },
    revised:before+insert+after
  };
}

export function academicLinkState(link,evidence) {
  const record = evidence.find(item=>item.id === link.evidenceId);
  const linked = record?.revisions.find(revision=>revision.id === link.revisionId);
  const latest = record?.revisions.at(-1);
  return {record,linked,latest,stale:Boolean(linked && latest && linked.id !== latest.id)};
}

export function academicCoverage(payload) {
  const counts=()=>Object.fromEntries(relations.map(relation=>[relation,{current:0,stale:0}]));
  const evidenceHeads=new Map((payload.evidence || []).map(row=>[row.id,row.revisions?.at(-1)?.id]));
  const claims=(payload.claims || []).map(row=>({id:row.id,byRelation:counts(),current:0,stale:0}));
  const byClaim=new Map(claims.map(row=>[row.id,row]));
  const byRelation=counts(), linkedIds=new Set();
  for (const link of payload.links || []) {
    const claim=byClaim.get(link.claimId);
    if (!claim || !relations.includes(link.relation)) continue;
    const status=evidenceHeads.get(link.evidenceId)===link.revisionId ? 'current' : 'stale';
    claim.byRelation[link.relation][status]++;
    byRelation[link.relation][status]++;
    claim[status]++;
    linkedIds.add(link.evidenceId);
  }
  return {claims,byRelation,claimCount:claims.length,
    withoutLinks:claims.filter(row=>!row.current && !row.stale).length,
    withoutCurrentSupport:claims.filter(row=>!row.byRelation.supports.current).length,
    withStaleLinks:claims.filter(row=>row.stale>0).length,
    unlinkedEvidence:[...evidenceHeads.keys()].filter(id=>!linkedIds.has(id)).length};
}

const el = (tag,{text,className,...attrs}={},children=[])=>{
  const element=document.createElement(tag);
  if (text !== undefined) element.textContent=text;
  if (className) element.className=className;
  Object.entries(attrs).forEach(([key,value])=>element.setAttribute(key,value));
  element.append(...children);
  return element;
};
const button = (text,action,primary=false)=>{
  const result=el('button',{text,type:'button',className:primary?'button primary':'text-button'});
  result.addEventListener('click',action);
  return result;
};
const content = (tag,text)=>el(tag,{text});
const field = (label,name,{value='',long=false,max=fieldLimit,required=true}={})=>{
  const input=el(long?'textarea':'input',{name,maxlength:max,...(long?{rows:'3'}:{type:'text'})});
  input.required=required;
  input.value=value;
  return el('label',{},[content('span',label),input]);
};
function selectField(label,name,options,selected) {
  const select = el('select',{name},options.map(option=>el('option',{value:option.value ?? option,text:option.label ?? option})));
  if (selected !== undefined) select.value=selected;
  return el('label',{},[content('span',label),select]);
}
const stub = message=>el('p',{text:message,className:'academic-empty'});
const parseForm = form=>Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,String(value).trim()]));
function download(name,text,type) {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const link=el('a',{download:name,href:url});
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
function anchorFrom(passage) {
  if (!passage) return undefined;
  const {fileId,hash,start,end,quote}=passage;
  return {fileId,hash,start,end,quote};
}

export function mountAcademic(root,{project,save,saveReferenceCard,requestWritingProposal,searchLibrary,view,
  onNavigate,onTargetChange,onAskAgent,initialTarget}) {
  let payload=project.payload || {};
  const board=el('section',{className:'academic-board','aria-label':'Academic workspace'});
  const status=el('p',{className:'academic-status',role:'status',hidden:''});
  let tab=view ? 'Structure' : 'Claims', selectedClaim, selectedFile, selectedPassage, selectedNode, stop=false, waiting=false;
  let selectedSection=initialTarget?.targetKind === 'section' ? initialTarget.targetId : undefined;
  const drafts=inlineDrafts('academic',project.id);
  const guideDrafts=inlineDrafts('academic-reader-guide',project.id);
  const latestGuideDraft=guideDrafts.latest();
  let editSection=drafts.has(selectedSection) ? selectedSection : drafts.latest(), mobileClaim=false, listPosition=[], showSources=false, ordered='sections';
  let audit, auditRequest, guideSection=selectedSection || (latestGuideDraft?.startsWith('section:') ? latestGuideDraft.slice(8) : undefined);
  let sourceChange=documentDrafts.get(project.id);
  function rememberSource(change) {
    sourceChange=change;
    if (change) documentDrafts.set(project.id,change);
    else documentDrafts.delete(project.id);
  }
  root.append(board);

  function ask(kind,item,label) {
    return onAskAgent ? button('Ask Agent',()=>onAskAgent({targetKind:kind,targetId:item.id,label})) : null;
  }

  function say(message,failure=false) {
    status.textContent=message;
    status.toggleAttribute('data-error',failure);
    status.hidden=!message;
  }

  async function update(next,message) {
    if (waiting || stop) return false;
    if (!validateAcademicPayload(next)) {
      say('This change exceeds the workspace limits or contains an invalid reference.',true);
      return false;
    }
    waiting=true;
    const origin=view;
    board.setAttribute('aria-busy','true');
    try {
      const result=await save(next);
      if (result === false) throw Error('The save was not accepted. Try again after the project refreshes.');
      payload=next;
      if (!stop) render();
      if (view === origin) say(message);
      return true;
    } catch (error) {
      if (view === origin) say(error?.message || 'Could not save this change.',true);
      return false;
    } finally {
      waiting=false;
      board.removeAttribute('aria-busy');
    }
  }

  function makeForm(title,fields,submitText,onSubmit) {
    const form=el('form',{className:'academic-form'},[
      content('h3',title),...fields,el('button',{text:submitText,type:'submit',className:'button primary'})
    ]);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if (!waiting) void onSubmit(parseForm(form));
    });
    return form;
  }

  function anchorLink(anchor) {
    if (!anchor) return null;
    const file=(payload.files || []).find(source=>source.id === anchor.fileId);
    if (!file) return null;
    return button(`Open ${file.name} passage`,()=>{
      selectedFile=file.id;
      selectedPassage=anchor;
      tab='Manuscript';
      showSources=true;
      onTargetChange?.();
      if (view && view !== 'write') onNavigate?.('write');
      render();
    });
  }

  function sectionLinks(item,saveLinks) {
    const sections=payload.sections || [];
    if (!sections.length) return null;
    const linked=new Set(item.sectionIds || []);
    const details=el('details',{},[content('summary',linked.size ? 'Edit section links' : 'Link to manuscript sections')]);
    const readable=sections.filter(section=>linked.has(section.id));
    const controls=el('div',{className:'academic-links'},readable.map(section=>button(section.title,()=>{
      if (view !== 'write') onNavigate?.('write');
      chooseSection(section.id,{scroll:true});
    })));
    const form=el('form',{className:'academic-form'});
    const fieldset=el('fieldset',{className:'academic-audit-evidence'},[content('legend','Manuscript sections using this item')]);
    for (const section of sections) {
      const input=el('input',{type:'checkbox',name:'section',value:section.id});
      input.checked=linked.has(section.id);
      fieldset.append(el('label',{},[input,content('span',section.title)]));
    }
    form.append(fieldset,el('button',{text:'Save links',type:'submit',className:'button'}));
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if (!waiting) void saveLinks(new FormData(form).getAll('section'));
    });
    details.append(form);
    if (!readable.length) return details;
    return el('div',{className:'academic-section-links'},[
      el('div',{className:'academic-linked-label'},[content('span','In the manuscript'),controls]),
      details
    ]);
  }

  function showClaim(claim,detail=false,counts) {
    const links=(payload.links || []).filter(link=>link.claimId === claim.id);
    const heading=detail?content('h3',claim.text):button(claim.text,()=>{
      selectedClaim=claim.id;
      mobileClaim=true;
      listPosition=[];
      for (let node=heading.parentElement;node;node=node.parentElement) {
        if (node.scrollHeight>node.clientHeight) listPosition.push([node,node.scrollTop]);
      }
      render();
      const target=board.querySelector('[data-claim-heading]');
      if (target && matchMedia('(max-width:750px)').matches) {
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'start'});
      } else board.querySelector('[data-current-claim]')?.focus({preventScroll:true});
    });
    if (detail) { heading.tabIndex=-1; heading.dataset.claimHeading=''; }
    else if (claim.id===(selectedClaim || payload.claims?.[0]?.id)) {
      heading.dataset.currentClaim='';
      heading.setAttribute('aria-current','true');
    }
    const top=el('header',{},[heading,el('p',{text:`${claim.kind} · ${claim.purpose}`,className:'academic-meta'})]);
    const card=el('article',{className:'academic-card'},[top]);
    const action=detail && ask('claim',claim,claim.text);
    if (action) card.append(action);
    const source=anchorLink(claim.anchor);
    if (source && detail) card.append(source);
    const changes=links.filter(link=>academicLinkState(link,payload.evidence || []).stale).length;
    if (!links.length || changes) {
      card.append(el('p',{className:'academic-flag',text:changes
        ? `${changes} evidence ${changes === 1?'link needs':'links need'} review`:'No evidence linked'}));
    }
    if (!detail && counts && links.length) {
      const summary=relations.filter(rel=>counts.byRelation[rel].current>0).map(rel=>
        counts.byRelation[rel].current+' '+rel);
      if (summary.length) card.append(el('p',{className:'academic-meta',text:'Current links · '+summary.join(' · ')}));
    }
    if (!detail) return card;
    const sections=sectionLinks(claim,sectionIds=>update({...payload,
      claims:payload.claims.map(row=>row.id===claim.id ? {...row,sectionIds} : row)},'Section links saved.'));
    if (sections) card.append(sections);
    for (const link of links) {
      const {record,linked,latest,stale}=academicLinkState(link,payload.evidence || []);
      if (!linked || !record) continue;
      const source=anchorLink(linked.anchor);
      const entry=el('div',{className:'academic-linked'},[
        content('strong',`${link.relation[0].toUpperCase()}${link.relation.slice(1)} · ${record.title}`),
        content('p',linked.value),el('p',{className:'academic-meta',text:linked.locator}),
        el('p',{className:'academic-warrant',text:link.warrant})
      ]);
      if (linked.scope) entry.append(el('p',{className:'academic-meta',text:linked.scope}));
      if (link.quote) entry.append(content('blockquote',link.quote));
      if (source) entry.append(source);
      if (stale) {
        entry.append(el('p',{className:'academic-flag',text:`New evidence revision · ${latest.value} (${latest.locator})`}));
        if (latest.scope) entry.append(el('p',{className:'academic-meta',text:latest.scope}));
        const latestSource=anchorLink(latest.anchor);
        if (latestSource) entry.append(latestSource);
        entry.append(makeForm('Review the new revision',[
          field('Warrant after reviewing the new result','warrant',{value:link.warrant,long:true})
        ],'Approve evidence revision',data=>update({...payload,links:payload.links.map(item=>{
          if (item.id !== link.id) return item;
          const {quote,quoteField,...previous}=item;
          return {...previous,revisionId:latest.id,warrant:data.warrant};
        })},'Evidence link updated.')));
      }
      entry.append(button('Remove link',()=>void update({...payload,links:payload.links.filter(item=>item.id !== link.id)},'Evidence link removed.')));
      card.append(entry);
    }
    const available=(payload.evidence || []).length;
    if (available) {
      if (requestWritingProposal) card.append(auditPanel(claim));
      card.append(makeForm('Link evidence',[
        selectField('Evidence','evidenceId',payload.evidence.map(record=>({value:record.id,label:record.title}))),
        selectField('Relationship','relation',relations),
        field('How does this evidence relate to the claim?','warrant',{long:true})
      ],'Confirm evidence link',data=>{
        const record=payload.evidence.find(item=>item.id === data.evidenceId);
        if (!record) return;
        if (links.some(link=>link.evidenceId===record.id && link.relation===data.relation)) {
          say('This evidence and relationship are already linked.',true);
          return;
        }
        return update({...payload,links:[...(payload.links || []),{id:nextId(),claimId:claim.id,
          evidenceId:record.id,revisionId:record.revisions.at(-1).id,relation:data.relation,warrant:data.warrant}]},'Evidence linked.');
      }));
    }
    card.append(makeForm('Edit claim',[
      field('Claim','text',{value:claim.text,long:true}),selectField('Kind','kind',kinds,claim.kind),
      selectField('Purpose','purpose',purposes,claim.purpose)
    ],'Save claim',data=>update({...payload,claims:payload.claims.map(item=>item.id===claim.id?{...item,...data}:item)},'Claim updated.')));
    if (searchLibrary && claim.purpose && claim.purpose!=='Other') {
      card.append(button('Find templates for this claim',()=>searchLibrary(claim.purpose)));
    }
    for (const form of card.querySelectorAll(':scope > form')) {
      const disclosure=el('details',{},[content('summary',form.querySelector('h3').textContent)]);
      form.replaceWith(disclosure);
      disclosure.append(form);
    }
    return card;
  }

  function auditPanel(claim) {
    const panel=el('section',{className:'academic-card','aria-label':'AI evidence audit'},[
      content('h3','AI evidence audit'),
      stub('Select the evidence to check against this claim. The audit reads each selected item at its latest revision.')
    ]);
    const fieldset=el('fieldset',{className:'academic-audit-evidence'},[content('legend','Evidence to review')]);
    const review=pagedWritingReview(project.id,'academic-evidence',claim.id);
    const previousAudit=audit;
    const previous=previousAudit?.selection.claimId === claim.id ? previousAudit.selection.evidenceIds : [];
    for (const record of payload.evidence || []) {
      const option=el('input',{type:'checkbox',value:record.id});
      option.checked=previous.includes(record.id);
      fieldset.append(el('label',{},[option,content('span',`${record.title} · ${record.revisions.at(-1).locator}`)]));
    }
    const selectAll=button('Select all evidence',()=>{
      for (const box of fieldset.querySelectorAll('input')) box.checked=true;
    });
    const run=button('Run evidence audit',async()=>{
      try {
        const selection={claimId:claim.id,evidenceIds:[...fieldset.querySelectorAll('input:checked')].map(item=>item.value)};
        const controller=new AbortController();
        auditRequest=controller;
        run.disabled=true;
        discard.hidden=true;
        cancel.disabled=false;
        say('Preparing evidence audit…');
        try {
          const result=await review.run({project:{...project,payload},selection,signal:controller.signal,requestWritingProposal,
            status:(page,count)=>say('Reviewing evidence · batch '+(page+1)+' of '+count+'…')});
          if (stop || controller.signal.aborted) return;
          audit=result;
          review.clear();
          auditRequest=undefined;
          say('Evidence audit ready for review.');
          render();
        } finally {
          if (auditRequest === controller) auditRequest=undefined;
          run.disabled=false;
          cancel.disabled=true;
          if (!stop && run.isConnected) void refreshResume(false);
          if (!stop && !run.isConnected && controller.signal.aborted) render();
        }
      } catch (error) {
        if (!stop && error.name !== 'AbortError') say(error.message,true);
      }
    },true);
    const cancel=button('Cancel audit',()=>{
      auditRequest?.abort();
      say('Evidence audit canceled.');
    });
    run.disabled=Boolean(auditRequest);
    cancel.disabled=!auditRequest;
    const discard=button('Discard saved audit',()=>{
      review.clear();
      run.textContent='Run evidence audit';
      discard.hidden=true;
    });
    discard.hidden=true;
    let savedSelection;
    const updateLabel=()=>{
      const ids=[...fieldset.querySelectorAll('input:checked')].map(input=>input.value);
      run.textContent=savedSelection && JSON.stringify(ids)===JSON.stringify(savedSelection.evidenceIds) ?
        'Resume evidence audit' : 'Run evidence audit';
    };
    fieldset.addEventListener('change',updateLabel);
    selectAll.addEventListener('click',updateLabel);
    discard.addEventListener('click',()=>{ savedSelection=undefined; });
    async function refreshResume(restoreSelection) {
      const saved=await review.resume({...project,payload});
      if (!panel.isConnected || auditRequest) return;
      savedSelection=saved?.selection;
      if (savedSelection && restoreSelection) for (const box of fieldset.querySelectorAll('input')) {
        box.checked=savedSelection.evidenceIds.includes(box.value);
      }
      discard.hidden=!saved;
      updateLabel();
    }
    panel.append(fieldset,el('div',{className:'academic-actions'},[selectAll,run,cancel,discard]));
    if (review.receipt()) void refreshResume(true);
    if (audit?.selection.claimId !== claim.id) return panel;
    panel.append(content('h4','Review findings'));
    for (const finding of audit.findings) {
      const evidence=audit.scope.evidence.find(item=>item.evidenceId === finding.evidenceId);
      const result=el('article',{className:'academic-linked'},[
        content('strong',`${evidence.title} · ${finding.relation}`),
        content('p',finding.warrant)
      ]);
      if (finding.quote) result.append(content('blockquote',finding.quote));
      const existing=(payload.links || []).find(link=>link.claimId === claim.id &&
        link.evidenceId === finding.evidenceId && link.relation === finding.relation);
      if (finding.relation!=='insufficient' && existing?.revisionId!==finding.revisionId) result.append(button(
        existing?'Update link to reviewed revision':'Approve evidence link',()=>{
        try {
          void update(approvedAcademicAuditLink(payload,audit.scope,finding,nextId(),existing),'Evidence link approved.');
        } catch (error) { say(error.message,true); }
      }));
      panel.append(result);
    }
    panel.append(button('Dismiss audit',()=>{audit=undefined;render();}));
    return panel;
  }

  function claimForm(anchor) {
    return makeForm(anchor?'Add anchored claim':'Add claim',[
      field('Claim','text',{long:true}),selectField('Kind','kind',kinds),selectField('Purpose','purpose',purposes)
    ],'Add claim',data=>{
      const claim={id:nextId(),...data,...(anchor?{anchor}:{})};
      selectedClaim=claim.id;
      tab='Claims';
      return update({...payload,claims:[...(payload.claims || []),claim]},'Claim added.');
    });
  }

  function renderClaims() {
    const claims=payload.claims || [];
    const selected=claims.find(claim=>claim.id === selectedClaim) || claims[0];
    const coverage=academicCoverage(payload);
    const report=el('section',{className:'academic-card','aria-label':'Whole-paper evidence coverage'},[
      content('h3','Evidence coverage'),
      content('p',coverage.claimCount+(coverage.claimCount===1?' claim · ':' claims · ')+coverage.withoutLinks+' without evidence links · '+coverage.withStaleLinks+' with older revisions'),
      el('details',{},[content('summary','View evidence totals'),
        content('p',coverage.withoutCurrentSupport+(coverage.withoutCurrentSupport===1?' claim has':' claims have')+' no current supporting link. '+
          coverage.unlinkedEvidence+(coverage.unlinkedEvidence===1?' evidence item has':' evidence items have')+' no saved claim link.'),
        ...relations.map(relation=>content('p',relation+' · '+coverage.byRelation[relation].current+' current · '+coverage.byRelation[relation].stale+' older')),
        content('p','Counts reflect saved links. Unlinked sources may still bear on a claim.')])
    ]);
    const list=el('section',{className:'academic-column','aria-label':'Claim list'},[
      content('h2','Argument ledger'),...(claims.length?[report]:[]),
      claims.length?el('div',{className:'academic-stack'},claims.map((claim,index)=>showClaim(claim,false,coverage.claims[index]))):
        stub('Add a finding, hypothesis, or limitation to start tracking its evidence.'),
      el('details',{},[content('summary','Add claim'),claimForm()])
    ]);
    const detail=el('section',{className:'academic-column','aria-label':'Claim details'},
      selected?[showClaim(selected,true)]:[stub('Select a claim to see its supporting and qualifying evidence.')]);
    const back=button('Back to claims',()=>{
      mobileClaim=false;
      render();
      board.querySelector('[data-current-claim]')?.focus({preventScroll:true});
      for (const [node,offset] of listPosition) if (node.isConnected) node.scrollTop=offset;
    });
    back.classList.add('academic-back');
    detail.prepend(back);
    return el('div',{className:'academic-columns academic-claims','data-detail':String(mobileClaim)},[list,detail]);
  }

  function evidenceForm(record,anchor) {
    const fields=[];
    if (!record) fields.push(field('Title','title',{max:250}));
    const previous = record?.revisions.at(-1);
    fields.push(field('Result or excerpt','value',{long:true}),
      field('Locator · figure, table cell, run, or citation','locator',{max:500,value:previous?.locator || ''}),
      field('Scope · population, comparison, metric, unit, or limitations','scope',{long:true,required:false,value:previous?.scope || ''}));
    return makeForm(record?'Add evidence revision':'Add evidence',fields,record?'Save new revision':'Save evidence',data=>{
      const {title,...details}=data;
      const revision={id:nextId(),...details,...(anchor?{anchor}:{})};
      const evidence=record?payload.evidence.map(item=>item.id===record.id?{...item,revisions:[...item.revisions,revision]}:item):
        [...(payload.evidence || []),{id:nextId(),title,revisions:[revision]}];
      tab='Evidence';
      return update({...payload,evidence},record?'Revision added. Existing claims still point to the version they reviewed.':'Evidence added.');
    });
  }

  function renderEvidence() {
    const evidence=payload.evidence || [];
    const list=el('section',{className:'academic-column','aria-label':'Evidence versions'},[
      content('h2','Evidence'),
      evidence.length?el('div',{className:'academic-stack'},evidence.map(record=>{
        const latest=record.revisions.at(-1);
        const heading=el('header',{},[content('h3',record.title),
          el('p',{text:`Revision ${record.revisions.length} · ${latest.locator}`,className:'academic-meta'})]);
        const article=el('article',{className:'academic-card'},[heading,content('p',latest.value)]);
        if (latest.scope) article.append(el('p',{text:latest.scope,className:'academic-meta'}));
        const action=ask('evidence',record,record.title);
        if (action) article.append(action);
        const source=anchorLink(latest.anchor);
        if (source) article.append(source);
        if (record.revisions.length > 1) {
          article.append(el('details',{},[content('summary','Earlier revisions'),el('ol',{},record.revisions.slice(0,-1).map(revision=>
            el('li',{},[content('p',revision.value),el('small',{text:revision.locator})])))]));
        }
        article.append(el('details',{},[content('summary','Revise evidence'),evidenceForm(record)]));
        return article;
      })):stub('Save a result, citation excerpt, or observation. You can link it to one or more claims.')
    ]);
    return el('div',{className:'academic-columns'},[list,el('section',{className:'academic-column'},[evidenceForm()])]);
  }

  function patchControls(file,passage) {
    const preview=el('div',{className:'academic-stack',hidden:''});
    const replacement=field('Revised prose','revision',{value:passage.quote,long:true});
    let previewRevision=0;
    const form=makeForm('Prepare a source patch',[replacement],'Preview patch',async data=>{
      preview.hidden=true;
      const revision=++previewRevision;
      try {
        const {patch,revised}=await createAcademicPatch(file,passage,data.revision);
        if (stop || !preview.isConnected || revision!==previewRevision) return;
        preview.replaceChildren(
          content('h4','Review before export'),
          el('div',{className:'academic-diff'},[
            el('div',{},[content('strong','Original'),content('pre',patch.expected)]),
            el('div',{},[content('strong','Revised'),content('pre',patch.replacement)])
          ]),
          el('div',{className:'academic-actions'},[
            button('Download patch',()=>download(`${file.name}.patch.json`,JSON.stringify(patch,null,2)+'\n','application/json')),
            button('Download revised .tex',()=>download(file.name.replace(/\.tex$/iu,'.revised.tex'),revised,'text/x-tex'),true)
          ])
        );
        preview.hidden=false;
      } catch (error) { if (!stop) say(error.message,true); }
    });
    replacement.addEventListener('input',()=>{previewRevision++;preview.hidden=true;say('');});
    return el('section',{className:'academic-stack'},[form,preview]);
  }

  function renderSources() {
    const files=payload.files || [];
    const file=files.find(entry=>entry.id === selectedFile) || files[0];
    const passages=file?academicPassages(file):[];
    const passage=passages.find(item=>selectedPassage?.hash === item.hash && selectedPassage?.start === item.start &&
      selectedPassage?.end===item.end && selectedPassage?.quote===item.quote);
    const upload=el('input',{type:'file',accept:'.tex,.bib',multiple:''});
    upload.addEventListener('change',async()=>{
      const picked=[...upload.files];
      if (!picked.length || waiting || stop) return;
      if (picked.length+files.length>maxFiles || picked.some(item=>item.size>maxFileBytes)) {
        say('Import up to 12 files, each up to 300 KB.',true);
        return;
      }
      try {
        upload.disabled=true;
        const sources=await Promise.all(picked.map(async item=>decodeAcademicFile(item.name,new Uint8Array(await item.arrayBuffer()))));
        if (stop) return;
        const existing=payload.files || [];
        const next=[...existing];
        for (const source of sources) {
          if (!next.some(item=>item.name===source.name && item.hash===source.hash)) next.push(source);
        }
        if (next.length===existing.length) {
          say('These exact source revisions are already imported.');
          return;
        }
        selectedFile=next.at(-1).id;
        selectedPassage=undefined;
        await update({...payload,files:next},'Source imported.');
      } catch (error) { if (!stop) say(error.message,true); }
      finally { upload.disabled=false; }
    });
    const source=el('section',{className:'academic-column','aria-label':'Manuscript source'},[
      content('h2','Manuscript source'),
      el('label',{className:'academic-upload'},[content('span','Import UTF-8 .tex or .bib files'),upload])
    ]);
    const panel=el('section',{className:'academic-column','aria-label':'Selected passage'});
    if (!file) {
      source.append(stub('Imported files stay unchanged. You can attach a source passage to a claim or export a reviewed prose patch.'));
      panel.append(stub('Import a reference .tex or .bib file to cite from it. Edit the active manuscript in Draft.'));
      return el('div',{className:'academic-columns'},[source,panel]);
    }
    const sourcePicker=selectField('File','source',files.map((item,index)=>({value:item.id,label:
      files.some(other=>other.id!==item.id && other.name===item.name)?`${item.name} · revision ${files.slice(0,index+1).filter(other=>other.name===item.name).length}`:item.name
    })),file.id);
    sourcePicker.addEventListener('change',event=>{
      selectedFile=event.target.value;
      selectedPassage=undefined;
      render();
    });
    source.append(sourcePicker);
    if (passages.length) {
      source.append(el('div',{className:'academic-passage-list'},passages.map((item,index)=>{
        const select=button(item.quote.length>175?`${item.quote.slice(0,172)}…`:item.quote,()=>{
          selectedFile=file.id;
          selectedPassage=item;
          render(index);
        });
        select.setAttribute('aria-pressed',String(passage===item));
        select.dataset.passage=String(index);
        return select;
      })));
    }
    source.append(el('details',{},[content('summary','View original file'),el('pre',{text:file.text,className:'academic-source'})]));
    if (!passage) {
      panel.append(stub(passages.length?'Select a passage to attach evidence, add a claim, or prepare a patch.':
        'This file has no selectable plain prose passages. You can still view the original.'));
    } else {
      const anchor=anchorFrom(passage);
      panel.append(content('h2','Selected passage'),el('blockquote',{text:passage.quote}));
      const matches= (payload.claims || []).filter(claim=>claim.anchor?.fileId===anchor.fileId && claim.anchor?.start===anchor.start &&
        claim.anchor?.end===anchor.end && claim.anchor?.quote===anchor.quote);
      if (matches.length) panel.append(el('div',{className:'academic-stack'},matches.map(claim=>showClaim(claim))));
      panel.append(el('details',{},[content('summary','Add claim'),claimForm(anchor)]),
        el('details',{},[content('summary','Save as evidence'),evidenceForm(null,anchor)]));
      if (passage.editable) panel.append(patchControls(file,passage));
      else panel.append(stub('This passage can be linked as evidence. Patches require plain prose within a supported TeX document region.'));
    }
    return el('div',{className:'academic-columns'},[source,panel]);
  }

  function graphPreview(graph) {
    const svg=(tag,attrs={},children=[])=>{
      const element=document.createElementNS('http://www.w3.org/2000/svg',tag);
      for (const [key,value] of Object.entries(attrs)) element.setAttribute(key,value);
      element.append(...children);
      return element;
    };
    const width=680, card=184, horizontal=224, vertical=108;
    const columns=graph.template === 'argumentative-essay' ?
      [['point'],['evidence'],['significance']] : [
        ['scenario','related-work','design-interview'],
        ['challenge','preliminary-result','insight'],
        ['design-component','result','ablation']
      ];
    const groups=columns.map(group=>graph.nodes.filter(node=>group.includes(node.kind)));
    const locations=new Map(groups.flatMap((nodes,column)=>nodes.map((node,row)=>[node.id,
      {x:column*horizontal+24,y:row*vertical+24}])));
    const height=Math.max(120,...groups.map(items=>items.length*vertical));
    const arrows=graph.edges.map(edge=>{
      const from=locations.get(edge.from), to=locations.get(edge.to);
      if (!from || !to) return '';
      const same=from.x===to.x, forward=from.x<to.x, down=from.y<to.y;
      const start=same?[from.x+card/2,from.y+(down?58:0)]:[from.x+(forward?card:0),from.y+29];
      const end=same?[to.x+card/2,to.y+(down?0:58)]:[to.x+(forward?0:card),to.y+29];
      const bend=same?(start[1]+end[1])/2:(start[0]+end[0])/2;
      const line=same?`M${start} C${start[0]+26},${bend} ${end[0]+26},${bend} ${end}`:
        `M${start} C${bend},${start[1]} ${bend},${end[1]} ${end}`;
      return svg('path',{d:line,class:edge.from === selectedNode || edge.to === selectedNode ?
        'academic-graph-edge selected':'academic-graph-edge','marker-end':'url(#academic-arrow)'});
    });
    const nodes=graph.nodes.map(node=>{
      const {x,y}=locations.get(node.id);
      const caption=node.text.trim().replace(/\s+/gu,' ');
      const title=nodeTitle(node);
      const summary=caption.length>24?`${caption.slice(0,23)}…`:caption || 'Add your text';
      const shortTitle=title.length>22?`${title.slice(0,21)}…`:title;
      const group=svg('g',{transform:`translate(${x} ${y})`,tabindex:'0',role:'button',
        'aria-label':`${title} · ${caption || 'Add your text'}`,
        'aria-pressed':String(node.id===selectedNode),'data-academic-node':node.id,
        class:'academic-graph-node'},[
        svg('rect',{width:card,height:58}),
        svg('text',{x:12,y:22,class:'academic-graph-kind'},[document.createTextNode(shortTitle)]),
        svg('text',{x:12,y:43,class:'academic-graph-text'},[document.createTextNode(summary)])
      ]);
      const select=()=>{
        const previous=group.closest('.academic-graph-scroll');
        const {scrollLeft,scrollTop}=previous;
        selectedNode=node.id;
        render();
        const next=board.querySelector('.academic-graph-scroll');
        next.scrollLeft=scrollLeft;
        next.scrollTop=scrollTop;
        const focused=next.querySelector('[aria-pressed="true"]');
        focused.focus({preventScroll:true});
        focused.scrollIntoView({block:'nearest',inline:'nearest'});
      };
      group.addEventListener('click',select);
      group.addEventListener('keydown',event=>{
        if (!['Enter',' '].includes(event.key)) return;
        event.preventDefault();
        select();
      });
      return group;
    });
    return el('div',{className:'academic-graph-scroll'},[
      svg('svg',{viewBox:`0 0 ${width} ${height}`,width,height,role:'group','aria-label':'Argument graph'},[
        svg('defs',{},[svg('marker',{id:'academic-arrow',markerWidth:7,markerHeight:7,refX:6,refY:3,orient:'auto'},[
          svg('path',{d:'M0 0 L7 3 L0 6Z',class:'academic-graph-arrow'})
        ])]),...arrows,...nodes
      ])
    ]);
  }

  function renderGraph() {
    const graph=payload.graph;
    const start=el('section',{className:'academic-column'},[content('h2','Argument structure')]);
    if (!graph) {
      start.append(makeForm('Start an empty graph',[
        selectField('Graph type','template',[
          {value:'systems-paper',label:'Systems paper'},{value:'argumentative-essay',label:'Argumentative essay'}
        ])
      ],'Create graph',({template})=>update({...payload,graph:{template,nodes:[],edges:[]}},'Argument graph created.')));
      return start;
    }
    const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
    const current=nodes.get(selectedNode) || graph.nodes[0];
    if (current) selectedNode=current.id;
    start.append(content('p',graph.template==='systems-paper'?'Systems paper':'Essay'),graphPreview(graph));
    if (saveReferenceCard && graph.nodes.length) start.append(button('Save as Template',()=>{
      const nodes=graph.nodes.map(({id,kind,text,title})=>({id,kind,text,title:title || graphTypeNames[kind]}));
      const edges=graph.edges.map(({id,...edge})=>edge);
      saveReferenceCard({template:graph.template,title:'',description:'',nodes,edges});
    }));
    const addNode=makeForm('Add a node',[
      selectField('Kind','kind',graphTypes[graph.template].map(kind=>({value:kind,label:graphTypeNames[kind]}))),field('Text','text',{long:true})
    ],'Add node',data=>{
      const node={id:nextId(),...data};
      selectedNode=node.id;
      return update({...payload,graph:{...graph,nodes:[...graph.nodes,node]}},'Node added.');
    });
    const detail=el('section',{className:'academic-column','aria-label':'Selected argument node'});
    if (current) {
      const action=ask('argument-node',current,nodeTitle(current));
      if (action) detail.append(action);
      const authorField=field('Authored text','text',{value:current.text,long:true});
      const hint=current.hint?el('p',{text:current.hint,className:'academic-meta'}):null;
      detail.append(makeForm(`Edit ${nodeTitle(current).toLowerCase()}`,[...(hint?[hint]:[]),authorField],
        'Save node',data=>update({...payload,graph:{...graph,nodes:graph.nodes.map(node=>
          node.id===current.id?{...node,text:data.text}:node)}},'Node updated.')));
      const sections=sectionLinks(current,sectionIds=>update({...payload,graph:{...graph,
        nodes:graph.nodes.map(row=>row.id===current.id ? {...row,sectionIds} : row)}},'Section links saved.'));
      if (sections) detail.append(sections);
      const source=anchorLink(current.anchor);
      if (source) detail.append(source);
      if (selectedPassage) {
        detail.append(button('Link selected manuscript passage',()=>void update({...payload,graph:{...graph,nodes:graph.nodes.map(node=>
          node.id===current.id?{...node,anchor:anchorFrom(selectedPassage)}:node)}},'Passage linked.')));
      }
      const links=graph.edges.filter(edge=>edge.from===current.id || edge.to===current.id);
      if (links.length) {
        detail.append(el('div',{className:'academic-stack'},[content('h3','Connections'),...links.map(edge=>
          el('div',{className:'academic-linked'},[
            content('p',`${nodeTitle(nodes.get(edge.from))} → ${edge.kind} → ${nodeTitle(nodes.get(edge.to))}`),
            el('details',{},[content('summary',edge.text?'Edit connection notes':'Add connection notes'),
              makeForm('Connection notes',[field('Notes','text',{value:edge.text || '',long:true,required:false})],
                'Save notes',data=>update({...payload,graph:{...graph,edges:graph.edges.map(item=>
                  item.id===edge.id?{...item,text:data.text}:item)}},'Connection notes updated.'))]),
            ...(edge.text?[el('p',{className:'academic-meta',text:edge.text})]:[]),
            button('Remove connection',()=>void update({...payload,graph:{...graph,edges:graph.edges.filter(item=>item.id!==edge.id)}},'Connection removed.'))
          ]))]));
      }
      const targets=graph.nodes.filter(node=>node.id!==current.id).map(node=>({value:node.id,label:
        node.text?`${nodeTitle(node)} · ${node.text.slice(0,48)}`:nodeTitle(node)}));
      if (targets.length) detail.append(makeForm('Connect this node',[
        selectField('Relationship','kind',edgeTypes),selectField('Target node','to',targets)
      ],'Add connection',data=>update({...payload,graph:{...graph,edges:[...graph.edges,{id:nextId(),from:current.id,...data}]}},'Connection added.')));
      detail.append(button('Remove node and its connections',()=>void update({...payload,graph:{...graph,
        nodes:graph.nodes.filter(node=>node.id!==current.id),
        edges:graph.edges.filter(edge=>edge.from!==current.id && edge.to!==current.id)}},'Node removed.')));
    }
    start.append(el('details',{},[content('summary','Add another node'),addNode]));
    return el('div',{className:'academic-columns'},[start,detail]);
  }

  function chooseSection(id,{edit=false,scroll=false}={}) {
    const section=payload.sections?.find(item=>item.id === id);
    if (!section) return false;
    selectedSection=id;
    guideSection=id;
    editSection=edit || drafts.has(id) ? id : undefined;
    showSources=false;
    onTargetChange?.({targetKind:'section',targetId:section.id,label:section.title});
    render();
    if (scroll) {
      const row=board.querySelector(`[data-section="${section.id}"]`);
      row?.scrollIntoView({block:'nearest'});
      row?.querySelector('button')?.focus({preventScroll:true});
    }
    return true;
  }

  function demoPdf(source) {
    if (project.id!==academicDemoId) return null;
    return el('a',{text:source===academicDemoPaper ? 'Open typeset PDF' : 'Open original demo PDF',
      className:'button subtle',href:'/academic-demo.pdf',target:'_blank',rel:'noopener'});
  }

  function latexTools() {
    if (!payload.latex) return button('Convert draft to LaTeX',async()=>{
      if ([...(payload.sections || [])].some(section=>drafts.has(section.id))) {
        say('Save or discard section edits before converting the manuscript.',true);
        return;
      }
      await update(convertToLatex(payload,project.title),'Converted to native LaTeX. Existing text and links were retained.');
    });
    const savedSource=latexSource(payload);
    const details=el('details',{className:'latex-document'});
    details.open=Boolean(sourceChange);
    const sourceField=field('Complete LaTeX source','source',{value:sourceChange?.text ?? savedSource,long:true,max:latexLimit});
    const textarea=sourceField.querySelector('textarea');
    textarea.rows=18;
    textarea.spellcheck=false;
    const fileInput=el('input',{type:'file',accept:'.tex,text/plain','aria-label':'Open a LaTeX file'});
    fileInput.onchange=async()=>{
      const file=fileInput.files[0];
      if (!file) return;
      try {
        if (file.size>latexLimit*4) throw Error('This file exceeds the LaTeX source limit.');
        const exact=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
        if (exact.length>latexLimit) throw Error('This file exceeds the LaTeX source limit.');
        rememberSource({base:sourceChange?.base ?? savedSource,text:exact});
        textarea.value=exact;
      } catch(error) { say(error.message,true); }
      finally { fileInput.value=''; }
    };
    textarea.oninput=()=>{
      rememberSource({base:sourceChange?.base ?? savedSource,text:textarea.value});
    };
    const form=el('form',{className:'academic-form'},[
      el('div',{className:'latex-actions'},[
        el('label',{},[content('span','Open .tex file'),fileInput]),
        button('Download .tex',()=>download('main.tex',savedSource,'text/plain;charset=utf-8')),
        ...[demoPdf(savedSource)].filter(Boolean)
      ]),
      sourceField,
      el('div',{className:'latex-actions'},[el('button',{text:'Save LaTeX source',type:'submit',className:'button primary'}),
        button('Reset to saved source',()=>{
          rememberSource(undefined);
          textarea.value=savedSource;
        })])
    ]);
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!sourceChange || waiting) return;
      if (sourceChange.base !== savedSource || (payload.sections || []).some(section=>drafts.has(section.id))) {
        say('Save or discard pending section edits before replacing the document source.',true);
        return;
      }
      try {
        const parsed=parseLatex(sourceChange.text,payload.sections || [],nextId);
        const retained=new Set(parsed.sections.map(section=>section.id));
        const linked=[...(payload.claims || []),...(payload.graph?.nodes || [])].flatMap(item=>item.sectionIds || []);
        linked.push(...(payload.readerGuide?.sections || []).map(item=>item.sectionId));
        if (linked.some(id=>!retained.has(id))) throw Error('A renamed or removed section has graph links or a reader brief. Clear those before replacing the source.');
        const selected=parsed.sections.some(section=>section.id === selectedSection);
        const draft=sourceChange;
        form.querySelectorAll('textarea,input,button').forEach(control=>{control.disabled=true;});
        rememberSource(undefined);
        if (!await update({...payload,...parsed},'LaTeX source saved.')) {
          rememberSource(draft);
          form.querySelectorAll('textarea,input,button').forEach(control=>{control.disabled=false;});
        } else if (!selected) {
          selectedSection=editSection=undefined;
          onTargetChange?.();
          render();
        }
      } catch(error) { say(error.message,true); }
    };
    details.append(content('summary','LaTeX document'),form);
    return details;
  }

  function renderDraft() {
    const native=Boolean(payload.latex);
    const sections=payload.sections || [];
    const draft=el('section',{className:'mode-write-document','aria-label':'Academic manuscript'});
    draft.append(latexTools());
    if (!sections.length) {
      draft.append(stub('Add a section or start writing in the composer.'));
    }
    for (const section of sections) {
      const selected=section.id === selectedSection;
      const row=el('article',{className:'mode-writing-unit','data-section':section.id});
      row.toggleAttribute('data-selected',selected);
      const select=button(section.title,()=>chooseSection(section.id,{scroll:true}));
      select.setAttribute('aria-pressed',String(selected));
      const edit=button('Edit',()=>{
        chooseSection(section.id,{edit:true});
        board.querySelector(`[data-section="${section.id}"] textarea`)?.focus();
      });
      edit.setAttribute('aria-label','Edit ' + section.title);
      row.append(el('header',{},[select,edit]));
      if (drafts.has(section.id) && editSection!==section.id) row.append(content('span','Unsaved draft'));
      if (section.id === editSection) {
        const form=makeForm('Edit section',[
          field('Section title','title',{value:section.title,max:160}),
          field(native ? 'LaTeX body' : 'Section text','text',{value:section.text,long:true,max:sectionLimit,required:false})
        ],'Save section',async data=>{
          if (!drafts.confirmSave(section.id,{title:section.title,text:section.text})) return;
          const submitted={title:form.elements.title.value,text:form.elements.text.value};
          data.text=submitted.text;
          if (native && section.prefix === undefined && latexBodyProblem(data.text)) {
            say(latexBodyProblem(data.text),true);
            return;
          }
          const ok=await update({...payload,sections:sections.map(item=>item.id === section.id ? {...item,...data} : item)},'Section saved.');
          if (ok) {
            const finished=drafts.finishSave(section.id,submitted);
            if (!stop) {
              if (finished && editSection===section.id) editSection=undefined;
              render();
            }
          }
        });
        if (native) {
          form.elements.text.spellcheck=false;
          form.elements.text.classList.add('latex-source');
          if (section.prefix !== undefined) form.elements.title.readOnly=true;
        }
        const indicator=el('div',{text:'Unsaved draft',role:'status'});
        drafts.bind(section.id,{title:form.elements.title,text:form.elements.text},indicator);
        row.append(indicator,form,button('Discard edit',()=>{
          if (drafts.has(section.id) && !window.confirm('Discard this section draft and restore the saved text?')) return;
          drafts.clear(section.id);
          chooseSection(section.id);
        }));
      } else {
        row.append(el(native ? 'pre' : 'p',{className:'mode-writing-text'+(native ? ' latex-source' : ''),text:section.text || 'Empty section'}));
      }
      draft.append(row);
    }
    const add=el('details',{},[content('summary','Add section'),makeForm('New section',[
      field('Section title','title',{max:160}),field(native ? 'LaTeX body' : 'Section text','text',{long:true,max:sectionLimit,required:false})
    ],'Add section',async data=>{
      const section={id:nextId(),...data};
      if (native && latexBodyProblem(section.text)) { say(latexBodyProblem(section.text),true); return; }
      if (await update({...payload,sections:[...sections,section]},'Section added.')) chooseSection(section.id,{scroll:true});
    })]);
    draft.append(add);
    return draft;
  }

  function renderBook() {
    const paper=createModeBook({title:project.title,entries:academicBookEntries(payload),
      empty:'Write a section or import a manuscript in Write to read it here.'});
    if (payload.latex) {
      const source=latexSource(payload);
      const actions=el('div',{className:'latex-actions'},[
        button('Download .tex',()=>download('main.tex',source,'text/plain;charset=utf-8')),
        ...[demoPdf(source)].filter(Boolean)
      ]);
      if (project.id!==academicDemoId || source!==academicDemoPaper) {
        actions.append(el('span',{className:'latex-preview-note',text:'Reading preview · Download the source for full typesetting.'}));
      }
      paper.children[0].after(actions);
      if (project.id===academicDemoId && source===academicDemoPaper) {
        const figures=[
          ['design','pipeline','Both policies read the same replay. The triggered path calls the classifier only above the wake threshold.',
            'Figure 1. Paired replay design'],
          ['results','power','Modelled mean power rises from 60 mW when idle to 100 mW at full duty. The gate’s worked operating point is 68 mW at 20% active duty.',
            'Figure 2. Sensitivity to active duty cycle'],
          ['results','outcomes','Both policies detect 45 alarms. Only the baseline detects the quiet chime, and both miss four. There are no gated-only detections.',
            'Figure 3. Paired alarm outcomes']
        ];
        for (const [section,name,alt,caption] of figures) {
          paper.querySelector('[data-mode-book-id="'+section+'"]')?.append(el('figure',{className:'paper-demo-figure'},[
            el('img',{src:'/academic-demo-figures/'+name+'.png',alt,loading:'lazy'}),
            content('figcaption',caption)
          ]));
        }
      }
    }
    return paper;
  }

  function renderOrder() {
    const claims=ordered === 'claims';
    const key=claims ? 'claims' : 'sections';
    const items=payload[key] || [];
    const section=el('section',{className:'mode-organizer','aria-label':'Academic organizer'},[
      content('h2','Organizer'),
      el('div',{className:'mode-subtabs',role:'group','aria-label':'What to organize'},
        [['sections','Sections'],['claims','Claims']].map(([value,label])=>{
          const control=button(label,()=>{ ordered=value; render(); });
          control.setAttribute('aria-pressed',String(value === ordered));
          return control;
        }))
    ]);
    if (items.length) section.append(organizerRows(items.map(item=>({
      id:item.id,title:claims ? item.text : item.title
    })),{
      open(id){
        if (claims) {
          selectedClaim=id;
          mobileClaim=true;
          tab='Claims';
          onNavigate?.('graph');
        } else {
          onNavigate?.('write');
          chooseSection(id,{scroll:true});
        }
      },
      async move(id,step){
        const next=moveDocumentItem(items,id,step);
        if (next !== items && await update({...payload,[key]:next},claims ? 'Claim moved.' : 'Section moved.')) {
          board.querySelector(`[data-organizer-id="${id}"] button`)?.focus({preventScroll:true});
        }
      }
    }));
    else section.append(stub(claims ? 'Add claims in Graph to organize them here.' : 'Add manuscript sections in Write to organize them here.'));
    return section;
  }

  function renderReaderGuide() {
    const guide=payload.readerGuide || {audience:'',takeaway:'',sections:[]};
    const sections=payload.sections || [];
    function guideForm(id,title,fields,keys,submitText,saveFields) {
      const form=makeForm(title,fields,submitText,async()=>{
        if (!guideDrafts.confirmSave(id,current)) return;
        const submitted=Object.fromEntries(keys.map(key=>[key,controls[key].value]));
        if (await saveFields(submitted)) {
          guideDrafts.finishSave(id,submitted);
          if (!stop) render();
        }
      });
      const controls=Object.fromEntries(keys.map(key=>[key,form.elements[key]]));
      const current=Object.fromEntries(keys.map(key=>[key,controls[key].value]));
      const indicator=el('div',{text:'Unsaved draft',role:'status'});
      guideDrafts.bind(id,controls,indicator);
      form.append(indicator);
      return form;
    }
    const panel=el('section',{className:'academic-stack','aria-label':'Reader guide'},[
      guideForm('paper','Who the paper is for',[
        field('Audience and assumed knowledge','audience',{value:guide.audience,long:true,max:600,required:false}),
        field('What the reader should take away','takeaway',{value:guide.takeaway,long:true,max:600,required:false})
      ],['audience','takeaway'],'Save paper brief',fields=>update({...payload,readerGuide:{...guide,...fields}},'Paper brief saved.'))
    ]);
    if (!sections.length) {
      panel.append(stub('Add a manuscript section to give it a reader question.'));
      return panel;
    }
    const section=sections.find(row=>row.id===guideSection) || sections[0];
    const saved=guide.sections.find(row=>row.sectionId===section.id);
    const sectionEditor=guideForm('section:'+section.id,'What this section explains',[
      selectField('Manuscript section','section',sections.map(({id,title})=>({value:id,label:title})),section.id),
      field('Question the reader brings to this section','question',{value:saved?.question,max:300,required:false}),
      field('What the reader should understand afterward','goal',{value:saved?.goal,long:true,max:400,required:false})
    ],['question','goal'],'Save section brief',({question,goal})=>{
      const updated=guide.sections.filter(row=>row.sectionId!==section.id);
      if (question.trim() || goal.trim()) updated.push({sectionId:section.id,question,goal});
      return update({...payload,readerGuide:{...guide,sections:updated}},'Section brief saved.');
    });
    sectionEditor.elements.section.onchange=()=>{
      guideSection=sectionEditor.elements.section.value;
      render();
      board.querySelector('select[name="section"]')?.focus();
    };
    panel.append(sectionEditor);
    return panel;
  }

  function render(passageIndex) {
    board.dataset.modeView=view || 'standalone';
    if (view === 'book') {
      board.replaceChildren(renderBook());
      return;
    }
    if (view === 'board') {
      board.replaceChildren(status,renderOrder());
      return;
    }
    if (view === 'write') {
      const tools=el('nav',{className:'mode-subtabs','aria-label':'Academic writing views'},[
        ...[['Draft',false],['Source files',true]].map(([label,sources])=>{
          const control=button(label,()=>{
            showSources=sources;
            if (sources) onTargetChange?.();
            render();
            board.querySelector(`[data-academic-write-tab="${label}"]`)?.focus();
          });
          control.dataset.academicWriteTab=label;
          control.setAttribute('aria-pressed',String(showSources === sources));
          return control;
        })
      ]);
      board.replaceChildren(tools,status,showSources ? renderSources() : renderDraft());
      if (passageIndex!==undefined) board.querySelector(`[data-passage="${passageIndex}"]`)?.focus({preventScroll:true});
      return;
    }
    const tabs=(view === 'graph' ? ['Structure','Claims','Evidence','Reader guide'] : ['Claims','Structure','Evidence','Reader guide','Manuscript']).map(item=>{
      const control=button(item,()=>{
        tab=item;
        render();
        board.querySelector(`[data-academic-tab="${item}"]`)?.focus();
      });
      control.dataset.academicTab=item;
      control.setAttribute('aria-pressed',String(tab === item));
      return control;
    });
    board.replaceChildren(el('nav',{'aria-label':'Academic workspace views'},tabs),status,
      tab==='Claims'?renderClaims():tab==='Structure'?renderGraph():tab==='Evidence'?renderEvidence():tab==='Reader guide'?renderReaderGuide():renderSources());
    if (passageIndex!==undefined) board.querySelector(`[data-passage="${passageIndex}"]`)?.focus({preventScroll:true});
  }
  render();
  const dispose=()=>{stop=true;auditRequest?.abort();board.remove();};
  dispose.setView=next=>{
    if (view === next) return;
    view=next;
    say('');
    if (next === 'graph' && tab === 'Manuscript') tab='Structure';
    render();
  };
  dispose.focusTarget=id=>chooseSection(id,{scroll:true});
  dispose.clearTarget=()=>{
    selectedSection=editSection=undefined;
    render();
  };
  dispose.insertText=async text=>{
    const problem=payload.latex && latexBodyProblem(text);
    if (problem) { say(problem,true); return false; }
    const sections=payload.sections || [];
    const section=sections.find(item=>item.id === selectedSection) || sections.at(-1);
    const inserted=section ? {...section,text:[section.text,text].filter(Boolean).join('\n\n')} :
      {id:nextId(),title:'Draft',text};
    const next=section ? sections.map(item=>item.id === section.id ? inserted : item) : [inserted];
    if (!await update({...payload,sections:next},section ? 'Draft text added.' : 'Draft created.')) return false;
    chooseSection(inserted.id);
    return true;
  };
  return dispose;
}
