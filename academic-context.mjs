import {createHash} from 'node:crypto';
import { z } from 'zod';
import {academicCoverage} from './public/academic.js';
import {academicPaperVisuals,latexPassageOffset,latexReferences} from './public/academic-latex.js';

const id = z.string().min(1).max(160);
const collections = ['sections','claims','evidence','nodes','files'];
const kinds = ['coverage','catalog','section','section-links','claim','claim-links','link','evidence','revisions','node','neighbors','file','latex-preamble','paper-visuals','paper-visual'];
export const academicReadSchema = z.strictObject({
  kind:z.enum(kinds),
  id:id.optional(),
  collection:z.enum(collections).optional(),
  revisionId:id.optional(),
  query:z.string().trim().min(1).max(180).optional(),
  offset:z.number().int().nonnegative().max(1_200_000).optional()
});

export const academicReadDescription = 'Read Academic sources in this project. coverage totals all saved claim links with current and older counts; catalog lists sections, claims, evidence, nodes, or files (collection, optional query); id selects section, section-links, claim, claim-links, link, evidence, revisions, node, neighbors or file. Use latex-preamble without an id to inspect the document class, packages and custom macros. paper-visuals lists common saved LaTeX figures and tables; paper-visual reads exact float source by label or id. For evidence use revisionId to read the cited version, otherwise latest. For file supply its hash as revisionId. Follow nextOffset. Counts cover the stated collection; a search or preview alone cannot establish absence.';

const preview = (value,limit) => (value || '').slice(0,limit);
const unavailable = message => { throw Object.assign(Error(message),{status:409}); };
const previewLimit = 6;
const stancePriority = ['contradicts','qualifies','tests','supports'];

function page(rows,offset=0,limit=12) {
  if (offset>rows.length) unavailable('The requested page is outside this collection. Start at offset 0.');
  const items=rows.slice(offset,offset+limit);
  const end=offset+items.length;
  return {items,offset,total:rows.length,nextOffset:end<rows.length ? end : null};
}

function textPage(text,offset=0) {
  if (offset>text.length) unavailable('The requested offset is outside the source.');
  let end=Math.min(offset+3200,text.length);
  if (end<text.length && /[\uD800-\uDBFF]/u.test(text[end-1])) end--;
  return {text:text.slice(offset,end),offset,totalCharacters:text.length,nextOffset:end<text.length ? end : null};
}

function data(project) {
  const {sections=[],claims=[],links=[],evidence=[],files=[],graph} = project.payload;
  return {sections,claims,links,evidence,files,nodes:graph?.nodes || [],edges:graph?.edges || [],template:graph?.template};
}

function find(rows,id,label) {
  const row=rows.find(item=>item.id===id);
  if (!row) unavailable('The requested '+label+' is unavailable in this project. Refresh its source reference.');
  return row;
}

function address(anchor) {
  if (!anchor) return undefined;
  const {fileId,hash,start,end}=anchor;
  return {fileId,hash,start,end};
}

function exactEvidence(d,id,revisionId) {
  const evidence=find(d.evidence,id,'evidence');
  const latest=evidence.revisions?.at(-1);
  if (!latest) unavailable('This evidence has no recorded revision.');
  const revision=revisionId===undefined ? latest : find(evidence.revisions,revisionId,'evidence revision');
  return {id:evidence.id,title:evidence.title,revisionId:revision.id,latestRevisionId:latest.id,current:revision===latest,
    value:revision.value,scope:revision.scope,locator:revision.locator,anchor:address(revision.anchor),quote:revision.anchor?.quote};
}

function orderedLinks(links) {
  return links.toSorted((a,b)=>stancePriority.indexOf(a.relation)-stancePriority.indexOf(b.relation));
}

function coverage(links) {
  return {total:links.length,byRelation:Object.fromEntries(stancePriority.map(relation=>
    [relation,links.filter(link=>link.relation===relation).length]))};
}

function linkPreview(d,link) {
  const evidence=exactEvidence(d,link.evidenceId,link.revisionId);
  return {id:link.id,claimId:link.claimId,evidenceId:evidence.id,title:evidence.title,revisionId:evidence.revisionId,
    latestRevisionId:evidence.latestRevisionId,current:evidence.current,relation:link.relation,
    warrant:preview(link.warrant,200),value:preview(evidence.value,280),scope:preview(evidence.scope,200),
    locator:preview(evidence.locator,120),
    clipped:(link.warrant || '').length>200 || (evidence.value || '').length>280 ||
      (evidence.scope || '').length>200 || (evidence.locator || '').length>120};
}

function claimContext(d,claim) {
  const links=orderedLinks(d.links.filter(link=>link.claimId===claim.id));
  return {id:claim.id,kind:claim.kind,text:claim.text,purpose:claim.purpose,anchor:address(claim.anchor),quote:claim.anchor?.quote,
    sectionIds:claim.sectionIds || [],evidenceCoverage:coverage(links),
    linkedEvidence:links.slice(0,previewLimit).map(link=>linkPreview(d,link))};
}

function sectionAssociations(d,id) {
  return [
    ...d.claims.filter(row=>row.sectionIds?.includes(id)).map(row=>({kind:'claim',id:row.id,title:preview(row.text,160)})),
    ...d.nodes.filter(row=>row.sectionIds?.includes(id)).map(row=>({kind:'node',id:row.id,title:row.title || preview(row.text,160)}))
  ];
}

function sectionContext(d,id) {
  const associations=sectionAssociations(d,id);
  const claimIds=new Set(associations.filter(item=>item.kind==='claim').map(item=>item.id));
  const links=orderedLinks(d.links.filter(link=>claimIds.has(link.claimId)));
  return {associations:page(associations,0,previewLimit),evidenceCoverage:coverage(links),
    linkedEvidence:links.slice(0,previewLimit).map(link=>linkPreview(d,link))};
}

function nodeContext(d,node) {
  const edges=d.edges.filter(edge=>edge.from===node.id || edge.to===node.id);
  return {id:node.id,kind:node.kind,title:node.title,text:node.text,template:d.template,
    anchor:address(node.anchor),quote:node.anchor?.quote,sectionIds:node.sectionIds || [],
    neighbors:page(edges.map(({id,from,to,kind})=>({id,from,to,kind})),0,previewLimit)};
}

function readingContext(d,target,guide,refs,native) {
  const index=d.sections.indexOf(target);
  const sectionGuidance=new Map((guide?.sections || []).map(item=>[item.sectionId,item]));
  const positions=new Map(d.sections.map((section,i)=>[section.id,i]));
  function outlineItem(section) {
    const {question,goal} = sectionGuidance.get(section.id) || {};
    return {id:section.id,title:section.title,...(question && {question}),...(goal && {goal})};
  }
  const previous=d.sections[index-1], next=d.sections[index+1];
  const attached=new Set(d.nodes.filter(node=>node.sectionIds?.includes(target.id)).map(node=>node.id));
  const nodes=new Map(d.nodes.map(node=>[node.id,node]));
  const prerequisites=new Map();
  function sectionPlacement(i,neighbor) {
    const section=d.sections[i];
    const placement=i<index?'earlier':i===index?'here':'later';
    const quote=placement==='earlier' && neighbor.anchor?.quote;
    let passageOffset;
    if (quote) {
      if (native) passageOffset=latexPassageOffset(section.text,quote);
      else {
        const at=section.text.indexOf(quote);
        if (at>=0 && section.text.indexOf(quote,at+1)<0) passageOffset=at;
      }
    }
    return {id:section.id,title:section.title,placement,...(passageOffset!==undefined && {passageOffset})};
  }
  const related=d.edges.filter(edge=>attached.has(edge.from) || attached.has(edge.to)).map(edge=>{
    const neighbor=nodes.get(attached.has(edge.from) ? edge.to : edge.from);
    const placements=(neighbor.sectionIds || []).map(id=>positions.get(id)).filter(Number.isInteger).sort((a,b)=>a-b);
    const earlierPlacements=placements.filter(i=>i<index);
    for (const i of earlierPlacements) prerequisites.set(i,d.sections[i]);
    const earlier=earlierPlacements.at(-1), later=placements.find(i=>i>index);
    const anchors=[earlier,placements.includes(index) ? index : undefined,later].filter(Number.isInteger);
    const rank=earlier!==undefined ? 0 : placements.includes(index) ? 1 : later!==undefined ? 2 : 3;
    return {rank,distance:earlier!==undefined ? index-earlier : (later ?? index)-index,
      record:{id:edge.id,from:edge.from,to:edge.to,relation:edge.kind,
        reasoning:preview(edge.text,160),neighbor:{id:neighbor.id,title:neighbor.title || preview(neighbor.text,140),
          kind:neighbor.kind,...(neighbor.title && neighbor.text && {text:preview(neighbor.text,240)}),
          sections:anchors.map(i=>sectionPlacement(i,neighbor))}}};
  }).sort((a,b)=>a.rank-b.rank || a.distance-b.distance);
  const prereqHash=createHash('sha256');
  for (const [position,{id,title,text,prefix,suffix}] of [...prerequisites].sort(([a],[b])=>a-b)) {
    prereqHash.update(JSON.stringify([position,id,title,text,prefix,suffix]));
  }
  return {
    position:index+1,
    target:outlineItem(target),
    previous:previous && {...outlineItem(previous),ending:previous.text.slice(-450)},
    earlierSections:d.sections.slice(Math.max(0,index-4),index).map(({id,title})=>({id,title})),
    next:next && outlineItem(next),
    argumentLinks:{total:related.length,items:related.slice(0,6).map(item=>item.record)},
    ...(prerequisites.size && {prerequisites:{sectionCount:prerequisites.size,revision:prereqHash.digest('hex')}}),
    ...(refs.length && {references:refs.slice(0,12),referenceCount:refs.length})
  };
}

function visualInfo(visual) {
  const {source,caption,...locator}=visual;
  return {...locator,caption:preview(caption,420),sourceRevision:createHash('sha256').update(source).digest('hex')};
}

export function academicScope(project,targetId,targetKind) {
  const d=data(project);
  const kind=targetKind || 'section';
  const native=project.payload.latex, guide=project.payload.readerGuide;
  const base={mode:'academic',title:project.title,kind,
    ...((guide?.audience || guide?.takeaway) && {readerGuide:{audience:guide.audience,takeaway:guide.takeaway}}),
    ...(native && {
      format:'latex',documentEnvelope:createHash('sha256').update(JSON.stringify(native)).digest('hex')
    })};
  if (!targetId && targetKind) unavailable('Choose an item to discuss.');
  if (!targetId) {
    const nodes=d.nodes.slice(0,8).map(({id,kind,title,text,sectionIds})=>({id,kind,title,text:preview(text,160),sectionIds}));
    const shown=new Set(nodes.map(node=>node.id));
    return {...base,empty:d.sections.length===0,selected:null,outline:d.sections.slice(0,16).map(({id,title})=>({id,title})),
      totals:Object.fromEntries(collections.map(key=>[key,d[key].length])),
      overview:{claims:d.claims.slice(0,8).map(({id,text,kind})=>({id,text:preview(text,180),kind})),
        argument:{template:d.template,nodes,links:d.edges.filter(edge=>shown.has(edge.from) && shown.has(edge.to))
          .slice(0,8).map(({id,from,to,kind})=>({id,from,to,relation:kind}))}}};
  }
  if (kind==='section') {
    const target=find(d.sections,targetId,'section');
    const {id,title,text,prefix,suffix}=target;
    const refs=native ? latexReferences(text) : [];
    const readingOrder=readingContext(d,target,guide,refs,native);
    const labels=new Set(refs);
    const referencedVisuals=labels.size ? academicPaperVisuals(project.payload)
      .filter(visual=>visual.labels.some(label=>labels.has(label))) : [];
    return {...base,selected:{id,title,text,...(prefix!==undefined && {
      prefix:preview(prefix,480),suffix:preview(suffix,480),
      wrapperRevision:createHash('sha256').update(JSON.stringify([prefix,suffix])).digest('hex')
    })},empty:false,sectionContext:sectionContext(d,id),readingOrder,
      ...(labels.size && {
        referencedVisuals:referencedVisuals.slice(0,6).map(visualInfo),referencedVisualCount:referencedVisuals.length
      })};
  }
  let source;
  if (kind==='claim') source=claimContext(d,find(d.claims,targetId,'claim'));
  else if (kind==='evidence') source=exactEvidence(d,targetId);
  else if (kind==='argument-node') source=nodeContext(d,find(d.nodes,targetId,'argument node'));
  else unavailable('Select an Academic section, claim, evidence item or argument node.');
  return {...base,source,readOnly:true};
}

function catalog(d,{collection,query,offset}) {
  if (!collections.includes(collection)) unavailable('Choose a catalog collection.');
  const needle=query?.toLocaleLowerCase();
  // Match against the original text so returned offsets still address the stored UTF-16 string.
  const literal=query && new RegExp([...query].map(char=>
    ('^$\\.*+?()[]{}|'.includes(char) ? '\\' : '')+char).join(''),'iu');
  const matches=[];
  for (const item of d[collection]) {
    const latest=item.revisions?.at(-1);
    const words=[item.id,item.title,item.name,item.kind,latest?.value,latest?.scope,latest?.locator];
    const matchOffset=literal && item.text ? item.text.search(literal) : -1;
    if (needle && matchOffset<0 && !words.some(value=>value?.toLocaleLowerCase().includes(needle))) continue;
    matches.push({id:item.id,title:item.title || item.name || preview(item.text,160),kind:item.kind,
      revisionId:item.hash || latest?.id,...(matchOffset>=0 && {matchOffset})});
  }
  return page(matches,offset);
}

export function readAcademicContext(project,scope,args) {
  if (scope.mode!=='academic') unavailable('Choose an Academic project.');
  const d=data(project);
  const {id,kind,offset=0,revisionId}=args;
  if (revisionId && kind!=='evidence' && kind!=='file') unavailable('Version selection is available for evidence and imported files.');
  if (kind==='catalog') return catalog(d,args);
  if (kind==='coverage') {
    const {claims,...totals}=academicCoverage(project.payload);
    return {...totals,...page(claims,offset)};
  }
  if (kind==='latex-preamble') {
    if (!project.payload.latex) unavailable('This project has a legacy prose draft.');
    return {...textPage(project.payload.latex.before,offset),format:'latex'};
  }
  if (kind==='paper-visuals') {
    return {scope:'Common figure and table environments in saved LaTeX sections',
      ...page(academicPaperVisuals(project.payload).map(visualInfo),offset)};
  }
  if (!id) unavailable('Include the exact ID of the source to read.');
  if (kind==='paper-visual') {
    const matches=academicPaperVisuals(project.payload).filter(visual=>visual.id===id || visual.labels.includes(id));
    if (matches.length>1) unavailable('This label occurs more than once. List paper-visuals and select a float by ID.');
    if (!matches.length) unavailable('This figure or table is not indexed in the saved manuscript sections.');
    return {...visualInfo(matches[0]),...textPage(matches[0].source,offset),format:'latex'};
  }
  switch(kind) {
    case 'section': {
      const row=find(d.sections,id,'section');
      return {id,title:row.title,...textPage(row.text,offset),...(project.payload.latex && {
        format:'latex',prefix:preview(row.prefix,480),suffix:preview(row.suffix,480)
      })};
    }
    case 'section-links':
      find(d.sections,id,'section');
      return page(sectionAssociations(d,id),offset);
    case 'claim': return claimContext(d,find(d.claims,id,'claim'));
    case 'claim-links': {
      find(d.claims,id,'claim');
      const links=orderedLinks(d.links.filter(link=>link.claimId===id));
      const result=page(links,offset,previewLimit);
      return {...result,coverage:coverage(links),items:result.items.map(link=>linkPreview(d,link))};
    }
    case 'link': {
      const link=find(d.links,id,'evidence link');
      return {...link,linkedEvidence:exactEvidence(d,link.evidenceId,link.revisionId)};
    }
    case 'evidence': return exactEvidence(d,id,revisionId);
    case 'revisions': {
      const record=find(d.evidence,id,'evidence');
      return page(record.revisions.map(row=>({revisionId:row.id,locator:row.locator})),offset);
    }
    case 'node': return nodeContext(d,find(d.nodes,id,'argument node'));
    case 'neighbors': {
      find(d.nodes,id,'argument node');
      const result=page(d.edges.filter(edge=>edge.from===id || edge.to===id),offset,1);
      return {...result,items:result.items.map(edge=>{
        const neighbor=find(d.nodes,edge.from===id ? edge.to : edge.from,'neighboring node');
        return {...edge,neighbor:{id:neighbor.id,title:neighbor.title,kind:neighbor.kind,text:neighbor.text}};
      })};
    }
    case 'file': {
      const file=find(d.files,id,'imported source');
      if (!revisionId || file.hash!==revisionId) unavailable('Read this exact source with its file ID and matching hash from catalog or anchor.');
      return {id,name:file.name,revisionId:file.hash,...textPage(file.text,offset)};
    }
    default: unavailable('Choose a supported Academic read operation.');
  }
}
