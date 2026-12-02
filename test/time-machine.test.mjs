import assert from 'node:assert/strict';
import test from 'node:test';
import { changedModeRecords, changedScenes } from '../public/time-machine.js';

test('version comparison distinguishes manuscript moves, prose revisions, additions, and removals',()=>{
  const prose = (turnNumber,content)=>({turnNumber,content,role:'assistant'});
  const before = {messages:[prose(1,'Opening scene.'),prose(2,'The earlier dialogue.'),prose(3,'Cut scene.')]};
  const after = {messages:[prose(1,'Opening scene.'),prose(2,'The new dialogue.'),prose(4,'New scene.')],
    sceneBoard:{chapters:[[2],[1,4]]}};
  assert.deepEqual(changedScenes(before,after).map(scene=>[scene.turn,scene.change]),
    [[2,'Edited and moved'],[1,'Moved'],[4,'Added'],[3,'Removed']]);
  assert.deepEqual(changedScenes(before,before),[]);
});

test('Academic history separates section revisions, added claims and claim order',()=>{
  const claim = (id,text)=>({id,text,kind:'Finding',purpose:'State a finding'});
  const before = {mode:'academic',schemaVersion:1,payload:{
    sections:[{id:'intro',title:'Introduction',text:'Early findings.'}],
    claims:[claim('a','First result'),claim('b','Second result'),claim('c','Third result')]}};
  const after = structuredClone(before);
  after.payload.sections[0].text = 'Findings from the paired trials.';
  const [a,b,c] = after.payload.claims;
  after.payload.claims = [claim('new','A new claim'),b,a,c];
  assert.deepEqual(changedModeRecords(before,after).map(({id,change,from,to})=>[id,change,from,to]),[
    ['sections:intro','Edited',undefined,undefined],['claims:new','Added',undefined,undefined],
    ['claims:b','Moved',2,1],['claims:a','Moved',1,2]
  ]);
});

test('Theatrical version comparison displays exact cues and keeps stable anchors after moving script elements',()=>{
  const before = {mode:'theatrical',schemaVersion:1,payload:{
    elements:[{id:'line',type:'dialogue',text:'Now.'},{id:'lamp',type:'direction',text:'Lamp comes on.'}],
    cues:[{id:'lx',department:'Lighting',number:'3',description:'Bring up the lamp.',
      go:{elementId:'line',text:'Now.'}}]}};
  const after = structuredClone(before);
  after.payload.elements.reverse();
  assert.deepEqual(changedModeRecords(before,after).map(item=>item.id),['elements:lamp','elements:line']);
  after.payload.cues[0].go = {elementId:'lamp',text:'Lamp comes on.'};
  assert.match(changedModeRecords(before,after).at(-1).second,/GO · Lamp comes on\./);
});

test('inline revisions preserve text and bound work across paragraphs',async()=>{
  const {changedWordRuns} = await import('../public/time-machine.js');
  const before = 'She kept  three maps, safely.', after = 'She kept  two maps, dry.';
  const [left,right] = changedWordRuns(before,after);
  assert.equal(left.map(part=>part.text).join(''),before);
  assert.equal(right.map(part=>part.text).join(''),after);
  assert.deepEqual(right.filter(part=>part.changed).map(part=>part.text),['two','dry']);
  assert.equal(changedWordRuns(before,after,{remaining:1}),undefined);
  assert.equal(changedWordRuns('x'.repeat(24001),after),undefined);
});
