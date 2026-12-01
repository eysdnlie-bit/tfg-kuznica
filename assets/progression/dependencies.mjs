export function dependencyRule(quest){
  const one=quest.mode?.startsWith('one_');
  return {needed:quest.deps.length?quest.min||(one?1:quest.deps.length):0,
    field:quest.mode?.endsWith('_started')?'started':'complete'};
}
export function dependencyState(quest,state){
  const {needed,field}=dependencyRule(quest);
  const met=quest.deps.filter(id=>state.get(id)?.[field]);
  return {needed,field,met,remaining:Math.max(0,needed-met.length),
    missing:quest.deps.filter(id=>!met.includes(id))};
}
export function tasksSatisfied(tasks,partial){
  if(!tasks.length)return false;
  const required=tasks.filter(task=>!task.optional_task);
  const filled=task=>(partial?.[task.id]||0)>=task.required;
  return required.length?required.every(filled):tasks.some(filled);
}
export function lineVisible(source,target,chapter){
  return !(target.flags.hide_dependency_lines??chapter.defaultHideLines)&&!source.flags.hide_dependent_lines;
}

export function previewVisible(quest,state){
  const mark=state.get(quest.id);
  if(quest.flags.invisible&&!mark?.complete)return false;
  if(!quest.deps.length)return true;
  if(quest.flags.hide_until_deps_complete)return !dependencyState(quest,state).remaining;
  const visible=quest.deps.filter(id=>state.get(id)?.visible).length;
  return quest.flags.hide_until_deps_visible?visible>=dependencyRule(quest).needed:visible>0;
}
