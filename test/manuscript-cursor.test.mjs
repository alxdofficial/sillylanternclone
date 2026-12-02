import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runStoryEdit} from '../continuity.mjs';
import {editorContext} from '../public/agent-context.js';
import {buildWritingContext, lastStoryTime, manuscriptFocus, recordStoryTime} from '../public/prompt.js';
import {reference, sceneIndex} from '../public/revision.js';
import {applyManuscriptProposal} from '../manuscript-edits.mjs';
import {manuscriptChapters} from '../public/scene-board.js';

const scene = (turnNumber,content,extra={})=>({role:'assistant',turnNumber,content,...extra});
function story() {
  return {title:'Cursor fixture',lore:'The port has one pier.',notes:'Use close third person.',
    plotEvents:[{note:'The morning watch relieves the night watch.',storyTime:'2000-01-02T08:00',turn:7}],
    messages:[scene(1,'Opening watch.'),scene(2,'Private sentence.',{excludeFromContext:true}),
      scene(3,'After the weather turns.'),scene(4,'Before the storm.'),
      scene(5,'Marked sensitive.',{contentSensitivity:'explicit'}),scene(6,'A crew member returns.'),scene(7,'Unrelated ending.')],
    sceneBoard:{chapters:[[1,2,4,3,5,6,7]]}};
}

test('cursor uses edited reading order and keeps private gaps without widening its scope',()=>{
  const project=story(), result=manuscriptFocus(project,3);
  assert.deepEqual(result.nearby.map(({turn,side,withheld})=>[turn,side,!!withheld]),[
    [2,'before',true],[4,'before',false],[3,'after',false],[5,'after',true]
  ]);
  const sensitive=manuscriptFocus(project,3,{includeSensitive:true});
  assert.equal(sensitive.nearby[0].withheld,true);
  assert.equal(sensitive.nearby.at(-1).content,'Marked sensitive.');
  assert.equal(manuscriptFocus(project,900),null);
  assert.equal(manuscriptFocus(project,'3'),null);
});

test('insert prose uses earlier canon and Agent planning keeps a stable whole-book prefix',()=>{
  const project=story();
  const prose=buildWritingContext(project,'Add a brief exchange.','insert',{model:'gpt-6-luna',openRouter:true,beforeTurn:3});
  assert.equal(prose.problem,'');
  assert.doesNotMatch(JSON.stringify(prose.messages),/morning watch relieves the night watch/);
  assert.doesNotMatch(JSON.stringify(prose.messages),/Unrelated ending|Private sentence|Marked sensitive/);
  assert.doesNotMatch(prose.messages.at(-1).content,/After the weather turns/);
  assert.match(prose.messages.at(-1).content,/Before the storm/);
  const first=editorContext(project,'How is the pacing?', 'gpt-6-luna',3);
  const next=editorContext(project,'What can I tighten?', 'gpt-6-luna',5);
  assert.deepEqual(first.messages.slice(0,first.prefixLength),next.messages.slice(0,next.prefixLength));
  assert.notDeepEqual(first.messages.slice(first.prefixLength),next.messages.slice(next.prefixLength));
  assert.match(editorContext(project,'Edit this.', 'gpt-6-luna',900).problem,/no longer/);
});

test('continuation receives the last eligible scene board record in manuscript order',()=>{
  const project=story();
  project.sceneBoard={chapters:[[7,1,6,4,2,5,3]],scenes:{
    2:{pov:'Private viewpoint',summary:'Private board summary'},
    3:{pov:'Ada',summary:'The weather turns.'},
    5:{pov:'Sensitive viewpoint',summary:'Sensitive board summary'},
    7:{pov:'Pilot',summary:'The ending in transcript order.'}
  }};
  const context=buildWritingContext(project,'Continue.','send',{model:'gpt-6-luna',openRouter:true});
  assert.match(context.messages.at(-1).content,/"turn":3,"viewpoint":"Ada","summary":"The weather turns\."/);
  assert.doesNotMatch(JSON.stringify(context.messages),/Private viewpoint|Sensitive viewpoint|ending in transcript order/);
  project.messages[2].excludeFromContext=true;
  const withheld=buildWritingContext(project,'Continue.','send',{model:'gpt-6-luna',openRouter:true});
  assert.doesNotMatch(JSON.stringify(withheld.messages),/Scene Board reference|Private viewpoint|Sensitive viewpoint|Ada/);
});

test('long-range continuation recalls exact eligible callbacks and preserves manuscript order',()=>{
  const project={id:'callback-fixture',cast:[{id:'lina',name:'Lina'}],
    messages:[scene(1,'OPENING_EXCERPT: Lina slipped the brass compass under the floorboards.'),
      scene(2,'EXPLICIT_EXCERPT: The brass compass was in the cabin.',{contentSensitivity:'explicit'}),
      scene(3,'EXCLUDED_EXCERPT: Lina burned the brass compass.',{excludeFromContext:true}),
      {role:'user',turnNumber:4,content:'HELD_DIRECTION',contentSensitivity:'unclassified'},
      scene(5,'PAIRED_EXCERPT: The brass compass still worked.',{contentSensitivity:'safe'}),
      scene(6,'TRACKED_EXCERPT: She swore she would come back for it.',{standalone:true}),
      scene(7,'RECENT_EXCERPT: Someone had found the brass compass.',{standalone:true}),
      ...Array.from({length:14},(_,index)=>scene(index + 8,'Ordinary crossing. '.repeat(300),{standalone:true}))],
    sceneBoard:{chapters:[[6,1,2,3,5],[...Array.from({length:14},(_,i)=>i + 8),7]]}};
  const setup = sceneIndex(project).find(item=>item.turn === 6);
  project.revisionNotes=[{id:'setup',kind:'thread',title:'The brass compass',refs:[reference(setup)]}];
  const instruction = 'Have Lina return to the brass compass.';
  const options = {model:'gpt-6-luna',openRouter:true};
  const context = buildWritingContext(project,instruction,'send',options);
  const packet = context.messages[0].content.split('Earlier manuscript references (JSON):\n').at(-1).split('\n').at(-1);
  const callbacks = JSON.parse(packet);
  assert.deepEqual(callbacks.map(({turn,chapter,scene})=>[turn,chapter,scene]),[[6,1,1],[1,1,2]]);
  for (const {turn,start,excerpt} of callbacks) {
    assert.equal(excerpt,project.messages.find(item=>item.turnNumber === turn).content.slice(start,start + excerpt.length));
  }
  assert.match(context.messages.at(-2).content,/RECENT_EXCERPT/);
  assert.doesNotMatch(JSON.stringify(context.messages),/EXPLICIT_EXCERPT|EXCLUDED_EXCERPT|HELD_DIRECTION|PAIRED_EXCERPT/);
  const sensitive = buildWritingContext(project,instruction,'send',{...options,includeSensitive:true});
  assert.match(sensitive.messages[0].content,/PAIRED_EXCERPT|EXPLICIT_EXCERPT/);
  assert.doesNotMatch(JSON.stringify(sensitive.messages),/EXCLUDED_EXCERPT/);
  const insert = buildWritingContext(project,instruction,'insert',{...options,beforeTurn:1});
  assert.doesNotMatch(JSON.stringify(insert.messages),/Earlier manuscript references|OPENING_EXCERPT|RECENT_EXCERPT/);
  const rewrite = buildWritingContext(project,instruction,'replace',options);
  assert.doesNotMatch(JSON.stringify(rewrite.messages),/Earlier manuscript references|OPENING_EXCERPT/);
});

test('Agent inserts before the cursor only after approval and records the anchored exchange',async ()=>{
  const project=story();
  const complete=async ()=>({tool_calls:[{id:'fixture-edit',type:'function',function:{name:'edit_story_state',
    arguments:JSON.stringify({changes:[],manuscript:[{kind:'insert_scene',text:'The fog broke.'}],message:'Ready to review.',historySafe:true})}}]});
  const result=await runStoryEdit(project,'Insert a short bridge here.',complete,'gpt-6-luna',3);
  assert.equal(project.agentHistory.at(-1).beforeTurn,3);
  assert.equal(project.messages.length,7);
  const approved=applyManuscriptProposal(project,result.proposalId).project;
  assert.deepEqual(manuscriptChapters(approved).flat().map(item=>item.content).slice(2,5),
    ['Before the storm.','The fog broke.','After the weather turns.']);
});

test('inserting a backdated scene leaves the current story clock in place',()=>{
  const original=scene(1,'The end.',{storyTime:'2000-02-01T09:00'});
  const backdated=scene(2,'Earlier.',{storyTime:'1999-02-01T09:00',insertedAtCursor:true});
  assert.equal(lastStoryTime({messages:[original,backdated]}),original.storyTime);
  assert.doesNotThrow(()=>recordStoryTime({messages:[backdated]}));
});

test('opening and turn-sourced guidance survive while later prose, profiles, aliases, and excluded facts cannot be read at the cursor',async()=>{
  const project=story();
  project.messages[0].content='Lina observes the pier.';
  project.messages[0].standalone=true;
  project.cast=[{id:'lina',name:'Lina',nickname:'The culprit',description:'LATER_SECRET\nTurn 1: Lina knows the pier.'}];
  project.notes='From opening: Write in third person.\nLATER_SECRET\nTurn 2: WITHHELD_SOURCE';
  project.lore='Turn 1: The pier floods.\nTurn 7: LATER_SECRET';
  project.loreRules='* | LATER_SECRET';
  project.premise='LATER_SECRET';
  project.agentHistory=[{beforeTurn:3,afterTurn:7,request:'Old full scope',message:'LATER_SECRET',count:0,historySafe:true}];
  project.plotEvents.push({note:'WITHHELD_SOURCE',storyTime:'2000-01-02T07:00',turn:2});
  for (const produce of [
    ()=>buildWritingContext(project,'Continue.','insert',{model:'gpt-6-luna',openRouter:true,beforeTurn:3}),
    ()=>editorContext(project,'Brainstorm here.','gpt-6-luna',3)
  ]) {
    const {messages,problem}=produce();
    assert.equal(problem,'');
    assert.doesNotMatch(JSON.stringify(messages),/LATER_SECRET|WITHHELD_SOURCE|The culprit|After the weather turns/);
    assert.match(JSON.stringify(messages),/Lina knows the pier/);
    assert.match(JSON.stringify(messages),/Write in third person/);
  }
  const completion=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  let round=0;
  await runStoryEdit(project,'Which details are known?',async messages=>{
    assert.doesNotMatch(JSON.stringify(messages),/LATER_SECRET|WITHHELD_SOURCE|The culprit|After the weather turns/);
    if (!round++) return {tool_calls:[
      completion('inspect_continuity',{section:'cast',character:'Lina'},'cast'),
      completion('inspect_continuity',{section:'world'},'world'),
      completion('inspect_manuscript',{turn:3},'future')
    ]};
    assert.match(messages.at(-3).content,/Lina knows the pier/);
    assert.match(messages.at(-2).content,/The pier floods/);
    assert.match(messages.at(-1).content,/unavailable/);
    return {tool_calls:[completion('edit_story_state',{changes:[],message:'The pier floods.',historySafe:true},'done')]};
  },'gpt-6-luna',3);
  assert.notEqual(project.agentHistory.at(-1).scopeRevision,undefined);
  assert.match(JSON.stringify(editorContext(project,'Review the bridge.','gpt-6-luna',3,'seam').messages),/After the weather turns/);
  assert.match(JSON.stringify(editorContext(project,'Review the book.','gpt-6-luna',3,'book').messages),/LATER_SECRET/);
});

test('an earlier graph edge uses the cast name known before a later reveal',async()=>{
  const openingCast=[{id:'pilot',name:'The pilot'},{id:'ada',name:'Ada'}];
  const revealedCast=[{id:'pilot',name:'Revealed identity'},{id:'ada',name:'Ada'}];
  const project={messages:[scene(1,'The pilot met Ada.'),scene(2,'Ada returned.'),scene(3,'The reveal.')],
    cast:revealedCast,relationships:[{turn:1,from:'pilot',to:'ada',label:'They agreed to trade maps.'}],
    graphHistory:[{turn:0,opening:true,cast:openingCast},{turn:3,cast:revealedCast}]};
  for (const context of [
    buildWritingContext(project,'Continue.','insert',{model:'gpt-6-luna',openRouter:true,beforeTurn:2}),
    editorContext(project,'What happened here?','gpt-6-luna',2)
  ]) {
    assert.match(JSON.stringify(context.messages),/The pilot.+They agreed to trade maps/);
    assert.doesNotMatch(JSON.stringify(context.messages),/Revealed identity/);
  }
  const call=(name,args)=>({tool_calls:[{id:name,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  let round=0;
  await runStoryEdit(project,'What did they agree to?',async messages=>{
    assert.doesNotMatch(JSON.stringify(messages),/Revealed identity/);
    if (!round++) return call('inspect_continuity',{section:'relationships'});
    assert.equal(JSON.parse(messages.at(-1).content).events[0].from,'The pilot');
    return call('edit_story_state',{changes:[],message:'They agreed to trade maps.'});
  },'gpt-6-luna',2);
  assert.match(JSON.stringify(editorContext(project,'Review the book.','gpt-6-luna',2,'book').messages),/Revealed identity/);
});

test('cursor discussion is recovered only under the same source revision and lens',async()=>{
  const project=story();
  const reply=(message)=>({tool_calls:[{id:'reply',type:'function',function:{name:'edit_story_state',
    arguments:JSON.stringify({changes:[],message,historySafe:true})}}]});
  await runStoryEdit(project,'Brainstorm here.',async()=>reply('Original suggestion.'),'gpt-6-luna',3);
  await runStoryEdit(project,'Which option was that?',async messages=>{
    assert.match(JSON.stringify(messages),/Original suggestion/);
    return reply('Second discussion.');
  },'gpt-6-luna',3);
  project.messages[0].excludeFromContext=true;
  await runStoryEdit(project,'Refresh.',async messages=>{
    assert.doesNotMatch(JSON.stringify(messages),/Original suggestion|Second discussion/);
    return reply('Fresh reply.');
  },'gpt-6-luna',3);
});

test('changing the order outside the neighboring excerpts invalidates cursor discussion',async()=>{
  const project={messages:Array.from({length:6},(_,index)=>scene(index+1,`Scene ${index+1}.`))};
  const call=(name,args)=>({tool_calls:[{id:name,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  const reply=message=>call('edit_story_state',{changes:[],message,historySafe:true});
  let round=0;
  await runStoryEdit(project,'Which scene comes first?',async messages=>{
    if (!round++) return call('inspect_manuscript',{});
    assert.equal(JSON.parse(messages.at(-1).content).scenes[0].turn,1);
    return reply('The opening is scene one.');
  },'gpt-6-luna',6);
  project.sceneBoard={chapters:[[2,1,3,4,5,6]]};
  round=0;
  await runStoryEdit(project,'Which scene comes first now?',async messages=>{
    assert.doesNotMatch(JSON.stringify(messages),/The opening is scene one/);
    if (!round++) return call('inspect_manuscript',{});
    assert.equal(JSON.parse(messages.at(-1).content).scenes[0].turn,2);
    return reply('Scene two is the opening.');
  },'gpt-6-luna',6);
});

test('normal graph saves date world, writing, and profile facts and reevaluate provenance after reordered scenes and changed takes',async()=>{
  const {applyStoryEdits}=await import('../story-edits.mjs');
  const {applyTurnGraphUpdates}=await import('../public/graph-history.js');
  const {narrativeCursorScope}=await import('../public/prompt.js');
  const p={messages:[scene(1,'Ada walked.')],cast:[{id:'ada',name:'Ada',description:'Undated.'}],notes:'From opening: Use present tense.'};
  applyTurnGraphUpdates(p,p.messages[0],[{kind:'world',note:'The town has bells.'},{kind:'profile',name:'Ada',note:'Ada hears bells.'},
    {kind:'writing',note:'Use Bell as a proper noun.'}],{allowAutomatic:true});
  p.messages.push(scene(2,'Ada walked again.'));
  applyStoryEdits(p,[{kind:'notes',action:'append',text:'Use the house idiom.'},
    {kind:'profile',name:'Ada',field:'description',action:'append',text:'Knows the oath.'}]);
  p.messages.push(scene(3,'Ada stopped.'));
  const view=number=>{const r=narrativeCursorScope(p,number).project;return JSON.stringify([r.lore,r.notes,r.cast]);};
  assert.match(view(2),/The town has bells/);
  assert.match(view(2),/Ada hears bells/);
  assert.match(view(2),/proper noun/);
  assert.doesNotMatch(view(2),/house idiom|Knows the oath/);
  assert.match(view(3),/house idiom/);
  assert.match(view(3),/Knows the oath/);
  p.sceneBoard={chapters:[[1,3,2]]};
  assert.doesNotMatch(view(3),/house idiom|Knows the oath/);
  p.messages[0].selectedAlternative=1;
  assert.doesNotMatch(view(3),/The town has bells|Ada hears bells|proper noun/);
  assert.match(view(3),/Use present tense/);
});

test('whole-book inspection and proposals honor withheld graph sources and preserve original event indices',async()=>{
  const p=story(), marker='WITHDRAWN-GRAPH-MARKER';
  p.plotEvents.unshift({turn:2,storyTime:'2000-01-02T00:00',note:marker});
  const call=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  let round=0;
  await runStoryEdit(p,'Read the visible plot.',async messages=>{
    assert.doesNotMatch(JSON.stringify(messages),/WITHDRAWN-GRAPH-MARKER/);
    switch (++round) {
      case 1:return {tool_calls:[call('inspect_continuity',{section:'plot'},'inspect')]};
      case 2:assert.equal(JSON.parse(messages.at(-1).content).events[0].eventIndex,1);
        return {tool_calls:[call('edit_story_state',{changes:[{kind:'remove_plot',eventIndex:0}],message:'Deleted.'},'attempt')]};
      default:assert.match(messages.at(-1).content,/withheld/);
        return {tool_calls:[call('edit_story_state',{changes:[],message:'Kept.'},'finish')]};
    }
  },'gpt-6-luna',3,'book');
  assert.equal(p.plotEvents[0].note,marker);
});

test('discussion pages recover older verbatim words only at the same cursor or whole-book revision',async()=>{
  const call=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const reply=message=>({tool_calls:[call('edit_story_state',{changes:[],message,historySafe:true},'reply')]});
  for (const cursor of [undefined,3]){
    const p=story();
    p.agentHistory=[{afterTurn:7,request:'legacy note',message:'LEGACY_PRIVATE',count:0}];
    for(const message of ['Second ending: light the orchard.','Option three.','Option four.','Option five.']){
      await runStoryEdit(p,'Brainstorm.',async()=>reply(message),'gpt-6-luna',cursor);
    }
    let step=0;
    await runStoryEdit(p,'What was my second ending?',async messages=>{
      assert.doesNotMatch(JSON.stringify(messages),/LEGACY_PRIVATE/);
      if (++step===1) return {tool_calls:[call('inspect_discussion',{query:'second ending'},'list')]};
      if(step===2){assert.equal(JSON.parse(messages.at(-1).content).exchanges[0].exchange,1);
        return {tool_calls:[call('inspect_discussion',{exchange:1},'read')]};}
      assert.match(messages.at(-1).content,/Agent: Second ending: light the orchard/);
      return reply('Light the orchard.');
    },'gpt-6-luna',cursor);
    p.messages[0].excludeFromContext=true;
    step=0;
    await runStoryEdit(p,'Check that exchange.',async messages=>{
      assert.doesNotMatch(JSON.stringify(messages),/light the orchard|LEGACY_PRIVATE/i);
      if(++step===1)return {tool_calls:[call('inspect_discussion',{exchange:1},'read')]};
      assert.match(messages.at(-1).content,/unavailable/);
      return reply('That exchange is unavailable.');
    },'gpt-6-luna',cursor);
  }
});

test('explicit discussion-only instructions block metadata and manuscript changes even if the model submits both',async()=>{
  const project=story(), before=structuredClone(project);
  let round=0;
  const brainstorming=[
    'Ada could take the long way home. That keeps her alone after the missed ferry and gives the reader time to wonder why she avoided the watch.',
    'Alternatively, let the watch offer a berth. A concrete favor forces Ada to choose whether the secret is worth protecting and gives the two characters a reason to speak again.',
    'The first choice keeps the scene quiet. The second turns the delay into a new obligation.'
  ].join('\n\n');
  const reply=args=>({tool_calls:[{id:'finish-'+round,type:'function',function:{name:'edit_story_state',arguments:JSON.stringify(args)}}]});
  const result=await runStoryEdit(project,'Discussion only. What if Ada missed the ferry?',async messages=>{
    if (!round++) return reply({changes:[{kind:'notes',action:'append',text:'The ferry has left.'}],
      manuscript:[{kind:'insert_scene',text:'Too late.'}],message:'Added.'});
    assert.match(messages.at(-1).content,/discussion only/i);
    return reply({changes:[],message:brainstorming,historySafe:true});
  },'gpt-6-luna');
  assert.equal(result.count,0);
  assert.equal(result.message,brainstorming);
  const {agentHistory,...after}=project;
  assert.deepEqual(after,before);
  assert.equal(agentHistory.length,1);
  assert.equal(agentHistory[0].message,brainstorming);
  assert.equal(agentHistory[0].proposal,undefined);
});

test('ordinary writing notes and cast setup saved before any prose survive at the opening cursor',async()=>{
  const {captureGraphVersion,normalizeGraphHistory}=await import('../public/graph-history.js');
  const {narrativeCursorScope}=await import('../public/prompt.js');
  const p={messages:[],notes:'Keep the sentences short.',lore:'The port is tidal.',cast:[{id:'ada',name:'Ada',nickname:'Ace',description:'Pilot.'}]};
  captureGraphVersion(p,0);
  p.graphHistory=normalizeGraphHistory(p.graphHistory);
  p.messages=[scene(1,'The tide turns.')];
  const opening=narrativeCursorScope(p,1).project;
  assert.equal(opening.notes,p.notes);
  assert.equal(opening.lore,p.lore);
  assert.equal(opening.cast[0].nickname,'Ace');
  assert.equal(opening.cast[0].description,'Pilot.');
  delete p.graphHistory[0].opening;
  assert.equal(narrativeCursorScope(p,1).project.notes,'');
});
