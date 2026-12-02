export const latexLimit = 500_000;
const blockLimit = 32_000;
const documentOpen = /^([\t ]*)\\begin\s*\{document\}/mu;
const documentClose = /^([\t ]*)\\end\s*\{document\}/mu;
const sectionHeading = /^[\t ]*\\(?:section|chapter)\*?(?:\[[^\]\r\n]*\])?\{([^{}\r\n]+)\}[^\S\r\n]*(?:\r?\n|$)/dgmu;
const abstractOpen = /^[\t ]*\\begin\s*\{abstract\}[^\S\r\n]*(?:\r?\n|$)/mu;
const abstractClose = /^[\t ]*\\end\s*\{abstract\}[^\S\r\n]*(?:\r?\n|$)/mu;
const bibliographyStart = /^[\t ]*\\(?:begin\s*\{thebibliography\}|bibliography\s*\{|printbibliography\b)/mu;

export function escapeLatex(text) {
  const commands={'\\':'\\textbackslash{}','{':'\\{','}':'\\}','%':'\\%','$':'\\$','&':'\\&','#':'\\#','_':'\\_','~':'\\textasciitilde{}','^':'\\textasciicircum{}'};
  return text.replace(/[\\{}%$&#_~^]/gu,char=>commands[char]);
}

export function latexEnvelope(title) {
  return {
    before:'\\documentclass[11pt]{article}\n\\usepackage{amsmath,graphicx,booktabs}\n\\title{'+escapeLatex(title)+'}\n\\author{}\n\\date{}\n\\begin{document}\n\\maketitle\n\n',
    after:'\\end{document}\n'
  };
}

function latexHeading(section,newline) {
  return section.prefix ?? '\\section{'+escapeLatex(section.title)+'}'+newline;
}

export function latexSource(payload) {
  if (!payload.latex) return '';
  const newline=/\r\n|\n|\r/u.exec(payload.latex.before)?.[0] || '\n';
  const bodies=(payload.sections || []).map(section=>{
    const suffix=section.suffix || '';
    const separator=section.prefix===undefined ? newline+newline :
      section.text && !/[\r\n]$/u.test(section.text) && !/^[\t ]*[\r\n]/u.test(suffix) ? newline : '';
    return latexHeading(section,newline)+section.text+separator+suffix;
  });
  return payload.latex.before+bodies.join('')+payload.latex.after;
}

export function convertToLatex(payload,title) {
  return {...payload,latex:latexEnvelope(title),
    sections:(payload.sections || []).map(section=>({...section,text:escapeLatex(section.text)}))};
}

function splitBody(body,active) {
  const markers=[...active.matchAll(sectionHeading)].map(match=>({start:match.index,length:match[0].length,
    title:body.slice(...match.indices[1]).trim()}));
  const abstract=abstractOpen.exec(active);
  if (abstract && (markers[0]?.start ?? Infinity)>abstract.index) {
    const start=abstract.index+abstract[0].length;
    const close=abstractClose.exec(active.slice(start));
    if (close && start+close.index<=(markers[0]?.start ?? Infinity)) {
      markers.unshift({start:abstract.index,length:abstract[0].length,title:'Abstract',end:start+close.index});
    }
  }
  if (!markers.length) {
    return {lead:'',blocks:body.trim() ? [{title:'Document body',prefix:'',text:body}] : [],empty:body.trim() ? '' : body};
  }
  const lead=body.slice(0,markers[0].start);
  const blocks=markers.map((marker,index)=>{
    const start=marker.start+marker.length;
    const next=markers[index+1]?.start ?? body.length;
    const tail=marker.end === undefined ? body.slice(start,next).match(/(?:[\t ]*\r?\n)+[\t ]*$/u)?.[0].length || 0 : 0;
    const end=marker.end ?? next-tail;
    return {title:marker.title,prefix:body.slice(marker.start,start),text:body.slice(start,end),
      ...(end<next && {suffix:body.slice(end,next)})};
  });
  if (blocks.some(block=>!block.title || block.title.length>160 || block.text.length>blockLimit)) {
    return {lead:'',blocks:[{title:'Document body',prefix:'',text:body}]};
  }
  return {lead,blocks};
}

export function parseLatex(source,oldSections,createId) {
  if (source.length>latexLimit || /\0/u.test(source)) throw Error('Choose a UTF-8 LaTeX document within the source limit.');
  const active=activeLatex(source);
  const open=documentOpen.exec(active);
  const close=documentClose.exec(active);
  if (!open || !close || close.index<=open.index) throw Error('Include a complete LaTeX document with its own opening and closing document lines.');
  // Put the opening line in the envelope so empty and generated sections start on a new line.
  const remainder=source.slice(open.index+open[0].length);
  const lineEnd=remainder.match(/^[\t ]*(?:%[^\r\n]*)?\r?\n/u)?.[0].length || 0;
  const start=open.index+open[0].length+lineEnd;
  const body=active.slice(start,close.index);
  const bibliography=bibliographyStart.exec(body);
  const tail=bibliography ? start+bibliography.index : close.index;
  const {lead,blocks,empty=''}=splitBody(source.slice(start,tail),active.slice(start,tail));
  if (blocks.some(block=>block.text.length>blockLimit)) throw Error('A LaTeX block exceeds 32,000 characters. Split it with top-level section headings.');
  const previousByIndex=new Map();
  const unused=new Set(oldSections);
  const key=section=>JSON.stringify([section.title,section.prefix ?? '',section.text ?? '',section.suffix ?? '']);
  function matchSections(sectionKey) {
    const previous=Map.groupBy(unused,sectionKey);
    const indices=blocks.map((_,index)=>index).filter(index=>!previousByIndex.has(index));
    for (const [key,positions] of Map.groupBy(indices,index=>sectionKey(blocks[index]))) {
      const matches=previous.get(key);
      if (positions.length===1 && matches?.length===1) {
        previousByIndex.set(positions[0],matches[0]);
        unused.delete(matches[0]);
      }
    }
  }
  matchSections(key);
  matchSections(section=>section.title);
  const sections=blocks.map((block,index)=>({id:previousByIndex.get(index)?.id ?? createId(),...block}));
  return {latex:{before:source.slice(0,start)+lead+empty,after:source.slice(tail)},sections};
}

export function validLatexSection(section) {
  return [section.prefix,section.suffix].every(part=>part===undefined || typeof part==='string' && part.length<=latexLimit) &&
    [section.prefix,section.text,section.suffix].every(part=>part===undefined || !part.includes('\0'));
}

export function validLatexManuscript(payload) {
  if (payload.latex===undefined) return (payload.sections || []).every(section=>section.prefix===undefined && section.suffix===undefined);
  const {before,after}=payload.latex || {};
  if (typeof before!=='string' || typeof after!=='string' || before.length+after.length>latexLimit ||
      !Object.keys(payload.latex).every(key=>key==='before' || key==='after') || [before,after].some(part=>part.includes('\0'))) return false;
  const activeBefore=activeLatex(before);
  return documentOpen.test(activeBefore) && !documentClose.test(activeBefore) && documentClose.test(activeLatex(after)) &&
    (payload.sections || []).every(validLatexSection) && latexSource(payload).length<=latexLimit;
}

export function latexBodyProblem(text) {
  const uncommented=activeLatex(text);
  if (/\x00/u.test(text) || /^[\t ]*(?:~{3}|\x60{3})/mu.test(uncommented)) return 'Return raw LaTeX source without Markdown fences.';
  if (/\\(?:begin|end)\s*\{\s*(?:document|abstract)\s*\}|\\(?:documentclass|usepackage|section|chapter)(?![A-Za-z@])/u.test(uncommented)) {
    return 'Edit only the selected LaTeX body. Keep its wrapper, preamble and top-level headings intact.';
  }
  return '';
}

export function latexReadingText(source) {
  return source
    .replace(/^\s*%[^\n]*$/gmu,'')
    .replace(/\\begin\{(figure\*?|table\*?|tikzpicture|verbatim|thebibliography)\}[^]*?\\end\{\1\}/gu,'')
    .replace(/\\(?:label|pagestyle)\{[^{}]*\}/gu,'')
    .replace(/\\begin\{equation\*?\}([\s\S]*?)\\end\{equation\*?\}/gu,(_,math)=>'\n\n'+math.trim()+'\n\n')
    .replace(/\\begin\{(enumerate|itemize)\}([\s\S]*?)\\end\{\1\}/gu,(_,kind,body)=>{
      let number=0;
      return '\n\n'+body.trim().replace(/\\item\s*/gu,()=>kind==='enumerate' ? (++number)+'. ' : '• ')+'\n\n';
    })
    .replace(/\\(?:subsection|subsubsection|paragraph)\*?\{([^{}]*)\}/gu,'$1\n\n')
    .replace(/\\(?:textbf|textit|emph|texttt|mathrm)\{([^{}]*)\}/gu,'$1')
    .replace(/\\bar\{(\w)\}/gu,'$1̄')
    .replace(/\\times\b/gu,'×')
    .replace(/\\[,;]/gu,' ')
    .replace(/\\(?:cite|citep|citet|ref|eqref)\{([^{}]*)\}/gu,'[$1]')
    .replace(/(?<!\\)~/gu,'\u00a0')
    .replace(/\$([^$\n]+)\$/gu,'$1')
    .replace(/\\([%$&#_{}])/gu,'$1')
    .trim();
}

// Keep offsets aligned with the source while hiding literal text and comments.
function activeLatex(source) {
  return source.replace(/\\begin\s*\{(verbatim\*?|Verbatim|minted|lstlisting|comment)\}[\s\S]*?\\end\s*\{\1\}|\\verb\*?([^\w\s])[^\r\n]*?\2|\\\\|\\%|%[^\r\n]*/gu,
    value=>value.replace(/[^\r\n]/g,' '));
}

function visualCaption(source,active) {
  const start=/\\caption\*?\s*(?:\[[^\]\r\n]*\]\s*)?\{/u.exec(active);
  if (!start) return '';
  const from=start.index+start[0].length;
  let depth=1;
  for (let i=from;i<active.length;i++) {
    if (active[i]==='\\') { i++; continue; }
    if (active[i]==='{') depth++;
    if (active[i]==='}' && --depth===0) return source.slice(from,i)
      .replace(/\\\\|\\%|%[^\r\n]*(?:\r\n|\r|\n)?/gu,match=>match.startsWith('%') ? '' : match)
      .replace(/\s+/gu,' ').trim();
  }
  return '';
}

const referenceCommands=/^(?:ref|pageref|autoref|autopageref|eqref|nameref|vref|vpageref|cref|cpageref|subref|fref|crefrange|cpagerefrange|vrefrange|vpagerefrange|hyperref)$/iu;
const citationCommands=/^(?:cite(?:t|p|alt|alp|author|year|yearpar|num|title|date|url|s|talias|palias)?|(?:paren|text|auto|smart|foot|full|super|footfull|footnote)cite(?:s|text)?|nocite)$/iu;

function latexArgument(source,index,open) {
  while (/\s/u.test(source[index] || '')) index++;
  if (source[index]!==open) return null;
  const close=open==='[' ? ']' : '}';
  let depth=1, braces=0;
  for (let end=index+1;end<source.length;end++) {
    const char=source[end];
    if (char==='\\') {end++; continue;}
    if (open==='[') {
      if (char==='{') braces++;
      if (char==='}') braces--;
      if (braces) continue;
    }
    if (char===open) depth++;
    if (char===close && --depth===0) return {value:source.slice(index+1,end),end:end+1};
  }
  return null;
}

function latexReferenceKeys(source) {
  const active=activeLatex(source);
  const keys={citation:[],reference:[]};
  for (const match of active.matchAll(/\\([a-zA-Z@]+)\*?/gu)) {
    const command=match[1];
    const kind=referenceCommands.test(command) ? 'reference' : citationCommands.test(command) ? 'citation' : null;
    if (!kind) continue;
    let index=match.index+match[0].length;
    if (command==='hyperref') {
      const label=latexArgument(active,index,'[')?.value.trim();
      if (label) keys.reference.push(label);
      continue;
    }
    const multiple=kind==='citation' && /cites$/iu.test(command) || kind==='reference' && /range$/iu.test(command);
    do {
      let option;
      while ((option=latexArgument(active,index,'['))) index=option.end;
      const argument=latexArgument(active,index,'{');
      if (!argument) break;
      if (!/[{}\\]/u.test(argument.value)) keys[kind].push(...argument.value.split(',').map(key=>key.trim()).filter(Boolean));
      index=argument.end;
      // Range commands take exactly two arguments.
      if (kind==='reference') {
        const end=multiple ? latexArgument(active,index,'{') : null;
        if (end?.value.trim()) keys.reference.push(end.value.trim());
        break;
      }
    } while (multiple);
  }
  return keys;
}

export function latexReferences(source) {
  return [...new Set(latexReferenceKeys(source).reference)];
}

export function latexReferenceChanges(before,after) {
  const original=latexReferenceKeys(before), proposed=latexReferenceKeys(after);
  const changes=[];
  for (const kind of ['citation','reference']) {
    const counts=new Map();
    for (const key of original[kind]) counts.set(key,(counts.get(key) || 0)-1);
    for (const key of proposed[kind]) counts.set(key,(counts.get(key) || 0)+1);
    for (const [key,delta] of counts) if (delta) changes.push({kind,key,delta});
  }
  return changes;
}

export function latexPassageOffset(source,quote) {
  const index=source.indexOf(quote);
  const active=activeLatex(quote);
  if (index<0 || source.indexOf(quote,index+1)>=0 || !active.trim()) return undefined;
  if (activeLatex(source).slice(index,index+quote.length)===active) return index;
}

function activeLatexLabels(active) {
  return [...new Set([...active.matchAll(/\\label\s*\{([^{}\r\n]+)\}/gu)].map(match=>match[1].trim()).filter(Boolean))];
}

export function latexLabels(source) {
  return activeLatexLabels(activeLatex(source));
}

// Index common float environments in saved section bodies. Keep the exact LaTeX
// and offsets for a later read. External inputs and custom floats need their source.
export function academicPaperVisuals(payload) {
  if (!payload.latex) return [];
  const visuals=[];
  for (const section of payload.sections || []) {
    const active=activeLatex(section.text);
    let open;
    for (const match of active.matchAll(/\\(begin|end)\s*\{(figure\*?|table\*?)\}/gu)) {
      if (match[1]==='begin') { open=match; continue; }
      if (!open || open[2]!==match[2]) continue;
      const start=open.index,end=match.index+match[0].length;
      const source=section.text.slice(start,end);
      const commands=active.slice(start,end);
      const labels=activeLatexLabels(commands).filter(label=>label.length<=160);
      visuals.push({id:'float:'+section.id+':'+start,kind:match[2].replace('*',''),sectionId:section.id,
        sectionTitle:section.title,start,end,labels,caption:visualCaption(source,commands),source});
      open=undefined;
    }
  }
  return visuals;
}
