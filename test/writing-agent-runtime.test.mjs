import test from 'node:test';
import assert from 'node:assert/strict';
import {z} from 'zod';
import {agentTool} from '../agent-tools.mjs';
import {runWritingAgent} from '../writing-agent-runtime.mjs';
import {estimateContextTokens} from '../public/prompt.js';
import {openModeSource, runModeChat, reviewModeProposal} from '../mode-agent.mjs';

const call=(name,args,n=0)=>({role:'assistant',tool_calls:[{id:'call'+n,type:'function',
  function:{name,arguments:JSON.stringify(args)}}]});
test('a pressured Pi turn keeps the request, reopens an exact source and preserves native replay',async()=>{
  const pins=[{role:'system',content:'Inspect sources.'},{role:'user',content:'Verify the denominator.'}];
  const first='E7: 73 participants. '+'x'.repeat(1900), second='Table 2. '+'y'.repeat(1900);
  const read=agentTool('read','Read an exact revision.',z.strictObject({id:z.string()}),({id})=>({value:id==='E7'?first:second}));
  const answer=agentTool('answer','Reply.',z.strictObject({reply:z.string()}),args=>({value:args.reply}));
  let n=0;
  const native=Symbol('provider blocks');
  const result=await runWritingAgent({messages:pins,reads:[read],action:answer,inputLimit:1050,
    completions:async messages=>{
      n++;
      assert.deepEqual(messages.slice(0,2),pins);
      if (n===1) return Object.assign(call('read',{id:'E7'},1),{[native]:['native-reasoning']});
      if (n===2) {
        assert.deepEqual(messages[2][native],['native-reasoning']);
        assert.match(messages.at(-1).content,/73 participants/);
        return call('read',{id:'T2'},2);
      }
      if (n===3) {
        assert.match(messages[2].content,/compacted/);
        assert.match(messages[2].content,/E7/);
        assert.doesNotMatch(JSON.stringify(messages),/73 participants/);
        return call('read',{id:'E7'},3);
      }
      assert.match(messages.at(-1).content,/73 participants/);
      return call('answer',{reply:'73 participants'},4);
    }});
  assert.equal(result,'73 participants');
  assert.equal(n,4);
});

test('source receipts survive JSON storage; changed source blocks approval and prior discussion reuse',async()=>{
  const project={mode:'academic',id:'paper',schemaVersion:1,title:'Trial',payload:{
    sections:[{id:'results',title:'Results',text:'Baseline.'}],evidence:[{id:'ev',title:'Benchmark',revisions:[
      {id:'v1',value:'Sample size 73',locator:'Table 2',scope:'Adults'}]}]}};
  const input={targetKind:'section',targetId:'results',model:'fixture',instruction:'Draft a result from the benchmark.'};
  let n=0;
  const entry=await runModeChat(project,input,async messages=>{
    if (!n++) return call('read_project_source',{kind:'evidence',id:'ev',revisionId:'v1'});
    assert.match(messages.at(-1).content,/Sample size 73/);
    return call('respond_mode_agent',{reply:'Prepared a draft.',edits:[{operation:'replace',targetId:'results',after:'73 adults.'}]});
  });
  project.modeAgentHistory=[JSON.parse(JSON.stringify(entry))];
  assert.match(openModeSource(project,entry.id,1).value,/73/);
  // An unrelated change is independent from this selected section and evidence.
  const copy=structuredClone(project);
  copy.payload.evidence.push({id:'other',title:'Unrelated reference',revisions:[
    {id:'v1',value:'An unrelated observation',locator:'Appendix',scope:''}]});
  reviewModeProposal(copy,{decision:'approve',proposalId:entry.proposal.id});
  assert.equal(copy.payload.sections[0].text,'73 adults.');
  project.payload.evidence[0].revisions.push({id:'v2',value:'Sample size 81',locator:'Table 2',scope:'Adults'});
  assert.throws(()=>reviewModeProposal(project,{decision:'approve',proposalId:entry.proposal.id}),/source used/i);
  assert.equal(project.payload.sections[0].text,'Baseline.');
  assert.equal(openModeSource(project,entry.id,1).value,'Sample size 73');
  await runModeChat(project,{...input,instruction:'Any ideas?'},async messages=>{
    assert.doesNotMatch(JSON.stringify(messages),/Prepared a draft/);
    return {text:'We could review the new data.'};
  });
});

test('oversized pinned input is never silently shortened or dispatched',async()=>{
  let sent=false;
  const action=agentTool('answer','Reply',z.object({}),()=>({value:true}));
  await assert.rejects(runWritingAgent({messages:[{role:'user',content:'x'.repeat(10000)}],action,inputLimit:100,
    completions:()=>{sent=true;}}),{diagnosticCode:'AGENT_CONTEXT_FULL'});
  assert.equal(sent,false);
});

test('optional compaction receipts cannot displace a fitting latest tool result',async()=>{
  const messages=[{role:'user',content:'Read both pages.'}];
  const page={text:'x'.repeat(600)};
  const read=agentTool('read','Page',z.strictObject({page:z.number()}),()=>page);
  const action=agentTool('answer','Reply',z.strictObject({}),()=>({value:true}));
  const tools=[read.definition,action.definition];
  const latest=[call('read',{page:2},2),{role:'tool',tool_call_id:'call2',content:JSON.stringify(page)}];
  const inputLimit=estimateContextTokens(JSON.stringify({messages,tools})) + estimateContextTokens(JSON.stringify(latest));
  let round=0;
  const result=await runWritingAgent({messages,reads:[read],action,inputLimit,completions:async outbound=>{
    if (++round===1) return call('read',{page:1},1);
    if (round===2) return latest[0];
    assert.deepEqual(outbound,[...messages,...latest]);
    return call('answer',{},3);
  }});
  assert.equal(result,true);
  assert.equal(round,3);
});

test('explicit edits repair both free-text drafts and empty proposals',async()=>{
  const project={mode:'academic',id:'paper',schemaVersion:1,title:'Paper',payload:{
    sections:[{id:'s',title:'Methods',text:'We did it.'}]}};
  let n=0;
  const entry=await runModeChat(project,{targetId:'s',targetKind:'section',model:'fixture',
    instruction:'Please revise this sentence into active voice.'},async messages=>{
    if (++n===1) return {text:'I suggest “We ran the study.”'};
    if (n===2) {
      assert.match(messages.at(-1).content,/specified response tool/);
      return call('respond_mode_agent',{reply:'Here is the wording.',edits:[]});
    }
    assert.match(messages.at(-1).content,/actual replacement/);
    return call('respond_mode_agent',{reply:'Prepared for review.',edits:[{operation:'replace',targetId:'s',after:'We ran the study.'}]});
  });
  assert.equal(entry.proposal.status,'pending');
  assert.equal(project.payload.sections[0].text,'We did it.');
});

test('explicit discussion-only instruction rejects an unsolicited draft proposal',async()=>{
  const p={mode:'academic',schemaVersion:1,title:'Working paper',payload:{sections:[{id:'x',title:'Introduction',text:'Original.'}]}};
  let n=0;
  const entry=await runModeChat(p,{model:'fixture',targetId:'x',targetKind:'section',instruction:'Please do not edit anything. Would another opening work?'},async messages=>{
    if (!n++) return call('respond_mode_agent',{reply:'Edited.',edits:[{operation:'replace',targetId:'x',after:'New.'}]});
    assert.match(messages.at(-1).content,/discussion only/);
    return call('respond_mode_agent',{reply:'An opening question could work.',edits:[]});
  });
  assert.equal(entry.proposal,undefined);
  assert.equal(p.payload.sections[0].text,'Original.');
});

test('implicit and legacy evidence citations retain the exact version when the head or selected section changes',async()=>{
  const project={mode:'academic',id:'paper',schemaVersion:1,title:'Paper',payload:{
    sections:[{id:'s',title:'Results',text:'Initial.'}],evidence:[{id:'ev',title:'Trial',revisions:[
      {id:'r1',value:'72 trials',scope:'Morning',locator:'Table 2'}]}]}};
  let n=0;
  const entry=await runModeChat(project,{model:'fixture',targetId:'s',targetKind:'section',instruction:'Revise this result.'},
    async()=>!n++ ? call('read_project_source',{kind:'evidence',id:'ev'}) :
      call('respond_mode_agent',{reply:'Prepared.',edits:[{operation:'replace',targetId:'s',after:'We ran 72 trials.'}]}));
  project.modeAgentHistory=[JSON.parse(JSON.stringify(entry))];
  const record=project.modeAgentHistory[0].context.reads[0];
  assert.equal(record.citationRevisionId,'r1');
  assert.equal(record.args.revisionId,undefined);
  const {validModeProject}=await import('../public/mode-validation.js');
  assert.ok(validModeProject(project));
  project.payload.evidence[0].revisions.push({id:'r2',value:'83 trials',scope:'All day',locator:'Table 3'});
  assert.throws(()=>reviewModeProposal(project,{proposalId:entry.proposal.id,decision:'approve'}),/source used/);
  project.payload.sections=[];
  assert.throws(()=>openModeSource(project,entry.id,0),/section is unavailable/);
  assert.equal(openModeSource(project,entry.id,1).revisionId,'r1');
  delete record.citationRevisionId;
  delete record.citationHash;
  assert.equal(openModeSource(project,entry.id,1).current,false);
  project.payload.evidence[0].revisions[0].value='Altered';
  assert.throws(()=>openModeSource(project,entry.id,1),/revision changed/);
});

test('browsing an older exchange carries its evidence dependencies into approval',async()=>{
  const p={mode:'academic',id:'paper',schemaVersion:1,title:'Paper',payload:{
    sections:[{id:'s',title:'Results',text:'Original.'}],evidence:[{id:'ev',title:'Test',revisions:[
      {id:'r1',value:'72 trials',scope:'Morning',locator:'Table 2'}]}]}};
  const input={model:'fixture',targetId:'s',targetKind:'section',instruction:'Should I mention the 72 trials?'};
  let n=0;
  const first=await runModeChat(p,input,async()=>!n++ ? call('read_project_source',{kind:'evidence',id:'ev'}) : {text:'Use the count.'});
  const recent=await runModeChat(p,{...input,instruction:'How is the style?'},async()=>({text:'Clear.'}));
  p.modeAgentHistory=[first,...Array.from({length:7},(_,i)=>({...recent,id:'recent-'+i}))];
  n=0;
  const entry=await runModeChat(p,{...input,instruction:'Revise with the older discussion in mind.'},async messages=>{
    if (!n++) {
      assert.doesNotMatch(messages[1].content,/72 trials/);
      return call('read_discussion',{offset:7});
    }
    assert.match(messages.at(-1).content,/72 trials/);
    return call('respond_mode_agent',{reply:'Prepared.',edits:[{operation:'replace',targetId:'s',after:'We ran 72 trials.'}]});
  });
  p.modeAgentHistory.push(entry);
  assert.deepEqual(entry.context.reads,first.context.reads);
  p.payload.evidence[0].revisions.push({id:'r2',value:'83 trials',scope:'All day',locator:'Table 3'});
  assert.throws(()=>reviewModeProposal(p,{proposalId:entry.proposal.id,decision:'approve'}),/source used/);
  assert.equal(p.payload.sections[0].text,'Original.');
});

test('Pi cannot coerce invalid provider arguments into a successful action',async()=>{
  const applied=[];
  const action=agentTool('finish','Choose the item',z.strictObject({index:z.number().int()}),({index})=>{
    applied.push(index);
    return {value:index};
  });
  let calls=0;
  const result=await runWritingAgent({messages:[],action,completions:async messages=>{
    if (!calls++) return call('finish',{index:'3'});
    assert.ok(JSON.parse(messages.at(-1).content).error);
    return call('finish',{index:3});
  }});
  assert.equal(result,3);
  assert.deepEqual(applied,[3]);
});
