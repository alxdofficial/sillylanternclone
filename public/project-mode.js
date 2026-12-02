export const projectModes = Object.freeze({
  narrative:'Narrative', academic:'Academic', theatrical:'Theatrical'
});

export function projectMode(project) {
  if (!project || project.mode === undefined || project.mode === 'narrative') return 'narrative';
  return project.schemaVersion === 1 && (project.mode === 'academic' || project.mode === 'theatrical')
    ? project.mode : 'unsupported';
}

export const isNarrativeProject = project => Boolean(project) && projectMode(project) === 'narrative';

export function isModeRecord(project) {
  const payload = project?.payload;
  return typeof project?.id === 'string' && typeof project.title === 'string' &&
    typeof project.mode === 'string' && project.mode !== 'narrative' && project.mode.length <= 64 &&
    Number.isSafeInteger(project.schemaVersion) && project.schemaVersion >= 1 &&
    payload !== null && typeof payload === 'object' && !Array.isArray(payload);
}

export function createModeProject(id,title,mode,payload = {}) {
  if (mode !== 'academic' && mode !== 'theatrical') throw Error('Choose an available project mode.');
  return {id,title,mode,schemaVersion:1,payload};
}
