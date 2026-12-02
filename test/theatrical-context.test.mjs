import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { theatricalScope, readTheatricalContext } from '../theatrical-context.mjs';
import { createTheatricalPayload, parseFountain, scriptScenes, scriptSignature } from '../public/theatrical.js';
import { approvedTheatricalBreakdownItem, captureModeWritingScope, breakdownPages } from '../public/mode-writing.js';
import { prepareModeWritingTask, runModeWritingTask } from '../mode-writing-tools.mjs';
import { pagedWritingReview } from '../public/writing-review-progress.js';
import { openModeSource, reviewModeProposal, runModeChat } from '../mode-agent.mjs';
import { validModeProject } from '../public/mode-validation.js';

const element=(id,type,text)=>({id,type,text});
const ref=(row,quote=row.text)=>({elementId:row.id,text:row.text,quote,start:row.text.indexOf(quote),end:row.text.indexOf(quote)+quote.length});
const details=(id,storyOrder)=>({id,storyOrder,rough:[32,40],measured:null,shoot:'Pickup Thursday'});
function stage() {
  const payload=createTheatricalPayload('stage');
  const standby=element('standby','direction','The radio goes quiet.'),
    go=element('go','dialogue','Hold the lamp.');
  payload.elements=[element('act','act','ACT I'),element('s1','scene','The strand'),standby,
    element('s2','scene','The pilot house'),...Array.from({length:85},(_,i)=>element('d'+i,'direction','Listen.')),
    element('lina','speaker','LINA'),...Array.from({length:8},(_,i)=>element('aside'+i,'parenthetical','(softly)')),go,
    element('opaque','raw','private production comment')];
  payload.cues=['Lighting','Sound'].map(department=>({id:department,department,number:'12',description:'Fade',standby:ref(standby),go:ref(go,'Hold')}));
  payload.sceneDetails=[details('s1',2),details('s2',1)];
  payload.sceneDetails[1].measured={seconds:33,source:'First read-through',signature:scriptSignature(scriptScenes(payload)[1])};
  return {mode:'theatrical',title:'Low Tide',payload};
}

test('script context resolves dialogue ownership near the end and reads exact cross-scene cue endpoints',()=>{
  const project=stage(), initial=theatricalScope(project,'go','element');
  assert.equal(initial.speaker.id,'lina');
  assert.equal(initial.scene.id,'s2');
  assert.equal(initial.act.id,'act');
  assert.doesNotMatch(JSON.stringify(initial),/private production comment/);
  assert.equal(initial.production.cueCount,2);
  assert.equal(initial.timing.measured.status,'current');
  assert.equal(initial.timing.scriptPosition,2);
  assert.equal(initial.timing.storyOrder,1);
  const read=args=>readTheatricalContext(project,initial,args);
  assert.deepEqual(read({collection:'cues',query:'12'}).rows.map(row=>row.id),['Lighting','Sound']);
  assert.equal(read({collection:'cue',id:'Lighting'}).standby.sceneId,'s1');
  assert.equal(read({collection:'cue',id:'Lighting'}).go.recorded,'Hold');
  assert.match(read({collection:'element',id:'opaque'}).error,/unavailable/);
  project.payload.elements.find(row=>row.id==='go').text='Lower the lamp.';
  assert.equal(read({collection:'timing',id:'s2'}).measured.status,'script changed since read-through');
  assert.equal(read({collection:'cue',id:'Lighting'}).go.status,'Passage changed');
});

test('an omitted Fountain note within a dialogue block does not hide its speaker',()=>{
  const payload=parseFountain('EXT. PIER - NIGHT\n\n@LINA\n[[Private production note]]\n(softly)\nHold the lamp.');
  const line=payload.elements.find(row=>row.type==='dialogue');
  const scope=theatricalScope({mode:'theatrical',title:'Low Tide',payload},line.id,'element');
  assert.equal(scope.speaker.text,'LINA');
  assert.doesNotMatch(JSON.stringify(scope),/Private production note/);
});

test('prop history follows explicit story chronology and reports gaps for stale or tied placements',()=>{
  const project=stage(),{payload}=project;
  const row=(id,elementId,expected,result)=>({id,category:'Prop',name:'Lamp',notes:'',expected,result,
    evidence:ref(payload.elements.find(row=>row.id===elementId))});
  payload.requirements=[row('after','standby','off','on'),row('before','go','','on')];
  const read=()=>readTheatricalContext(project,theatricalScope(project,'after','requirement'),{collection:'continuity',id:'after'});
  let result=read();
  assert.deepEqual(result.rows.map(row=>row.id),['before','after']);
  assert.equal(result.rows[1].mismatch,true);
  assert.equal(result.rows[1].priorResultId,'before');
  payload.sceneDetails[0].storyOrder=1;
  result=read();
  assert.equal(result.coverage.ambiguous,2); assert.equal(result.rows.length,0);
  payload.sceneDetails[0].storyOrder=null;
  payload.elements.find(row=>row.id==='go').text='Lower the lamp.';
  result=read();
  assert.deepEqual(result.coverage,{unplaced:1,stale:1,ambiguous:0,compared:0});
});

test('same-name props keep separate state chains while unlabeled records retain their legacy chain',()=>{
  const project={...stage(),id:'play',schemaVersion:1}, {payload}=project;
  const at=id=>ref(payload.elements.find(row=>row.id===id));
  const check=(id,elementId,expected,result,propLabel)=>({id,category:'Prop',name:'Lamp',notes:'',expected,result,
    evidence:at(elementId),...(propLabel && {propLabel})});
  payload.requirements=[
    check('brassEarly','go','','lit','Brass'),check('brassLate','standby','unlit','lit',' brass '),
    check('woodEarly','go','','unlit','Wood'),check('woodLate','standby','unlit','lit','Wood'),
    check('legacyEarly','go','','lit'),check('legacyLate','standby','lit','unlit')
  ];
  assert.ok(validModeProject(JSON.parse(JSON.stringify(project))));
  const scope=theatricalScope(project,'standby','element');
  const read=args=>readTheatricalContext(project,scope,args);
  const chain=id=>read({collection:'continuity',id});
  assert.deepEqual(read({collection:'continuity'}).rows.map(({item,previous})=>[item.id,previous.id]),[['brassLate','brassEarly']]);
  for (const [early,late] of [['brassEarly','brassLate'],['woodEarly','woodLate'],['legacyEarly','legacyLate']]) {
    const {coverage,rows}=chain(late);
    assert.deepEqual(rows.map(row=>row.id),[early,late]);
    assert.equal(rows[1].priorResultId,early);
    assert.equal(coverage.ambiguous,0);
  }
  assert.deepEqual(read({collection:'requirements',query:'wood'}).rows.map(row=>row.propLabel),['Wood','Wood']);
  assert.equal(read({collection:'requirement',id:'brassEarly'}).propLabel,'Brass');
  assert.equal(scope.production.requirements[1].propLabel,'Wood');
});

test('prop changes in one direction follow quoted span order, with overlapping anchors unresolved',()=>{
  const project=stage(), {payload}=project;
  const direction=element('gate','direction','She unlocks the gate, then locks it.');
  payload.elements.splice(3,0,direction);
  payload.requirements=[
    {id:'lock',category:'Prop',name:'Gate',notes:'',expected:'closed',result:'locked',evidence:ref(direction,'then locks it')},
    {id:'unlock',category:'Prop',name:'Gate',notes:'',expected:'locked',result:'unlocked',evidence:ref(direction,'She unlocks the gate')}
  ];
  const scope=theatricalScope(project,'gate','element');
  const read=args=>readTheatricalContext(project,scope,args);
  const chain=()=>read({collection:'continuity',id:'lock'});
  assert.deepEqual(chain().rows.map(row=>row.id),['unlock','lock']);
  assert.equal(chain().rows[1].priorResultId,'unlock');
  assert.equal(read({collection:'continuity'}).rows[0].item.id,'lock');
  payload.requirements[1].evidence=ref(direction);
  assert.equal(chain().coverage.ambiguous,2);
  assert.equal(chain().rows.length,0);
  assert.equal(read({collection:'continuity'}).rows.length,0);
  const overlaps=read({collection:'review'}).rows.filter(row=>row.kind==='unverifiedRequirement');
  assert.deepEqual(overlaps,[{kind:'unverifiedRequirement',id:'lock',status:'overlappingAnchors'},
    {kind:'unverifiedRequirement',id:'unlock',status:'overlappingAnchors'}]);
});

test('project-level script lookup can find directions before the first heading',()=>{
  const project=stage();
  project.payload.elements.unshift(element('house','direction','House lights half.'));
  const scope=theatricalScope(project);
  const find=readTheatricalContext(project,scope,{collection:'elements',query:'house'});
  assert.equal(find.rows[0].id,'house');
  assert.equal(readTheatricalContext(project,scope,{collection:'element',id:'house'}).text,'House lights half.');
  const selected=theatricalScope(project,'go','element');
  const read=args=>readTheatricalContext(project,selected,args);
  assert.equal(read({collection:'elements',query:'house lights'}).total,0);
  assert.equal(read({collection:'elements',query:'house lights',wholeScript:true}).rows[0].id,'house');
  assert.equal(read({collection:'elements',query:'radio',wholeScript:true}).rows[0].sceneId,'s1');
  assert.equal(read({collection:'elements',query:'private',wholeScript:true}).total,0);
  assert.match(read({collection:'elements',id:'s2',wholeScript:true}).error,/omit/);
});

test('audience beats page in script order, carry speaker and source versions, and stop at a chosen line',()=>{
  const project=stage(),{payload}=project;
  payload.elements.splice(3,0,element('handoff','direction','Lina slips a key to Ora while Kai watches the door.'));
  payload.elements.push(element('reveal','direction','Ora holds the key up for Kai.'));
  const scope=theatricalScope(project,'go','element');
  const read=args=>readTheatricalContext(project,scope,args);
  const args={collection:'beats',wholeScript:true,throughId:'go'};
  let page=read(args);
  assert.equal(page.orderBasis,'audience order');
  assert.equal(page.throughId,'go');
  assert.equal(page.rows.length,8);
  assert.equal(page.nextOffset,8);
  const beats=[...page.rows];
  while (page.nextOffset!==null) {
    page=read({...args,offset:page.nextOffset});
    assert.ok(page.rows.length<=8);
    beats.push(...page.rows);
  }
  assert.equal(beats.length,88);
  assert.deepEqual(beats.slice(0,2).map(row=>row.id),['standby','handoff']);
  assert.ok(beats.every((row,index)=>index===0 || row.scriptElementPosition>beats[index-1].scriptElementPosition));
  assert.equal(beats.at(-1).id,'go');
  assert.equal(beats.at(-1).speaker.id,'lina');
  assert.equal(beats.at(-1).version,read({collection:'element',id:'go'}).version);
  assert.equal(beats.at(-1).speaker.version,read({collection:'element',id:'lina'}).version);
  assert.doesNotMatch(JSON.stringify(beats),/Ora holds|private production comment|storyOrder/);
  assert.deepEqual(read({collection:'beats',query:'key'}).rows.map(row=>row.id),['reveal']);
  assert.deepEqual(read({collection:'beats',id:'s1',query:'key'}).rows.map(row=>row.id),['handoff']);
  assert.match(read({collection:'beats',throughId:'handoff'}).error,/within/);
  assert.match(read({collection:'beats',throughId:'opaque'}).error,/within/);
  assert.match(read({collection:'elements',throughId:'go'}).error,/with beats/);
});

test('a screenplay proposal preserves a beat receipt and rechecks the pre-reveal source after reload',async()=>{
  const project={id:'screenplay',mode:'theatrical',title:'Last train',schemaVersion:1,payload:createTheatricalPayload()};
  project.payload.elements=[element('platform','scene','EXT. PLATFORM'),element('sound','action','A metallic click echoes. '+' '.repeat(500)+'Again.'),
    element('car','scene','INT. RAIL CAR'),element('reaction','action','Mina stops mid-step.'),
    element('tunnel','scene','INT. TUNNEL'),element('source','action','A loose sign strikes the rail.')];
  const args={collection:'beats',wholeScript:true,throughId:'reaction'};
  const input={model:'fixture',instruction:'Revise the reaction while preserving the mystery.',targetId:'reaction',targetKind:'element'};
  let round=0;
  const call=(id,name,args)=>({tool_calls:[{type:'function',id,function:{name,arguments:JSON.stringify(args)}}]});
  const entry=await runModeChat(project,input,async messages=>{
    assert.match(messages[0].content,/read beats through that element ID/);
    assert.doesNotMatch(JSON.stringify(messages),/A loose sign strikes the rail/);
    if (++round===1) return call('beats','read_project_source',args);
    const result=JSON.parse(messages.at(-1).content);
    assert.deepEqual(result.source.rows.map(row=>row.id),['sound','reaction']);
    assert.equal(result.source.rows[0].nextOffset,500);
    return call('edit','respond_mode_agent',{reply:'The click is audible before its source is visible.',edits:[
      {operation:'replace',targetId:'reaction',after:'Mina freezes, one foot off the floor.'}
    ]});
  });
  assert.equal(round,2);
  const saved=JSON.parse(JSON.stringify({...project,modeAgentHistory:[entry]}));
  const {id:proposalId}=entry.proposal;
  assert.ok(validModeProject(saved));
  assert.deepEqual(openModeSource(saved,entry.id,1).rows.map(row=>row.id),['sound','reaction']);

  const changed=structuredClone(saved);
  const sound=changed.payload.elements.find(row=>row.id==='sound');
  sound.text=sound.text.replace('Again.','A third time.');
  assert.throws(()=>openModeSource(changed,entry.id,1),/source changed/i);
  assert.throws(()=>reviewModeProposal(changed,{proposalId,decision:'approve'}),/source used for this proposal changed/i);
  assert.equal(changed.payload.elements.find(row=>row.id==='reaction').text,'Mina stops mid-step.');

  saved.payload.elements.find(row=>row.id==='source').text='A switch snaps shut.';
  reviewModeProposal(saved,{proposalId,decision:'approve'});
  assert.equal(saved.payload.elements.find(row=>row.id==='reaction').text,'Mina freezes, one foot off the floor.');
});

test('large script reviews use bounded pages and revalidate full canonical evidence for approval',async()=>{
  const project=stage();
  const large=element('long','direction','A'.repeat(1593)+' lifts a brass lantern beside the pier. '+'B'.repeat(27500)+' Stow the lantern.');
  project.payload.elements.splice(2,0,large);
  const selection={sceneId:'s1'},scope=captureModeWritingScope(project,'theatrical-breakdown',selection);
  const sceneHash=createHash('sha256').update(JSON.stringify(scope)).digest('hex');
  const pages=breakdownPages(scope);
  assert.ok(pages.length>1);
  const seen=[];
  const finding={elementId:'long',category:'Prop',name:'Lantern',notes:'',expected:'',result:'',quote:'lifts a brass lantern beside the pier.'};
  for (let page=0;page<pages.length;page++) {
    const task=prepareModeWritingTask(project,'theatrical-breakdown',{...selection,page,sceneHash});
    const result=await runModeWritingTask(task,(messages,tools)=>{
      assert.ok(messages[1].content.length<14000);
      assert.doesNotMatch(messages[1].content,/private production comment|pilot house/);
      const words=JSON.parse(messages[1].content).elements;
      const findings=words.some(row=>row.text.includes(finding.quote)) ? [finding] : [];
      return {role:'assistant',tool_calls:[{id:'report',type:'function',function:{
        name:tools[0].function.name,arguments:JSON.stringify({findings})}}]};
    });
    assert.equal(result.pageCount,pages.length);
    seen.push(...result.findings);
  }
  assert.ok(seen.length>0);
  const saved=approvedTheatricalBreakdownItem(project.payload,scope,seen[0],'lantern');
  assert.equal(saved.requirements[0].evidence.start,large.text.indexOf(finding.quote));
  large.text+=' Changed.';
  assert.throws(()=>prepareModeWritingTask(project,'theatrical-breakdown',{...selection,page:1,sceneHash}),/changed/);
});

test('a paged breakdown accepts separate same-item actions and deduplicates the same quote across pages',async()=>{
  const project={...stage(),id:'paged-spans'};
  const open='She opens the gate.', close='She closes the gate.', lock='She locks the gate.';
  project.payload.elements.splice(2,0,element('long','direction','A'.repeat(7100)+open+'B'.repeat(40)+close+'C'.repeat(21800)+lock));
  const selection={sceneId:'s1'};
  const action=(quote,expected,result)=>({elementId:'long',category:'Prop',name:'Gate',notes:'',expected,result,quote});
  const findings=[action(open,'closed','open'),action(close,'open','closed'),action(lock,'closed','locked')];
  const review=pagedWritingReview(project.id,'theatrical-breakdown','s1',null);
  const pageHits=[];
  const result=await review.run({project,selection,signal:new AbortController().signal,status:()=>{},
    requestWritingProposal:(_task,_selection,_signal,{runPages})=>runPages(pagedSelection=>{
      const task=prepareModeWritingTask(project,'theatrical-breakdown',pagedSelection);
      return runModeWritingTask(task,(messages,[tool])=>{
        const {elements}=JSON.parse(messages[1].content);
        const onPage=findings.filter(row=>elements.some(item=>item.text.includes(row.quote)));
        pageHits.push(onPage.map(row=>row.quote));
        return {tool_calls:[{type:'function',id:'report',function:{name:tool.function.name,arguments:JSON.stringify({findings:onPage})}}]};
      });
    },'claude-haiku-5-5')});
  assert.deepEqual(pageHits[0],[open,close]);
  assert.deepEqual(pageHits[1],[open,close]);
  assert.deepEqual(result.findings.map(row=>row.quote),[open,close,lock]);
  for (const [i,row] of result.findings.entries()) {
    project.payload=approvedTheatricalBreakdownItem(project.payload,result.scope,row,'gate'+i);
  }
  assert.throws(()=>approvedTheatricalBreakdownItem(project.payload,result.scope,{...result.findings[0],name:' gate '},'duplicate'),/already exists/);
  const chain=readTheatricalContext(project,theatricalScope(project),{collection:'continuity',id:'gate2'});
  assert.deepEqual(chain.rows.map(row=>row.result),['open','closed','locked']);
  assert.ok(chain.rows.every(row=>!row.mismatch));
});

test('Theatrical Agent sends medium-specific craft guidance and bounds the draft target',async()=>{
  const project={...stage(),schemaVersion:1};
  for (const medium of ['stage','screenplay']) {
    project.payload.medium=medium;
    const allowed=medium==='stage'?'direction':'action';
    const rejected=medium==='stage'?'action':'direction';
    let rounds=0;
    const result=await runModeChat(project,{model:'fixture',instruction:'Insert a movement after the line.',targetId:'go',targetKind:'element'},(messages,tools)=>{
      rounds++;
      const craft=messages[0].content;
      assert.equal(craft.includes('For stage writing'),medium==='stage');
      assert.equal(craft.includes('For screenwriting'),medium==='screenplay');
      assert.ok(JSON.parse(messages[1].content).source.allowedTypes.includes(allowed));
      return {tool_calls:[{type:'function',id:'proposal'+rounds,function:{name:tools.at(-1).function.name,arguments:JSON.stringify({
        reply:'Proposed movement.',edits:[{operation:'insertAfter',targetId:'go',type:rounds===1?rejected:allowed,after:'Lina lowers the lamp.'}]
      })}}]};
    });
    assert.equal(rounds,2);
    assert.equal(result.proposal.edits[0].type,allowed);
    assert.equal(result.proposal.anchor.id,'go');
  }
});

test('whole-script review covers cue call order, stale and missing endpoints, tied scene order and timing',()=>{
  const project=stage(), {payload}=project;
  const light=payload.cues[0];
  // In the production run the standby is *after* GO even though the story is told in reverse.
  [light.go,light.standby]=[light.standby,light.go];
  payload.cues.push({id:'bell',number:'1',department:'Sound',description:'Bell',
    standby:{elementId:'deleted',text:'old'},go:{elementId:'go',text:'Changed words'}});
  const read=args=>readTheatricalContext(project,theatricalScope(project,'Lighting','cue'),args);
  assert.equal(read({collection:'cue',id:'Lighting'}).callOrder,'Standby after GO');
  assert.equal(read({collection:'cue',id:'bell'}).callOrder,'Verify anchors');
  payload.sceneDetails[0].storyOrder=1;
  payload.elements.find(row=>row.id==='d0').text='Long pause.';
  const {coverage,rows}=read({collection:'review'});
  assert.equal(coverage.reversedStandbys,1);
  assert.equal(coverage.ambiguous,2);
  assert.equal(coverage.crossSceneCues,2);
  assert.equal(coverage.currentEndpoints,4);
  assert.equal(coverage.changedEndpoints,1);
  assert.equal(coverage.missingEndpoints,1);
  assert.equal(coverage.staleMeasuredScenes,1);
  assert.equal(coverage.untimedScenes,1);
  assert.equal(coverage.currentMeasuredSeconds,0);
  assert.ok(rows.some(row=>row.id==='bell' && row.standby==='Missing passage'));
  const go=payload.elements.find(row=>row.id==='go');
  light.standby=ref(go,'lamp');
  light.go=ref(go,'Hold');
  assert.equal(read({collection:'cue',id:'Lighting'}).callOrder,'Standby after GO');
  light.go=ref(go,'lamp');
  assert.equal(read({collection:'cue',id:'Lighting'}).callOrder,'Order unresolved within passage');
});

test('whole-script continuity reports the actual records for cross-scene mismatches',()=>{
  const project=stage(), {payload}=project;
  for (const [id,target,expected,result] of [['first','go','','lit'],['next','standby','dark','lit']]) {
    payload.requirements.push({id,category:'Prop',name:'Lamp',notes:'',expected,result,
      evidence:ref(payload.elements.find(row=>row.id===target))});
  }
  const source=readTheatricalContext(project,theatricalScope(project),{collection:'continuity'});
  assert.deepEqual(source.coverage,{unplaced:0,ambiguous:0,stale:0,compared:2});
  assert.equal(source.rows[0].item.evidence.recorded,'The radio goes quiet.');
  assert.equal(source.rows[0].previous.evidence.recorded,'Hold the lamp.');
});

test('compact production context and list reads mark stale script anchors without presenting old prop states as current',()=>{
  const project=stage();
  const active=project.payload.elements.find(item=>item.id==='go');
  project.payload.requirements=[{id:'lamp',category:'Prop',name:'Lamp',notes:'',expected:'unlit',result:'lit',evidence:ref(active)}];
  const draft=theatricalScope(project,'go','element');
  assert.equal(draft.production.requirements[0].result,'lit');
  active.text='Put the lamp down.';
  const changed=theatricalScope(project,'go','element');
  assert.equal(changed.production.requirements[0].evidence.status,'Passage changed');
  assert.equal(changed.production.cues[0].go.status,'Passage changed');
  assert.equal(changed.production.requirements[0].result,undefined);
  const result=readTheatricalContext(project,changed,{collection:'requirements',id:'s2'}).rows[0];
  assert.equal(result.evidence.status,'Passage changed');
  assert.equal(result.result,undefined);
  const source=readTheatricalContext(project,changed,{collection:'requirement',id:'lamp'});
  assert.equal(source.evidence.recorded,'Hold the lamp.');
  assert.equal(source.result,'lit');
});
