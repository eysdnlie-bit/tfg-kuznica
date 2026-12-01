import {dependencyState,previewVisible,tasksSatisfied} from './dependencies.mjs';

export function makeGraph(book){
  const quests=new Map(Object.entries(book.quests));
  const following=new Map([...quests.keys()].map(id=>[id,[]]));
  const degrees=new Map([...quests].map(([id,q])=>[id,q.deps.length]));
  const order=[...quests.keys()].filter(id=>!degrees.get(id));
  for(const quest of quests.values()){
    for(const id of quest.deps){
      if(!following.has(id))throw Error('Не найдена зависимость '+id);
      following.get(id).push(quest.id);
    }
  }
  for(const id of order){
    for(const next of following.get(id)){
      degrees.set(next,degrees.get(next)-1);
      if(!degrees.get(next))order.push(next);
    }
  }
  if(order.length!==quests.size)throw Error('Циклическая зависимость в книге');
  return {quests,following,order,chapters:new Map(book.chapters.map(chapter=>[chapter.id,chapter])),book};
}

export function stateOf(graph,profile){
  const state=new Map();
  for(const id of graph.order){
    const q=graph.quests.get(id),partial=profile.tasks[id];
    const dependency=dependencyState(q,state);
    const available=!dependency.remaining||q.progression==='flexible';
    const explicit=Boolean(profile.done[id]),recorded=Object.values(partial||{}).some(Boolean);
    const informational=!q.tasks.length;
    const complete=explicit||(available&&(informational||tasksSatisfied(q.tasks,partial)));
    const entry={complete,available,started:complete||available&&recorded,informational,explicit,
      status:complete?'complete':recorded?'partial':available?'available':'locked'};
    state.set(id,entry);
    entry.visible=previewVisible(q,state);
  }
  return state;
}
export function chapterProgress(graph,state,chapter){
  const quests=[...graph.quests.values()].filter(q=>!chapter||q.chapter===chapter);
  const complete=quests.filter(q=>state.get(q.id).complete).length;
  return {complete,total:quests.length,percent:quests.length?Math.round(100*complete/quests.length):0};
}
export function chapterEdges(chapter,graph){
  const aliases=new Map();
  for(const node of chapter.nodes){
    if(!aliases.has(node.quest))aliases.set(node.quest,[]);
    aliases.get(node.quest).push(node);
  }
  const edges=[];
  for(const target of chapter.nodes){
    if(target.link)continue;
    for(const id of graph.quests.get(target.quest)?.deps||[]){
      const positions=aliases.get(id)||[];
      const source=positions.find(node=>!node.link)||positions[0];
      if(source)edges.push({source,target});
    }
  }
  return edges;
}
