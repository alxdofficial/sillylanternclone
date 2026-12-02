import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArtworkJobs, validArtworkRequestId } from '../artwork-jobs.mjs';

test('artwork job receipts preserve partial progress and are isolated by project across restart',async t=>{
  const directory = await mkdtemp(join(tmpdir(),'studio-art-jobs-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const store = createArtworkJobs(directory), id = randomUUID();
  assert.equal(validArtworkRequestId(id),true);
  assert.equal(validArtworkRequestId('../other'),false);
  const request = {kind:'comic',model:'artist',style:'Ink'};
  const fingerprint = store.fingerprint(request);
  assert.equal(store.fingerprint({...request,revision:'new working state'}),fingerprint);
  assert.notEqual(store.fingerprint({...request,style:'Pencil'}),fingerprint);
  const job = {id,kind:'comic',fingerprint,status:'running',saved:1};
  await store.persist('project',job);
  const restarted = createArtworkJobs(directory);
  assert.deepEqual(await restarted.read('project',id),job);
  assert.deepEqual(await restarted.read('project','latest'),job);
  assert.equal(await restarted.read('other',id),null);
  await restarted.persist('project',{...job,status:'interrupted'});
  assert.equal((await store.read('project',id)).status,'interrupted');
});
