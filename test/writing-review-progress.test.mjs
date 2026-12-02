import test from 'node:test';
import assert from 'node:assert/strict';
import {pagedWritingReview} from '../public/writing-review-progress.js';
const model='claude-haiku-5-5';
function storage() {
  const values=new Map();
  return {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k),values};
}
function fixture(task) {
  if (task==='academic-evidence') {
    const evidence=Array.from({length:7},(_,i)=>({id:'e'+i,title:'Evidence '+i,revisions:[{id:'r'+i,value:'Private result '+i}]}));
    return {project:{id:'project',mode:'academic',payload:{claims:[{id:'c',text:'Private claim.'}],evidence}},
      selection:{claimId:'c',evidenceIds:evidence.map(e=>e.id)},target:'c',
      results:i=>evidence.slice(i*4,i*4+4).map(e=>({evidenceId:e.id,revisionId:e.revisions[0].id,
        quote:e.revisions[0].value,relation:'supports',warrant:'Observed association.'}))};
  }
  const elements=[{id:'s',type:'scene',text:'Private setting.'},...Array.from({length:2},(_,i)=>({
    id:'d'+i,type:'direction',text:'Private stage '+i+'. '+('A long beat. '.repeat(480))}))];
  return {project:{id:'project',mode:'theatrical',payload:{elements,medium:'stage'}},selection:{sceneId:'s'},target:'s',
    results:i=>i?[]:[{elementId:'d0',category:'Prop',name:'Fixture',quote:'Private stage 0.',notes:'Test note',result:'',expected:''}]};
}
for (const task of ['academic-evidence','theatrical-breakdown']) {
  test(task+' resumes the same provider on the next unpaid page after reload and rehydrates exact quotes',async()=>{
    const store=storage(), {project,selection,target,results}=fixture(task);
    const get=()=>pagedWritingReview(project.id,task,target,store);
    let outage=true, chosen=0;
    const pages=[];
    async function requestWritingProposal(_task,_selection,_signal,{runPages,resumeModel}) {
      if (!resumeModel) chosen++;
      else assert.equal(resumeModel,model);
      return runPages(async({page})=>{
        if (page===1 && outage) throw Error('offline');
        pages.push(page);
        return {page,pageCount:2,findings:results(page)};
      },resumeModel || model);
    }
    const args={project,selection,signal:new AbortController().signal,status:()=>{},requestWritingProposal};
    await assert.rejects(get().run(args),/offline/u);
    assert.deepEqual(pages,[0]);
    assert.ok(![...store.values.values()].join('').includes('Private '));
    assert.equal((await get().resume(project)).next,1);
    const persisted=[...store.values.values()][0];
    const fresh=get();
    outage=false;
    const completed=await fresh.run(args);
    assert.deepEqual(pages,[0,1]);
    assert.equal(chosen,1);
    assert.ok(completed.findings[0].quote.includes('Private '));
    fresh.clear();
    assert.equal(await get().resume(project),undefined);
    const key='story-studio.paged-reviews.v1';
    store.setItem(key,persisted);
    assert.equal(await pagedWritingReview('other-project',task,target,store).resume(project),undefined);
    if (task==='academic-evidence') project.payload.evidence[0].revisions[0].value+=' New source.';
    else project.payload.elements[0].text+=' New heading.';
    assert.equal(await get().resume(project),undefined);
    assert.equal(get().receipt(),undefined);
    store.setItem(key,persisted.replace('"recipe":"','"recipe":"obsolete-'));
    assert.equal(get().receipt(),undefined);
    store.setItem(key,persisted.replace('"provider":"anthropic"','"provider":"openai"'));
    assert.equal(get().receipt(),undefined);
  });
}
