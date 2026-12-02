import { isNarrativeProject, projectMode } from './project-mode.js';
import { compareDraftParagraphs, matchingTextIndices } from './draft-comparison.js';
import { starterStoryId } from './library.js';
import { manuscriptChapters } from './scene-board.js';
import { sameValue } from './sync.js';

const stamp = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'medium'});
const storyFields = {title:'Title',premise:'Premise',lore:'World',notes:'Writing notes',cast:'Cast',
  relationships:'Relationships',plotEvents:'Plot events',revisionNotes:'Review annotations',sceneBoard:'Scene board'};

const details = (...lines) => lines.filter(Boolean).join('\n\n');
const modeRecords = {
  academic:[
    ['sections','Section',row=>row.title,row=>details(row.title,row.text),true],
    ['claims','Claim',row=>row.text,row=>details(row.text,[row.kind,row.purpose].filter(Boolean).join(' · ')),true],
    ['evidence','Evidence',row=>row.title,row=>details(row.title,...row.revisions.map(rev=>details(rev.locator,rev.value,rev.scope)))],
    ['links','Evidence link',(row,p)=>p.evidence?.find(item=>item.id===row.evidenceId)?.title,
      (row,p)=>details(row.relation,p.claims?.find(item=>item.id===row.claimId)?.text,
        p.evidence?.find(item=>item.id===row.evidenceId)?.revisions.find(rev=>rev.id===row.revisionId)?.locator,row.warrant,row.quote)],
    ['files','Source',row=>row.name,row=>row.text],
    ['graph.nodes','Argument node',row=>row.text,row=>details(row.kind,row.text)],
    ['graph.edges','Argument link',row=>row.kind,(row,p)=>details(row.kind,
      ...[row.from,row.to].map(id=>p.graph?.nodes.find(item=>item.id===id)?.text || id),row.text)]
  ],
  theatrical:[
    ['elements','Script element',row=>row.text,row=>details(row.type,row.text),true],
    ['requirements','Production item',row=>row.name,row=>details(row.name,row.category,row.notes,
      row.expected && 'Expected · '+row.expected,row.result && 'Result · '+row.result,row.evidence?.quote || row.evidence?.text)],
    ['cues','Cue',row=>details(row.department+' '+row.number),row=>details(row.description,
      row.standby && 'Standby · '+(row.standby.quote || row.standby.text),row.go && 'GO · '+(row.go.quote || row.go.text))],
    ['sceneDetails','Scene timing',(row,p)=>p.elements?.find(item=>item.id===row.id)?.text,
      row=>details(row.storyOrder != null && 'Story order · '+row.storyOrder,row.shoot,
        row.rough && 'Estimated seconds · '+row.rough.join('–'),
        row.measured && 'Measured seconds · '+row.measured.seconds+' · '+row.measured.source)]
  ]
};

export function changedModeRecords(before,after) {
  const a = before.payload || {}, b = after.payload || {};
  const rowsAt = (payload,path)=>path.split('.').reduce((value,key)=>value?.[key],payload) || [];
  return (modeRecords[projectMode(after)] || []).flatMap(([path,kind,title,describe,ordered])=>{
    const left = new Map(rowsAt(a,path).map(row=>[row.id,row]));
    const right = new Map(rowsAt(b,path).map(row=>[row.id,row]));
    const sharedOrder = (source,other)=>new Map([...source.keys()].filter(id=>other.has(id)).map((id,index)=>[id,index]));
    const leftOrder = ordered && sharedOrder(left,right), rightOrder = ordered && sharedOrder(right,left);
    return [...new Set([...right.keys(),...left.keys()])].flatMap(id=>{
      const first = left.get(id), second = right.get(id);
      const edited = !sameValue(first,second);
      const moved = ordered && first && second && leftOrder.get(id) !== rightOrder.get(id);
      if (!edited && !moved) return [];
      const change = !first ? 'Added' : !second ? 'Removed' : moved ? (edited ? 'Edited and moved' : 'Moved') : 'Edited';
      const name = (title(second || first,second ? b : a) || '').replace(/\s+/gu,' ').trim().slice(0,90);
      return [{id:path+':'+id,label:[kind,name,change].filter(Boolean).join(' · '),change,
        first:first ? describe(first,a) : '',second:second ? describe(second,b) : '',
        ...(moved && {from:leftOrder.get(id)+1,to:rightOrder.get(id)+1})}];
    });
  });
}

export function changedScenes(before,after) {
  const scenes = project=>new Map(manuscriptChapters(project).flat().map(scene=>[scene.turn,scene]));
  const left = scenes(before), right = scenes(after);
  return [...new Set([...right.keys(),...left.keys()])].flatMap(turn=>{
    const first = left.get(turn), second = right.get(turn);
    const edited = first?.content !== second?.content;
    const moved = first && second && (first.chapter !== second.chapter || first.number !== second.number);
    if (!edited && !moved) return [];
    const scene = second || first;
    const change = !first ? 'Added' : !second ? 'Removed' : edited ? moved ? 'Edited and moved' : 'Edited' : 'Moved';
    return [{turn,first,second,change,label:`Chapter ${scene.chapter} · Scene ${scene.number} · ${change}`}];
  });
}

const node = (tag,className,text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};
const button = (text,run,className = 'text-button')=>{
  const control = node('button',className,text);
  control.type = 'button';
  control.onclick = run;
  return control;
};
const field = (label,control)=>{
  const wrapper = node('label','',label);
  wrapper.append(control);
  return wrapper;
};

// Spend one shared budget per comparison. Large imports retain the complete paragraph view.
export function changedWordRuns(before,after,budget = {remaining:500000}) {
  if (!before || !after || before.length + after.length > 24000 || budget.remaining <= 0) return;
  const tokenize = text=>Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+|\s+|[^\s]/gu),match=>({text:match[0]}));
  const left = tokenize(before), right = tokenize(after);
  const work = (left.length + 1) * (right.length + 1);
  if (work > 100000 || work > budget.remaining) return;
  budget.remaining -= work;
  const anchors = matchingTextIndices(left,right);
  function runs(tokens,side) {
    const matched = new Set(anchors.map(pair=>pair[side]));
    const parts = [];
    for (const [index,{text}] of tokens.entries()) {
      const changed = !matched.has(index);
      if (parts.at(-1)?.changed === changed) parts.at(-1).text += text;
      else parts.push({text,changed});
    }
    return parts;
  }
  return [runs(left,0),runs(right,1)];
}

export function appendProseDiff(target,before,after,{foldContext = false,raw = false} = {}) {
  const rows = raw ? [{before,after,equal:before===after}] : compareDraftParagraphs(before,after);
  const budget = {remaining:500000};
  const headings = target.querySelector('.history-diff-titles') || target.previousElementSibling;
  const labels = headings?.matches('.history-diff-titles') ? [...headings.children].map(h=>h.textContent) : ['Earlier','Comparison'];
  const renderRow = pair=>{
    const runs = !pair.equal && changedWordRuns(pair.before,pair.after,budget);
    const block = node('div','history-diff-row');
    const cell = (text,mark,className,side)=>{
      const content = node('div',`history-diff-cell ${text && !pair.equal ? className : ''}`);
      const sign = node('span','history-diff-mark',text && !pair.equal ? mark : '');
      sign.setAttribute('aria-hidden','true');
      if (text && !pair.equal) content.append(node('span','sr-only',mark === '+' ? 'Added ' : 'Removed '));
      const passage = node('p');
      if (runs) {
        for (const part of runs[side]) passage.append(part.changed ? node(side ? 'ins' : 'del','',part.text) : part.text);
      } else passage.textContent = text || '';
      content.append(node('span','history-cell-label',pair.equal ? 'Unchanged' : labels[side]),sign,passage);
      return content;
    };
    block.append(cell(pair.before,'−','history-removed',0),cell(pair.after,'+','history-added',1));
    return block;
  };
  for (let start = 0; start < rows.length;) {
    let end = start + 1;
    if (foldContext && rows[start].equal) {
      while (rows[end]?.equal) end++;
    }
    if (end - start < 5) {
      target.append(...rows.slice(start,end).map(renderRow));
    } else {
      const folded = rows.slice(start + 1,end - 1);
      const details = node('details','history-unchanged');
      details.append(node('summary','',`Show ${folded.length} unchanged paragraphs`),...folded.map(renderRow));
      target.append(renderRow(rows[start]),details,renderRow(rows[end - 1]));
    }
    start = end;
  }
}

export function createTimeMachine({root,getStory,readHistory,readVersion,restoreVersion,compareDrafts}) {
  const header = node('header','history-header');
  const versions = node('ol','history-versions');
  const rail = node('aside','history-rail');
  rail.append(node('h3','','Saved versions'),versions);
  const heading = node('h2','','Time Machine');
  heading.tabIndex = -1;
  const compareScenes = button('Compare scene drafts',()=>compareDrafts());
  header.append(heading,compareScenes);
  const main = node('section','history-work');
  const controlRow = node('div','history-controls');
  const left = node('select'), right = node('select');
  controlRow.append(field('Earlier version',left),field('Compare with',right));
  const status = node('p','form-note history-status');
  status.setAttribute('role','status');
  const compare = node('div','history-compare');
  const restore = button('Restore this version',()=>void restoreEarlier(),'button subtle');
  restore.classList.add('history-restore');
  restore.hidden = true;
  main.append(controlRow,restore,status,compare);
  const body = node('div','history-body');
  body.append(rail,main);
  root.replaceChildren(header,body);

  let projectId, request = 0, history = [], cached = new Map(), selectedTurn, selectedRecord;
  const previousLabel = entry=>`${entry.label} · ${stamp.format(new Date(entry.createdAt))}`;
  function showStatus(message,loading = false) {
    status.textContent = message;
    status.hidden = !message;
    status.toggleAttribute('data-activity',loading);
  }

  function updateSelected() {
    for (const item of versions.querySelectorAll('button[data-version]')) {
      if (item.dataset.version === left.value) item.setAttribute('aria-current','true');
      else item.removeAttribute('aria-current');
    }
  }

  function renderOptions(previousHead) {
    const oldLeft = left.value, oldRight = right.value;
    const options = ()=>history.map(entry=>new Option(previousLabel(entry),entry.id));
    left.replaceChildren(...options());
    right.replaceChildren(...options());
    const followLatest = oldRight === previousHead && previousHead !== history[0]?.id;
    const latest = history[0]?.id || '';
    left.value = history.some(entry=>entry.id === oldLeft) && !(followLatest && oldLeft === oldRight)
      ? oldLeft : history[1]?.id || latest;
    right.value = history.some(entry=>entry.id === oldRight) && !followLatest ? oldRight : latest;
    left.disabled = right.disabled = !history.length;
    versions.replaceChildren(...history.map((entry,index)=>{
      const row = node('li');
      const item = button('',()=>{
        left.value = entry.id;
        void renderComparison();
      });
      item.dataset.version = entry.id;
      const label = node('span','',entry.label);
      if (index === 0) label.append(node('small','history-latest','Latest'));
      item.append(label,node('time','',stamp.format(new Date(entry.createdAt))));
      row.append(item);
      return row;
    }));
    updateSelected();
  }

  async function getVersion(id) {
    const copies = cached;
    if (!copies.has(id)) copies.set(id,await readVersion(projectId,id));
    return copies.get(id);
  }

  function renderScene(target,entry) {
    target.replaceChildren();
    if (!entry) return;
    const row = node('div','history-diff-titles');
    row.append(node('h3','','Earlier'),node('h3','','Comparison'));
    target.append(row);
    if (entry.first && entry.second && /moved/iu.test(entry.change)) {
      const place = scene=>`Chapter ${scene.chapter} · Scene ${scene.number}`;
      target.append(node('p','history-move form-note',`Moved from ${place(entry.first)} to ${place(entry.second)}.`));
    }
    if (entry.change !== 'Moved') appendProseDiff(target,entry.first?.content || '',entry.second?.content || '',{foldContext:true});
  }

  function renderDiff(before,after) {
    compare.replaceChildren();
    const narrative = isNarrativeProject(before) && isNarrativeProject(after);
    const scenes = narrative ? changedScenes(before,after) : [];
    const records = narrative ? [] : changedModeRecords(before,after);
    const available = narrative ? storyFields : {title:'Title',visuals:'Visuals'};
    const fieldBefore = narrative ? before : {...before,format:before.payload?.medium,structure:before.payload?.graph?.template};
    const fieldAfter = narrative ? after : {...after,format:after.payload?.medium,structure:after.payload?.graph?.template};
    if (!narrative) Object.assign(available,{format:'Script format',structure:'Argument structure'});
    const fields = Object.entries(available).filter(([key])=>!sameValue(fieldBefore[key],fieldAfter[key]));
    compare.append(node('p','history-change-summary',scenes.length || records.length || fields.length
      ? [scenes.length ? `${scenes.length} ${scenes.length === 1 ? 'scene' : 'scenes'} changed` : '',
        records.length ? `${records.length} ${records.length === 1 ? 'item' : 'items'} changed` : '',
        fields.map(([,label])=>label).join(', ')].filter(Boolean).join(' · ')
      : narrative ? 'No manuscript or story-state differences between these versions.' : 'No project differences between these versions.'));
    if (scenes.length) {
      const scene = node('select');
      scene.append(...scenes.map(entry=>new Option(entry.label,String(entry.turn))));
      if (scenes.some(entry=>entry.turn === selectedTurn)) scene.value = String(selectedTurn);
      const target = node('div','history-diff');
      scene.onchange = ()=>{
        selectedTurn = Number(scene.value);
        renderScene(target,scenes.find(item=>item.turn === selectedTurn));
      };
      compare.append(field('Changed scene',scene),target);
      scene.onchange();
    }
    if (records.length) {
      const fieldControl = node('select');
      fieldControl.append(...records.map(entry=>new Option(entry.label,entry.id)));
      if (records.some(entry=>entry.id === selectedRecord)) fieldControl.value = selectedRecord;
      const target = node('div','history-diff');
      fieldControl.onchange = ()=>{
        selectedRecord = fieldControl.value;
        const entry = records.find(item=>item.id === selectedRecord);
        const titles = node('div','history-diff-titles');
        titles.append(node('h3','','Earlier'),node('h3','','Comparison'));
        target.replaceChildren(titles);
        if (entry.from) target.append(node('p','history-move form-note',`Relative position changed from ${entry.from} to ${entry.to}.`));
        if (!sameValue(entry.first,entry.second)) appendProseDiff(target,entry.first,entry.second,{foldContext:true});
        else if (entry.change === 'Edited') target.append(node('p','form-note','The source or its metadata changed.'));
      };
      compare.append(field('Changed item',fieldControl),target);
      fieldControl.onchange();
    }
    if (fields.length) {
      const changes = node('details','history-state-changes');
      changes.append(node('summary','',narrative ? 'Story state changes' : 'Project changes'));
      for (const [key,label] of fields) {
        const value = snapshot=>typeof snapshot[key] === 'string' ? snapshot[key] : JSON.stringify(snapshot[key],null,2) || '';
        const excerpt = text=>text.length > 12000 ? text.slice(0,11999) + '…' : text;
        const diff = node('div','history-diff');
        const titles = node('div','history-diff-titles');
        titles.append(node('h3','','Earlier'),node('h3','','Comparison'));
        diff.append(titles);
        appendProseDiff(diff,excerpt(value(fieldBefore)),excerpt(value(fieldAfter)),{foldContext:true});
        changes.append(node('h4','',label),diff);
      }
      compare.append(changes);
    }
    restore.hidden = projectId === starterStoryId || !left.value || left.value === history[0]?.id;
  }

  async function renderComparison() {
    const currentRequest = ++request;
    updateSelected();
    restore.hidden = true;
    compare.replaceChildren();
    const demo = projectId === starterStoryId;
    if (!history.length) {
      showStatus(demo ? 'This demo has no bundled versions.' : '');
      return;
    }
    if (history.length === 1) {
      showStatus(demo ? 'This demo has one read-only version.' : 'This is your first saved version. Future edits will appear here.');
      return;
    }
    showStatus('Loading comparison…',true);
    try {
      const [before,after] = await Promise.all([getVersion(left.value),getVersion(right.value)]);
      if (currentRequest !== request) return;
      showStatus(demo ? 'The demo’s saved versions are read-only.' : '');
      renderDiff(before,after);
    } catch (failure) {
      if (currentRequest === request) showStatus(failure.message);
    }
  }

  async function refresh() {
    const project = getStory();
    if (!project) return;
    compareScenes.hidden = !isNarrativeProject(project);
    if (projectId !== project.id) {
      projectId = project.id;
      cached = new Map();
      history = [];
      selectedTurn = undefined;
      selectedRecord = undefined;
      compare.replaceChildren();
      restore.hidden = true;
      renderOptions();
    }
    const pending = ++request;
    showStatus('Loading saved versions…',true);
    try {
      const loaded = await readHistory(projectId);
      if (pending !== request) return;
      const previousHead = history[0]?.id;
      history = loaded;
      renderOptions(previousHead);
      await renderComparison();
    } catch (failure) {
      if (pending === request) showStatus(failure.message);
    }
  }

  async function restoreEarlier() {
    const storyId = projectId;
    const entry = history.find(version=>version.id === left.value);
    if (storyId === starterStoryId || !entry) return;
    restore.disabled = true;
    try {
      if (await restoreVersion(storyId,entry) && getStory()?.id === storyId) {
        await refresh();
        if (getStory()?.id === storyId) showStatus('Restored as a new version. Later versions are still available.');
      }
    } catch (failure) {
      if (getStory()?.id === storyId) showStatus(failure.message);
    } finally {
      restore.disabled = false;
    }
  }

  left.onchange = right.onchange = ()=>void renderComparison();
  return {refresh};
}
