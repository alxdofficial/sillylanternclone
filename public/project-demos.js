import { createModeProject } from './project-mode.js';
import { scriptScenes, scriptSignature } from './theatrical.js';
import { stageDemoScript } from './stage-demo.js';
import { academicDemoId, academicDemoPaper, academicDemoSha256 } from './academic-demo-paper.js';
import { parseLatex } from './academic-latex.js';
import { newVisual, visualSource } from './visuals.js';

const theatricalId = 'story-studio-demo-theatrical-v2';

export const modeDemos = Object.freeze([
  {id:academicDemoId,title:'Listening on a Battery Budget',mode:'academic'},
  {id:theatricalId,title:'The Last Light in the Hall',mode:'theatrical',payload:{medium:'stage'}}
]);

export const isModeDemo = id => modeDemos.some(demo=>demo.id === id);

function academicDemo() {
  const title=modeDemos[0].title;
  const anchors=Object.entries({
    abstract:'Abstract',intro:'Introduction',related:'Related Work',design:'Design',
    methods:'Methods',results:'Results',replication:'Replication Procedure',
    discussion:'Discussion',conclusion:'Conclusion',appendix:'Reproducibility appendix'
  }).map(([id,title])=>({id,title}));
  const manuscript=parseLatex(academicDemoPaper,anchors,()=>{ throw Error('Unknown academic demo section.'); });
  const file={id:'paper-source',name:'demo-reference.tex',hash:academicDemoSha256,text:academicDemoPaper};
  function passage(quote) {
    const start=file.text.indexOf(quote);
    if (start<0) throw Error('The demo evidence passage is missing.');
    return {fileId:file.id,hash:file.hash,start,end:start+quote.length,quote};
  }
  const project=createModeProject(academicDemoId,title,'academic',{
    ...manuscript,files:[file],
    readerGuide:{
      audience:'Systems researchers who know classifier recall. Define the wake-up policy and active duty fraction in the paper.',
      takeaway:'The worked example lowers modelled power, with one additional alarm miss. It does not establish equal recall or outdoor reliability.',
      sections:[
        {sectionId:'design',question:'What runs continuously, and what can stay asleep?',
          goal:'Understand that the same classifier runs under both policies and how duty cycle enters the power model.'},
        {sectionId:'results',question:'What is gained and what is lost when the gate is on?',
          goal:'Explain the modelled mean-power reduction and the separate difference in recall from the single additional miss.'},
        {sectionId:'discussion',question:'What can this indoor replay tell us about real use?',
          goal:'Separate illustrative evidence from field performance and explain what remains to be tested.'}
      ]
    },
    claims:[
      {id:'energy',kind:'Finding',purpose:'State a finding',text:'The event-triggered prototype reduces modelled mean power by 32% in the stipulated indoor replay.',sectionIds:['results']},
      {id:'alarm',kind:'Finding',purpose:'Qualify a claim',text:'The prototype detected one fewer alarm than the baseline in this replay.',sectionIds:['results']},
      {id:'outdoor',kind:'Limitation',purpose:'Qualify a claim',text:'The evaluation cannot establish outdoor reliability.',sectionIds:['discussion']}
    ],
    evidence:[
      {id:'replay-energy',title:'Mean-power calculation',revisions:[
        {id:'energy-v1',value:'Baseline 100 mW; 66 mW triggered. Earlier illustration used an inconsistent idle input.',locator:'Design, earlier calculation',scope:'200 segments, four indoor rooms'},
        {id:'energy-v2',value:'Baseline 100 mW; 68 mW triggered = 60 mW + 0.20 × 40 mW. Reduction 32%.',locator:'Design, Equation 1 and Results, Table 1',scope:'200 segments, four indoor rooms',anchor:passage('the correct value is 68')}
      ]},
      {id:'alarm-counts',title:'Labelled alarm replay',revisions:[
        {id:'alarm-v1',value:'Baseline 46/50; triggered 45/50. The additional miss was a low-volume chime.',locator:'Results, Table 1, alarm counts',scope:'50 indoor alarm events',anchor:passage('Recall is 2 percentage points lower, which is one alarm out of 50.')}
      ]},
      {id:'capture-scope',title:'Evaluation inventory',revisions:[
        {id:'scope-v1',value:'All four replay rooms were indoors. The replay contains no outdoor sessions.',locator:'Methods, capture inventory',scope:'Indoor replay only'}
      ]}
    ],
    links:[
      {id:'link-energy',claimId:'energy',evidenceId:'replay-energy',revisionId:'energy-v2',relation:'supports',warrant:'Both policies use the same assumed power states and differ only in active duty fraction.'},
      {id:'link-alarm',claimId:'alarm',evidenceId:'alarm-counts',revisionId:'alarm-v1',relation:'supports',warrant:'The paired systems saw the same 50 labelled events.'},
      {id:'link-scope',claimId:'outdoor',evidenceId:'capture-scope',revisionId:'scope-v1',relation:'qualifies',warrant:'No outdoor data were collected.'}
    ],
    graph:{template:'systems-paper',nodes:[
      {id:'scenario',kind:'scenario',title:'Day-long acoustic sensing',text:'Small wearables must listen for rare events on a small battery.',sectionIds:['intro']},
      {id:'challenge',kind:'challenge',title:'Energy spent on silence',text:'The classifier consumes power while rooms are quiet.',sectionIds:['intro']},
      {id:'insight',kind:'insight',title:'Wake on activity',text:'An envelope trigger can separate quiet periods from candidate events.',sectionIds:['intro','design']},
      {id:'design',kind:'design-component',title:'Envelope gate',text:'Run the same classifier only after the gate wakes it.',sectionIds:['design']},
      {id:'replay',kind:'ablation',title:'Gate on versus always on',text:'Run both policies on the same replay and hardware.',sectionIds:['methods']},
      {id:'result',kind:'result',title:'Energy and recall trade-off',text:'Lower energy and one additional indoor alarm miss.',sectionIds:['results']}
    ],edges:[
      {id:'a',from:'scenario',to:'challenge',kind:'identifies'},
      {id:'b',from:'insight',to:'challenge',kind:'addresses'},
      {id:'c',from:'insight',to:'design',kind:'motivates'},
      {id:'d',from:'replay',to:'design',kind:'tests'},
      {id:'e',from:'replay',to:'result',kind:'supports'}
    ]}
  });
  return attachVisuals(project,['argument-map','evidence-map']);
}

function theatricalDemo() {
  const title=modeDemos[1].title;
  const elements=[];
  let sceneNumber=0;
  for (const line of stageDemoScript.split(/\n+/u).map(line=>line.trim()).filter(Boolean)) {
    const scene=line.match(/^SCENE (\d+) \| (.+)$/u);
    if (scene) {
      sceneNumber=Number(scene[1]);
      elements.push({id:'scene-'+sceneNumber,type:'scene',text:'Scene '+sceneNumber+' · '+scene[2]});
      continue;
    }
    if (/^ACT /u.test(line)) {
      elements.push({id:line.toLowerCase().replace(' ','-'),type:'act',text:line});
      continue;
    }
    const colon=line.indexOf(': ');
    if (colon<0) throw Error('Unrecognized stage demo line.');
    const lead=line.slice(0,colon), text=line.slice(colon+2);
    if (lead!=='DIRECTION') elements.push({id:'element-'+elements.length,type:'speaker',text:lead});
    elements.push({id:'element-'+elements.length,type:lead==='DIRECTION'?'direction':'dialogue',text});
  }
  const scenes=scriptScenes({elements});
  function anchor(scene,uniqueText) {
    const matches=scenes[scene-1].elements.filter(element=>element.text.includes(uniqueText));
    if (matches.length!==1) throw Error('Ambiguous stage-demo anchor: '+uniqueText);
    return {elementId:matches[0].id,text:matches[0].text};
  }
  function key(id,scene,quote,expected,result,notes) {
    return {id,name:'Brass key',category:'Prop',expected,result,notes,evidence:anchor(scene,quote)};
  }
  const payload={
    medium:'stage',lineEnding:'\n',elements,
    requirements:[
      key('key-handoff',1,'puts the brass key','Mara holds the key','Dev holds the key','Visible handoff at the folding table.'),
      key('key-notice',2,'unlocks the notice case','Dev holds the key','Dev holds the key','Same practical key for the notice case.'),
      key('key-offer',4,'returns the key','Dev holds the key','Dev holds the key','The offered key never touches Mara’s hand.'),
      key('key-log',6,'sets it on the ledger','Dev holds the key','Ruth holds the key','Ruth takes custody at the table.'),
      key('key-return',7,'pockets it again','Ruth holds the key','Ruth holds the key','Ruth operates the notice case.'),
      key('key-open',8,'holds it open','Ruth holds the key','Ruth holds the key','Ruth unlocks the hall. Dev handles the lamp.'),
      {id:'set-table',name:'Folding table',category:'Set',notes:'Place within reach of the practical lamp and ledger.',expected:'',result:'',evidence:anchor(1,'one lit lamp')},
      {id:'prop-ledger',name:'Custody ledger',category:'Prop',notes:'Preset beside Ruth’s pen and flashlight.',expected:'',result:'',evidence:anchor(3,'a ledger and a flashlight')},
      {id:'opening-practical',name:'Hall lamp',category:'Lighting',notes:'Practical on for Scene 1. Reset in darkness before Scene 8.',expected:'',result:'',evidence:anchor(1,'one lit lamp')}
    ],
    cues:[
      {id:'bell',department:'Sound',number:'S1',description:'One distant street bell',standby:anchor(1,"I'm finished"),go:anchor(1,'puts the brass key')},
      {id:'night',department:'Lighting',number:'LX2',description:'Extinguish hall lamp while holding the streetlight',standby:anchor(2,"Leave a corner free"),go:anchor(2,'the hall lamp goes out')},
      {id:'bell-near',department:'Sound',number:'S3',description:'Nearer street bell',go:anchor(7,'nearer than before')},
      {id:'lamp',department:'Lighting',number:'LX4',description:'Restore warm practical and table light',standby:anchor(8,'Mara stops'),go:anchor(8,'switches it on')}
    ],
    sceneDetails:scenes.map((scene,index)=>({
      id:scene.id,storyOrder:index+1,
      shoot:[1,3,5,6,8].includes(index+1) ? 'Hall interior · folding table and practical lamp' : 'Street · notice case and hall window',
      rough:[[50,70],[40,60],[50,75],[45,65],[55,90],[45,70],[45,65],[40,65]][index],
      measured:index===0 ? {seconds:63,signature:scriptSignature(scene),source:'Illustrative table read'} : null
    }))
  };
  return attachVisuals(createModeProject(theatricalId,title,'theatrical',payload),['cue-timeline','prop-timeline']);
}

function attachVisuals(project,kinds) {
  project.visuals=kinds.map(kind=>({...newVisual(visualSource(project,kind)),id:'demo-'+kind}));
  return project;
}

export function openModeDemo(id) {
  if (id === academicDemoId) return academicDemo();
  if (id === theatricalId) return theatricalDemo();
}
