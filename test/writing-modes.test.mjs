import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { createModeProject, projectMode } from '../public/project-mode.js';
import { latexSource } from '../public/academic-latex.js';
import { academicDemoPaper } from '../public/academic-demo-paper.js';
import { modeDemos, openModeDemo } from '../public/project-demos.js';
import { normalizeLibrary } from '../public/library-normalize.js';
import { searchReferenceCards, validReferenceSkeletons } from '../public/reference-library.js';
import { createTheatricalPayload, scriptReviewCoverage } from '../public/theatrical.js';
import { mergeLibrary } from '../public/sync.js';

const academic = createModeProject('research','Synthetic method','academic');
const screenplay = createModeProject('script','Synthetic stage play','theatrical',createTheatricalPayload('stage'));
const savedSkeleton = {id:'author-sample',title:'A saved graph',description:'Explain a design decision.',venue:'Research venue',
  level:'PhD',acceptedAt:'2026-09-18',status:'Accepted',source:'Test source',
  nodes:[{id:'scenario',kind:'scenario',title:'Application scenario',text:'Verify sensor attachment.'}],edges:[]};
const systemsGraph = {template:'systems-paper',nodes:[{id:'scenario',kind:'scenario',text:'Verify sensor attachment.'}],edges:[]};
const versionedLibrary = {activeId:academic.id,projects:[academic,screenplay],referenceSkeletons:[savedSkeleton]};

test('writing mode and Library validation preserve mode-native records and catch unsafe references',()=>{
  assert.deepEqual(normalizeLibrary(versionedLibrary),versionedLibrary);
  assert.equal(projectMode({messages:[]}),'narrative');
  const unknown = {id:'future',title:'Future data',mode:'other',schemaVersion:2,payload:{immutable:'Keep this'}};
  assert.deepEqual(normalizeLibrary({activeId:unknown.id,projects:[unknown]}).projects[0],unknown);
  assert.ok(validReferenceSkeletons([savedSkeleton]));
  assert.ok(!validReferenceSkeletons([{...savedSkeleton,acceptedAt:'2026-02-30'}]));
  assert.ok(!validReferenceSkeletons([{...savedSkeleton,edges:[{kind:'tests',from:'scenario',to:'missing'}]}]));
  assert.ok(searchReferenceCards({mode:'theatrical',query:'standby'}).some(card=>card.title === 'Anchor a stage cue'));
  assert.equal(searchReferenceCards({mode:'academic',query:'stage cue'}).length,0);
});

test('Library entries combine example writing and linked structure and preserve older saved graphs',()=>{
  for (const mode of ['narrative','theatrical','academic']) {
    const references=searchReferenceCards({mode,limit:40});
    assert.equal(references.length,30);
    for (const card of references) {
      assert.ok(card.excerpt && card.purpose && card.nodes.length > 1 && card.edges.length);
      const ids=new Set(card.nodes.map(node=>node.id));
      assert.ok(card.edges.every(edge=>ids.has(edge.from) && ids.has(edge.to)));
    }
  }
  const [legacy] = searchReferenceCards({mode:'academic',query:'PhD',savedCards:[savedSkeleton]});
  assert.equal(legacy.excerpt,undefined);
  assert.deepEqual(legacy.nodes,savedSkeleton.nodes);
  const savedCard={...savedSkeleton,excerpt:'The sensor vibrates when attached.'};
  assert.ok(validReferenceSkeletons([savedCard]));
  assert.equal(searchReferenceCards({mode:'academic',query:'PhD',savedCards:[savedCard]})[0].excerpt,savedCard.excerpt);
});

test('overlapping mode payload edits conflict without silently merging graph state',()=>{
  const edited = value=>({...versionedLibrary,projects:[{...academic,payload:{graph:value}},screenplay]});
  const localGraph = systemsGraph;
  const remoteGraph = {template:'argumentative-essay',nodes:[],edges:[]};
  assert.equal(mergeLibrary(versionedLibrary,edited(localGraph),edited(remoteGraph)).library,null);
  assert.deepEqual(mergeLibrary(versionedLibrary,edited(localGraph),versionedLibrary).library.projects[0].payload.graph,localGraph);
});

test('mode projects survive local state, history, export and version restore',async t=>{
  const data = await mkdtemp(join(tmpdir(),'studio-modes-test-'));
  const probe = createServer();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  const {port} = probe.address();
  await new Promise(resolve=>probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),STORY_STUDIO_DATA:data},
    stdio:['ignore','pipe','inherit']});
  const closed = once(child,'exit');
  t.after(async ()=>{
    child.kill();
    await closed;
    await rm(data,{recursive:true,force:true});
  });
  await once(child.stdout,'data',{signal:AbortSignal.timeout(5000)});
  const request = (path,method = 'GET',body,revision) => fetch(origin + path,{
    method,headers:{...(method !== 'GET' ? {origin,'content-type':'application/json'} : {}),...(revision ? {'if-match':revision} : {})},
    body:body && JSON.stringify(body)
  });
  const demosAsset = await request('/project-demos.js');
  assert.equal(demosAsset.status,200);
  assert.match(demosAsset.headers.get('content-type'),/javascript/);
  const demoProjects = modeDemos.map(({id})=>openModeDemo(id));
  assert.deepEqual(demoProjects.map(projectMode),['academic','theatrical']);
  const [paper,play]=demoProjects;
  assert.equal(latexSource(paper.payload),academicDemoPaper);
  assert.equal(paper.payload.sections[0].title,'Abstract');
  assert.equal([...academicDemoPaper.matchAll(/\\begin\{figure\}/gu)].length,3);
  const script=scriptReviewCoverage(play.payload);
  assert.equal(script.coverage.scenes,8);
  assert.ok(script.cues.some(cue=>cue.callOrder==='GO only'));
  assert.equal((await request('/academic-demo.pdf')).headers.get('content-type'),'application/pdf');
  assert.equal((await request('/academic-demo-figures/pipeline.png')).headers.get('content-type'),'image/png');
  const initial = await request('/api/state');
  const saveDemos = await request('/api/state','PUT',{activeId:demoProjects[0].id,projects:demoProjects},
    initial.headers.get('etag'));
  assert.equal(saveDemos.status,200);
  const demoState = await (await request('/api/state')).json();
  assert.deepEqual(demoState.projects.filter(project=>demoProjects.some(demo=>demo.id===project.id)),demoProjects);
  const before = await request('/api/state','PUT',versionedLibrary,(await saveDemos.json()).revision);
  assert.equal(before.status,200);
  const graph = systemsGraph;
  const revised = {...versionedLibrary,projects:[{...academic,payload:{graph}},screenplay]};
  const saved = await request('/api/state','PUT',revised,(await before.json()).revision);
  assert.equal(saved.status,200);
  const history = await (await request('/api/story-versions?story=research')).json();
  assert.equal(history.length,2);
  const exportResult = await request('/api/export','POST',revised);
  assert.equal(exportResult.status,200);
  const files = unzipSync(new Uint8Array(await exportResult.arrayBuffer()));
  const archive = JSON.parse(strFromU8(files['library.json']));
  assert.deepEqual(archive,revised);
  assert.equal((await request('/api/writing-analysis?story=research')).status,404);
  assert.equal((await request('/api/artwork?story=script')).status,404);
  assert.equal((await request('/api/generate','POST',{project:revised.projects[0],instruction:'Do not run'})).status,400);
  const restored = await request('/api/story-versions','PUT',{storyId:academic.id,versionId:history[1].id,revision:(await saved.json()).revision});
  assert.equal(restored.status,200);
  const state = await (await request('/api/state')).json();
  assert.deepEqual(state.projects.find(project=>project.id===academic.id),academic);
  assert.deepEqual(state.referenceSkeletons,[savedSkeleton]);
});
