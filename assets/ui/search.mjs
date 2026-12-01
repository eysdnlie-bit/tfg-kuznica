export function normalizeQuery(value) {
  return String(value??'').normalize('NFKC').toLowerCase().replaceAll('ё','е').trim();
}

const indexed=new WeakMap();
function searchIndex(entry){
  if(!indexed.has(entry)){
    const id=normalizeQuery(entry.id);
    const names=[entry.label,...(entry.aliases||[])].filter(Boolean).map(normalizeQuery);
    indexed.set(entry,{id,names,combined:[id,...names,...(entry.context||[]).map(normalizeQuery)].join(' ')});
  }
  return indexed.get(entry);
}
export function searchRank(query,entry) {
  const {id,names,combined}=searchIndex(entry);
  if(id===query)return 6;
  if(names.includes(query))return 5;
  if(names.some(name=>name.startsWith(query)))return 4;
  const terms=query.split(/\s+/);
  if(!terms.every(term=>combined.includes(term)))return 0;
  if(names.some(name=>{
    const words=name.split(/[^\p{L}\p{N}]+/u);
    return terms.every(term=>words.includes(term));
  }))return 3;
  return 2;
}

export function rankEntries(query,entries,limit=5) {
  const matches=[];
  for(const entry of entries){
    const rank=searchRank(query,entry);
    if(rank)matches.push({entry,rank});
  }
  return matches.sort((a,b)=>b.rank-a.rank||a.entry.label.localeCompare(b.entry.label,'ru')).slice(0,limit)
    .map(({entry})=>entry);
}

export function moveSelection(index,length,delta) {
  if(!length)return -1;
  if(index<0)return delta<0?length-1:0;
  return (index+delta+length)%length;
}

export function bindSearch({dialog,input,results,status,sources,openers,icon}) {
  let buttons=[],active=-1,timer,request,revision=0,opener=null,restoreFocus=true,userSelection=false;
  const select=index=>{
    active=index;
    buttons.forEach((button,i)=>button.setAttribute('aria-selected',String(index===i)));
    if(index<0)input.removeAttribute('aria-activedescendant');
    else{
      input.setAttribute('aria-activedescendant',buttons[index].id);
      buttons[index].scrollIntoView({block:'nearest'});
    }
  };
  const draw=groups=>{
    const selected=userSelection?buttons[active]?.dataset.key:undefined;
    buttons=[];
    results.replaceChildren();
    for(const {title,entries} of groups){
      if(!entries.length)continue;
      const group=document.createElement('div'),heading=document.createElement('h3');
      heading.id='searchGroup'+results.children.length;
      heading.textContent=title;
      group.setAttribute('role','group');
      group.setAttribute('aria-labelledby',heading.id);
      group.append(heading);
      for(const entry of entries){
        const button=document.createElement('button'),label=document.createElement('span');
        button.type='button';
        button.id='searchOption'+buttons.length;
        button.dataset.key=title+'|'+entry.id;
        button.setAttribute('role','option');
        button.tabIndex=-1;
        label.textContent=entry.label;
        button.append(icon(entry),label);
        button.onclick=()=>{restoreFocus=false;dialog.close();entry.open()};
        group.append(button);
        buttons.push(button);
      }
      results.append(group);
    }
    const previous=buttons.findIndex(button=>button.dataset.key===selected);
    select(previous>=0?previous:buttons.length?0:-1);
  };
  const search=async(query,run)=>{
    request?.abort();
    request=new AbortController();
    const {signal}=request;
    status.textContent='Поиск…';
    status.classList.add('skeleton','skeleton-block');
    const available=[];
    const isCurrent=()=>run===revision&&dialog.open;
    const groups=await Promise.allSettled(sources.map(async ({title,entries},index)=>{
      available[index]={title,entries:rankEntries(query,await entries(query,{signal}))};
      if(isCurrent()){
        const ordered=available.filter(group=>group?.entries.length).sort((a,b)=>
          searchRank(query,b.entries[0])-searchRank(query,a.entries[0]));
        draw(ordered);
        if(buttons.length)status.classList.remove('skeleton-block');
      }
    }));
    if(!isCurrent())return;
    status.classList.remove('skeleton','skeleton-block');
    const incomplete=groups.some(item=>item.status==='rejected');
    status.textContent=buttons.length?(incomplete?'Часть источников сейчас недоступна.':''):
      incomplete?'Не удалось проверить все источники.':'По запросу ничего не найдено.';
    if(incomplete){
      const retry=document.createElement('button');
      retry.type='button';
      retry.className='btn btnGhost';
      retry.textContent='Повторить';
      retry.onclick=()=>search(query,++revision);
      status.append(' ',retry);
    }
  };
  function queue(){
    request?.abort();
    clearTimeout(timer);
    const run=++revision,query=normalizeQuery(input.value);
    userSelection=false;
    draw([]);
    status.classList.remove('skeleton','skeleton-block');
    status.textContent=query.length<2?'Введи как минимум два символа.':'';
    if(query.length>=2)timer=setTimeout(()=>search(query,run),120);
  }
  function open(source){
    if(dialog.open)return;
    opener=source;
    restoreFocus=true;
    dialog.showModal();
    input.focus();
    queue();
  }
  for(const button of openers)button.onclick=()=>open(button);
  document.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
      event.preventDefault();
      if(!document.querySelector('dialog[open]:not(#globalSearchDialog)'))open(document.activeElement);
    }
  });
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      event.preventDefault();
      dialog.close();
    }
  });
  input.oninput=queue;
  input.onkeydown=event=>{
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();
      userSelection=true;
      select(moveSelection(active,buttons.length,event.key==='ArrowDown'?1:-1));
    }else if(event.key==='Enter'){
      event.preventDefault();
      buttons[active]?.click();
    }
  };
  dialog.addEventListener('close',()=>{
    request?.abort();
    clearTimeout(timer);
    revision++;
    if(restoreFocus)opener?.focus({preventScroll:true});
  });
}
