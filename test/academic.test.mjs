import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeAcademicFile, academicPassages, createAcademicPatch, validateAcademicPayload, academicLinkState
} from '../public/academic.js';

const encoder = new TextEncoder();
const decode = (name,text,id) => decodeAcademicFile(name,encoder.encode(text),id);
test('empty graph formats and authored graph links validate',()=>{
  for (const template of ['systems-paper','argumentative-essay']) {
    assert.equal(validateAcademicPayload({graph:{template,nodes:[],edges:[]}}),true);
  }
  const graph={template:'argumentative-essay',nodes:[
    {id:'point',kind:'point',text:'Extend library hours.'},
    {id:'evidence',kind:'evidence',text:'The bus arrives after closing.'}
  ],edges:[{id:'link',from:'evidence',to:'point',kind:'supports',text:'A traceable link.'}]};
  assert.equal(validateAcademicPayload({graph}),true);
  assert.equal(validateAcademicPayload({graph:{...graph,nodes:graph.nodes.slice(1)}}),false);
});

test('reviewed claim links stay at their original immutable result revision',async()=>{
  const file=await decode('paper.tex','\\begin{document}\nThe method helped.\n\\end{document}\n','file-1');
  const {editable,...anchor}=academicPassages(file)[0];
  const first={id:'r1',value:'4.8 ms',locator:'Table 3, cell B4',scope:'n = 8',anchor};
  const second={id:'r2',value:'5.2 ms',locator:'Run C, table 3, cell B4',scope:'n = 12'};
  const evidence=[{id:'ev1',title:'Mean delay',revisions:[first,second]}];
  const claim={id:'c1',text:'The method helped.',kind:'Finding',purpose:'State a finding',anchor};
  const link={id:'link1',evidenceId:'ev1',revisionId:'r1',claimId:'c1',relation:'supports',warrant:'Measure improved under the tested conditions.'};
  const payload={files:[file],evidence,claims:[claim],links:[link]};
  assert.equal(validateAcademicPayload({}),true);
  assert.equal(validateAcademicPayload(payload),true);
  assert.deepEqual(academicLinkState(link,evidence),{record:evidence[0],linked:first,latest:second,stale:true});
  assert.equal(academicLinkState({...link,revisionId:'r2'},evidence).stale,false);
  assert.equal(validateAcademicPayload({...payload,links:[{...link,revisionId:'missing'}]}),false);
  assert.equal(validateAcademicPayload({...payload,files:[]}),false);
});

test('source patches verify exact range hash and preserve BOM, CRLF, Unicode, and untouched source',async()=>{
  const text='\ufeff\\documentclass{article}\r\n\\title{Review}\r\n\\begin{document}\r\n\\section{Results}\r\n'+
    'Δ improved.\r\nSecond line.\r\n\r\nSee \\cite{key}.\r\n\\end{document}\r\n';
  const file=await decode('paper.tex',text,'source-id');
  assert.equal(file.text,text);
  const [passage,cited]=academicPassages(file);
  assert.equal(passage.quote,'Δ improved.\r\nSecond line.');
  assert.equal(passage.editable,true);
  assert.equal(cited.editable,false);
  const replacement='Δ improved in one condition.\nSecond line.';
  const {patch,revised}=await createAcademicPatch(file,passage,replacement);
  assert.equal(patch.baseSha256,file.hash);
  assert.equal(patch.byteStart,encoder.encode(text.slice(0,passage.start)).length);
  assert.equal(patch.byteEnd,encoder.encode(text.slice(0,passage.end)).length);
  assert.equal(revised,text.replace(passage.quote,replacement.replace('\n','\r\n')));
  await assert.rejects(()=>createAcademicPatch(file,cited,'A new sentence.'),/no longer matches/);
  await assert.rejects(()=>createAcademicPatch({...file,text:file.text.replace('Results','Findings')},passage,replacement),/no longer matches/);
  await assert.rejects(()=>createAcademicPatch(file,passage,'A new \\cite{invented}.'),/plain prose/);
  await assert.rejects(()=>createAcademicPatch(file,passage,'First.\r\rSecond.'),/plain prose/);
});

test('imports check filename and UTF-8, and unsupported TeX features disable patches',async()=>{
  await assert.rejects(()=>decode('../paper.tex','x','source-id'),/tex or .bib/);
  await assert.rejects(()=>decodeAcademicFile('paper.tex',new Uint8Array([0xff]),'source-id'),/UTF-8/);
  const file=await decode('paper.tex','\\documentclass{article}\n\\newcommand{\\unknown}[1]{#1}\n\\begin{document}\nResult text.\n\\end{document}\n','source-id');
  assert.ok(academicPassages(file).every(passage=>!passage.editable));
  const bib=await decode('refs.bib','@article{work,title={Paper}}\n','bib-id');
  assert.equal(academicPassages(bib).length,0);
});
