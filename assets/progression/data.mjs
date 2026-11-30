import {makeGraph} from './graph.mjs';
import {taskOptions} from './integration.mjs';
const root=new URL('./data/',import.meta.url);
const requests=new Map();
function read(file){
  if(!requests.has(file)){
    requests.set(file,fetch(new URL(file,root)).then(response=>{
      if(!response.ok)throw Error('Не удалось загрузить '+file);
      return response.json();
    }).catch(error=>{requests.delete(file);throw error}));
  }
  return requests.get(file);
}
let graph;
export function loadGraph(){
  if(!graph)graph=read('book.json').then(book=>{
    if(book.version!=='0.13.18'||book.commit!=='a51824514af63ada07fcfd162ef85b3b9840c103')throw Error('Версия книги не совпала');
    return makeGraph(book);
  }).catch(error=>{graph=null;throw error});
  return graph;
}
export function loadChapter(graph,id){
  if(!graph.chapters.has(id))throw Error('Неизвестная глава');
  return read('chapters/'+id+'.json');
}
const clean=value=>String(value??'').replace(/[&§][0-9a-fk-or]/gi,'');
const normalization=value=>clean(value).toLocaleLowerCase().replaceAll('ё','е').trim();
export const plainTitle=clean;
export async function searchQuests(graph,query,aliases=()=>'',state=null,status=''){
  const terms=normalization(query).split(/\s+/).filter(Boolean);
  if(!terms.length&&!status)return [];
  if(terms.length===1&&/^[a-f0-9]{16}$/.test(terms[0])){
    const quest=graph.quests.get(terms[0].toUpperCase());
    return quest&&(!status||state?.get(quest.id)?.status===status)?[quest]:[];
  }
  const descriptions=terms.length?await read('search.json'):{};
  const rows=[],cache=new Map();
  function itemAlias(id){
    if(!cache.has(id))cache.set(id,aliases(id));
    return cache.get(id);
  }
  for(const q of graph.quests.values()){
    if(status&&status!==state?.get(q.id)?.status)continue;
    const chapter=graph.chapters.get(q.chapter);
    const title=normalization(q.title);
    const name=normalization([q.id,q.title,q.en,chapter.title,chapter.en].join(' '));
    const text=normalization([name,q.icon,...q.tasks.flatMap(t=>[t.itemId,t.label,t.en,t.filter,itemAlias(t.itemId),
      ...taskOptions(t).map(option=>itemAlias(option.id))]),
      ...(descriptions[q.id]||[])].join(' '));
    if(!terms.every(term=>text.includes(term)))continue;
    const full=terms.join(' ');
    const rank=q.id.toLowerCase()===full?5:title===full?4:title.startsWith(full)?3:terms.every(term=>name.includes(term))?2:1;
    rows.push({q,rank});
  }
  return rows.sort((a,b)=>b.rank-a.rank||a.q.title.localeCompare(b.q.title,'ru')).map(row=>row.q);
}

export async function cacheQuestBook(graph,progress=()=>{},spriteFiles=[]){
  if(typeof caches==='undefined')throw Error('Браузер не предоставляет офлайн-хранилище.');
  const cache=await caches.open('tfg-progression-0.13.18-v1');
  const scripts=['data','dependencies','graph','integration','planner','priorities','progress','renderer','ui'];
  const files=[...scripts.map(name=>'../'+name+'.mjs'),'../style.css','book.json','search.json',
    ...[...graph.chapters.keys()].map(id=>'chapters/'+id+'.json'),...Object.values(graph.book.images),...Object.values(graph.book.itemSprites||{}),...spriteFiles.map(file=>'../../../emi-data/0.13.18/'+file)];
  let done=0;
  for(let i=0;i<files.length;i+=5){
    await Promise.all(files.slice(i,i+5).map(file=>cache.add(new URL(file,root)).then(()=>progress(++done,files.length))));
  }
}
