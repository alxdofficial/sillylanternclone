import { isModeRecord, projectMode } from './project-mode.js';
import { validateAcademicPayload } from './academic.js';
import { validateTheatricalPayload } from './theatrical.js';

const text=(value,max,min=0)=>typeof value==='string' && value.length>=min && value.length<=max;
const id=value=>text(value,160,1);
const targetKinds=['section','element','claim','evidence','argument-node','scene','cue','requirement'];

function validProposal(proposal) {
  if (!proposal || !id(proposal.id) || !['pending','approved','rejected'].includes(proposal.status) ||
      !(proposal.nextId===null || id(proposal.nextId)) || !Array.isArray(proposal.edits) ||
      !proposal.edits.length || proposal.edits.length>8 ||
      proposal.referenceChangeReason!==undefined && !text(proposal.referenceChangeReason,800,1)) return false;
  const anchor=proposal.anchor;
  if (anchor!==null && (!anchor || !id(anchor.id) || !text(anchor.text,32000) ||
      !(text(anchor.title,160,1) || text(anchor.type,32,1)))) return false;
  return proposal.edits.every(edit=>edit && ['replace','replaceSpan','insertAfter'].includes(edit.operation) &&
    text(edit.targetId,160) && text(edit.before,32000) && text(edit.after,32000,edit.operation==='replaceSpan' ? 0 : 1) &&
    (edit.operation!=='replaceSpan' || text(anchor?.title,160,1) && Boolean(edit.before.trim())) &&
    (edit.title===undefined || text(edit.title,160)) && (edit.type===undefined || text(edit.type,32)));
}

function validContext(context) {
  const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
  return context?.version===1 && hash(context.scope) && Array.isArray(context.reads) && context.reads.length<=96 &&
    context.reads.every(row=>row && hash(row.hash) && (row.label===undefined || text(row.label,180)) &&
      (row.citationHash===undefined || hash(row.citationHash)) && row.args && typeof row.args==='object' &&
      !Array.isArray(row.args) && JSON.stringify(row.args).length<=1400 &&
      (row.citationRevisionId===undefined || id(row.citationRevisionId) && row.args.kind==='evidence' &&
        row.args.revisionId===undefined && hash(row.citationHash)));
}

function validHistory(history) {
  if (history===undefined) return true;
  if (!Array.isArray(history)) return false;
  const ids=new Set();
  for (const entry of history) {
    if (!entry || !id(entry.id) || ids.has(entry.id) || !id(entry.model) || !text(entry.createdAt,64,1) ||
        !text(entry.instruction,8000,1) || !text(entry.reply,10000,1) ||
        entry.targetId!==undefined && !id(entry.targetId) || entry.targetKind!==undefined && !targetKinds.includes(entry.targetKind) ||
        entry.context!==undefined && !validContext(entry.context) ||
        entry.proposal!==undefined && !validProposal(entry.proposal)) return false;
    ids.add(entry.id);
    if (entry.proposal) {
      if (ids.has(entry.proposal.id)) return false;
      ids.add(entry.proposal.id);
    }
  }
  return true;
}

export function validModeProject(project) {
  if (!isModeRecord(project)) return false;
  switch (projectMode(project)) {
    case 'academic': return validHistory(project.modeAgentHistory) && validateAcademicPayload(project.payload);
    case 'theatrical': return validHistory(project.modeAgentHistory) && validateTheatricalPayload(project.payload);
    default: return true;
  }
}
