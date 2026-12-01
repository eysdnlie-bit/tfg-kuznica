import {dependencyState} from './dependencies.mjs';

export const priorityLevels=['Низкий','Средний','Высокий','Критический'];
export function recommendations(graph,state,profile,chapter,plan,notes,limit=5){
  const route=plan?.routes[0]||[],nextRoute=new Set(route.filter(step=>step.ready).map(step=>step.id));
  const alternatives=(plan?.routes||[]).map(candidate=>new Set(candidate.map(step=>step.id)));
  const guaranteed=new Set(route.filter(step=>alternatives.every(candidate=>candidate.has(step.id))).map(step=>step.id));
  const candidates=[];
  for(const id of graph.order){
    const q=graph.quests.get(id),entry=state.get(id);
    if(!entry.available||entry.complete||!entry.visible||entry.informational)continue;
    const onRoute=nextRoute.has(id),local=q.chapter===chapter;
    if(!local&&!onRoute)continue;
    const gates=graph.following.get(id).filter(next=>{
      const task=graph.quests.get(next);
      if(state.get(next).available||state.get(next).complete)return false;
      const gate=dependencyState(task,state);
      return gate.remaining===1;
    });
    const recorded=profile.tasks[id]||{};
    const remaining=q.tasks.filter(task=>!task.optional_task&&(recorded[task.id]||0)<task.required);
    const verified=notes[id]?.technology;
    const level=onRoute&&guaranteed.has(id)?3:onRoute||verified&&!q.optional?2:q.optional?0:1;
    const reason=level===3?'Этот квест нужен во всех показанных маршрутах к цели.':
      onRoute?'Доступный этап выбранного маршрута.':
      verified?'Экспертная рекомендация на основе механики TFG 0.13.18.':
      q.optional?'Побочное задание в текущей главе.':'Доступное задание в текущей главе.';
    candidates.push({id,level,reason,gates,remaining,verified,started:entry.started});
  }
  return candidates.sort((a,b)=>b.level-a.level||Number(b.started)-Number(a.started)||
    a.remaining.length-b.remaining.length||a.id.localeCompare(b.id)).slice(0,limit);
}
