import { createHash } from 'node:crypto';
import { z } from 'zod';
import { checkMapUpdates, sceneTimeSchema, updateSchema } from './map-updates.mjs';
import { clipEnds, contextTurns, estimateContextTokens, getCast, narrativeBookState, narrativeCursorScope, plotEventContext, resolveCastName } from './public/prompt.js';
import { continuityContext, editorContext, normalizeAgentHistory } from './public/agent-context.js';
import { sceneIndex } from './public/revision.js';
import { diagnosticError } from './diagnostics.mjs';
import { agentTool, isDiscussionOnly, runAgentTask } from './agent-tools.mjs';
import { runWritingAgent } from './writing-agent-runtime.mjs';
import { applyStoryEdits, storyEditChangesSchema } from './story-edits.mjs';
import { manuscriptChangesSchema, manuscriptReader, proposeManuscriptEdit, requireManuscriptReads } from './manuscript-edits.mjs';

const classification = z.enum(['safe','explicit','unclassified']);
export { sceneTimeSchema };
export const sceneUpdatesSchema = z.array(updateSchema).max(5);
export const inspectShape = {
  section:z.enum(['cast','world','notes','plot','premise','relationships']).describe('Which part of the story to inspect.'),
  character:z.string().trim().min(1).optional().describe('Exact cast name to narrow cast profiles or relationship events.'),
  field:z.enum(['description','nickname']).optional().describe('Read one full profile field in pages. Requires cast and an exact character name.'),
  offset:z.number().int().min(0).optional().describe('Use nextOffset from the previous result to read the next page.')
};
const extraNativeSections = ['loreRules'];
export const nativeInspectShape = {...inspectShape,
  section:z.enum([...inspectShape.section.options,...extraNativeSections]).describe('Which part of the story to inspect.')
};
const inspectSchema = z.strictObject(nativeInspectShape);
const recordSchema = z.strictObject({
  input:classification.describe('Label the latest author direction. Use unclassified when unsure.'),
  reply:classification.describe('Label the new prose. Use unclassified when unsure.'),
  storyTime:sceneTimeSchema.optional().describe('In-story time, if inferable.'),
  updates:sceneUpdatesSchema.describe('New safe-for-work facts to save with the scene. Use an empty array when none qualify.')
});
export const inspectDescription = 'Inspect the cast, world, opening premise, writing notes, dated plot events, or dated relationship events. Select a character and field to page through long profile text.';
export const recordDescription = 'Finish the continuity pass by recording the scene time and any new safe-for-work facts. Leave out speculative, graphic, or already recorded information.';
const editSchema = z.strictObject({changes:storyEditChangesSchema,
  manuscript:manuscriptChangesSchema.optional().describe('Requested manuscript operations to preview for the author.'),
  message:z.string().trim().min(1).max(4800).describe('A non-explicit reply for the writer. Use enough detail for the question and keep edit receipts brief. Use no changes if clarification is needed.'),
  historySafe:z.boolean().optional().describe('True only when both the current request and your reply are non-explicit and can be reused in later AI context.')});

const head = (text, limit) => (text || '').length > limit ? text.slice(0,limit) + '…' : text || '';

function readText(field, value = '', offset = 0) {
  let end = Math.min(value.length,offset + 12000);
  if (end < value.length && /[\ud800-\udbff]/u.test(value[end - 1])) end--;
  const page = value.slice(offset,end);
  const nextOffset = offset + page.length;
  return {[field]:page,...(nextOffset < value.length ? {shortened:true,nextOffset} : {})};
}

export function inspectContinuity(project,{section,character,field,offset = 0, includeEventIndex = false,castPageSize}) {
  const cast = getCast(project);
  const characterId = character && resolveCastName(cast,character);
  if (character && !characterId && ['cast','relationships'].includes(section)) return {error:'Use an exact cast name.'};
  if (field) {
    if (section !== 'cast' || !characterId) return {error:'Choose a character to read a profile field.'};
    const member = cast.find(candidate=>candidate.id === characterId);
    return {name:member.name,...readText(field,member[field],offset)};
  }
  if (section === 'cast') {
    const matches = characterId ? cast.filter(member=>member.id === characterId) : cast;
    const page = castPageSize && !characterId ? matches.slice(offset,offset + castPageSize) : matches;
    const profiles = page.map(member=>{
      const profile = {
        name:member.name,nickname:head(member.nickname,300),
        description:clipEnds(member.description,characterId ? 12000 : 500)
      };
      const shortenedFields = Object.keys(profile).filter(field=>profile[field].length < (member[field]?.trim().length || 0));
      return shortenedFields.length ? {...profile,shortenedFields} : profile;
    });
    const nextOffset = offset + profiles.length;
    return {cast:profiles,...(castPageSize && !characterId && nextOffset < matches.length ? {nextOffset} : {})};
  }
  if (section === 'world') return readText('world',project.lore,offset);
  if (section === 'notes') return readText('notes',project.notes,offset);
  if (section === 'premise') return readText('premise',project.premise ?? project.scenario,offset);
  if (section === 'plot') {
    const events = project.plotEvents || [];
    const page = events.slice(offset,offset+24);
    return {events:page.map((event,index)=>({...plotEventContext(event),eventIndex:offset+index})),
      ...(offset + page.length < events.length ? {nextOffset:offset+page.length} : {})};
  }
  if (extraNativeSections.includes(section)) return readText(section,project[section],offset);
  const names = new Map(cast.map(({id,name})=>[id,name]));
  const events = (project.relationships || []).map((edge,eventIndex)=>({...edge,eventIndex})).filter(edge =>
    names.has(edge.from) && names.has(edge.to) && (!characterId || [edge.from,edge.to].includes(characterId)));
  const page = events.toSorted((a,b)=>(b.turn || 0)-(a.turn || 0)).slice(offset,offset + 24);
  return {events:page.map(({from,to,label,storyTime,turn,eventIndex})=>({
    from:names.get(from),to:names.get(to),label,storyTime,turn,...(includeEventIndex ? {eventIndex} : {})
  })),
    ...(offset + page.length < events.length ? {nextOffset:offset + page.length} : {})};
}

export function continuityMessages(...args) {
  return continuityContext(...args).messages;
}

export function continuityReader(project,original = project) {
  return agentTool('inspect_continuity',inspectDescription + ' Page through the cast and relationships. Use eventIndex when editing an existing relationship.',
    inspectSchema,args=>{
      const page = inspectContinuity(project,{...args,includeEventIndex:true,castPageSize:24});
      if (original !== project && ['plot','relationships'].includes(args.section) && page.events) {
        const field = args.section === 'plot' ? 'plotEvents' : 'relationships';
        for (const event of page.events) event.eventIndex = original[field].indexOf(project[field][event.eventIndex]);
      }
      return page;
    });
}

export async function runContinuity(project,instruction,prose,options,complete,audit) {
  const action = agentTool('record_scene',recordDescription,recordSchema,({input,reply,storyTime,updates}) => {
    const checked = checkMapUpdates(project,options.suggest ? updates : []);
    if (checked.rejections.length) {
      audit(checked.rejections);
      return {feedback:{error:'Fix the rejected entries or omit them. Inspect the cast if needed.',rejections:checked.rejections}};
    }
    return {value:{input:options.sensitive ? 'explicit' : input,reply,
      storyTime:project.replyTime || storyTime || '',suggestions:checked.updates}};
  });
  const {messages,prefixLength,problem} = continuityContext(project,instruction,prose,options);
  if (problem) throw diagnosticError('AGENT_CONTEXT_FULL',problem);
  return await runAgentTask({messages,prefixLength,
    completions:complete,reads:[continuityReader(options.beforeTurn === undefined ? narrativeBookState(project) : narrativeCursorScope(project,options.beforeTurn).project)],action,
    code:'CONTINUITY_NOT_RECORDED',failure:'The continuity editor did not record a valid scene.'});
}

function discussionReader(history,beforeTurn,scopeRevision) {
  const eligible = normalizeAgentHistory(history).filter(entry=>entry.scopeRevision === scopeRevision &&
    entry.beforeTurn === beforeTurn && entry.historySafe !== false);
  const schema = z.strictObject({query:z.string().trim().max(300).optional(),exchange:z.int().positive().optional(),
    offset:z.int().nonnegative().optional()});
  return agentTool('inspect_discussion','Find prior writer/Agent exchanges in this exact scope. List recent matches by optional keyword, then use exchange and optional character offset to recover exact wording.',
    schema,({query = '',exchange,offset = 0})=>{
      if (exchange) {
        const item = eligible[exchange-1];
        if (!item) return {error:'This exchange is unavailable in the current scope.'};
        return {exchange,...readText('text','Writer: ' + item.request + '\nAgent: ' + item.message,offset)};
      }
      const term = query.toLocaleLowerCase();
      const hits = [];
      for (let i=eligible.length-1;i>=0;i--) {
        const {request,message} = eligible[i];
        if (!term || (request + '\n' + message).toLocaleLowerCase().includes(term)) hits.push({exchange:i+1,request:head(request,180),reply:head(message,100)});
      }
      return {exchanges:hits.slice(offset,offset+8),...(offset+8 < hits.length ? {nextOffset:offset+8} : {})};
    });
}

function checkVisibleChanges(project,source,changes) {
  if (source === project) return;
  function hidden() { throw diagnosticError('STORY_EDIT_WITHHELD','This change would modify withheld story state. Narrow the edit to an available record.'); }
  for (const change of changes) {
    if (change.eventIndex !== undefined) {
      const key = change.kind.endsWith('plot') ? 'plotEvents' : 'relationships';
      const original = project[key]?.[change.eventIndex];
      if (original && !(source[key] || []).includes(original)) hidden();
    }
    const property = {world:'lore',notes:'notes',premise:'premise'}[change.kind] || (change.kind === 'field' && change.field);
    if (property && (change.kind === 'field' || change.action === 'replace') && source[property] !== project[property]) hidden();
    if (['profile','rename_character','remove_character'].includes(change.kind)) {
      const cast = getCast(project), id = resolveCastName(cast,change.name);
      const original = cast.find(member=>member.id === id), visible = getCast(source).find(member=>member.id === id);
      if (original && (!visible || (change.kind === 'remove_character' || change.action === 'replace') &&
          original.description !== visible.description)) hidden();
      if (change.kind === 'remove_character' && (project.relationships || []).some(event=>
        [event.from,event.to].includes(id) && !source.relationships.includes(event))) hidden();
    }
  }
}

export async function runStoryEdit(project,instruction,complete,model,beforeTurn,lens = 'before',signal) {
  signal?.throwIfAborted();
  const scoped = beforeTurn === undefined ? null : narrativeCursorScope(project,beforeTurn,lens);
  const source = scoped?.project || narrativeBookState(project);
  // Previous cursor replies may contain quotations or findings. Only replay
  // them if their full reachable input scope and current visibility agree.
  const readableScenes = sceneIndex(project).filter(scene=>!scoped || scoped.visibleTurns.has(scene.turn))
    .map(({turn,chapter,number,text,eligible})=>[turn,chapter,number,eligible ? text : null]);
  const scopeRevision = createHash('sha256').update(JSON.stringify([scoped?.focus || 'book',readableScenes,
    !scoped && [contextTurns(project.messages),project.sceneBoard,source.setupHistory,project.storyStartSource],
    project.storyStartAt,project.graphUpdates,source.title,getCast(source),
    source.lore,source.notes,source.loreRules,source.premise ?? source.scenario,source.plotEvents,source.relationships])).digest('hex');
  const restricted = scoped && lens !== 'book';
  const discussionOnly = isDiscussionOnly(instruction);
  let rejectedEdit;
  const manuscriptReads = {used:false,scenes:new Map()};
  const action = agentTool('edit_story_state','Reply to the writer and finish. Send changes: [] for discussion. Apply only explicitly requested story-state changes. Use the current eventIndex for an existing relationship. Submit manuscript operations for preview and approval when explicitly requested.',
    editSchema,({changes,manuscript,message,historySafe}) => {
      try {
        if (discussionOnly && (changes.length || manuscript?.length))
          return {feedback:{error:'The writer requested discussion only. Answer their question with changes: [] and no manuscript operations.'}};
        if (restricted) {
          if (changes.length) throw diagnosticError('CURSOR_SCOPE','Choose Whole book to change shared story state.');
          for (const edit of manuscript || []) {
            if (['delete_chapter','move_chapter','move_scene'].includes(edit.kind) ||
                edit.turn && !scoped.visibleTurns.has(edit.turn) ||
                edit.beforeTurn !== undefined && edit.beforeTurn !== beforeTurn && !scoped.visibleTurns.has(edit.beforeTurn))
              throw diagnosticError('CURSOR_SCOPE','This operation reaches beyond the cursor scope. Choose Whole book or narrow the edit.');
          }
        }
        checkVisibleChanges(project,source,changes);
        if (manuscript?.length) {
          if (beforeTurn !== undefined) manuscript = manuscript.map(edit=>edit.kind === 'insert_scene' && edit.beforeTurn === undefined ? {...edit,beforeTurn} : edit);
          requireManuscriptReads(manuscript,manuscriptReads);
          const proposal = proposeManuscriptEdit(project,manuscript,changes);
          const result = proposal ? 'Prepared changes for your review. The draft will update when you apply the proposal.'
            : 'No story changes were saved. The submitted changes had no effect.';
          (project.agentHistory ||= []).push({afterTurn:project.messages.at(-1)?.turnNumber ?? project.messages.length,
            scopeRevision,...(beforeTurn === undefined ? {} : {beforeTurn}),request:instruction.trim(),message:result,count:0,...(proposal ? {proposal} : {}),
            ...(historySafe ? {} : {historySafe:false})});
          return {value:{count:0,message:result,...(proposal ? {proposalId:proposal.id} : {})}};
        }
        const count = changes.length ? applyStoryEdits(project,changes) : 0;
        if (!count && rejectedEdit) {
          message = 'No story changes were saved. ' + rejectedEdit;
        } else if (!count && changes.length) {
          message = 'No story changes were saved. The submitted changes had no effect.';
        } else if (count < changes.length) {
          message = `Saved ${count} of ${changes.length} submitted changes. The remaining changes had no effect.`;
        }
        (project.agentHistory ||= []).push({
          afterTurn:project.messages.at(-1)?.turnNumber ?? project.messages.length,
          scopeRevision,...(beforeTurn === undefined ? {} : {beforeTurn}),request:instruction.trim(),message,count,
          ...(historySafe ? (count ? {changes:JSON.stringify(changes)} : {}) : {historySafe:false})
        });
        return {value:{count,message}};
      } catch (failure) {
        if (!failure.diagnosticCode) throw failure;
        return {feedback:{error:failure.message}};
      }
    });
  const reads = [continuityReader(source,project),manuscriptReader(project,manuscriptReads,scoped?.visibleTurns),
    discussionReader(source.agentHistory,beforeTurn,scopeRevision)];
  const toolTokens = estimateContextTokens(JSON.stringify({tools:[...reads,action].map(tool=>tool.definition)}));
  const context = editorContext(project,instruction,model,beforeTurn,lens,scopeRevision,scoped,toolTokens);
  if (context.problem) throw diagnosticError('AGENT_CONTEXT_FULL',context.problem);
  return await runWritingAgent({model,messages:context.messages,completions:complete,reads,action,signal,
    roundLimit:()=>manuscriptReads.used ? 8 : 4,retryMissingAction:true,
    repairInstruction:"Finish with the required edit_story_state tool. Include your reply in message. For discussion, submit changes: [].",
    prefixLength:context.prefixLength,
    onActionFeedback(feedback,args) {
      if (!discussionOnly && (!Array.isArray(args?.changes) || args.changes.length || args.manuscript?.length)) rejectedEdit = feedback.error;
    },
    code:'STORY_EDIT_NOT_RECORDED',failure:'The agent did not complete a valid reply. No story changes were saved.'});
}
