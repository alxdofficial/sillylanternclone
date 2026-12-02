import test from 'node:test';
import assert from 'node:assert/strict';
import {inlineDrafts} from '../public/inline-drafts.js';

function field(value) {
  const input=Object.assign(new EventTarget(),{value,isConnected:true,selectionStart:0,selectionEnd:0});
  input.setSelectionRange=(start,end,direction)=>Object.assign(input,{
    selectionStart:start,selectionEnd:end,selectionDirection:direction
  });
  return input;
}

test('inline drafts restore text and selection only for their own mode, project and record',()=>{
  const drafts=inlineDrafts('academic','one');
  const input=field('Saved');
  const indicator={};
  drafts.bind('first',{text:input},indicator);
  assert.equal(indicator.hidden,true);
  input.value='New draft';
  input.setSelectionRange(2,7,'backward');
  input.dispatchEvent(new Event('input'));
  assert.equal(indicator.hidden,false);
  const restored=field('Saved');
  inlineDrafts('academic','one').bind('first',{text:restored},{});
  assert.deepEqual([restored.value,restored.selectionStart,restored.selectionEnd,restored.selectionDirection],
    ['New draft',2,7,'backward']);
  assert.equal(drafts.has('second'),false);
  assert.equal(inlineDrafts('theatrical','one').has('first'),false);
  assert.equal(inlineDrafts('academic','two').has('first'),false);
  assert.equal(drafts.confirmSave('first',{text:'Saved'}),true);
  drafts.clear('first');
  assert.equal(drafts.latest(),undefined);
});
