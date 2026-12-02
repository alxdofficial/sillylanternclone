import test from 'node:test';
import assert from 'node:assert/strict';
import {modeScope, runModeChat, reviewModeProposal} from '../mode-agent.mjs';
import {validModeProject} from '../public/mode-validation.js';
import {createTheatricalPayload, exportFountain} from '../public/theatrical.js';
const project=(mode,payload)=>({id:'story',title:'Test',schemaVersion:1,mode,payload});
const script=()=>project('theatrical',{...createTheatricalPayload(),elements:[
  {id:'scene',type:'scene',text:'INT. HOUSE',source:'INT. HOUSE\n'},
  {id:'action',type:'action',text:'She sits.',source:'She sits.\n'},
  {id:'end',type:'scene',text:'EXT. STREET'}]});
const input={targetId:'action',targetKind:'element',instruction:'Change the action',model:'fixture'};
const replace={operation:'replace',targetId:'action',after:'She stands.'};
const insert={operation:'insertAfter',targetId:'action',after:'SAM',type:'speaker'};
async function propose(p,i,edits) {
  const entry=await runModeChat(p,i,async()=>({tool_calls:[{type:'function',id:'r',function:{name:'respond_mode_agent',
    arguments:JSON.stringify({reply:'For review.',edits})}}]}));
  (p.modeAgentHistory ||= []).push(entry);
  return entry.proposal.id;
}

test('script proposals persist without changing text, and approval applies a batch once in order',async()=>{
  const p=script(),before=structuredClone(p.payload);
  const proposalId=await propose(p,input,[replace,insert,{...insert,type:'dialogue',after:'Hey.'}]);
  assert.deepEqual(p.payload,before);
  assert.ok(validModeProject(JSON.parse(JSON.stringify(p))));
  reviewModeProposal(p,{proposalId,decision:'approve'});
  assert.deepEqual(p.payload.elements.map(r=>r.text),['INT. HOUSE','She stands.','SAM','Hey.','EXT. STREET']);
  assert.equal(p.payload.elements[1].source,undefined);
  assert.match(exportFountain(p.payload),/She stands\./);
  assert.throws(()=>reviewModeProposal(p,{proposalId,decision:'approve'}),/pending/);
});

test('discussing a scene does not grant an edit to its heading',async()=>{
  const p=script();
  const sceneInput={...input,targetId:'scene',targetKind:'scene',instruction:'How does the argument build?'};
  let round=0;
  const result=await runModeChat(p,sceneInput,async messages=>{
    if (++round===1) return {tool_calls:[{type:'function',id:'scene-change',function:{name:'respond_mode_agent',
      arguments:JSON.stringify({reply:'For review.',edits:[{...replace,targetId:'scene',after:'INT. PORCH'}]})}}]};
    assert.match(messages.at(-1).content,/selected for discussion/);
    return {text:'The first action starts the scene quietly.'};
  });
  assert.equal(result.proposal,undefined);
  assert.match(result.reply,/quietly/);
  const proposalId=await propose(p,{...sceneInput,targetKind:'element',instruction:'Change the heading.'},
    [{...replace,targetId:'scene',after:'INT. PORCH'}]);
  reviewModeProposal(p,{proposalId,decision:'approve'});
  assert.equal(p.payload.elements[0].text,'INT. PORCH');
});

test('the Agent can draft an opening after a retained Fountain title page',async()=>{
  const p=project('theatrical',{...createTheatricalPayload(),elements:[
    {id:'title',type:'raw',text:'',source:'Title: Bellwether\n\n'}]});
  const proposalId=await propose(p,{model:'fixture',instruction:'Draft the opening.'},
    [{operation:'insertAfter',targetId:'',type:'scene',after:'INT. FERRY TERMINAL'}]);
  reviewModeProposal(p,{proposalId,decision:'approve'});
  assert.match(exportFountain(p.payload),/^Title: Bellwether\n\nINT\. FERRY TERMINAL/);
});

test('stale source and insertion neighbors block the entire proposal; rejection still works',async()=>{
  const p=script(),proposalId=await propose(p,input,[replace,insert]);
  p.payload.elements.splice(2,0,{id:'new',type:'action',text:'A flash.'});
  assert.throws(()=>reviewModeProposal(p,{proposalId,decision:'approve'}),/draft changed/);
  assert.equal(p.payload.elements[1].text,'She sits.');
  p.payload.elements.splice(2,1);
  p.payload.elements[1].text='She walks.';
  assert.throws(()=>reviewModeProposal(p,{proposalId,decision:'approve'}),/draft changed/);
  reviewModeProposal(p,{proposalId,decision:'reject'});
  assert.equal(p.modeAgentHistory[0].proposal.status,'rejected');
});

test('provider context omits unrelated scenes, raw imports, mode data and other target conversations',async()=>{
  const p=script();
  p.payload.elements.push({id:'elsewhere',type:'dialogue',text:'private dialogue'});
  p.payload.elements.splice(1,0,{id:'raw',type:'raw',text:'',source:'private raw'});
  p.modeAgentHistory=[{targetId:'elsewhere',instruction:'private history',reply:'private reply'}];
  const entry=await runModeChat(p,{...input,instruction:'Brainstorm a follow-up.'},async(messages,tools)=>{
    assert.doesNotMatch(JSON.stringify(messages),/private|EXT\. STREET/);
    assert.match(JSON.stringify(messages),/She sits/);
    assert.deepEqual(tools.map(tool=>tool.function.name),['read_project_source','read_discussion','respond_mode_agent']);
    return {text:'A fresh idea.'};
  });
  assert.equal(entry.reply,'A fresh idea.');
  assert.equal(entry.proposal,undefined);
  assert.throws(()=>modeScope(p,'raw','element'));
  assert.throws(()=>modeScope(p,'action','claim'));
});

test('academic discussion exposes only selected evidence and forbids manuscript proposals in that context',async()=>{
  const p=project('academic',{files:[{text:'private import'}],evidence:[{id:'ev',title:'Trial',revisions:[
    {value:'private earlier revision'},{value:'Latest finding',scope:'Adults',locator:'Table 1'}]}]});
  const selection={targetId:'ev',targetKind:'evidence'};
  const scope=modeScope(p,'ev','evidence');
  assert.match(JSON.stringify(scope),/Latest finding/);
  assert.doesNotMatch(JSON.stringify(scope),/private/);
  await assert.rejects(()=>propose(p,{...input,...selection},[{operation:'replace',targetId:'ev',after:'Fabrication'}]),/valid reply/);
  assert.equal(p.modeAgentHistory,undefined);
});

test('academic manuscripts support new sections from empty and exact selected replacement',async()=>{
  const p=project('academic',{});
  let proposalId=await propose(p,{model:'fixture',instruction:'Draft opening'},[{operation:'insertAfter',targetId:'',title:'Introduction',after:'We ask why.'}]);
  reviewModeProposal(p,{proposalId,decision:'approve'});
  const section=p.payload.sections[0];
  proposalId=await propose(p,{...input,targetKind:'section',targetId:section.id},[{operation:'replace',targetId:section.id,after:'We test why.'}]);
  reviewModeProposal(p,{proposalId,decision:'approve'});
  assert.deepEqual(p.payload.sections,[{...section,text:'We test why.'}]);
  assert.ok(validModeProject(p));
});

test('overview, claim and scene context follow explicit project links and preserve evidence revisions',()=>{
  const p=project('academic',{sections:[{id:'s',title:'Methods',text:'private whole manuscript'}],
    claims:[{id:'c',text:'The result generalizes.',kind:'Finding'}],
    graph:{template:'systems-paper',nodes:[{id:'n',kind:'challenge',text:'Weak transfer'}],edges:[]},
    evidence:[{id:'ev',title:'Lab trial',revisions:[
      {id:'old',value:'12 subjects',scope:'In lab',locator:'Table 1'},{id:'new',value:'16 subjects'}]},
      {id:'other',title:'private other evidence'}],
    links:[{claimId:'c',evidenceId:'ev',revisionId:'old',relation:'qualifies',warrant:'Sample size'}]});
  const summary=JSON.stringify(modeScope(p));
  assert.match(summary,/Weak transfer/);
  assert.match(summary,/Methods/);
  assert.doesNotMatch(summary,/private/);
  const linked=modeScope(p,'c','claim').source.linkedEvidence;
  assert.equal(linked.length,1);
  assert.equal(linked[0].value,'12 subjects');
  assert.equal(linked[0].current,false);
  const t=script();
  t.payload.cues=[{number:'1',department:'Lighting',description:'Fade',go:{elementId:'action'}},
    {number:'2',department:'Sound',description:'private later cue',go:{elementId:'end'}}];
  assert.deepEqual(modeScope(t).outline.map(row=>row.id),['scene','end']);
  assert.deepEqual(modeScope(t,'scene','scene').production.cues.map(row=>row.number),['1']);
});
