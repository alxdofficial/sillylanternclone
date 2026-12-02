import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite } from './data-store-files.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
export const validArtworkRequestId = id=>typeof id === 'string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu.test(id);

export function createArtworkJobs(dataDir,records) {
  const folder = storyId=>join(dataDir,'artwork-jobs',hash(storyId));
  const key = (storyId,name)=>'artwork-job:'+hash(storyId)+':'+name;
  async function read(storyId,name) {
    if (records) return (await records.read(key(storyId,name))).value;
    try {
      return JSON.parse(await readFile(join(folder(storyId),name + '.json'),'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }
  async function persist(storyId,job) {
    if (records) {
      await records.update(key(storyId,job.id),()=>job);
      await records.update(key(storyId,'latest'),()=>job);
      return job;
    }
    const directory = folder(storyId);
    await mkdir(directory,{mode:0o700,recursive:true});
    await atomicWrite(directory,job.id + '.json',JSON.stringify(job));
    await atomicWrite(directory,'latest.json',JSON.stringify(job));
    return job;
  }
  function fingerprint({kind,model,ref,subject,style}) {
    return hash(JSON.stringify({kind,model,ref,subject,style}));
  }
  return {read,persist,fingerprint};
}
