import {dependencyRule} from './dependencies.mjs';

function combinations(ids,count,cap=64){
  const results=[];
  function gather(index,chosen){
    if(results.length>=cap)return;
    if(chosen.length===count){results.push(chosen);return}
    for(let i=index;i<=ids.length-count+chosen.length;i++)gather(i+1,[...chosen,ids[i]]);
  }
  gather(0,[]);
  return results;
}
const merge=(a,b)=>new Map([...a,...[...b].map(([id,level])=>[id,Math.max(a.get(id)||0,level)])]);
const signature=route=>[...route].sort(([a],[b])=>a.localeCompare(b)).map(([id,n])=>id+':'+n).join('|');
function best(routes,limit,graph){
  const unique=new Map(routes.map(route=>[signature(route),route]));
  const score=route=>[...route].reduce((n,[id])=>n+Number(graph.quests.get(id).tasks.length>0),0);
  return [...unique].sort(([ak,a],[bk,b])=>score(a)-score(b)||a.size-b.size||ak.localeCompare(bk))
    .slice(0,limit).map(([,route])=>route);
}

export function planGoal(graph,state,goal,{limit=6}={}){
  const memo=new Map();
  function solve(id,level){
    const key=id+':'+level;
    if(memo.has(key))return memo.get(key);
    const field=level===1?'started':'complete';
    if(state.get(id)?.[field])return [new Map()];
    const quest=graph.quests.get(id);
    if(!quest)return [];
    const rule=dependencyRule(quest);
    const met=quest.deps.filter(dep=>state.get(dep)?.[rule.field]);
    const pending=quest.deps.filter(dep=>!state.get(dep)?.[rule.field]);
    const remaining=quest.progression==='flexible'?0:Math.max(0,rule.needed-met.length);
    let outcomes=[];
    for(const choice of combinations(pending,remaining)){
      let variants=[new Map([[id,level]])];
      for(const dependency of choice){
        const alternatives=solve(dependency,rule.field==='started'?1:2);
        variants=best(variants.flatMap(route=>alternatives.map(needed=>merge(route,needed))),limit,graph);
      }
      outcomes.push(...variants);
    }
    const result=best(outcomes,limit,graph);
    memo.set(key,result);
    return result;
  }
  const targets=graph.chapters.has(goal)?graph.order.filter(id=>{
    const q=graph.quests.get(id);
    return q.chapter===goal&&!q.optional&&q.tasks.length>0;
  }):graph.quests.has(goal)?[goal]:[];
  if(!targets.length)return {targets:[],routes:[],completed:0};
  let routes=[new Map()];
  for(const id of targets){
    routes=best(routes.flatMap(route=>solve(id,2).map(leg=>merge(route,leg))),limit,graph);
  }
  return {targets,completed:targets.filter(id=>state.get(id).complete).length,
    routes:routes.map(route=>graph.order.filter(id=>route.has(id)).map(id=>({
      id,kind:route.get(id)===1?'start':'complete',ready:state.get(id).available,informational:state.get(id).informational
    })))};
}
