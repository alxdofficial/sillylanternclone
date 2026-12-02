import assert from 'node:assert/strict';
import test from 'node:test';
import {continuityFindings,createTheatricalPayload,evidenceState,exportBreakdown,exportFountain,
  parseFountain,scriptScenes,scriptSignature,validateTheatricalPayload} from '../public/theatrical.js';

test('Fountain round-trips title, BOM, mixed line endings, forced headings, notes and dual speech',()=>{
  const original = '\uFEFFTitle: Salt key\r\nAuthor: Ren\r\n\r\n.QUAY - NIGHT #2#\n\n[[A read-through note]]\r\n' +
    '/* Omitted words\r\nKEEP HIDDEN */\r\n\r\n@AVA\r\n(quiet)\r\nNow.\r\n\r\n@REN ^\r\nNow.\r\n\r\n>END';
  const payload = parseFountain(original);
  assert.equal(exportFountain(payload),original);
  assert.deepEqual(payload.elements.filter(item=>item.type !== 'raw').map(item=>item.type),
    ['scene','speaker','parenthetical','dialogue','speaker','dialogue','transition']);
  assert.equal(scriptScenes(payload)[0].title,'QUAY - NIGHT #2#');
  const voices = payload.elements.filter(item=>item.type === 'dialogue');
  assert.notEqual(voices[0].id,voices[1].id);
  const [first] = voices;
  payload.elements = payload.elements.map(item=>item.id === first.id
    ? {id:first.id,type:'dialogue',text:'Later.'} : item);
  const exported = exportFountain(payload);
  assert.match(exported,/\(quiet\)\r\nLater\./);
  assert.match(exported,/@REN \^\r\nNow\./);
  assert.match(exported,/KEEP HIDDEN/);
});

test('continuity uses explicit story order and ignores evidence edited or deleted after confirmation',()=>{
  const payload = parseFountain('EXT. QUAY - NIGHT\n\nShe breaks the salt key.\n\nINT. CAFE - DAY\n\nThe intact key falls.\n\nEXT. ROAD - MORNING\n\nThey find a whole key.');
  const [quay,cafe,road] = scriptScenes(payload);
  const anchor = scene=>({elementId:scene.elements.find(item=>item.type === 'action').id,text:scene.elements.find(item=>item.type === 'action').text});
  const requirement = (scene,expected,result) => ({
    id:scene.id,category:'Prop',name:'Salt key',evidence:anchor(scene),expected,result,notes:''
  });
  payload.requirements = [requirement(quay,'Intact','Broken'),requirement(cafe,'Intact',''),requirement(road,'','Intact')];
  assert.equal(continuityFindings(payload).length,0);
  payload.sceneDetails = [quay,cafe,road].map((scene,index)=>({
    id:scene.id,storyOrder:[2,3,1][index],shoot:['Day 1','Day 3','Day 1 & pickup'][index],rough:null,measured:null
  }));
  assert.equal(validateTheatricalPayload(payload),true);
  assert.deepEqual(continuityFindings(payload).map(({item,previous})=>[item.id,previous.id]),[[cafe.id,quay.id]]);
  const target = payload.elements.find(item=>item.id === anchor(quay).elementId);
  target.text = 'She gives away the key.';
  assert.equal(continuityFindings(payload).length,0);
  assert.equal(evidenceState(payload.requirements[0].evidence,new Map([[target.id,target]])),'Passage changed');
  assert.equal(evidenceState(payload.requirements[0].evidence,new Map()),'Missing passage');
  assert.match(exportBreakdown(payload),/Passage changed/);
});

test('stage cue anchors distinguish repeated lines through reorder and mark stale anchors',()=>{
  const payload = createTheatricalPayload('stage');
  payload.elements = [
    {id:'act1',type:'act',text:'Act one'},
    {id:'scene1',type:'scene',text:'The door'},
    {id:'line1',type:'dialogue',text:'Now.'},
    {id:'line2',type:'dialogue',text:'Now.'}
  ];
  const watch = {id:'lx3',department:'Lighting',number:'3',description:'Bring up the hall light',
    standby:{elementId:'line1',text:'Now.'},go:{elementId:'line2',text:'Now.'}};
  payload.cues = [watch];
  const original = scriptSignature(scriptScenes(payload)[0]);
  assert.equal(validateTheatricalPayload(payload),true);
  payload.elements.splice(2,0,{id:'line3',type:'direction',text:'Pause.'});
  assert.notEqual(scriptSignature(scriptScenes(payload)[0]),original);
  let map = new Map(payload.elements.map(item=>[item.id,item]));
  assert.equal(evidenceState(watch.go,map),'Current');
  assert.equal(evidenceState(watch.standby,map),'Current');
  map.delete('line2');
  assert.equal(evidenceState(watch.go,map),'Missing passage');
  assert.equal(evidenceState(watch.standby,map),'Current');
  payload.elements.push({id:'line3',type:'dialogue',text:'Already exists.'});
  assert.equal(validateTheatricalPayload(payload),false);
});

test('breakdown export quotes notes and escapes formula-like text',()=>{
  const payload = createTheatricalPayload();
  payload.elements.push({id:'scene1',type:'scene',text:'EXT. STUDIO'});
  payload.requirements.push({id:'prop1',category:'Prop',name:'=SUM(A1:A2)',notes:'A "believable", old key',
    expected:'',result:'',evidence:{elementId:'scene1',text:'EXT. STUDIO',quote:'STUDIO',start:5,end:11}});
  const csv = exportBreakdown(payload);
  assert.ok(csv.includes('"\'=SUM(A1:A2)"'));
  assert.ok(csv.includes('"A ""believable"", old key"'));
  assert.ok(csv.includes('"Current","STUDIO"'));
  assert.ok(!csv.includes('Prop label'));
  assert.throws(()=>parseFountain('x'.repeat(500_001)),/limited/);
});

test('prop labels validate and export with the breakdown evidence',()=>{
  const payload=createTheatricalPayload('stage');
  payload.elements.push({id:'scene',type:'scene',text:'The station'});
  const item={id:'key',category:'Prop',name:'Key',notes:'',expected:'',result:'',
    evidence:{elementId:'scene',text:'The station'},propLabel:'=Brass'};
  payload.requirements.push(item);
  assert.equal(validateTheatricalPayload(payload),true);
  const csv=exportBreakdown(payload);
  assert.match(csv,/"Passage","Prop label"\r\n/);
  assert.match(csv,/"Current","The station","'=Brass"\r\n/);
  item.category='Sound';
  assert.equal(validateTheatricalPayload(payload),false);
  item.category='Prop';
  for (const invalid of ['  ','x'.repeat(81),false,null]) {
    item.propLabel=invalid;
    assert.equal(validateTheatricalPayload(payload),false);
  }
});
