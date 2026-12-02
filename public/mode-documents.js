export function moveDocumentItem(items, id, offset) {
  const index = items.findIndex(item=>item.id === id);
  const to = index + offset;
  if (index < 0 || !Number.isInteger(offset) || !offset || to < 0 || to >= items.length) return items;
  const next = [...items];
  const [moved]=next.splice(index,1);
  next.splice(to,0,moved);
  return next;
}

function partition(items, isBoundary) {
  const entries = [];
  const lead = [];
  let group;
  for (const item of items) {
    if (isBoundary(item)) {
      group = {id:item.id,title:item.text,items:[]};
      entries.push(group);
    }
    (group?.items ?? lead).push(item);
  }
  return {lead,entries};
}

export function scriptOrganization(elements) {
  const acts = partition(elements,item=>item.type === 'act');
  const initial = {id:null,title:'Before the first act',items:acts.lead};
  return [initial,...acts.entries].map(act=>({
    ...act,...partition(act.items,item=>item.type === 'scene')
  }));
}

export function moveScriptGroup(elements, type, id, offset) {
  const [initial,...acts] = scriptOrganization(elements);
  if (type === 'act') {
    const next = moveDocumentItem(acts,id,offset);
    return next === acts ? elements : [initial,...next].flatMap(act=>act.items);
  }
  if (type !== 'scene') return elements;
  const groups = [initial,...acts];
  const act = groups.find(item=>item.entries.some(scene=>scene.id === id));
  if (!act) return elements;
  const next = moveDocumentItem(act.entries,id,offset);
  if (next === act.entries) return elements;
  return groups.flatMap(item=>item === act ? [...item.lead,...next.flatMap(scene=>scene.items)] : item.items);
}

export const documentNode = (tag, text, className) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

export function createModeBook({title,entries,empty,script}) {
  const article = documentNode('article',undefined,'mode-book book-paper');
  if (script) article.dataset.script = '';
  article.append(documentNode('h1',title));
  if (!entries.length) {
    article.append(documentNode('p',empty,'form-note'));
    return article;
  }
  const outline = documentNode('nav',undefined,'mode-book-outline');
  outline.setAttribute('aria-label',script ? 'Script sections' : 'Paper sections');
  const outlineEntries = documentNode('ol');
  for (const entry of entries) {
    const heading = ['section','act','scene'].includes(entry.type);
    const row = documentNode(entry.type === 'section' ? 'section' : heading ? 'h2' : 'p',
      entry.type === 'section' ? undefined : entry.title ?? entry.text);
    if (script) row.dataset.scriptType = entry.type;
    if (entry.type === 'section') {
      row.append(documentNode('h2',entry.title));
      for (const paragraph of (entry.text || '').trim().split(/\r?\n(?:[\t ]*\r?\n)+/u)) {
        if (paragraph) row.append(documentNode('p',paragraph));
      }
    }
    if (heading) {
      row.id = 'mode-book-' + entry.id;
      row.dataset.modeBookId = entry.id;
      row.tabIndex = -1;
      const link = documentNode('button',entry.title ?? entry.text,'text-button');
      link.type = 'button';
      link.onclick = ()=>{ row.scrollIntoView({block:'start'}); row.focus({preventScroll:true}); };
      const item = documentNode('li');
      item.append(link);
      outlineEntries.append(item);
    }
    article.append(row);
  }
  if (outlineEntries.childElementCount > 1) {
    const contents = documentNode('details');
    contents.append(documentNode('summary','Contents'),outlineEntries);
    outline.append(contents);
    article.children[0].after(outline);
  }
  return article;
}

export function organizerRows(entries, {move,open}) {
  const list = documentNode('ol',undefined,'mode-organizer-list');
  let dragged;
  const clearDrag=()=>{
    list.querySelector('[data-dragging]')?.removeAttribute('data-dragging');
    list.querySelector('[data-drop]')?.removeAttribute('data-drop');
    dragged=undefined;
  };
  entries.forEach((entry,index)=>{
    const row = documentNode('li');
    row.dataset.organizerId = entry.id;
    const name = documentNode('button',entry.title,'text-button mode-organizer-title');
    name.type = 'button';
    name.onclick = ()=>open(entry.id);
    const grip=documentNode('span','⠿','mode-organizer-grip');
    grip.draggable=entries.length > 1;
    grip.setAttribute('aria-hidden','true');
    grip.ondragstart=event=>{
      dragged=index;
      row.dataset.dragging='';
      event.dataTransfer.effectAllowed='move';
      event.dataTransfer.setData('text/plain',entry.id);
    };
    grip.ondragend=clearDrag;
    const after=event=>{
      const rect=row.getBoundingClientRect();
      return event.clientY > rect.top + rect.height/2;
    };
    row.ondragover=event=>{
      if (dragged === undefined || dragged === index) return;
      event.preventDefault();
      event.dataTransfer.dropEffect='move';
      list.querySelector('[data-drop]')?.removeAttribute('data-drop');
      row.dataset.drop=after(event) ? 'after' : 'before';
    };
    row.ondragleave=event=>{
      if (!row.contains(event.relatedTarget)) row.removeAttribute('data-drop');
    };
    row.ondrop=event=>{
      if (dragged === undefined || dragged === index) return;
      event.preventDefault();
      const origin=dragged;
      const next=index + Number(after(event)) - Number(origin < index);
      clearDrag();
      if (origin !== next) move(entries[origin].id,next-origin);
    };
    const actions = documentNode('span',undefined,'mode-organizer-controls');
    for (const [offset,label] of [[-1,'Move earlier'],[1,'Move later']]) {
      const control = documentNode('button',label,'text-button');
      control.type = 'button';
      control.setAttribute('aria-label',label + ': ' + entry.title);
      control.disabled = offset < 0 ? index === 0 : index === entries.length - 1;
      control.onclick = ()=>move(entry.id,offset);
      actions.append(control);
    }
    row.append(grip,name,actions);
    list.append(row);
  });
  return list;
}
