const stopWords = new Set(
  'a an and are as at be but by can could do for from give had has have how i in into is it me my of on or our some that the their them there these this those to use want was were what when where which who will with would write you your'.split(' ')
);

const concepts = [
  ['viewpoint','perspective','pov','focalization'],
  ['subtext','deflection','evasion','unspoken'],
  ['foreshadowing','foreshadow','plant','planted','setup'],
  ['payoff','callback','pay','echo'],
  ['opening','beginning','hook','start'],
  ['tension','suspense','escalation','pressure'],
  ['flashback','memory','chronology'],
  ['rebuttal','reviewer','reviewers','response'],
  ['generalize','generalization','generalise','scope','transfer','external'],
  ['synthesis','synthesize','synthesise','literature'],
  ['ablation','component','factorial'],
  ['uncertainty','interval','confidence','imprecision','inconclusive'],
  ['significance','importance','relevance'],
  ['wardrobe','costume','clothing'],
  ['blocking','movement','orientation','position'],
  ['standby','stand-by','cue'],
  ['stage','theatre','theater','theatrical'],
  ['fountain','screenplay','screenwriting','film','script'],
  ['prop','props','object'],
  ['handoff','custody','transfer','holder'],
  ['transition','cut','prelap','crosscut']
];

const aliases = new Map();
for (const group of concepts) {
  for (const word of group) {
    aliases.set(word, [...new Set([...(aliases.get(word) || []), ...group.filter(candidate=>word !== candidate)])]);
  }
}

function normalize(value) {
  return String(value ?? '').toLowerCase().normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu,'$1')
    .normalize('NFC').replace(/[‘’']/gu,'');
}

function terms(value) {
  const words = normalize(value).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  return [...new Set(words.filter(word=>!stopWords.has(word)))];
}

const fields = [
  ['title',8], ['intent',7], ['tags',5], ['purpose',3], ['structure',3], ['venue',6], ['level',5],
  ['audience',4], ['form',4], ['status',1], ['acceptedAt',3], ['source',1], ['excerpt',1]
];

export function createTemplateIndex(cards) {
  const postings = new Map();
  cards.forEach((card,index)=>{
    for (const [key,weight] of fields) {
      const value = Array.isArray(card[key]) ? card[key].join(' ') : card[key];
      for (const word of terms(value)) {
        const list = postings.get(word) || new Map();
        list.set(index,Math.max(weight,list.get(index) || 0));
        postings.set(word,list);
      }
    }
  });
  const prefixes = new Map();
  const initials = new Map();
  for (const word of [...postings.keys()].sort()) {
    const key = word.slice(0,3);
    const prefix = prefixes.get(key) || [];
    prefix.push(word);
    prefixes.set(key,prefix);
    const initial = initials.get(word[0]) || [];
    initial.push(word);
    initials.set(word[0],initial);
  }
  return {cards,postings,prefixes,initials};
}

function oneEdit(first,second) {
  if (Math.abs(first.length - second.length) > 1) return false;
  if (first.length > second.length) return oneEdit(second,first);
  let offset = 0;
  while (offset < first.length && first[offset] === second[offset]) offset++;
  if (first.length !== second.length) return first.slice(offset) === second.slice(offset + 1);
  return first.slice(offset + 1) === second.slice(offset + 1) ||
    first[offset] === second[offset + 1] && first[offset + 1] === second[offset] &&
      first.slice(offset + 2) === second.slice(offset + 2);
}

function variants(word,index) {
  const values = new Map([[word,1]]);
  const singular = word.length > 4 && word.endsWith('s') ? word.slice(0,-1) : '';
  if (singular) values.set(singular,.9);
  for (const related of aliases.get(singular || word) || []) values.set(related,.45);
  if (word.length >= 3 && !index.postings.has(word)) {
    const related = (index.prefixes.get(word.slice(0,3)) || []).filter(candidate=>candidate.startsWith(word)).slice(0,16);
    for (const candidate of related) values.set(candidate,Math.max(values.get(candidate) || 0,.65));
    if (!related.length && word.length >= 5 && ![...values.keys()].some(term=>index.postings.has(term))) {
      const near = (index.initials.get(word[0]) || []).filter(candidate=>oneEdit(word,candidate)).slice(0,6);
      for (const candidate of near) values.set(candidate,.4);
    }
  }
  return values;
}

function eligible(card,{mode,form,intent}) {
  return (!mode || card.mode === mode) && (!form || card.form === form) && (!intent || card.intent === intent);
}

export function rankTemplates(index,{mode,form,intent,query = ''},companion) {
  const filters = {mode,form,intent};
  const words = terms(query).slice(0,32);
  if (!words.length) {
    if (String(query).trim()) return [];
    return index.cards.filter(card=>eligible(card,filters)).map(card=>({card,score:0,matches:[]}));
  }
  const scores = new Map();
  for (const word of words) {
    const strongMatches = new Map();
    for (const [related,boost] of variants(word,index)) {
      const list = index.postings.get(related);
      if (!list) continue;
      // Use one corpus size for the public and caller-scoped private rankings.
      const documents = index.cards.length + (companion?.cards.length || 0);
      const frequency = list.size + (companion?.postings.get(related)?.size || 0);
      const rarity = Math.log(1 + (documents + 1) / (frequency + 1));
      for (const [id,weight] of list) {
        if (!eligible(index.cards[id],filters)) continue;
        const score = boost * rarity * weight;
        if (score > (strongMatches.get(id)?.score || 0)) strongMatches.set(id,{score,matched:related});
      }
    }
    for (const [id,match] of strongMatches) {
      const current = scores.get(id) || {score:0,matches:[]};
      current.score += match.score;
      current.matches.push(match.matched);
      scores.set(id,current);
    }
  }
  const phrase = words.join(' ');
  return [...scores].map(([id,match])=>{
    const card = index.cards[id];
    const exactPhrase = words.length > 1 && [card.title,card.intent,card.tags]
      .some(value=>terms(value).join(' ').includes(phrase));
    return {card,matches:[...new Set(match.matches)],score:match.score + (exactPhrase ? 8 : 0)};
  }).sort((first,second)=>second.score - first.score);
}
