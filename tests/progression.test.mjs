import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileFunction} from 'node:vm';
import {makeGraph,stateOf,chapterEdges,chapterProgress} from '../assets/progression/graph.mjs';
import {dependencyRule,dependencyState,lineVisible,tasksSatisfied} from '../assets/progression/dependencies.mjs';
import {planGoal} from '../assets/progression/planner.mjs';
import {recommendations} from '../assets/progression/priorities.mjs';
import {notes,taskOptions,requirementBatch} from '../assets/progression/integration.mjs';
import {newProfile,markQuest,setTask,resetChapter,exportProfile,importProfile,readProfiles,saveProfiles} from '../assets/progression/progress.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const readData=path=>JSON.parse(read('assets/progression/data/'+path));
const book=readData('book.json'),graph=makeGraph(book);
const rock='78E3BF0BEB48635B',welcome='427814F6E9386772',saw='76B145EFF9B5DB67';
const forge='3C48CA0DAB4EE71B';

test('pinned import preserves 17 authored layouts, canonical IDs and quest links',()=>{
  const audit=JSON.parse(read('docs/progression-import-audit.json'));
  assert.equal(book.commit,'a51824514af63ada07fcfd162ef85b3b9840c103');
  assert.equal(graph.chapters.size,audit.originalChapters);
  assert.equal(graph.quests.size,1082);
  assert.equal(graph.order.length,1082);
  assert.deepEqual(audit.unresolved,[]);
  assert.deepEqual(audit.brokenQuestLinks,[]);
  assert.equal(audit.dependencies,1243);
  assert.equal(audit.questLinks,144);
  assert.equal(audit.crossChapterLinks,142);
  const knownNodes=new Set();
  for(const chapter of graph.chapters.values()){
    const data=readData('chapters/'+chapter.id+'.json');
    assert.equal(data.nodes.length,chapter.quests+chapter.links);
    for(const node of data.nodes){
      assert.ok(!knownNodes.has(node.id));
      knownNodes.add(node.id);
      assert.ok(graph.quests.has(node.quest));
      assert.ok(Number.isFinite(node.x)&&Number.isFinite(node.y));
      if(!node.link){
        const source=data.details[node.quest];
        assert.deepEqual([node.x,node.y,node.size],[source.x,source.y,source.size??1]);
        assert.equal(node.shape,source.shape||data.defaultShape);
      }else{
        const source=data.sourceLinks.find(link=>link.id===node.id);
        assert.deepEqual([node.quest,node.x,node.y,node.size,node.shape],
          [source.linked_quest,source.x,source.y,source.size??null,source.shape??null]);
      }
    }
  }
  assert.ok(audit.iconCoverage.existingAtlas>900);
  assert.ok(audit.translation.ruKeys>3000);
});

test('the stone chapter links to the introductory quest and shares canonical state',()=>{
  const data=readData('chapters/questsstoneage.json');
  const link=data.nodes.find(node=>node.quest===welcome);
  assert.deepEqual([link.x,link.y,link.size,link.shape],[4,0,4,'gear']);
  const edges=chapterEdges(data,graph);
  assert.ok(edges.some(({source,target})=>source.id===link.id&&target.quest===rock));
  const profile=newProfile();
  const state=stateOf(graph,profile);
  assert.equal(state.get(link.quest),state.get(welcome));
  assert.equal(state.get(rock).available,true);
  assert.equal(chapterProgress(graph,state,'questsstoneage').total,78);
});

test('minimum dependency counts override one-of; started can be met by partial progress',()=>{
  const q=graph.quests.get(saw);
  assert.equal(dependencyRule(q).needed,2);
  const states=new Map([[q.deps[0],{complete:true}],[q.deps[1],{complete:false}]]);
  assert.equal(dependencyState(q,states).remaining,1);
  states.set(q.deps[1],{complete:true});
  assert.equal(dependencyState(q,states).remaining,0);
  const started={...q,mode:'all_started',min:0};
  assert.equal(dependencyState(started,new Map(q.deps.map(id=>[id,{started:true,complete:false}]))).remaining,0);
  assert.equal(tasksSatisfied([{id:'task',required:1,optional_task:true}],{}),false);
  assert.equal(tasksSatisfied([{id:'task',required:1,optional_task:true}],{task:1}),true);
});

test('explicit marks, per-task progress, undo and chapter resets stay local to canonical quests',()=>{
  const profile=newProfile('Тест','Мир');
  const f=graph.quests.get(forge),q=graph.quests.get(rock);
  setTask(profile,q,q.tasks[0].id,1);
  assert.equal(stateOf(graph,profile).get(rock).complete,true);
  markQuest(profile,forge,true);
  assert.equal(stateOf(graph,profile).get(forge).complete,true);
  assert.ok(f.deps.every(id=>!profile.done[id]));
  assert.equal(stateOf(graph,profile).get(f.deps[0]).complete,false);
  const imported=importProfile(exportProfile(profile),graph);
  assert.notEqual(imported.id,profile.id);
  assert.equal(imported.world,'Мир');
  assert.equal(imported.tasks[rock][q.tasks[0].id],1);
  resetChapter(imported,graph,'questsmetallurgy');
  assert.equal(stateOf(graph,imported).get(forge).complete,false);
  assert.equal(stateOf(graph,imported).get(rock).complete,true);
  markQuest(imported,rock,false);
  assert.equal(stateOf(graph,imported).get(rock).complete,false);
  assert.throws(()=>importProfile('{"profile":{"version":"other"}}',graph),/формат/);
  const storage=new Map();
  saveProfiles({setItem:(k,v)=>storage.set(k,v)},{active:profile.id,profiles:[profile,imported]});
  assert.equal(readProfiles({getItem:k=>storage.get(k)},graph).profiles.length,2);
});

test('also distinguishes hidden lines and hidden nodes from dependencies',()=>{
  assert.equal(lineVisible({flags:{}},{flags:{hide_dependency_lines:false}},{defaultHideLines:true}),true);
  assert.equal(lineVisible({flags:{hide_dependent_lines:true}},{flags:{}},{defaultHideLines:false}),false);
  const secret=[...graph.quests.values()].find(q=>q.flags.invisible);
  assert.ok(secret);
  const profile=newProfile();
  assert.equal(stateOf(graph,profile).get(secret.id).visible,false);
  markQuest(profile,secret.id,true);
  assert.equal(stateOf(graph,profile).get(secret.id).visible,true);
});

test('routes use alternative prerequisites and omit work already recorded',()=>{
  const profile=newProfile(),state=stateOf(graph,profile);
  const result=planGoal(graph,state,saw);
  assert.ok(result.routes.length>1);
  assert.ok(result.routes.every(route=>route.at(-1).id===saw));
  for(const route of result.routes){
    const recorded=new Set(route.map(row=>row.id));
    assert.ok(graph.quests.get(saw).deps.filter(id=>recorded.has(id)||state.get(id).complete).length>=2);
  }
  markQuest(profile,saw,true);
  assert.deepEqual(planGoal(graph,stateOf(graph,profile),saw).routes,[[]]);
  assert.ok(planGoal(graph,state,'iv__insane_voltage').targets.length>0);
});

test('recommendations list only actionable work and label expert reasons separately',()=>{
  const profile=newProfile(),state=stateOf(graph,profile);
  const plan=planGoal(graph,state,forge);
  const rows=recommendations(graph,state,profile,'questsstoneage',plan,notes);
  assert.ok(rows.length>=3&&rows.length<=5);
  assert.ok(rows.every(row=>state.get(row.id).available&&!state.get(row.id).complete&&row.reason));
  assert.ok(rows.every(row=>graph.quests.get(row.id).chapter==='questsstoneage'));
  assert.ok(rows.some(row=>row.level>=2));
});

test('verified item filters represent alternatives without guessing complex predicates',()=>{
  assert.deepEqual(taskOptions({type:'item',filter:'or(item(minecraft:flint)item_tag(tfc:rock_knapping))'}),
    [{kind:'item',id:'minecraft:flint'},{kind:'tag',id:'tfc:rock_knapping'}]);
  assert.deepEqual(taskOptions({type:'item',filter:'and(item(minecraft:flint)not(item(tfc:rock)))'}),[]);
  assert.deepEqual(taskOptions({type:'item',filter:'ftbfiltersystem:item_tag(tfc:workbenches)'}),
    [{kind:'tag',id:'tfc:workbenches'}]);
  const q=graph.quests.get(rock),profile=newProfile();
  const state=stateOf(graph,profile),choices=new Map([[q.tasks[0].id,{id:'minecraft:flint',kind:'item'}]]);
  assert.deepEqual(requirementBatch([q],profile,state,choices).items,[{id:'minecraft:flint',count:1}]);
  assert.equal(requirementBatch([q],profile,state).unresolved.length,1);
});

test('multi-target EMI production reuses surplus of complete crafting batches',async()=>{
  const script=read('index.html').split('async function buildProductionPlan(')[1].split('let craftMetalSupport')[0];
  const planner=compileFunction('return (async function buildProductionPlan('+script+')',
    ['planIsGroup','planId','planParts','planOptions','planSafeAuto'])(()=>false,k=>k.slice(5),data=>data.parts,
     data=>data.outputs,()=>true);
  const recipes={
    a:{id:'a',category:'minecraft:crafting',parts:{inputs:new Map([['item|s',1]]),outputs:1,tools:[],representatives:[]}},
    b:{id:'b',category:'minecraft:crafting',parts:{inputs:new Map([['item|s',1]]),outputs:1,tools:[],representatives:[]}},
    s:{id:'s',category:'minecraft:crafting',parts:{inputs:new Map([['item|raw',1]]),outputs:4,tools:[],representatives:[]}}
  };
  const batch=await planner({targets:[{key:'item|a',quantity:1},{key:'item|b',quantity:1}],
    loadItem:async id=>({outputs:recipes[id]?[{id,cat:'minecraft:crafting'}]:[]}),loadRecipe:async id=>recipes[id]});
  assert.deepEqual([...batch.leaves],[['item|raw',1]]);
  assert.equal(batch.trees[1].children[0].fromSurplus,1);
});
