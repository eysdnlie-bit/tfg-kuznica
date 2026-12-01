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
function merge(a,b){
  const merged=new Map(a);
  for(const [id,level] of b)merged.set(id,Math.max(a.get(id)||0,level));
  return merged;
}
function* plan(graph,state,goal,limit=6){
  const rankings=new WeakMap();
  function rank(route){
    if(!rankings.has(route)){
      const sorted=[...route].sort(([a],[b])=>a.localeCompare(b));
      const key=sorted.map(([id,n])=>id+':'+n).join('|');
      const score=sorted.reduce((n,[id])=>n+Number(graph.quests.get(id).tasks.length>0),0);
      rankings.set(route,{key,score,route});
    }
    return rankings.get(route);
  }
  function best(routes){
    const unique=new Map();
    for(const route of routes){const row=rank(route);unique.set(row.key,row)}
    return [...unique.values()].sort((a,b)=>a.score-b.score||a.route.size-b.route.size||a.key.localeCompare(b.key))
      .slice(0,limit).map(row=>row.route);
  }
  const memo=new Map();
  function* solve(id,level){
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
        const alternatives=yield* solve(dependency,rule.field==='started'?1:2);
        variants=best(variants.flatMap(route=>alternatives.map(needed=>merge(route,needed))));
        yield;
      }
      outcomes.push(...variants);
    }
    const result=best(outcomes);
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
    const legs=yield* solve(id,2);
    routes=best(routes.flatMap(route=>legs.map(leg=>merge(route,leg))));
    yield;
  }
  return {targets,completed:targets.filter(id=>state.get(id).complete).length,
    routes:routes.map(route=>graph.order.filter(id=>route.has(id)).map(id=>({
      id,kind:route.get(id)===1?'start':'complete',ready:state.get(id).available,informational:state.get(id).informational
    })))};
}


export function planGoal(graph,state,goal,{limit=6}={}){
  const steps=plan(graph,state,goal,limit);
  for(let step=steps.next();;step=steps.next())if(step.done)return step.value;
}

export async function planGoalAsync(graph,state,goal,cancelled){
  const steps=plan(graph,state,goal);
  let deadline=performance.now()+20;
  for(let step=steps.next();!cancelled();step=steps.next()){
    if(step.done)return step.value;
    if(performance.now()>deadline){
      await new Promise(resolve=>setTimeout(resolve,0));
      deadline=performance.now()+20;
    }
  }
  steps.return();
}
