import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareNarrativeReview, runNarrativeReview } from '../narrative-review.mjs';

const scene = (turnNumber,content)=>({role:'assistant',standalone:true,contentSensitivity:'safe',turnNumber,content});
const project = {
  id:'closed-case',title:'Closed case',lore:'A quay',notes:'',
  messages:[scene(1,'The manifest was still sealed.'),scene(2,'The clerk remembered the courier’s name.'),
    scene(3,'The manifest named the barge Suncrest.')],
  plotEvents:[
    {turn:1,storyTime:'2026-05-01T06:00',note:'The manifest stays sealed.'},
    {turn:3,storyTime:'2026-05-01T10:00',note:'Suncrest was written in the manifest.'}
  ]
};

test('viewpoint review sends only bounded earlier facts and rejects invented evidence before retrying',async()=>{
  const prepared=prepareNarrativeReview(project,{turn:2,viewpoint:'The clerk'});
  assert.doesNotMatch(JSON.stringify(prepared),/Suncrest/);
  let round=0;
  const finding={kind:'uncertain',detail:'The source for this knowledge is unclear.',sceneQuote:'remembered the courier’s name'};
  const result=await runNarrativeReview(prepared,(messages,tools)=>{
    const id='fixture-'+(++round);
    if (round === 2) assert.match(messages.at(-1).content,/exact quotes/);
    return {tool_calls:[{type:'function',id,function:{name:tools[0].function.name,
      arguments:JSON.stringify({findings:[round === 1 ? {...finding,sceneQuote:'Made-up quote'} : finding]})}}]};
  });
  assert.deepEqual(result,{task:'narrative-viewpoint',findings:[finding]});
});
