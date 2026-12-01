const root=new URL('./data/',import.meta.url);
const clean=value=>String(value??'').replace(/[&§][0-9a-fk-or]/gi,'');
export const plainTitle=clean;
export const normalize=value=>clean(value).toLowerCase().replaceAll('ё','е').trim();
let names,descriptions;
function load(filename){
  return fetch(new URL(filename,root)).then(response=>{
    if(!response.ok)throw Error('Индекс поиска недоступен');
    return response.json();
  });
}
export async function searchBook(query,cancelled=()=>false){
  const full=normalize(query),terms=full.split(/\s+/).filter(Boolean);
  if(!terms.length)return [];
  if(/^[a-f0-9]{16}$/.test(full))return [full.toUpperCase()];
  names??=load('search-index.json').catch(error=>{names=null;throw error});
  descriptions??=load('description-index.json').catch(error=>{descriptions=null;throw error});
  const [index,details]=await Promise.all([names,descriptions]);
  if(cancelled())return [];
  const matches=[];
  for(const [id,[title,name,items]] of Object.entries(index)){
    const inName=terms.every(term=>name.includes(term));
    if(!inName&&!terms.every(term=>name.includes(term)||items.includes(term)||details[id]?.includes(term)))continue;
    const rank=title===full?4:title.startsWith(full)?3:inName?2:1;
    matches.push({id,title,rank});
  }
  return matches.sort((a,b)=>b.rank-a.rank||a.title.localeCompare(b.title,'ru')).map(row=>row.id);
}
