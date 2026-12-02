import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRestylerHandler, correctRestylerSentence, restylerInvariantIssues, restylerSentences, restylerTarget } from '../restyler.mjs';
import { reference, sceneIndex } from '../public/revision.js';
import { isNarrativeProject } from '../public/project-mode.js';

const selected = 'The fog breathed. Mina saw 2 lamps.';
const revised = 'Fog moved in slow pulses. Mina saw 3 lamps.';
const corrected = 'Fog moved in slow pulses. Mina saw 2 lamps.';
const book = () => ({
  id:'book',title:'Night Shift',lore:'The harbor goes quiet at dusk.',notes:'',
  cast:[{id:'mina',name:'Mina',nickname:''}],
  messages:[
    {role:'assistant',turnNumber:1,standalone:true,content:'Prologue 🕯️. ' + selected + ' ' + selected + ' Epilogue.'},
    {role:'assistant',turnNumber:2,standalone:true,content:'This other scene is private.',excludeFromContext:true}
  ]
});

function fixture() {
  let rev = 1, live = {projects:[book(),{id:'paper',mode:'academic',schemaVersion:1,payload:{}}],activeId:'book'};
  const calls = [];
  const handler = createRestylerHandler({
    load:async()=>live,getRevision:()=>String(rev),isNarrative:isNarrativeProject,
    commit:async(next,expected)=>{
      if (String(rev) !== expected) return false;
      live = next;
      rev++;
      return String(rev);
    },
    completeFor:async()=>async ({stage,messages,tools,prefixLength})=>{
      assert.equal(prefixLength,1);
      const name = tools[0].function.name;
      calls.push({stage,name,input:JSON.parse(messages[1].content)});
      const args = ({
        restyle_selection:{text:revised,purpose:{intent:'Make visibility uncertain',moves:['Establish fog','Name how many lamps Mina sees']}},
        check_restyle:{concerns:[]},
        correct_sentence:{replacement:'Mina saw 2 lamps.'},
        propose_voice_profile:{traits:'Begin with short declarative lines.',purposes:[{number:1,purpose:'Build tension'}]}
      })[name];
      assert.ok(args,stage);
      return {role:'assistant',tool_calls:[{id:'mock-'+calls.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]};
    }
  });
  return {handler,live:()=>live,calls,request:(action,fields = {})=>handler({action,storyId:'book',revision:String(rev),...fields})};
}

const sample = (text,allowModel) => ({text,prompt:'',purpose:'Fog atmosphere',register:'Close third',allowModel});
const candidateRef = candidate => ({id:candidate.id,candidateRevision:candidate.revision});
function secondOccurrence(project) {
  const scene = sceneIndex(project)[0];
  const start = scene.text.lastIndexOf(selected);
  return reference(scene,start,start+selected.length);
}

test('Restyler sends only approved samples, checks a candidate, and applies one scoped take after a sentence correction',async()=>{
  const app = fixture();
  const publicSample = sample('The moon stood low over a silver basin.',true);
  const privateSample = sample('This author sample must remain local only.',false);
  const profile = {traits:'Short openings',approved:true,samples:[publicSample,privateSample]};
  await app.request('profile',{profile});
  const story = app.live().projects[0];
  const ref = secondOccurrence(story);
  const before = story.messages[0].content;
  const candidate = await app.request('preview',{model:'mock',selection:ref,direction:'Fog atmosphere',useLibrary:true});
  assert.equal(app.live().projects[0].messages[0].content,before);
  assert.equal(candidate.before,selected);
  assert.equal(candidate.after,revised);
  assert.deepEqual(candidate.issues.map(issue=>issue.severity),['blocking']);
  assert.equal(app.calls[0].input.samples.length,1);
  assert.equal(app.calls[0].input.samples[0].text,publicSample.text);
  assert.ok(app.calls[0].input.references.every(card=>!('excerpt' in card)));
  assert.doesNotMatch(JSON.stringify(app.calls),/private|local only/);
  await assert.rejects(app.request('apply',candidateRef(candidate)),/Correct the blocking changes/);
  const {start,end} = candidate.sentences[1];
  const next = await app.request('correct',{...candidateRef(candidate),start,end,direction:'Keep the correct lamp count.'});
  assert.equal(next.id,candidate.id);
  assert.notEqual(next.revision,candidate.revision);
  assert.equal(next.after,corrected);
  assert.equal(next.after.slice(0,start),candidate.after.slice(0,start));
  assert.equal(app.live().projects[0].messages[0].content,before);
  await assert.rejects(app.request('apply',candidateRef(candidate)),/expired or changed/);
  await app.request('apply',candidateRef(next));
  await app.request('apply',candidateRef(next));
  const scene = app.live().projects[0].messages[0];
  assert.deepEqual(scene.alternatives,[before,before.slice(0,ref.start)+corrected+before.slice(ref.end)]);
  assert.equal(scene.content,scene.alternatives[1]);
  assert.equal(scene.continuityNeedsReview,true);
  assert.equal(scene.contentSensitivity,'unclassified');
});

test('profile suggestion keeps the original exercise prompt and sends only opted-in samples',async()=>{
  const app = fixture();
  const profile = {traits:'',approved:false,samples:[
    {...sample('The moon stood low over a silver basin.',true),prompt:'Write a quiet harbor description.'},
    sample('This author sample must remain local only.',false)
  ]};
  const suggestions = await app.request('analyze',{model:'mock',profile});
  assert.equal(suggestions.traits,'Begin with short declarative lines.');
  assert.deepEqual(suggestions.purposes,[{number:1,purpose:'Build tension'}]);
  assert.equal(app.calls[0].input.samples[0].prompt,profile.samples[0].prompt);
  assert.equal(app.calls[0].input.samples.length,1);
  assert.equal(app.live().projects[0].restylerProfile,undefined);
});

test('disallows withheld prose, foreign projects, split Unicode and changed source revisions before editing',async()=>{
  const app = fixture();
  const story = app.live().projects[0];
  const [normal,withheld] = sceneIndex(story);
  assert.throws(()=>restylerTarget(story,reference(withheld)),/unavailable to AI/);
  assert.throws(()=>restylerTarget(story,reference(normal,10,11)),/selection/);
  await assert.rejects(app.request('profile',{storyId:'paper',profile:{traits:'',approved:false,samples:[]}}),/Narrative project/);
  const candidate = await app.request('preview',{model:'mock',selection:secondOccurrence(story),direction:''});
  story.messages[0].content += ' The tide came in.';
  await assert.rejects(app.request('apply',candidateRef(candidate)),/Start a fresh preview/);
});

test('corrections preserve exact adjacent text and cannot replace two sentences',()=>{
  const source = 'She waited.   She waited. The line held.';
  const [first,second] = restylerSentences(source);
  assert.equal(correctRestylerSentence(source,{...second,replacement:'She stayed still.'}),'She waited.   She stayed still. The line held.');
  assert.throws(()=>correctRestylerSentence(source,{start:first.start,end:second.end,replacement:'She waited.'}),/exactly one/);
  assert.throws(()=>correctRestylerSentence(source,{...first,replacement:'She waited. Then she left.'}),/exactly one/);
  assert.equal(restylerInvariantIssues('Mina saw the 2 lamps [@ferry].','Lina saw no lamps.',['Mina','Lina']).length,4);
});
