import {test} from 'node:test';
import assert from 'node:assert/strict';
import {modeWritingRequest,prepareModeWritingTask,runModeWritingTask} from '../mode-writing-tools.mjs';
import {approvedAcademicAuditLink,approvedTheatricalBreakdownItem} from '../public/mode-writing.js';
import {validateAcademicPayload} from '../public/academic.js';
import {continuityCoverage,createTheatricalPayload,validateTheatricalPayload} from '../public/theatrical.js';

const reply = (name,findings) => ({role:'assistant',tool_calls:[{
  id:'call-1',type:'function',function:{name,arguments:JSON.stringify({findings})}
}]});

function academicProject() {
  return {mode:'academic',payload:{
    claims:[{id:'claim-a',text:'The intervention lowered failure rates.',kind:'Finding',purpose:'State a finding'},
      {id:'claim-b',text:'Do not send this unrelated claim.',kind:'Finding',purpose:'State a finding'}],
    evidence:[{id:'source-a',title:'Trial',revisions:[
      {id:'r0',value:'Do not send the old result.',locator:'Table 1',scope:''},
      {id:'r1',value:'Failures were 4 of 20 in both groups.',locator:'Table 2',scope:'Two groups, n = 20 each.'}
    ]},{id:'source-b',title:'Do not send this source.',revisions:[{id:'r2',value:'Hidden',locator:'Table 3',scope:''}]}],
    links:[]
  }};
}

test('Academic pilot sends only the selected claim and evidence, validates quotes, and stages an explicit link',async()=>{
  const project = academicProject();
  const scope = prepareModeWritingTask(project,'academic-evidence',{claimId:'claim-a',evidenceIds:['source-a']});
  const good = {evidenceId:'source-a',revisionId:'r1',relation:'contradicts',quote:'4 of 20 in both groups',warrant:'The same failure rate does not show a reduction.'};
  let rounds = 0;
  const result = await runModeWritingTask(scope,(messages,tools)=>{
    assert.equal(tools.length,1);
    assert.equal(tools[0].function.name,'report_evidence_audit');
    assert.doesNotMatch(messages[1].content,/Do not send|Hidden/);
    if (++rounds === 1) return reply(tools[0].function.name,[{...good,quote:'invented'}]);
    assert.match(messages.at(-1).content,/exact, unique quotes/);
    return reply(tools[0].function.name,[good]);
  });
  assert.deepEqual(project.payload.links,[]);
  const next = approvedAcademicAuditLink(project.payload,scope.scope,result.findings[0],'link-a');
  assert.equal(validateAcademicPayload(next),true);
  assert.equal(next.links[0].quote,good.quote);
  assert.equal(next.links[0].revisionId,'r1');
  assert.throws(()=>approvedAcademicAuditLink(next,scope.scope,good,'link-b'),/already linked/);
  project.payload.evidence[0].revisions.push({id:'r3',value:'New evidence.',locator:'Table 4',scope:''});
  assert.throws(()=>approvedAcademicAuditLink(project.payload,scope.scope,good,'link-b'),/changed/);
});

test('Academic cannot approve insufficiency, omit a selected source, or mix tasks across modes',async()=>{
  const project = academicProject();
  const scope = prepareModeWritingTask(project,'academic-evidence',{claimId:'claim-a',evidenceIds:['source-a','source-b']});
  const row = {evidenceId:'source-a',revisionId:'r1',relation:'insufficient',quote:'',warrant:'No adequate comparator in the selected evidence.'};
  await assert.rejects(runModeWritingTask(scope,(_,tools)=>reply(tools[0].function.name,[row])),/source-linked proposal/);
  assert.throws(()=>approvedAcademicAuditLink(project.payload,scope.scope,row,'link-a'),/Only grounded/);
  assert.throws(()=>prepareModeWritingTask(project,'theatrical-breakdown',{sceneId:'a'}),{status:400});
  assert.equal(modeWritingRequest.safeParse({storyId:'paper',revision:'r',model:'x',task:'academic-evidence',
    selection:{claimId:'claim-a',evidenceIds:['source-a'],passage:'unsolicited'}}).success,false);
});

function stageProject() {
  const payload = createTheatricalPayload('stage');
  payload.elements = [
    {id:'s1',type:'scene',text:'Loading dock'},
    {id:'raw1',type:'raw',text:'Do not share this private note.'},
    {id:'cue1',type:'direction',text:'Lena lifts the brass key, then bends the brass key.'},
    {id:'s2',type:'scene',text:'Do not share the later scene.'},
    {id:'cue2',type:'direction',text:'Put the key on the table.'}
  ];
  return {mode:'theatrical',payload};
}

test('Theatrical proposals reject repeated or out-of-scene evidence and preserve a precise reviewed span',async()=>{
  const project = stageProject();
  const scope = prepareModeWritingTask(project,'theatrical-breakdown',{sceneId:'s1'});
  const finding = {elementId:'cue1',category:'Prop',name:'Brass key',notes:'',expected:'',result:'Bent',quote:'bends the brass key'};
  let rounds = 0;
  const result = await runModeWritingTask(scope,(messages,tools)=>{
    assert.doesNotMatch(messages[1].content,/Do not share|on the table/);
    assert.equal(tools[0].function.name,'report_scene_breakdown');
    return reply(tools[0].function.name,[++rounds === 1 ? {...finding,quote:'the brass key'} : finding]);
  });
  assert.deepEqual(project.payload.requirements,[]);
  const next = approvedTheatricalBreakdownItem(project.payload,scope.scope,result.findings[0],'item-a');
  assert.ok(validateTheatricalPayload(next));
  const {text,start,end,quote} = next.requirements[0].evidence;
  assert.equal(text.slice(start,end),quote);
  assert.equal(continuityCoverage(next).unplaced,1);
  project.payload.elements[2].text = 'She finds it already bent.';
  assert.throws(()=>approvedTheatricalBreakdownItem(project.payload,scope.scope,finding,'item-b'),/changed/);
  await assert.rejects(runModeWritingTask(scope,(_,tools)=>reply(tools[0].function.name,[{...finding,elementId:'cue2'}])),/source-linked proposal/);
});

test('review respects cancellation even when a provider returns a valid final call',async()=>{
  const scope = prepareModeWritingTask(stageProject(),'theatrical-breakdown',{sceneId:'s1'});
  const controller = new AbortController();
  await assert.rejects(runModeWritingTask(scope,(_,tools)=>{
    controller.abort();
    return reply(tools[0].function.name,[]);
  },controller.signal),{name:'AbortError'});
});
