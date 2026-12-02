import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validateAcademicPayload} from '../public/academic.js';
import {moveDocumentItem, moveScriptGroup, scriptOrganization} from '../public/mode-documents.js';
import {exportFountain, parseFountain, scriptScenes} from '../public/theatrical.js';

test('native Academic drafts are optional and reorder sections by stable ID',()=>{
  const sections=[
    {id:'results',title:'Results',text:'Exposure improved.\n\nThe baseline did not change.'},
    {id:'methods',title:'Methods',text:'Measure both samples.'}
  ];
  assert.equal(validateAcademicPayload({}),true);
  assert.equal(validateAcademicPayload({sections}),true);
  assert.equal(validateAcademicPayload({sections:[...sections,sections[0]]}),false);
  assert.equal(validateAcademicPayload({sections:[{...sections[0],title:' '}]}),false);
  assert.deepEqual(moveDocumentItem(sections,'methods',-1),[sections[1],sections[0]]);
  assert.equal(moveDocumentItem(sections,'results',-1),sections);
});

test('moving complete scenes preserves Fountain source, including a terminal line without newline',()=>{
  const source = 'Title: Night Shift\r\n\r\nINT. OFFICE - NIGHT\r\n\r\nAn empty desk.\r\n\r\nEXT. DOCK - NIGHT\r\n\r\nA light blinks.';
  const payload=parseFountain(source);
  const [first,last]=scriptScenes(payload);
  const elements=moveScriptGroup(payload.elements,'scene',last.id,-1);
  assert.deepEqual(scriptScenes({...payload,elements}).map(item=>item.id),[last.id,first.id]);
  assert.equal(elements.length,payload.elements.length);
  assert.equal(elements.every(item=>payload.elements.includes(item)),true);
  const output=exportFountain({...payload,elements});
  assert.ok(output.startsWith('Title: Night Shift\r\n\r\nEXT. DOCK'));
  assert.match(output,/A light blinks\.\r\nINT\. OFFICE/);
  assert.deepEqual(scriptScenes(parseFountain(output)).map(item=>item.title),[last.title,first.title]);
});

test('moving acts keeps ungrouped script and scene anchors and leaves other act boundaries intact',()=>{
  const elements=[
    {id:'intro',type:'direction',text:'Music before curtain.'},
    {id:'one',type:'act',text:'Act I'},
    {id:'window',type:'scene',text:'At the window'},
    {id:'key',type:'direction',text:'Keys fall.'},
    {id:'door',type:'scene',text:'At the door'},
    {id:'two',type:'act',text:'Act II'},
    {id:'yard',type:'scene',text:'The yard'}
  ];
  const moved = moveScriptGroup(elements,'act','two',-1);
  assert.deepEqual(moved.map(item=>item.id),['intro','two','yard','one','window','key','door']);
  assert.deepEqual(scriptOrganization(moved).map(group=>group.entries.map(entry=>entry.id)),[[],['yard'],['window','door']]);
  const sceneMoved=moveScriptGroup(moved,'scene','door',-1);
  assert.deepEqual(sceneMoved.map(item=>item.id),['intro','two','yard','one','door','window','key']);
  assert.equal(sceneMoved.find(item=>item.id==='key'),elements[3]);
  assert.equal(moveScriptGroup(moved,'scene','yard',1),moved);
});
