import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { agentTool, runAgentTask } from '../agent-tools.mjs';

const call = (id,name,args = {})=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});

test('awaits asynchronous tool results and final actions in call order',async ()=>{
  const reads = ['first','second'].map(name=>agentTool(name,name,z.strictObject({}),async ()=>{
    await Promise.resolve();
    return {name};
  }));
  const action = agentTool('finish','finish',z.strictObject({}),async ()=>({value:'done'}));
  let rounds = 0;
  const completions = async messages=>{
    if (++rounds === 1) return {tool_calls:[call('a','first'),call('b','second')]};
    assert.deepEqual(messages.slice(-2).map(message=>[message.tool_call_id,JSON.parse(message.content)]),[
      ['a',{name:'first'}],['b',{name:'second'}]
    ]);
    return {tool_calls:[call('c','finish')]};
  };
  assert.equal(await runAgentTask({messages:[],reads,action,completions}),'done');
});

test('aborts an asynchronous tool and does not request another model turn',async ()=>{
  const controller = new AbortController();
  const action = agentTool('finish','finish',z.strictObject({}),async (_, {signal})=>{
    assert.equal(signal,controller.signal);
    queueMicrotask(()=>controller.abort());
    return new Promise(()=>{});
  });
  await assert.rejects(runAgentTask({messages:[],action,signal:controller.signal,
    completions:async ()=>({tool_calls:[call('a','finish')]})}),{name:'AbortError'});
});
