import test from 'node:test';
import assert from 'node:assert/strict';
import { applyVisualProposal, availableVisuals, validateVisuals, visualFingerprint, visualSource, visualSvg } from '../public/visuals.js';

function theatricalFixture(medium = 'stage') {
  return {mode:'theatrical',schemaVersion:1,payload:{
    medium,
    elements:[
      {id:'hall',type:'scene',text:'Hall'},
      {id:'put',type:'direction',text:'Pat drops the sealed case.'},
      {id:'bed',type:'scene',text:'Bedroom'},
      {id:'carry',type:'action',text:'The open case is carried in.'},
      {id:'shelf',type:'direction',text:'Shelving stands downstage.'}
    ],
    sceneDetails:[{id:'hall',storyOrder:2},{id:'bed',storyOrder:1}],
    requirements:[
      {id:'prop-hall',category:'Prop',name:'Case',expected:'Sealed',result:'Dropped',evidence:{elementId:'put',text:'Pat drops the sealed case.'}},
      {id:'prop-bed',category:'Prop',name:'Case',expected:'Open',result:'Carried',evidence:{elementId:'carry',text:'The open case is carried in.'}},
      {id:'prop-stale',category:'Prop',name:'Cup',expected:'Full',result:'Empty',evidence:{elementId:'carry',text:'The old line.'}},
      {id:'set-shelf',category:'Set',name:'Shelving',expected:'',result:'',evidence:{elementId:'shelf',text:'Shelving stands downstage.'}}
    ],
    cues:[
      {id:'cue-1',department:'Lighting',number:'3',description:'Fade',
        standby:{elementId:'put',text:'Pat drops the sealed case.'},
        go:{elementId:'carry',text:'The open case is carried in.'}},
      {id:'cue-2',department:'Sound',number:'6',description:'Door',
        go:{elementId:'carry',text:'The old line.'}}
    ]
  }};
}

test('visuals offer formats per project and separate script order, story order, and stale evidence',()=>{
  const project = theatricalFixture();
  assert.ok(availableVisuals(project).some(({kind})=>kind === 'stage-plan'));
  assert.ok(!availableVisuals(theatricalFixture('screenplay')).some(({kind})=>kind === 'stage-plan'));
  assert.throws(()=>visualSource(project,'argument-map'),/unavailable/);
  const script = visualSource(project,'script-timeline');
  assert.deepEqual(script.nodes.map(item=>item.id),['hall','bed']);
  const props = visualSource(project,'prop-timeline');
  assert.deepEqual(props.nodes.map(item=>item.id),['prop-bed','prop-hall']);
  assert.deepEqual(props.edges.map(({from,to})=>[from,to]),[['prop-bed','prop-hall']]);
  assert.equal(props.unavailable,1);
  const cues = visualSource(project,'cue-timeline');
  assert.deepEqual(cues.nodes.map(item=>item.id),['standby:cue-1','cue-1']);
  assert.equal(cues.unavailable,1);
  assert.equal(visualSource(project,'stage-plan').nodes.find(item=>item.id === 'set-shelf').detail,'Set');
});

test('Narrative diagram source excludes events anchored to withheld turns',()=>{
  const scene = (turn,extra)=>({role:'assistant',turnNumber:turn,standalone:true,content:'A saved scene.',...extra});
  const project = {
    messages:[scene(1),scene(2,{excludeFromContext:true}),scene(3,{contentSensitivity:'explicit'})],
    plotEvents:[
      {turn:0,note:'Opening event',storyTime:'2000-01-02T01:00'},
      {turn:1,note:'Current public event',storyTime:'2000-01-01T01:00'},
      {turn:2,note:'Withheld source',storyTime:'2000-01-01T02:00'},
      {turn:3,note:'Explicit source',storyTime:'2000-01-01T03:00'}
    ]
  };
  const source = visualSource(project,'story-timeline');
  assert.deepEqual(source.nodes.map(item=>item.detail),['Current public event','Opening event']);
  assert.equal(source.unavailable,2);
});

test('Academic evidence visual preserves linked evidence revision, qualifiers, and source locator',()=>{
  const project={mode:'academic',schemaVersion:1,payload:{
    claims:[{id:'claim-a',text:'The bulb dimmed',kind:'Finding'}],
    evidence:[{id:'ev-a',title:'Bench result',revisions:[
      {id:'old',value:'3 lx',scope:'Cold room',locator:'Lab book page 4'},
      {id:'new',value:'5 lx',scope:'Warm room',locator:'Lab book page 9'}
    ]}],
    files:[{text:'Private text from the manuscript'}],
    links:[{id:'link-a',claimId:'claim-a',evidenceId:'ev-a',revisionId:'old',relation:'qualifies'}]
  }};
  const source = visualSource(project,'evidence-map');
  assert.deepEqual(source.nodes.map(({label,detail,origin})=>[label,detail,origin]),[
    ['The bulb dimmed','Finding','Claim ledger'],
    ['Bench result','3 lx · Cold room · Superseded version','Lab book page 4 · Evidence revision old']
  ]);
  assert.equal(source.edges[0].label,'qualifies');
  assert.doesNotMatch(JSON.stringify(source),/Private text|5 lx/);
  project.payload.links[0].revisionId = 'new';
  assert.notEqual(visualFingerprint(visualSource(project,'evidence-map')),visualFingerprint(source));
});

test('visual proposals approve only existing nodes and edges and preserve saved text',()=>{
  const source = visualSource(theatricalFixture(),'prop-timeline');
  const edgeIds = source.edges.map(edge=>edge.id);
  const nodeIds = source.nodes.map(item=>item.id).reverse();
  const good = applyVisualProposal(source,{title:'A focused diagram',nodeIds,edgeIds});
  assert.deepEqual(good.nodes.map(item=>item.id),nodeIds);
  assert.deepEqual(good.edges,source.edges);
  assert.throws(()=>applyVisualProposal(source,{title:'Bad',nodeIds:['invented'],edgeIds:[]}),/outside/);
  assert.throws(()=>applyVisualProposal(source,{title:'Bad',nodeIds:nodeIds.slice(1),edgeIds}),/outside/);
  assert.throws(()=>applyVisualProposal(source,{title:'Bad',nodeIds,edgeIds,['unsafe']:'data'}),/valid diagram/);
  good.nodes[0].label = 'Display-only change';
  assert.notEqual(good.nodes[0].label,source.nodes[1].label);
});

test('saved visual validation and safe deterministic SVG export',()=>{
  const source = visualSource(theatricalFixture(),'prop-timeline');
  const visual = {id:'asset-1',version:1,kind:source.kind,title:'Case <script>',sourceHash:visualFingerprint(source),
    nodes:source.nodes,edges:source.edges};
  assert.equal(validateVisuals([visual]),true);
  assert.equal(validateVisuals([visual,visual]),false);
  assert.equal(validateVisuals([{...visual,edges:[{...source.edges[0],to:'bad'}]}]),false);
  assert.equal(validateVisuals([{...visual,nodes:visual.nodes.map(item=>({...item,x:-1}))}]),false);
  const svg = visualSvg(visual);
  assert.equal(svg,visualSvg(visual));
  assert.match(svg,/&lt;script&gt;/);
  assert.doesNotMatch(svg,/<script>/);
  assert.match(svg,/marker-end=/);
});
