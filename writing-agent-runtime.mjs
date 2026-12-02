// One ephemeral Pi loop per author request. Studio's transport preserves routing,
// native reasoning blocks, usage accounting and the project's credential boundary.
import { isDeepStrictEqual } from 'node:util';
import { runAgentLoop } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { agentBudget } from './public/agent-context.js';
import { estimateContextTokens } from './public/prompt.js';
import { diagnosticError } from './diagnostics.mjs';
import { rememberProviderOutput } from './provider-api.mjs';

function fitTranscript(pins, rounds, tools, limit) {
  const cost = message => estimateContextTokens(JSON.stringify(message,
    (key,value)=>value && typeof value==='object' && Object.getOwnPropertySymbols(value).length
      ? {...value,_native:Object.getOwnPropertySymbols(value).map(symbol=>value[symbol])} : value));
  const fixed=cost({messages:pins,tools});
  // Limit disposable history even on million-token models. A large latest
  // source may use the full model allowance if it is essential on this call.
  const latest=rounds.length ? cost(rounds.at(-1)) : 0;
  limit=Math.min(limit,fixed+Math.max(12000,latest+1400));
  let total = fixed + rounds.reduce((sum,group)=>sum+cost(group),0);
  if (total <= limit) return [...pins,...rounds.flat()];
  const receipts = [];
  for (let i=0;i<rounds.length-1;i++) {
    const group = rounds[i];
    for (const call of group[0]?.tool_calls || []) {
      // Large rejected edit arguments need not be repeated to reconstruct a read.
      if (call.function.arguments.length<=640)
        receipts.push({tool:call.function.name,arguments:call.function.arguments});
    }
    total -= cost(group);
    const note={role:'user',content:JSON.stringify({compacted:true,
      earlierCalls:receipts.slice(-12),instruction:'Reopen any original source you need to quote, compare or edit.'})};
    if (total+cost(note)<=limit) return [...pins,note,...rounds.slice(i+1).flat()];
  }
  if (total <= limit) {
    const note={role:'user',content:'Earlier tool rounds were compacted. Reopen original sources as needed.'};
    return [...pins,...(total+cost(note)<=limit ? [note] : []),...rounds.at(-1)];
  }
  throw Object.assign(diagnosticError('AGENT_CONTEXT_FULL',
    'The selected material exceeds this model’s budget. Select a smaller passage or read a smaller page.'),{status:400});
}

export async function runWritingAgent({messages,completions,action,reads=[],text,model,signal,
  roundLimit=()=>8,prefixLength=1,onActionFeedback,retryMissingAction=false,repairInstruction,
  code='WRITING_AGENT_FAILED',failure='The Agent did not finish its reply.',inputLimit=agentBudget(model).inputLimit}) {
  const allTools=[...reads,action];
  const definitions=allTools.map(tool=>tool.definition);
  const originals=new WeakMap();
  let round=0, finished=false, value, fatalError, needsRepair=false;
  const executable=allTools.map(tool=>({
    ...tool.definition.function,label:tool.definition.function.name,executionMode:'sequential',
    execute:async (_id,args,callSignal)=>{
      signal?.throwIfAborted();
      const checked=tool.schema.safeParse(args);
      let feedback=checked.success ? {} : {error:'Correct the supplied tool arguments.',fields:checked.error.issues.map(issue=>issue.path.join('.') || 'arguments')};
      if (checked.success) {
        try {
          const outcome=await tool.handle(checked.data,{signal:callSignal});
          if (tool===action && Object.hasOwn(outcome,'value')) {
            value=outcome.value; finished=true;
            feedback={completed:true};
          } else {
            feedback=tool===action ? outcome.feedback : outcome;
          }
        } catch (error) {
          fatalError=error;
          throw error;
        }
      }
      if (tool===action && !finished) onActionFeedback?.(feedback,args);
      return {content:[{type:'text',text:JSON.stringify(feedback)}],details:{}};
    }
  }));
  const config={
    model:{id:model || 'studio',provider:'studio',api:'studio'},convertToLlm:items=>items,
    toolExecution:'sequential',
    beforeToolCall:({assistantMessage,toolCall,args})=>{
      if (fatalError) return {block:true,reason:'Request already failed.'};
      // Pi may coerce a string to a number or remove undeclared fields.
      // Keep Studio's original input contract for both reads and proposals.
      if (!isDeepStrictEqual(args,toolCall.arguments)) {
        const tool=allTools.find(entry=>entry.definition.function.name===toolCall.name);
        if (!tool.schema.safeParse(toolCall.arguments).success)
          return {block:true,reason:'Correct the argument types and use only declared fields.'};
      }
      if (toolCall.name===action.definition.function.name && assistantMessage.content.filter(x=>x.type==='toolCall').length!==1)
        return {block:true,reason:'Review the read results, then send one final tool call on its own.'};
    },
    finishTurn:()=>{
      signal?.throwIfAborted();
      if (fatalError) throw fatalError;
      if (finished || round>=roundLimit()) return {action:'end'};
      return {action:'continue'};
    }
  };
  const stream=async (_model,context)=>{
    signal?.throwIfAborted();
    round++;
    const groups=[];
    for (const item of context.messages) {
      if (item.role==='assistant') {
        const original=originals.get(item);
        const group=[original];
        if (!original.tool_calls) group.push({role:'user',content:repairInstruction || 'Finish with the specified response tool.'});
        groups.push(group);
      }
      if (item.role==='toolResult') {
        const raw=item.content.map(block=>block.text).join('\n');
        const content=item.isError ? JSON.stringify({error:raw.split('Received arguments:')[0].slice(0,600)}) : raw;
        groups.at(-1).push({role:'tool',tool_call_id:item.toolCallId,content});
      }
    }
    const outbound=fitTranscript(messages,groups,definitions,inputLimit);
    const response=await completions(outbound,definitions,prefixLength);
    signal?.throwIfAborted();
    const content=[];
    const calls=response?.tool_calls;
    if (calls!=null && !Array.isArray(calls)) throw diagnosticError(code,failure);
    if (calls?.length) {
      if (calls.length>4 || calls.some(c=>c?.type!=='function' || typeof c.id!=='string' || !c.id || typeof c.function?.name!=='string' || !c.function.name ||
          typeof c.function.arguments!=='string') || new Set(calls.map(c=>c.id)).size!==calls.length) throw diagnosticError(code,failure);
      for (const call of calls) {
        let args,argumentsError;
        try { args=JSON.parse(call.function.arguments); } catch { args={}; argumentsError='Invalid JSON'; }
        content.push({type:'toolCall',name:call.function.name,id:call.id,arguments:args,...(argumentsError && {argumentsError})});
      }
    } else if (text && typeof response?.text==='string') {
      value=text(response); finished=true;
    } else if (!retryMissingAction || needsRepair) throw diagnosticError(code,failure);
    else needsRepair=true;
    if (!content.length) content.push({type:'text',text:response?.text || response?.content || ''});
    const final={role:'assistant',api:'studio',provider:'studio',model:config.model.id,
      content,stopReason:calls?.length?'toolUse':'stop',timestamp:Date.now()};
    originals.set(final,calls?.length ? response : rememberProviderOutput({role:'assistant',content:content[0].text,
      ...(response?.reasoning_details ? {reasoning_details:response.reasoning_details} : {})},response || {}));
    const events=createAssistantMessageEventStream();
    events.push({type:'done',reason:final.stopReason,message:final});
    return events;
  };
  await runAgentLoop([{role:'user',content:'',timestamp:Date.now()}],{messages:[],tools:executable},config,()=>{},signal,stream);
  if (!finished) throw diagnosticError(code,failure);
  return value;
}
