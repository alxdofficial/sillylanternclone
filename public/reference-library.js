import { expandedTemplates } from './template-corpus.js';
import { createTemplateIndex, rankTemplates } from './template-search.js';

const entries = [
  ['narrative','Reveal through a small change','Delay a reveal until the reader notices what is out of place.',
    ['Establish a routine','Change one familiar detail','Let the character react before naming the cause'],
    'Each morning the bakery door stuck. Today it swung inward before Ruth touched it. She took her key out of the lock and stepped back.','reveal suspense clue viewpoint'],
  ['narrative','Bring back an ordinary object','Pay off a setup by giving a familiar object a new use.',
    ['Introduce the object in use','Let it fall out of focus','Give it a consequential second use'],
    'The chalk had been for the thaw dates. With the radio dead, Elin used the same stub to leave arrows on the stones.','setup payoff object foreshadow'],
  ['narrative','Let dialogue carry subtext','Show that two characters want different things without stating either motive directly.',
    ['Give the exchange a practical subject','Let one person answer an adjacent question','End on the consequential choice'],
    '“You left your boots.” Jo looked at the dry pair beside the door. “Keep them until Monday.” Neither of them lived there on Mondays.','dialogue subtext tension voice'],
  ['academic','Qualify a measured result','Interpret a comparison and state the boundary beyond which the data do not support it.',
    ['State the tested comparison','Interpret why it matters','Name the untested condition'],
    'The guided procedure reduced setup time in the controlled trial. This supports its use for first-time setup with the tested device. We have yet to measure setup after participants change devices.','result scope limitation comparison discussion uncertainty'],
  ['academic','Move from prior work to a question','Use a documented gap to motivate a precise research question.',
    ['Define what prior work establishes','Identify an unresolved case','State the question the study can answer'],
    'Existing measurements characterize the bench setup. Field logs introduce gaps that the bench protocol does not capture. We ask how the estimate changes when those gaps occur.','introduction gap related-work hypothesis research question'],
  ['academic','Explain an unexpected outcome','Separate observation, interpretation, and a remaining alternative.',
    ['Describe the observed result','Offer a bounded explanation','Name the competing account and a discriminating test'],
    'The effect weakened in the second session. Familiarity with the task is one possible explanation. Repeating the session with a different task would help distinguish familiarity from fatigue.','results discussion interpretation validity confound'],
  ['theatrical','Change who controls the scene','Use an interruption to shift the person who can make the decision.',
    ['Establish the pending decision','Add an interruption with a concrete consequence','End with a new person taking action'],
    'INT. COMMUNITY HALL — NIGHT\n\nAda raises the motion. A drop lands on the ballot box. The caretaker puts a bucket where the box stood.\n\nCARETAKER\nWe vote downstairs.','screenplay blocking interruption cue pacing'],
  ['theatrical','Anchor a stage cue','Give the crew a clear standby and an unambiguous line or action for GO.',
    ['Locate the standby on an earlier cue','Attach GO to a specific action','State the visible change'],
    'Stand by LX 12 on Tess’s entrance. GO when she sets the key on the windowsill. The stairwell goes dark.','stage lighting standby go cue prompt book'],
  ['theatrical','Record a continuity handoff','Tie a prop change to a visible action and its next required state.',
    ['Identify the starting holder and condition','Mark the exact action that changes it','Carry the updated state to the next story scene'],
    'Mina hands the sealed envelope to Jo. Jo breaks the wax before leaving. In the next scene, Jo enters with the opened envelope.','prop wardrobe continuity breakdown set condition']
];

const exampleTypes = [
  ['Routine','Anomaly','Character reaction'],
  ['Setup','Delay','Payoff'],
  ['Practical topic','Evasion','Decision'],
  ['Result','Interpretation','Scope limit'],
  ['Prior work','Research gap','Question'],
  ['Observation','Hypothesis','Follow-up test'],
  ['Pending decision','Interruption','Shift in control'],
  ['Standby trigger','GO trigger','Cue effect'],
  ['Starting holder','State change','Next-scene requirement']
];

const placement = [
  ['Reveal','Short story'], ['Setup and payoff','Short story'], ['Dialogue','Short story'],
  ['Claim and scope','Research paper'], ['Literature synthesis','Literature review'], ['Results','Research paper'],
  ['Beats','Screenplay'], ['Cue writing','Stage play'], ['Continuity','Screenplay']
];

const cards = entries.map(([mode,title,purpose,structure,excerpt,tags],index)=>({
  id:'studio-example-' + (index+1),mode,title,purpose,structure,excerpt,tags,
  source:'Original Story Studio example',sourceVersion:1,intent:placement[index][0],form:placement[index][1],
  nodes:structure.map((text,i)=>({id:String(i),title:exampleTypes[index][i],text})),
  edges:structure.slice(1).map((_,i)=>({from:String(i),to:String(i+1),kind:'leads to'}))
}));

const makeArgumentCard = (id,title,purpose,excerpt,venue,level,nodes,edges) => ({
  id,mode:'academic',title,purpose,excerpt,venue,level,source:'Original Story Studio example',sourceVersion:1,
  form:id === 'systems-paper' ? 'Research paper' : 'Essay',intent:id === 'systems-paper' ? 'Methods' : 'Argument',
  structure:nodes.map(([, ,title])=>title),
  nodes:nodes.map(([id,kind,title,text])=>({id,kind,title,text})),
  edges:edges.map(([from,to,kind])=>({from,to,kind}))
});

const argumentReferenceCards = [
  makeArgumentCard('systems-paper','Empirical systems paper',
    'Trace a real application problem through the evidence, core insights, and design choices it motivates.',
    'Field technicians need to verify whether a wearable sensor is attached correctly while their hands are occupied. Earlier prototypes displayed a status light, which technicians could not see under a sleeve. In a bench trial, participants missed this confirmation during simulated repairs. Interviews also indicated that technicians could feel a brief vibration through their gloves. We added a single pulse on successful attachment. In an ablation holding the mount and instructions constant, removing the pulse increased missed confirmations in the bench task.',
    'HCI and systems research archetype','Graduate research',[
      ['scenario','scenario','Application scenario','Technicians verify sensor attachment during hands-on repairs.'],
      ['challenge','challenge','Challenge','Sleeves hide the status light.'],
      ['prior','related-work','Related work','Earlier prototypes confirm attachment with a visible light.'],
      ['observation','preliminary-result','Preliminary result','Participants missed the visual confirmation during a simulated repair.'],
      ['insight','insight','Core insight','Confirmation needs a signal technicians can perceive without looking.'],
      ['component','design-component','Design component','One vibration pulses on successful attachment.'],
      ['interview','design-interview','Design interview','Technicians reported feeling a brief vibration through their gloves.'],
      ['ablation','ablation','Ablation','Compare the same mount and instructions with the pulse enabled and disabled.'],
      ['result','result','Ablation result','Removing the pulse increased missed confirmations in the bench task.']
    ],[
      ['scenario','challenge','raises'],['prior','challenge','addresses'],['observation','challenge','informs'],
      ['observation','insight','supports'],['insight','challenge','addresses'],['insight','component','motivates'],
      ['interview','component','informs'],['ablation','component','tests'],['ablation','challenge','addresses'],
      ['result','ablation','supports'],['result','insight','supports']
    ]),
  makeArgumentCard('argumentative-essay','Point, evidence, significance',
    'Connect each point to what supports it and explain why it matters for the argument.',
    'The library should stay open an hour later on school nights. The student council’s timetable shows that two of the three after-school buses arrive after the library currently closes. A later closing would give students on those routes time to use the same study resources as students who live nearby.',
    'General essay archetype','Secondary school to undergraduate',[
      ['point','point','Point','The library should stay open an hour later on school nights.'],
      ['evidence','evidence','Evidence','Two of three after-school buses arrive after the current closing time.'],
      ['significance','significance','Significance','Later hours would give students on those routes access to the same study resources.']
    ],[['evidence','point','supports'],['point','significance','motivates'],['evidence','significance','informs']])
];

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

export function validReferenceSkeletons(records) {
  if (!Array.isArray(records) || records.length > 100) return false;
  const bounded = (text,length)=>typeof text === 'string' && text.length <= length;
  const identifier = value=>bounded(value,100) && /^[a-z0-9][a-z0-9-]*$/i.test(value);
  return new Set(records.map(record=>record?.id)).size === records.length && records.every(record=>{
    if (!identifier(record?.id) || !bounded(record.title,160) || !record.title.trim() ||
        !bounded(record.description,1000) || (record.excerpt !== undefined && !bounded(record.excerpt,6000)) || !bounded(record.source,300) || !bounded(record.venue,160) ||
        !bounded(record.level,160) || !['Unsubmitted','Submitted','Accepted','Published','Classroom'].includes(record.status) ||
        !bounded(record.acceptedAt,10) || record.acceptedAt && !validDate(record.acceptedAt) ||
        !Array.isArray(record.nodes) || record.nodes.length === 0 || record.nodes.length > 200 ||
        !Array.isArray(record.edges) || record.edges.length > 400) return false;
    const ids = new Set(record.nodes.map(node=>node?.id));
    return ids.size === record.nodes.length &&
      record.nodes.every(node=>identifier(node?.id) && bounded(node.title,160) && bounded(node.kind,80) && bounded(node.text,6000)) &&
      record.edges.every(edge=>ids.has(edge?.from) && ids.has(edge.to) && edge.from !== edge.to &&
        bounded(edge.kind,80) && (edge.text === undefined || bounded(edge.text,6000)));
  });
}

const publicCards = [...cards,...argumentReferenceCards,...expandedTemplates];
const publicIndex = createTemplateIndex(publicCards);

function personalCards(records) {
  return records.map(card=>({...card,mode:'academic',purpose:card.description,form:'Saved Template',
    structure:card.nodes.map(node=>node.title),saved:true}));
}

function searchIndexes(filters,limit,personalIndex) {
  const publicResults = rankTemplates(publicIndex,filters,personalIndex);
  const personalResults = personalIndex ? rankTemplates(personalIndex,filters,publicIndex) : [];
  return [...publicResults,...personalResults].sort((a,b)=>b.score-a.score)
    .slice(0,Math.max(0,Math.min(200,Math.trunc(limit))))
    .map(({card,matches})=>structuredClone(matches.length ? {...card,matches} : card));
}

export function searchReferenceCards({mode,form,intent,query = '',limit = 3,savedCards = []} = {}) {
  // Private templates stay in the caller's scope. Restyler uses only the shared original examples.
  const personalIndex = savedCards.length ? createTemplateIndex(personalCards(savedCards)) : undefined;
  return searchIndexes({mode,form,intent,query},limit,personalIndex);
}

function element(tag,text,cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

export function mountReferenceLibrary(dialog,{getSavedCards,editCard}) {
  const input = dialog.querySelector('input[type="search"]');
  const mode = dialog.querySelector('select');
  const results = dialog.querySelector('[data-reference-results]');
  const filters = dialog.querySelector('.reference-facets');
  const refinements = filters.closest('details');
  const narrow = matchMedia('(max-width: 560px)');
  const compare = element('section',null,'reference-comparison');
  compare.setAttribute('aria-label','Template comparison');
  results.before(compare);
  const status = element('p',null,'form-note reference-status');
  status.setAttribute('role','status');
  results.before(status);
  let visible = 10, personalIndex;
  const selected = new Map();

  function facet(name) {
    const label = element('label',name);
    const select = element('select');
    label.append(select);
    filters.append(label);
    select.addEventListener('change',resetResults);
    return select;
  }
  const form = facet('Form');
  const intent = facet('Purpose');

  function refreshFacets() {
    const available = [...publicCards,...(personalIndex?.cards || [])].filter(card=>!mode.value || card.mode === mode.value);
    for (const [key,select,placeholder] of [['form',form,'All forms'],['intent',intent,'All purposes']]) {
      const previous = select.value;
      const options = [...new Set(available.map(card=>card[key]).filter(Boolean))].sort();
      select.replaceChildren(new Option(placeholder,''),...options.map(option=>new Option(option,option)));
      if (options.includes(previous)) select.value = previous;
    }
  }
  function renderCard(card,{comparison = false,preview = false} = {}) {
    const item = element('article',null,'reference-card');
    item.append(element('h3',card.title),element('p',card.purpose));
    if (card.matches?.length && !comparison) {
      item.append(element('p',`Matched ${card.matches.slice(0,4).join(', ')}`,'form-note'));
    }
    const passage = element('details');
    passage.open = comparison || preview;
    passage.append(element('summary','Example writing'));
    if (card.excerpt) passage.append(element('blockquote',card.excerpt));
    else passage.append(element('p','No example passage has been added. See the structure for saved node text.','form-note'));
    const structure = element('details');
    structure.append(element('summary','View structure'));
    const nodes = element('dl',null,'reference-metadata');
    const labels = new Map(card.nodes.map(node=>[node.id,node.title]));
    for (const node of card.nodes) nodes.append(element('dt',node.title),element('dd',node.text || node.kind));
    structure.append(nodes);
    if (card.edges.length) {
      const edges = element('ul',null,'reference-structure');
      for (const edge of card.edges) {
        const link = `${labels.get(edge.from)} → ${labels.get(edge.to)} · ${edge.kind}`;
        edges.append(element('li',edge.text ? `${link} · ${edge.text}` : link));
      }
      structure.append(edges);
    }
    const metadata = element('dl',null,'reference-metadata');
    for (const [term,value] of [
      ['Source',card.source],['Form',card.form],['Purpose',card.intent],
      ['Venue or fit',card.venue],['Education level',card.level],['Status',card.status],['Accepted',card.acceptedAt]
    ]) if (value) metadata.append(element('dt',term),element('dd',value));
    item.append(passage,structure,metadata);
    if (card.saved && !comparison) {
      const action = element('button','Edit Template','text-button');
      action.type = 'button';
      action.onclick = ()=>{ dialog.close(); editCard(card.id); };
      item.append(action);
    }
    if (!comparison) {
      const key = (card.saved ? 'saved:' : 'original:') + card.id;
      const toggle = element('button','Compare','text-button');
      toggle.type = 'button';
      toggle.setAttribute('aria-label',`Compare ${card.title}`);
      toggle.setAttribute('aria-pressed',String(selected.has(key)));
      toggle.disabled = !selected.has(key) && selected.size >= 2;
      toggle.dataset.compareTemplate = key;
      toggle.onclick = ()=>{
        if (selected.has(key)) selected.delete(key);
        else selected.set(key,card);
        render();
        if (selected.size === 2) compare.querySelector('h3')?.focus();
        else {
          [...results.querySelectorAll('[data-compare-template]')]
            .find(button=>button.dataset.compareTemplate === key)?.focus();
        }
      };
      item.append(toggle);
    }
    return item;
  }

  function render() {
    const matches = searchIndexes({mode:mode.value,form:form.value,intent:intent.value,query:input.value},200,personalIndex);
    status.textContent = matches.length ? `Showing ${Math.min(visible,matches.length)} of ${matches.length} templates`
      : 'No templates match. Try a different purpose or mode.';
    results.replaceChildren(...matches.slice(0,visible).map((card,index)=>renderCard(card,{preview:index === 0})));
    if (matches.length > visible) {
      const more = element('button','Show more templates','text-button');
      more.type = 'button';
      more.onclick = ()=>{
        const firstNew = visible;
        visible += 10;
        render();
        const heading = results.children[firstNew]?.querySelector('h3');
        if (heading) { heading.tabIndex = -1; heading.focus(); }
      };
      results.append(more);
    }
    compare.replaceChildren();
    if (selected.size) {
      const clear = element('button','Clear comparison','text-button');
      clear.type = 'button';
      clear.onclick = ()=>{ selected.clear(); render(); input.focus(); };
      const title = element('h3',selected.size === 1 ? 'Choose one more template to compare' : 'Comparing two templates');
      title.tabIndex = -1;
      const header = element('header',null,'reference-comparison-header');
      header.append(title,clear);
      compare.append(header);
      if (selected.size === 2) {
        const entries = element('div',null,'reference-comparison-entries');
        entries.append(...[...selected.values()].map(card=>renderCard(card,{comparison:true})));
        compare.append(entries);
      }
    }
  }

  function resetResults() {
    visible = 10;
    render();
  }

  input.addEventListener('input',resetResults);
  mode.addEventListener('change',()=>{
    form.value = '';
    intent.value = '';
    refreshFacets();
    resetResults();
  });
  dialog.addEventListener('close',()=>{
    personalIndex = undefined;
    selected.clear();
  });
  narrow.addEventListener('change',()=>{ refinements.open = !narrow.matches; });
  dialog.querySelector('[data-close-reference]').onclick = ()=>dialog.close();
  return {
    open(projectMode,query = '') {
      mode.value = ['academic','theatrical','narrative'].includes(projectMode) ? projectMode : '';
      form.value = '';
      intent.value = '';
      input.value = query;
      refinements.open = !narrow.matches;
      selected.clear();
      const saved = personalCards(getSavedCards());
      personalIndex = saved.length ? createTemplateIndex(saved) : undefined;
      refreshFacets();
      resetResults();
      dialog.showModal();
    }
  };
}
