import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {academicScope,readAcademicContext} from '../academic-context.mjs';
import {decodeAcademicFile,validateAcademicPayload} from '../public/academic.js';
import {academicAuditPages,approvedAcademicAuditLink} from '../public/mode-writing.js';
import {reviewModeProposal,runModeChat} from '../mode-agent.mjs';
import {prepareModeWritingTask,runModeWritingTask} from '../mode-writing-tools.mjs';

function project() {
  const evidence=Array.from({length:7},(_,i)=>({
    id:'e'+i,title:'Sample '+i,revisions:[{id:'r1',value:'8 percentage points',scope:'Held-out split only',locator:'Table '+i}]
  }));
  evidence.at(-1).revisions.push({id:'r2',value:'No gain',scope:'Replication',locator:'Supplement'});
  const links=evidence.map((item,i)=>({id:'l'+i,claimId:'c',evidenceId:item.id,revisionId:'r1',
    relation:i===6?'contradicts':'supports',warrant:'Recorded relationship'}));
  return {id:'paper',title:'Benchmarks',schemaVersion:1,mode:'academic',payload:{
    sections:[{id:'s',title:'Results',text:'A held-out gain.'},{id:'u',title:'Methods',text:'Setup.'}],
    claims:[{id:'c',kind:'Finding',purpose:'State a finding',text:'A gain.',sectionIds:['s']}],evidence,links,
    graph:{template:'systems-paper',nodes:[{id:'n1',kind:'insight',text:'One insight',sectionIds:['s']},
      {id:'n2',kind:'ablation',text:'Preregistered comparison'}],edges:[{id:'e1',kind:'tests',from:'n2',to:'n1',text:'Planned test only.'}]}
  }};
}

test('section pins authored links and surfaces the seventh exception before positive previews',()=>{
  const p=project(), scope=academicScope(p,'s','section');
  assert.equal(validateAcademicPayload(p.payload),true);
  const ctx=scope.sectionContext;
  assert.equal(ctx.evidenceCoverage.byRelation.contradicts,1);
  assert.equal(ctx.linkedEvidence[0].evidenceId,'e6');
  assert.equal(ctx.linkedEvidence[0].current,false);
  assert.equal(ctx.associations.total,2);
  const first=readAcademicContext(p,scope,{kind:'claim-links',id:'c'});
  const last=readAcademicContext(p,scope,{kind:'claim-links',id:'c',offset:first.nextOffset});
  assert.equal(last.nextOffset,null);
  assert.equal(new Set([...first.items,...last.items].map(row=>row.id)).size,7);
  const earlier=readAcademicContext(p,scope,{kind:'link',id:'l6'}).linkedEvidence;
  assert.equal(earlier.value,'8 percentage points');
  assert.equal(earlier.latestRevisionId,'r2');
  assert.equal(readAcademicContext(p,scope,{kind:'evidence',id:'e6'}).value,'No gain');
  assert.throws(()=>readAcademicContext(p,scope,{kind:'evidence',id:'e6',revisionId:'gone'}),/unavailable/);
  assert.equal(academicScope(p,'u','section').sectionContext.associations.total,0);
  const edge=readAcademicContext(p,scope,{kind:'neighbors',id:'n1'}).items[0];
  assert.equal(edge.from,'n2');
  assert.equal(edge.text,'Planned test only.');
  p.payload.claims[0].sectionIds=['typo'];
  assert.equal(validateAcademicPayload(p.payload),false);
});

test('recovery reads exact pages and rejects substituted file hashes',async()=>{
  const p=project(), text='x'.repeat(3199)+'🪶 and a qualifier that must survive.';
  const file=await decodeAcademicFile('draft.tex',new TextEncoder().encode(text),'file');
  p.payload.files=[file];
  const scope=academicScope(p);
  const cat=readAcademicContext(p,scope,{kind:'catalog',collection:'files',query:'qualifier'}).items[0];
  assert.equal(cat.revisionId,file.hash);
  const args={kind:'file',id:file.id,revisionId:cat.revisionId};
  const a=readAcademicContext(p,scope,args);
  const b=readAcademicContext(p,scope,{...args,offset:a.nextOffset});
  assert.equal(a.text+b.text,text);
  assert.equal(b.nextOffset,null);
  assert.throws(()=>readAcademicContext(p,scope,{...args,revisionId:'other'}),/matching hash/);
});

test('large audits enumerate every selected revision and revalidate page, claim, and evidence',async()=>{
  const p=project(), task='academic-evidence';
  const selection={claimId:'c',evidenceIds:p.payload.evidence.map(item=>item.id)};
  for (const row of p.payload.evidence) row.revisions.at(-1).scope='q'.repeat(4000);
  const {scope}=prepareModeWritingTask(p,task,selection);
  const scopeHash=createHash('sha256').update(JSON.stringify(scope)).digest('hex');
  const pages=academicAuditPages(scope);
  assert.ok(pages.length>1);
  const found=[];
  for (const [page,expected] of pages.entries()) {
    const prepared=prepareModeWritingTask(p,task,{...selection,page,scopeHash});
    const report=await runModeWritingTask(prepared,(messages,tools)=>{
      const data=JSON.parse(messages[1].content);
      assert.deepEqual(data.evidence,expected.evidence);
      return {role:'assistant',tool_calls:[{id:'call',type:'function',function:{name:tools[0].function.name,
        arguments:JSON.stringify({findings:data.evidence.map(row=>({evidenceId:row.evidenceId,revisionId:row.revisionId,
          relation:'supports',quote:row.value,warrant:'The observed value is recorded here.'}))})}}]};
    });
    assert.equal(report.page,page);
    found.push(...report.findings);
  }
  assert.deepEqual(found.map(row=>row.evidenceId),selection.evidenceIds);
  assert.equal(found.at(-1).revisionId,'r2');
  p.payload.evidence.at(-1).revisions.push({...p.payload.evidence.at(-1).revisions.at(-1),id:'r3'});
  assert.throws(()=>prepareModeWritingTask(p,task,{...selection,page:0,scopeHash}),/changed/);
  assert.throws(()=>approvedAcademicAuditLink(p.payload,scope,found.at(-1),'new'),/changed/);
});

test('whole-paper coverage counts saved current and stale relationships and distinguishes unlinked claims and evidence',()=>{
  const p=project();
  p.payload.claims.push({...p.payload.claims[0],id:'unreviewed'});
  p.payload.evidence.push({id:'unlinked',title:'Pending',revisions:[{id:'new'}]});
  const result=readAcademicContext(p,academicScope(p),{kind:'coverage'});
  assert.equal(result.claimCount,2);
  assert.equal(result.withoutLinks,1);
  assert.equal(result.withoutCurrentSupport,1);
  assert.equal(result.withStaleLinks,1);
  assert.equal(result.unlinkedEvidence,1);
  assert.deepEqual(result.byRelation.contradicts,{current:0,stale:1});
  assert.deepEqual(result.items[0].byRelation.supports,{current:6,stale:0});
});

test('updating an older evidence link is explicit, preserves the link identity and checks the captured edge',()=>{
  const p=project();
  const {scope}=prepareModeWritingTask(p,'academic-evidence',{claimId:'c',evidenceIds:['e6']});
  const old=p.payload.links.at(-1);
  const finding={evidenceId:'e6',revisionId:'r2',relation:'contradicts',warrant:'The replication found no gain.',quote:'No gain'};
  assert.throws(()=>approvedAcademicAuditLink(p.payload,scope,finding,'new'),/already linked/);
  const updated=approvedAcademicAuditLink(p.payload,scope,finding,'new',old);
  assert.equal(updated.links.at(-1).revisionId,'r2');
  assert.equal(updated.links.at(-1).id,old.id);
  assert.equal(updated.evidence.at(-1).revisions.length,2);
  assert.equal(validateAcademicPayload(updated),true);
  assert.throws(()=>approvedAcademicAuditLink(p.payload,scope,finding,'new',{...old,warrant:'Other'}),/changed/);
});

test('catalog lookup can find an evidence qualifier or open a file near its matched text',async()=>{
  const p=project();
  const text='x'.repeat(4500)+' qualifier';
  p.payload.files=[await decodeAcademicFile('source.tex',new TextEncoder().encode(text),'file')];
  const scope=academicScope(p);
  const result=readAcademicContext(p,scope,{kind:'catalog',collection:'files',query:'qualifier'});
  assert.equal(result.items[0].matchOffset,4501);
  const evidence=readAcademicContext(p,scope,{kind:'catalog',collection:'evidence',query:'Replication'});
  assert.equal(evidence.items[0].id,'e6');
});

test('approving a result depends on the specific claim and reviewed result even in a multi-page audit',()=>{
  const p=project(), selection={claimId:'c',evidenceIds:['e5','e6']};
  const {scope}=prepareModeWritingTask(p,'academic-evidence',selection);
  p.payload.evidence[5].revisions.push({id:'r3',value:'Revision',scope:'',locator:'Different source'});
  const finding={evidenceId:'e6',revisionId:'r2',relation:'contradicts',warrant:'The replication found no gain.',quote:'No gain'};
  assert.equal(approvedAcademicAuditLink(p.payload,scope,finding,'new',p.payload.links.at(-1)).links.at(-1).revisionId,'r2');
});

test('a revision brief follows manuscript order while keeping the graph relationships and author goals',()=>{
  const p=project();
  const [results,methods]=p.payload.sections;
  p.payload.sections=[methods,results,{id:'d',title:'Discussion',text:'FUTURE SECTION TEXT'}];
  p.payload.graph.nodes[1].sectionIds=['u'];
  p.payload.graph.nodes[1].title='Comparison design';
  p.payload.readerGuide={audience:'Readers know recall.',takeaway:'Keep mechanisms separate from the dataset.',
    sections:[{sectionId:'s',question:'What changed?',goal:'Explain the gain and its limit.'},
      {sectionId:'d',question:'What should a replication test?',goal:'Discuss other sites.'}]};
  const before=academicScope(p,'s','section');
  assert.equal(validateAcademicPayload(p.payload),true);
  assert.equal(before.readerGuide.audience,'Readers know recall.');
  assert.equal(before.readingOrder.target.question,'What changed?');
  assert.equal(before.readingOrder.previous.ending,'Setup.');
  assert.equal(before.readingOrder.next.id,'d');
  assert.doesNotMatch(JSON.stringify(before),/FUTURE SECTION TEXT/);
  const link=before.readingOrder.argumentLinks.items[0];
  assert.deepEqual([link.from,link.to,link.relation],['n2','n1','tests']);
  assert.equal(link.neighbor.sections[0].placement,'earlier');
  assert.equal(link.neighbor.text,'Preregistered comparison');
  p.payload.sections=[results,methods,p.payload.sections[2]];
  const after=academicScope(p,'s','section');
  assert.equal(after.readingOrder.previous,undefined);
  assert.equal(after.readingOrder.argumentLinks.items[0].neighbor.sections[0].placement,'later');
  p.payload.readerGuide.sections[0].sectionId='missing';
  assert.equal(validateAcademicPayload(p.payload),false);
});

test('an earlier linked prerequisite keeps an exact passage address and invalidates an edit without sending the whole source',async()=>{
  const p=project();
  const [results,methods]=p.payload.sections;
  const definition='Duty fraction is the share of time the classifier runs.';
  const design={id:'design',title:'Design',text:'Gate model.\n\n'+definition+'\n\n'+'detail '.repeat(120)};
  p.payload.sections=[{id:'unrelated',title:'Related work',text:'UNRELATED SECTION'},design,methods,results];
  p.payload.latex={before:'\\begin{document}\n',after:'\\end{document}'};
  const file=await decodeAcademicFile('design.tex',new TextEncoder().encode(design.text),'source');
  p.payload.files=[file];
  const start=design.text.indexOf(definition);
  p.payload.graph.nodes[1]={...p.payload.graph.nodes[1],sectionIds:[design.id],
    anchor:{fileId:file.id,hash:file.hash,start,end:start+definition.length,quote:definition}};
  const scope=academicScope(p,results.id,'section');
  const address=scope.readingOrder.argumentLinks.items[0].neighbor.sections[0];
  assert.equal(address.passageOffset,start);
  assert.equal(scope.readingOrder.prerequisites.sectionCount,1);
  assert.doesNotMatch(JSON.stringify(scope),/Duty fraction|UNRELATED SECTION|detail detail/);
  const opened=readAcademicContext(p,scope,{kind:'section',id:address.id,offset:address.passageOffset});
  assert.ok(opened.text.startsWith(definition));
  const entry=await runModeChat(p,{model:'fixture',targetKind:'section',targetId:results.id,instruction:'Revise the sentence.'},async()=>
    ({tool_calls:[{id:'proposal',type:'function',function:{name:'respond_mode_agent',
      arguments:JSON.stringify({reply:'Review the focused edit.',edits:[{operation:'replaceSpan',targetId:results.id,
        span:results.text,after:'A gain on the held-out split.'}]})}}]}));
  p.modeAgentHistory=[entry];
  const decision={proposalId:entry.proposal.id,decision:'approve'};
  const missing=structuredClone(p);
  missing.payload.sections[1].text=design.text.replace(definition,'A different model.');
  assert.throws(()=>reviewModeProposal(missing,decision),/source used for this proposal changed/);
  const commented=structuredClone(p);
  commented.payload.sections[1].text=design.text.replace(definition,'% '+definition);
  const hidden=academicScope(commented,results.id,'section');
  assert.equal(hidden.readingOrder.argumentLinks.items[0].neighbor.sections[0].passageOffset,undefined);
  assert.throws(()=>reviewModeProposal(commented,decision),/source used for this proposal changed/);
  p.payload.sections[0].text='Edited unrelated paragraph.';
  assert.equal(reviewModeProposal(p,decision).proposal.status,'approved');
});

test('paper float reads return exact LaTeX and ignore commented and verbatim markup',()=>{
  const p=project();
  p.payload.latex={before:'\\begin{document}\n',after:'\\end{document}'};
  const crossReferences=Array.from({length:12},(_,i)=>`\\ref{sec:prior-${i}}`).join(' ');
  p.payload.sections[0].text=crossReferences+String.raw` See Table~\ref*{tab:errors}.
% \begin{figure}Ignore this.\end{figure}
\begin{verbatim}
\begin{figure}Also ignore this.\end{figure}
\end{verbatim}
\begin{table*}
\caption[Short]{Counts for \textbf{both} policies% editorial note 99
 at 50\% activity}
\label{tab:errors}
\begin{tabular}{lr}Gated & 45 \\\end{tabular}
\end{table*}`;
  const scope=academicScope(p,'s','section');
  assert.equal(scope.readingOrder.referenceCount,13);
  assert.deepEqual(scope.referencedVisuals.map(row=>row.labels),[['tab:errors']]);
  const index=readAcademicContext(p,scope,{kind:'paper-visuals'});
  assert.equal(index.total,1);
  const item=readAcademicContext(p,scope,{kind:'paper-visual',id:'tab:errors'});
  assert.equal(item.caption,String.raw`Counts for \textbf{both} policies at 50\% activity`);
  assert.equal(item.text,p.payload.sections[0].text.slice(item.start,item.end));
  p.payload.sections[0].text=p.payload.sections[0].text.replace('45','46');
  const changed=academicScope(p,'s','section');
  assert.notEqual(changed.referencedVisuals[0].sourceRevision,scope.referencedVisuals[0].sourceRevision);
});

test('the writing loop keeps the same reader and argument brief after reading a table',async()=>{
  const p=project();
  p.payload.latex={before:'\\begin{document}\n',after:'\\end{document}'};
  const [results,methods]=p.payload.sections;
  methods.text=String.raw`We ran both policies on 50 alarms.
\begin{table}
\caption{Alarm counts}
\label{tab:counts}
Gated: 45; baseline: 46.
\end{table}`;
  results.text=String.raw`See Table~\ref{tab:counts}.`;
  p.payload.sections=[methods,results,{id:'discussion',title:'Discussion',text:'Limitations.'}];
  p.payload.readerGuide={audience:'Readers know recall.',takeaway:'Explain the one-miss difference.',
    sections:[{sectionId:'s',question:'What changes?',goal:'Compare the denominators.'}]};
  let firstPack;
  const reply=await runModeChat(p,{model:'fixture',targetKind:'section',targetId:'s',
    instruction:'Revise this passage to explain the comparison.'},async messages=>{
    const packet=JSON.parse(messages[1].content);
    assert.equal(packet.source.readingOrder.target.goal,'Compare the denominators.');
    assert.equal(packet.source.readingOrder.previous.id,'u');
    assert.equal(packet.source.referencedVisuals[0].labels[0],'tab:counts');
    if (firstPack===undefined) {
      firstPack=packet;
      return {role:'assistant',tool_calls:[{id:'read',type:'function',function:{
        name:'read_project_source',arguments:JSON.stringify({kind:'paper-visual',id:'tab:counts'})
      }}]};
    }
    assert.deepEqual(packet,firstPack);
    assert.match(messages.at(-1).content,/Gated: 45; baseline: 46/);
    return {role:'assistant',tool_calls:[{id:'respond',type:'function',function:{
      name:'respond_mode_agent',arguments:JSON.stringify({reply:'Proposed a clearer comparison.',
        edits:[{operation:'replace',targetId:'s',after:String.raw`The gated policy detected 45 of 50 alarms, compared with 46 of 50 for the baseline (Table~\ref{tab:counts}).`}]})
    }}]};
  });
  assert.equal(reply.proposal.status,'pending');
  assert.equal(reply.context.reads[0].args.id,'tab:counts');
  p.modeAgentHistory=[reply];
  const decision={proposalId:reply.proposal.id,decision:'approve'};
  const changedGuide=structuredClone(p);
  changedGuide.payload.readerGuide.sections[0].goal='Use the original gate settings.';
  assert.throws(()=>reviewModeProposal(changedGuide,decision),/source used for this proposal changed/);
  const changedFloat=structuredClone(p);
  changedFloat.payload.sections[0].text=methods.text.replace('45','44');
  assert.throws(()=>reviewModeProposal(changedFloat,decision),/source used for this proposal changed/);
  p.payload.readerGuide.sections.push({sectionId:'u',question:'How was the replay created?',goal:''});
  assert.throws(()=>reviewModeProposal(p,decision),/source used for this proposal changed/);
  p.payload.readerGuide.sections.pop();
  p.payload.sections.push({id:'extra',title:'Supplement',text:'Unrelated notes.'});
  p.payload.readerGuide.sections.push({sectionId:'extra',question:'How did we format the form?',goal:''});
  assert.equal(reviewModeProposal(p,decision).proposal.status,'approved');
});
