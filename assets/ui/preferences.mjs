export const appearanceDefaults = {density:'normal',sidebar:'expanded',motion:'full'};
const values = {density:['normal','compact'],sidebar:['expanded','collapsed'],motion:['full','reduced']};
const key = 'tfg-appearance';

export function normalizeAppearance(value) {
  return Object.fromEntries(Object.entries(values).map(([field,allowed])=>
    [field,allowed.includes(value?.[field])?value[field]:appearanceDefaults[field]]));
}

export function readAppearance(storage) {
  try { return normalizeAppearance(JSON.parse(storage.getItem(key))); }
  catch { return {...appearanceDefaults}; }
}

export function bindAppearance(root,controls,storage) {
  let state=readAppearance(storage);
  const apply=()=>{
    for(const [field,value] of Object.entries(state)){
      root.dataset[field]=value;
      controls[field].value=value;
    }
  };
  const set=(field,value)=>{
    state=normalizeAppearance({...state,[field]:value});
    try { storage.setItem(key,JSON.stringify(state)); } catch {}
    apply();
  };
  for(const [field,control] of Object.entries(controls)){
    control.addEventListener('change',()=>set(field,control.value));
  }
  apply();
  return {set,get:field=>state[field]};
}
