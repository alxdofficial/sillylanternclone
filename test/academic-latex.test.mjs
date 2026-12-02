import assert from 'node:assert/strict';
import test from 'node:test';
import {convertToLatex,latexReferenceChanges,latexReferences,latexSource,parseLatex} from '../public/academic-latex.js';
import {validateAcademicPayload} from '../public/academic.js';
import {validModeProject} from '../public/mode-validation.js';
import {reviewModeProposal,runModeChat} from '../mode-agent.mjs';

const source=String.raw`\documentclass{article}
\usepackage{graphicx}
\newcommand{\ratio}{3.2}
\begin{document}
\begin{abstract}
A short abstract.
\end{abstract}

\section{Methods}
A rate of \ratio{} per second. See Figure~\ref{fig:setup}.
\begin{figure}
\caption{Setup.}
\label{fig:setup}
\end{figure}

\section{Results}
The observed count was 23.

\end{document}
% a trailer
`.replace(/\n/gu,'\r\n');

function parse(original,previous=[]) {
  let number=0;
  return parseLatex(original,previous,()=>`section-${++number}`);
}

test('complete LaTeX source round-trips through structured sections without moving labels or bibliography',()=>{
  const payload=parse(source);
  assert.ok(validateAcademicPayload(payload));
  assert.equal(latexSource(payload),source);
  assert.deepEqual(payload.sections.map(row=>row.title),['Abstract','Methods','Results']);
  const changed=parse(source.replace('count was 23','count was 24'),payload.sections);
  assert.deepEqual(changed.sections.map(row=>row.id),payload.sections.map(row=>row.id));
  const complex=source.replace('A short abstract.',String.raw`\begin{verbatim}
\section{Literal}
\end{verbatim}`);
  assert.equal(latexSource(parse(complex)),complex);
  assert.throws(()=>parse('some prose'),/complete LaTeX document/);
});

test('legacy prose conversion escapes text and keeps graph section IDs',()=>{
  const legacy={sections:[{id:'sec',title:'Cost & power',text:'$5 for A_B and 99% reliability.'}],
    claims:[{id:'claim',kind:'Finding',purpose:'State a finding',text:'Reported reliability',sectionIds:['sec']}]};
  const converted=convertToLatex(legacy,'Paper #3');
  assert.ok(validateAcademicPayload(converted));
  assert.equal(converted.claims[0].sectionIds[0],'sec');
  assert.equal(converted.sections[0].text,String.raw`\$5 for A\_B and 99\% reliability.`);
  assert.match(latexSource(converted),/Cost \\& power/);
});

test('import keeps duplicate-heading IDs through source reordering and ignores literal headings and wrappers',()=>{
  const first=String.raw`\section{Results}% first run
First run.
\begin{verbatim}
\section{Literal section}
\end{document}
\end{verbatim}

`;
  const second=String.raw`\section{Results}% second run
Second run.

`;
  const before='\\begin{document}\n',after='\\end{document}\n';
  const original=before+first+second+after;
  const saved=parse(original);
  assert.equal(latexSource(saved),original);
  assert.deepEqual(saved.sections.map(row=>row.title),['Results','Results']);
  const reordered=before+second.replace('Second run.','Repeat run.')+first+after;
  const revised=parse(reordered,saved.sections);
  assert.deepEqual(revised.sections.map(row=>row.id),saved.sections.map(row=>row.id).reverse());
  assert.equal(latexSource(revised),reordered);
});

test('editing an imported abstract or empty section keeps the following LaTeX command on its own line',()=>{
  const withEmpty=source.replace('The observed count was 23.\r\n\r\n','');
  const payload=parse(withEmpty);
  assert.equal(latexSource(payload),withEmpty);
  payload.sections[0].text='Revised abstract.';
  payload.sections[2].text='New result.';
  const revised=latexSource(payload);
  assert.match(revised,/Revised abstract\.\r\n\\end\{abstract\}/u);
  assert.match(revised,/New result\.\r\n\\end\{document\}/u);
  assert.deepEqual(parse(revised,payload.sections).sections.map(row=>row.id),payload.sections.map(row=>row.id));
});

test('native Agent reads LaTeX preamble and can revise exact LaTeX, with labels and approval intact',async()=>{
  const comment='% \\label{commented-demo}\r\n';
  const original=source.replace('A rate',comment+'A rate');
  const project={id:'paper',title:'Paper',mode:'academic',schemaVersion:1,payload:parse(original)};
  const selected=project.payload.sections[1];
  const replacement=selected.text.replace(comment,'').replace('A rate','An estimated rate');
  let round=0;
  const completion=(name,args)=>({role:'assistant',tool_calls:[{id:'call-'+round,type:'function',
    function:{name,arguments:JSON.stringify(args)}}]});
  const entry=await runModeChat(project,{model:'fixture',targetId:selected.id,targetKind:'section',instruction:'Revise Methods.'},async messages=>{
    assert.match(messages[0].content,/raw section body/);
    if (++round===1) return completion('read_project_source',{kind:'latex-preamble'});
    const edits=after=>({reply:'Proposed the revised wording.',edits:[{operation:'replace',targetId:selected.id,after}]});
    if (round===2) {
      assert.match(messages.at(-1).content,/newcommand/);
      return completion('respond_mode_agent',edits(String.raw`\end{document}`));
    }
    if (round===3) {
      assert.match(messages.at(-1).content,/selected LaTeX body/);
      return completion('respond_mode_agent',edits(replacement.replace(String.raw`\label{fig:setup}`,String.raw`% \label{fig:setup}`)));
    }
    assert.match(messages.at(-1).content,/LaTeX labels/);
    return completion('respond_mode_agent',edits(replacement));
  });
  project.modeAgentHistory=[entry];
  assert.equal(latexSource(project.payload),original);
  reviewModeProposal(project,{proposalId:entry.proposal.id,decision:'approve'});
  assert.equal(latexSource(project.payload),source.replace('A rate','An estimated rate'));
});

test('exact passage proposals preserve surrounding LaTeX, whitespace, and section wrappers after reload',async()=>{
  const original=source.replace('A rate','Repeated note. Repeated note.\r\n\r\n  A rate');
  const paper={id:'paper',title:'Paper',mode:'academic',schemaVersion:1,payload:parse(original)};
  const section=paper.payload.sections[1];
  const edit=(span,after)=>({operation:'replaceSpan',targetId:section.id,span,after});
  const repeat=[edit('Repeated note.','One note.')];
  const overlap=[edit('  A rate','  An estimate'),edit('A rate','A measured rate')];
  const good=[edit(String.raw`See Figure~\ref{fig:setup}.`,String.raw`Figure~\ref{fig:setup} shows the setup.`),
    edit('  A rate','\tA measured rate'),edit(' per second.','.')];
  let round=0;
  const entry=await runModeChat(paper,{model:'fixture',targetId:section.id,targetKind:'section',instruction:'Revise those sentences.'},async messages=>{
    if (round===1) assert.match(messages.at(-1).content,/occurs once/);
    if (round===2) assert.match(messages.at(-1).content,/overlap/);
    return {tool_calls:[{id:'call-'+round,type:'function',function:{name:'respond_mode_agent',
      arguments:JSON.stringify({reply:'Review the passage changes.',edits:[repeat,overlap,good][round++]})}}]};
  });
  assert.equal(latexSource(paper.payload),original);
  assert.deepEqual(entry.proposal.edits.map(edit=>edit.before),good.map(edit=>edit.span));
  paper.modeAgentHistory=[entry];
  const reloaded=JSON.parse(JSON.stringify(paper));
  assert.equal(validModeProject(reloaded),true);
  const stale=structuredClone(reloaded);
  stale.payload.sections[1].text+='\r\nNew draft note.';
  const decision={proposalId:entry.proposal.id,decision:'approve'};
  assert.throws(()=>reviewModeProposal(stale,decision),/draft changed/);
  reviewModeProposal(reloaded,decision);
  assert.equal(latexSource(reloaded.payload),original.replace('  A rate','\tA measured rate').replace(' per second.','.')
    .replace(String.raw`See Figure~\ref{fig:setup}.`,String.raw`Figure~\ref{fig:setup} shows the setup.`));
});

test('LaTeX reference deltas account for repeated calls, ranges, optional arguments and literal text',()=>{
  const before=String.raw`\citep[see {App. [A]}][p. 7]{one,two} \cite{one}
\crefrange{fig:first}{fig:last} \eqref*{eq:sum} \hyperref[sec:notes]{notes}
\parencites{three}[p. 4]{four} % \cite{comment}
\verb|\ref{literal}| \begin{minted}{tex}\cref{literal}\end{minted}`;
  const after=String.raw`\citep[see {App. [A]}][p. 7]{one,two} \cite{five}
\ref{fig:first} \eqref{eq:sum} \hyperref[sec:notes]{notes}
\parencites{three}[p. 4]{four} % \ref{ignored}`;
  assert.deepEqual(latexReferences(before),['fig:first','fig:last','eq:sum','sec:notes']);
  assert.deepEqual(latexReferenceChanges(before,after),[
    {kind:'citation',key:'one',delta:-1},{kind:'citation',key:'five',delta:1},{kind:'reference',key:'fig:last',delta:-1}
  ]);
});

test('removing existing citations or references requires a reason and explicit approval',async()=>{
  const original=source.replace('A rate',String.raw`A source~\citep{baseline}. A rate`);
  const paper={id:'paper',title:'Paper',mode:'academic',schemaVersion:1,payload:parse(original)};
  const section=paper.payload.sections[1];
  const span=String.raw`A source~\citep{baseline}. A rate of \ratio{} per second. See Figure~\ref{fig:setup}.`;
  const edits=[{operation:'replaceSpan',targetId:section.id,span,after:'A rate of 3.2 per second.'}];
  const reason='Remove the superseded citation and callout at the author’s request.';
  let round=0;
  const entry=await runModeChat(paper,{model:'fixture',targetId:section.id,targetKind:'section',
    instruction:'Remove the superseded citation and callout in the opening paragraph.'},async messages=>{
    if (round) assert.match(messages.at(-1).content,/removes a LaTeX citation or cross-reference/);
    return {tool_calls:[{id:'call-'+round,type:'function',function:{name:'respond_mode_agent',
      arguments:JSON.stringify({reply:'Review the changes.',edits,...(round++ && {referenceChangeReason:reason})})}}]};
  });
  paper.modeAgentHistory=[entry];
  assert.equal(entry.proposal.referenceChangeReason,reason);
  const choice={proposalId:entry.proposal.id,decision:'approve'};
  const legacy=structuredClone(paper);
  delete legacy.modeAgentHistory[0].proposal.referenceChangeReason;
  assert.throws(()=>reviewModeProposal(legacy,{...choice,confirmReferenceRemovals:true}),/author’s reason/);
  assert.throws(()=>reviewModeProposal(paper,choice),/confirm the citation or cross-reference removals/);
  assert.equal(latexSource(paper.payload),original);
  assert.equal(entry.proposal.status,'pending');
  reviewModeProposal(paper,{...choice,confirmReferenceRemovals:true});
  assert.equal(latexSource(paper.payload),original.replace(span,edits[0].after));
});
