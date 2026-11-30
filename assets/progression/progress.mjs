const key='tfg-quest-profiles-v1';
export const profileVersion='0.13.18';
const validId=/^[A-F0-9]{16}$/;
const modes=new Set(['book','smart']);
export function newProfile(name='Игрок',world=''){
  return {id:globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2),
    name,world,version:profileVersion,done:{},tasks:{},goal:null,mode:'smart',showHidden:false,camera:{},chapter:'questsstoneage'};
}

const entries=obj=>obj&&typeof obj==='object'&&!Array.isArray(obj)?Object.entries(obj):[];
export function normalizeProfile(raw,graph){
  if(!raw||raw.version!==profileVersion||typeof raw.name!=='string')throw Error('Нужен профиль прохождения TFG 0.13.18.');
  const profile=newProfile(raw.name.trim().slice(0,80)||'Игрок',String(raw.world||'').trim().slice(0,100));
  if(typeof raw.id==='string'&&/^[a-z0-9-]{1,70}$/i.test(raw.id))profile.id=raw.id;
  profile.mode=modes.has(raw.mode)?raw.mode:'smart';
  profile.showHidden=raw.showHidden===true;
  if(graph.chapters.has(raw.chapter))profile.chapter=raw.chapter;
  if(graph.quests.has(raw.goal)||graph.chapters.has(raw.goal))profile.goal=raw.goal;
  for(const [id,value] of entries(raw.done)){
    if(validId.test(id)&&graph.quests.has(id)&&value===true)profile.done[id]=true;
  }
  for(const [id,values] of entries(raw.tasks)){
    const quest=graph.quests.get(id);
    if(!quest)continue;
    for(const [taskId,value] of entries(values)){
      const task=quest.tasks.find(task=>task.id===taskId);
      if(task&&Number.isSafeInteger(value)&&value>0){
        (profile.tasks[id]??={})[taskId]=Math.min(task.required,value);
      }
    }
  }
  for(const [id,c] of entries(raw.camera)){
    if(graph.chapters.has(id)&&c&&[c.x,c.y,c.scale].every(Number.isFinite)&&c.scale>=.12&&c.scale<=4){
      profile.camera[id]={x:c.x,y:c.y,scale:c.scale};
    }
  }
  return profile;
}

export function readProfiles(storage,graph){
  try{
    const data=JSON.parse(storage.getItem(key));
    const profiles=(data?.profiles||[]).map(value=>normalizeProfile(value,graph));
    if(profiles.length)return {profiles,active:profiles.some(p=>p.id===data.active)?data.active:profiles[0].id};
  }catch{}
  const profile=newProfile();
  return {profiles:[profile],active:profile.id};
}
export function saveProfiles(storage,data){
  try{storage.setItem(key,JSON.stringify(data));return true}
  catch{return false}
}
export const exportProfile=profile=>JSON.stringify({format:'tfg-kuznica-progression-v1',profile},null,2);
export function importProfile(text,graph){
  const data=JSON.parse(text);
  if(data?.format!=='tfg-kuznica-progression-v1')throw Error('Неизвестный формат файла прогресса.');
  const profile=normalizeProfile(data.profile,graph);
  profile.id=newProfile().id;
  return profile;
}
export function markQuest(profile,id,value){
  if(value)profile.done[id]=true;
  else{
    delete profile.done[id];
    delete profile.tasks[id];
  }
}
export function setTask(profile,quest,taskId,value){
  const task=quest.tasks.find(item=>item.id===taskId);
  if(!task)return;
  const count=Math.max(0,Math.min(task.required,Math.trunc(Number(value)||0)));
  if(count)(profile.tasks[quest.id]??={})[task.id]=count;
  else if(profile.tasks[quest.id]){
    delete profile.tasks[quest.id][task.id];
    if(!Object.keys(profile.tasks[quest.id]).length)delete profile.tasks[quest.id];
  }
}
export function resetChapter(profile,graph,chapter){
  for(const quest of graph.quests.values())if(quest.chapter===chapter)markQuest(profile,quest.id,false);
}
