const root=new URL('./data/',import.meta.url);
let pending,index;
export function loadSprites(){
  if(!pending)pending=fetch(new URL('sprite-index.json',root)).then(response=>{
    if(!response.ok)throw Error('Атлас карты недоступен');
    return response.json();
  }).then(data=>{
    index={...data,items:Object.fromEntries(Object.entries(data.items).map(([id,[file,x=0,y=0]])=>
      [id,{url:new URL(file,root).href,x,y,size:file.startsWith('sprites/')?32:null}]))};
  }).catch(error=>{pending=null;throw error});
  return pending;
}
export const spriteFor=id=>index?.items[id];
export const spriteLabel=id=>index?.labels[id];
export const spriteFiles=()=>['sprite-index.json',...index?.pages||[]];
export function spriteElement(id){
  const sprite=spriteFor(id);
  if(!sprite)return null;
  if(!sprite.size){
    const img=document.createElement('img');
    img.src=sprite.url;img.alt='';img.className='quest-original-item';
    return img;
  }
  const span=document.createElement('span');
  span.className='quest-original-item quest-atlas-icon';
  span.setAttribute('aria-hidden','true');
  span.style.backgroundImage='url('+JSON.stringify(sprite.url)+')';
  span.style.backgroundPosition=(-sprite.x/32*27)+'px '+(-sprite.y/32*27)+'px';
  return span;
}
