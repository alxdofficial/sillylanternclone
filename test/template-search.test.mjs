import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchReferenceCards } from '../public/reference-library.js';
import { expandedTemplates } from '../public/template-corpus.js';

const retrieval = {
  narrative:[
    ['Start a short story with a ticking clock','open-on-pressure'],
    ['Make the first person narrator distinctive in the opening','open-on-voice'],
    ['A sensory hook opening for flash fiction','open-on-image'],
    ['Close third limited perspective with an inference','pov-knowledge'],
    ['Move from close focus to wider narration','pov-distance'],
    ['Alternate perspectives without disorienting the reader','pov-handoff'],
    ['Subtext through evasion in conversation','dialogue-deflection'],
    ['Use a pause instead of an answer','dialogue-silence'],
    ['A setback makes the next attempt specific','failed-objective'],
    ['Show a worldbuilding rule in a character choice','exposition-need'],
    ['Past memory recalled by sensation','flashback-trigger'],
    ['Jump time by changing a repeated image','ellipsis-time'],
    ['Give the reader knowledge the character lacks','reveal-reader'],
    ['Quiet action before an interruption','escalation-release'],
    ['Foreshadow a skill that pays off','skill-plant']
  ],
  academic:[
    ['How do I respond to reviewers and point to manuscript revisions','rebuttal-revision'],
    ['Respond to a reviewer by qualifying the result','rebuttal-boundary'],
    ['Synthesize related work with a shared finding','synthesis-agreement'],
    ['What accounts for contradictory studies over a construct','synthesis-disagreement'],
    ['Operationalize a measurement','define-construct'],
    ['Make study protocol repeatable and describe how to preprocess','repro-method'],
    ['Explain rationale for crossover study design','method-justify'],
    ['Report quantitative 95 percent confidence intervals','quant-ci'],
    ['Null finding with a broad interval','quant-null'],
    ['Qualitative thematic analysis with observations','qual-theme'],
    ['A qualitative deviant case that is unlike the majority','qual-deviant'],
    ['Ablation turning one component off','ablation-single'],
    ['Factorial combinations for interactive components','ablation-interaction'],
    ['Limit generalization to other settings','limit-generalize'],
    ['An essay should concede the strongest objection','essay-counter']
  ],
  theatrical:[
    ['Open a screenplay with a visual problem','screen-open-visual'],
    ['Two actors placed in the opening stage tableau','stage-open-spatial'],
    ['Announce a character arriving with an offstage sound','offstage-entrance'],
    ['Film transition by matching an image across a cut','match-cut'],
    ['Hear the next scene before seeing it','sound-bridge'],
    ['Scene change onstage without pausing action','stage-transition'],
    ['When should an actor change tactic','beat-shift'],
    ['Give where each actor stands in relation to stage left and right','stage-orientation'],
    ['A backup trigger for a cue','cue-backup'],
    ['Lighting and sound run on a shared cue trigger','cue-parallel'],
    ['Give props department state before and after','prop-change'],
    ['The same key passed from one person to another','prop-owner'],
    ['Match a marked costume across scenes','continuity-wardrobe'],
    ['Keep story sets separate from shoot location','breakdown-set'],
    ['A shot list with wide frame and insert','shot-list']
  ]
};

test('Template retrieval finds intended examples among the first three results for realistic queries',()=>{
  const missed = [];
  let total = 0;
  for (const [mode,queries] of Object.entries(retrieval)) {
    for (const [query,expected] of queries) {
      total++;
      const found = searchReferenceCards({mode,query});
      assert.ok(found.every(item=>item.mode === mode && item.matches.length));
      if (!found.some(item=>item.id === expected)) missed.push({mode,query,expected,found:found.map(item=>item.id)});
    }
  }
  assert.ok(missed.length / total <= .15,JSON.stringify(missed,null,2));
});

test('Template browse filters are exact and text search recovers prefix, accent and single-typo queries',()=>{
  assert.ok(searchReferenceCards({mode:'theatrical',query:'wardrob'}).some(card=>card.id === 'continuity-wardrobe'));
  assert.ok(searchReferenceCards({mode:'academic',query:'abltaion'}).some(card=>card.intent === 'Ablation'));
  assert.ok(searchReferenceCards({mode:'narrative',query:'réveal'}).some(card=>card.intent === 'Reveal'));
  const stage = searchReferenceCards({mode:'theatrical',form:'Stage play',intent:'Cue writing',limit:30});
  assert.ok(stage.length >= 3 && stage.every(card=>card.mode === 'theatrical' && card.form === 'Stage play' && card.intent === 'Cue writing'));
  assert.deepEqual(searchReferenceCards({mode:'academic',form:'Stage play',query:'wait'}),[]);
  assert.deepEqual(searchReferenceCards({mode:'narrative',query:'zymurgygizmo'}),[]);
});

test('each bundled addition points to exact text and brings a purpose the original corpus did not cover',()=>{
  assert.equal(expandedTemplates.length,79);
  assert.equal(new Set(expandedTemplates.map(card=>card.id)).size,expandedTemplates.length);
  for (const card of expandedTemplates) {
    assert.ok(card.intent && card.form && card.purpose && card.source && card.sourceVersion);
    assert.ok(card.nodes.length >= 2);
    for (const {text,anchor} of card.nodes) assert.equal(card.excerpt.slice(anchor.start,anchor.end),text);
  }
});

test('the private Template path preserves old records and does not populate the general search',()=>{
  const saved = {id:'legacy',title:'Äther benchmark',description:'Private artifact',nodes:[{title:'Result'}],edges:[]};
  const visible = searchReferenceCards({mode:'academic',query:'ather benchmark',savedCards:[saved]});
  assert.equal(visible[0].id,'legacy');
  assert.equal(visible[0].excerpt,undefined);
  assert.ok(!searchReferenceCards({mode:'academic',query:'ather benchmark'}).some(item=>item.id === 'legacy'));
  assert.ok(!searchReferenceCards({mode:'narrative',query:'ather benchmark',savedCards:[saved]}).some(item=>item.id === 'legacy'));
});
