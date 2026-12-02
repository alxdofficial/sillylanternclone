import { models } from './models.js';
import { appendProseDiff } from './time-machine.js';

const sampleLimit = 6;
const exercises = [
  ['Rhythm and description','In 80–120 words, describe a room just after someone has left. Let the rhythm suggest why the room feels different.','Description and rhythm'],
  ['Dialogue and subtext','Write two people discussing a misplaced key. One is trying to ask for forgiveness without saying so.','Dialogue with subtext'],
  ['Viewpoint and interiority','Describe one person noticing a familiar object in an unfamiliar place. Stay in that person’s point of view.','Viewpoint and interiority']
];

function element(name,text,cls) {
  const node = document.createElement(name);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(label,cls,handler) {
  const node = element('button',label,cls);
  node.type = 'button';
  if (handler) node.addEventListener('click',handler);
  return node;
}

function label(text,control) {
  const node = element('label',text);
  node.append(control);
  return node;
}

function textArea(value,rows,limit) {
  const input = element('textarea');
  input.value = value || '';
  input.rows = rows;
  input.maxLength = limit;
  return input;
}

function checkbox(checked,text) {
  const input = element('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  const line = element('label',null,'restyle-checkbox');
  line.append(input,document.createTextNode(text));
  return {input,line};
}

function dialog(id,title) {
  const pane = element('dialog',null,'form-dialog restyler-dialog');
  pane.id = id;
  const heading = element('h2',title);
  heading.id = id + 'Title';
  pane.setAttribute('aria-labelledby',heading.id);
  const form = element('form');
  form.onsubmit = event=>event.preventDefault();
  const header = element('header',null,'dialog-top');
  const closeButton = button('Close','button subtle',()=>pane.close());
  header.append(heading,closeButton);
  const body = element('div',null,'dialog-body');
  const footer = element('footer',null,'dialog-actions');
  const status = element('p',null,'restyle-status form-note');
  status.setAttribute('role','status');
  status.hidden = true;
  form.append(header,body,footer);
  pane.append(form);
  document.body.append(pane);
  return {pane,body,footer,status,closeButton};
}

function profileEditor(current) {
  const fragment = document.createDocumentFragment();
  const traits = textArea(current.traits,4,1800);
  const traitLabel = label('Voice traits',traits);
  const {input:approved,line:approval} = checkbox(current.approved,'Approve these traits and eligible samples for Restyler.');
  const samples = element('div',null,'restyle-samples');
  const exercise = element('select');
  exercise.append(new Option('Choose a short writing exercise',''));
  exercises.forEach(([name],index)=>exercise.append(new Option(name,String(index))));
  const sampleRows = [];
  let profileChanged;
  const addSample = button('Add excerpt','button subtle',()=>addRow({}));
  const useExercise = button('Add exercise','button subtle',()=>{
    if (exercise.value === '') return;
    const [name,prompt,purpose] = exercises[Number(exercise.value)];
    addRow({prompt,purpose,purposeOrigin:'exercise',register:name});
    exercise.value = '';
  });

  function refreshCount() {
    for (const [index,row] of sampleRows.entries()) row.legend.textContent = 'Sample ' + (index+1);
    addSample.disabled = sampleRows.length >= sampleLimit;
    useExercise.disabled = sampleRows.length >= sampleLimit;
    if (profileChanged) approved.checked = false;
  }
  function addRow(sample) {
    if (sampleRows.length >= sampleLimit) return;
    const box = element('fieldset',null,'restyle-sample');
    const legend = element('legend');
    const passage = textArea(sample.text,4,2000);
    passage.minLength = 20;
    passage.required = true;
    const purpose = element('input');
    purpose.value = sample.purpose || '';
    purpose.maxLength = 240;
    const register = element('input');
    register.value = sample.register || '';
    register.maxLength = 100;
    const {input:consent,line:consentLabel} = checkbox(sample.allowModel,'Allow this sample to be sent to my selected model.');
    const remove = button('Remove sample','button subtle',()=>{
      sampleRows.splice(sampleRows.indexOf(row),1);
      box.remove();
      refreshCount();
      addSample.focus();
    });
    box.append(legend);
    if (sample.prompt) box.append(element('p',sample.prompt,'form-note'));
    box.append(label(sample.prompt ? 'Your exercise response' : 'Author-owned excerpt',passage),
      label('Purpose',purpose),label('Register or viewpoint',register),consentLabel,remove);
    box.addEventListener('input',()=>{approved.checked = false;});
    samples.append(box);
    const row = {legend,passage,purpose,register,consent,prompt:sample.prompt || '',purposeOrigin:sample.purposeOrigin || 'author'};
    purpose.addEventListener('input',()=>{row.purposeOrigin = 'author';});
    sampleRows.push(row);
    refreshCount();
  }

  for (const sample of current.samples || []) addRow(sample);
  profileChanged = true;
  traits.addEventListener('input',()=>{approved.checked = false;});
  const additions = element('div',null,'restyle-sample-actions');
  additions.append(addSample,label('Writing exercises',exercise),useExercise);
  fragment.append(
    element('p','Use your own excerpts or samples you have permission to share. Only checked samples are sent when you request analysis or use this voice profile.','form-note'),
    traitLabel,approval,samples,additions
  );
  return {
    fragment,
    value() {
      if (sampleRows.some(row=>!row.passage.reportValidity())) return undefined;
      return {traits:traits.value,approved:approved.checked,samples:sampleRows.map(row=>({
        text:row.passage.value,purpose:row.purpose.value,purposeOrigin:row.purposeOrigin,register:row.register.value,prompt:row.prompt,allowModel:row.consent.checked
      }))};
    },
    applySuggestions(result) {
      traits.value = result.traits;
      approved.checked = false;
      for (const {number,purpose} of result.purposes) {
        const row = sampleRows[number-1];
        if (row && !row.purpose.value.trim()) {
          row.purpose.value = purpose;
          row.purposeOrigin = 'inferred';
        }
      }
    }
  };
}

export function createRestyler({getProject,getRevision,save,api,getModel,syncProject}) {
  const profileDialog = dialog('voiceProfileDialog','Voice profile');
  const rewriteDialog = dialog('restyleDialog','Restyle selection');
  let selection;
  let candidate;
  let previewProject;
  let direction;
  let library;
  let request;

  function showStatus(view,message) {
    view.status.textContent = message;
    view.status.hidden = !message;
  }

  async function call(view,project,action,fields,status) {
    if (request) return;
    const controller = new AbortController();
    request = controller;
    view.pane.setAttribute('aria-busy','true');
    const controls = [...view.pane.querySelectorAll('button,input,textarea,select')].filter(node=>!node.disabled && node !== view.closeButton);
    controls.forEach(node=>{node.disabled = true;});
    showStatus(view,status);
    try {
      await save();
      controller.signal.throwIfAborted();
      if (getProject()?.id !== project.id) throw Error('Reopen Restyler in the current project.');
      return await api('/api/restyler',{
        method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        body:JSON.stringify({action,storyId:project.id,revision:getRevision(),...fields})
      });
    } catch (error) {
      if (!controller.signal.aborted) showStatus(view,error.message);
    } finally {
      if (request === controller) request = undefined;
      view.pane.removeAttribute('aria-busy');
      controls.forEach(node=>{node.disabled = false;});
    }
  }

  for (const view of [profileDialog,rewriteDialog]) {
    const abort = ()=>request?.abort();
    view.pane.addEventListener('close',abort);
    view.pane.addEventListener('cancel',abort);
  }

  async function profile() {
    const project = getProject();
    if (!project) return;
    const view = profileDialog;
    const editor = profileEditor(project.restylerProfile || {});
    view.body.replaceChildren(editor.fragment,view.status);
    showStatus(view,'');
    view.footer.replaceChildren(
      button('Suggest voice traits','button subtle',async ()=>{
        const values = editor.value();
        if (!values) return;
        const model = getModel(project);
        if (!model) return showStatus(view,'Choose an Agent model and configure its provider in Settings.');
        const result = await call(view,project,'analyze',{model,profile:values},'Reviewing authorized samples…');
        if (!result || !view.pane.open) return;
        editor.applySuggestions(result);
        showStatus(view,'Review the suggested traits and purposes. Check approval before saving if you want Restyler to use them.');
      }),
      button('Save profile','button primary',async ()=>{
        const values = editor.value();
        if (!values) return;
        const result = await call(view,project,'profile',{profile:values},'Saving voice profile…');
        if (!result || !view.pane.open) return;
        try {
          await syncProject();
          view.pane.close();
        } catch (error) { showStatus(view,error.message); }
      })
    );
    view.pane.showModal();
  }

  function previewForm() {
    const view = rewriteDialog;
    const model = getModel(previewProject);
    const modelName = models.find(option=>option.id === model)?.name || model || 'your chosen Agent model';
    const directions = textArea(direction,3,1000);
    directions.placeholder = 'Make the action feel more immediate.';
    const referenceToggle = checkbox(library !== false,'Use matching structure cards from the Library.');
    view.body.replaceChildren(
      element('p',`Restyler revises only your selected passage. It uses ${modelName} with nearby eligible context and approved voice samples.`,'form-note'),
      label('Direction for the Agent',directions),referenceToggle.line,view.status);
    view.footer.replaceChildren(button('Preview restyle','button primary',async ()=>{
      if (!model) return showStatus(view,'Choose an Agent model and configure its provider in Settings.');
      direction = directions.value;
      library = referenceToggle.input.checked;
      const result = await call(view,previewProject,'preview',{model,selection,direction,useLibrary:library},'Preparing and checking the restyle…');
      if (!result || !view.pane.open) return;
      candidate = result;
      candidateForm();
    }));
  }

  function candidateForm() {
    const view = rewriteDialog;
    showStatus(view,'');
    const comparison = element('div',null,'history-diff restyle-comparison');
    const headings = element('div',null,'history-diff-titles');
    headings.append(element('h3','Original'),element('h3','Candidate'));
    comparison.append(headings);
    appendProseDiff(comparison,candidate.before,candidate.after);
    const purposeMap = element('section',null,'restyle-purpose');
    const moves = element('ol');
    moves.append(...candidate.purpose.moves.map(move=>element('li',move)));
    purposeMap.append(element('h3','Passage purpose'),element('p',candidate.purpose.intent),moves);
    const validation = element('section',null,'restyle-purpose');
    validation.append(element('h3','Meaning check'));
    if (candidate.issues.length) {
      const list = element('ul');
      list.append(...candidate.issues.map(issue=>element('li',(issue.severity === 'blocking' ? 'Fix before applying · ' : '') + issue.observation)));
      validation.append(list);
    } else validation.append(element('p','No changes to established facts were flagged. Review the candidate before applying.','form-note'));
    if (candidate.references?.length) {
      const notes = element('ul');
      notes.append(...candidate.references.map(title=>element('li',title)));
      purposeMap.append(element('h4','Library structures consulted'),notes);
    }
    const corrections = element('section',null,'restyle-purpose');
    corrections.append(element('h3','Correct one sentence'));
    const sentence = element('select');
    sentence.append(new Option('Choose a sentence',''));
    candidate.sentences.forEach(({text},i)=>{
      sentence.append(new Option(`${i+1}. ${text.length > 105 ? text.slice(0,105)+'…' : text}`,String(i)));
    });
    const correction = textArea('',2,1400);
    const choice = element('select');
    choice.append(new Option('Describe a correction for the Agent','instruction'),new Option('Enter the replacement sentence','replacement'));
    const directionLabel = label('Correction',correction);
    correction.placeholder = 'Keep the original count of lanterns.';
    choice.onchange = ()=>{
      correction.value = '';
      correction.maxLength = choice.value === 'replacement' ? 1400 : 1000;
      correction.placeholder = choice.value === 'replacement' ? 'Write the exact replacement sentence.' : 'Keep the original count of lanterns.';
    };
    const fix = button('Check correction','button subtle',async ()=>{
      if (sentence.value === '' || !correction.value.trim()) return showStatus(view,'Choose a sentence and enter a correction.');
      const {start,end} = candidate.sentences[Number(sentence.value)];
      const result = await call(view,previewProject,'correct',{id:candidate.id,candidateRevision:candidate.revision,start,end,
        ...(choice.value === 'replacement' ? {replacement:correction.value} : {direction:correction.value})
      },'Checking the corrected candidate…');
      if (!result || !view.pane.open) return;
      candidate = result;
      candidateForm();
    });
    corrections.append(label('Candidate sentence',sentence),label('Correction method',choice),directionLabel,fix);
    view.body.replaceChildren(comparison,purposeMap,validation,corrections,view.status);
    const apply = button('Apply as new take','button primary',async ()=>{
      const result = await call(view,previewProject,'apply',{id:candidate.id,candidateRevision:candidate.revision},'Saving a new take…');
      if (!result || !view.pane.open) return;
      try {
        await syncProject();
        view.pane.close();
      } catch (error) { showStatus(view,error.message); }
    });
    apply.disabled = candidate.issues.some(issue=>issue.severity === 'blocking');
    view.footer.replaceChildren(button('Start over','button subtle',()=>{ candidate = undefined; previewForm(); }),apply);
    view.body.scrollTop = 0;
  }

  function open(ref) {
    previewProject = getProject();
    if (!previewProject) return;
    selection = ref;
    candidate = direction = undefined;
    library = true;
    showStatus(rewriteDialog,'');
    previewForm();
    rewriteDialog.pane.showModal();
  }

  return {open,profile};
}
