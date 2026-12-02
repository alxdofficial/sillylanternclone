// Drafts belong to this open Studio session, independently of project revisions.
const projects = new Map();

export function inlineDrafts(mode,projectId) {
  const key=JSON.stringify([mode,projectId]);
  if (!projects.has(key)) projects.set(key,new Map());
  const records=projects.get(key);
  return {
    latest:()=>Array.from(records.keys()).at(-1),
    has:id=>records.has(id),
    clear:id=>records.delete(id),
    finishSave(id,submitted) {
      const latest=records.get(id);
      if (!latest || Object.keys(submitted).every(key=>latest.values[key]===submitted[key])) {
        records.delete(id);
        return true;
      }
      latest.base={...submitted};
      return false;
    },
    confirmSave(id,current) {
      const draft=records.get(id);
      if (!draft || !Object.entries(current).some(([key,value])=>value!==draft.base[key])) return true;
      return window.confirm('The saved version changed while this draft was open. Replace the newer saved version with your draft?');
    },
    bind(id,fields,indicator) {
      const saved=Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value]));
      const draft=records.get(id);
      const base=draft?.base || saved;
      const changed=Object.keys(saved).some(key=>saved[key]!==base[key]);
      if (changed) {
        indicator.textContent='Unsaved draft · The saved version has changed.';
        const compare=document.createElement('details');
        const summary=document.createElement('summary');
        summary.textContent='View current saved version';
        const current=document.createElement('pre');
        current.style.whiteSpace='pre-wrap';
        current.textContent=Object.values(saved).join('\n\n');
        compare.append(summary,current);
        indicator.append(compare);
      }
      const refresh=()=>{ indicator.hidden=!records.has(id); };
      for (const [key,input] of Object.entries(fields)) {
        if (draft) input.value=draft.values[key];
        if (draft?.field===key && draft.start!=null && input.setSelectionRange) {
          input.setSelectionRange(draft.start,draft.end,draft.direction);
        }
        const capture=()=>{
          const values=Object.fromEntries(Object.entries(fields).map(([name,control])=>[name,control.value]));
          if (Object.keys(values).every(name=>values[name]===saved[name])) records.delete(id);
          else {
            records.delete(id);
            records.set(id,{values,base,field:key,start:input.selectionStart,end:input.selectionEnd,direction:input.selectionDirection});
          }
          refresh();
        };
        for (const event of ['input','change','select','keyup','pointerup','focusout']) input.addEventListener(event,()=>{
          if (input.isConnected) capture();
        });
      }
      refresh();
    }
  };
}
