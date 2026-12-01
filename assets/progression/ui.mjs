import {loadGraph,loadChapter,plainTitle,searchQuests,cacheQuestBook} from './data.mjs';
import {stateOf} from './graph.mjs';
import {dependencyState} from './dependencies.mjs';
import {notes,requirementBatch,taskOptions} from './integration.mjs';
import {compute,stopCompute} from './compute.mjs';
import {loadSprites,spriteElement,spriteFor,spriteLabel} from './sprites.mjs';
import {priorityLevels,recommendations} from './priorities.mjs';
import {exportProfile,importProfile,markQuest,newProfile,readProfiles,resetChapter,saveProfiles,setTask} from './progress.mjs';
import {mountMap} from './renderer.mjs';

const element=(tag,cls='',text)=>{
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!=null)node.textContent=text;
  return node;
};
const button=(text,action,cls='btn btnGhost')=>{
  const node=element('button',cls,text);
  node.type='button';
  node.onclick=action;
  return node;
};
const stateLabels={complete:'Выполнен',available:'Доступен',locked:'Заблокирован',partial:'Частично'};
const taskLabels={item:'Предмет',checkmark:'Ручное подтверждение',dimension:'Посетить измерение',
  observation:'Наблюдение',kill:'Победить',biome:'Посетить биом',gamestage:'Игровой этап'};
const cacheRoot=new URL('./data/',import.meta.url);
const modeLabels={book:'Книга квестов',smart:'Умная прогрессия'};
const colors={0:'#161916',1:'#86a4dc',2:'#8bb69a',3:'#84baba',4:'#d98c82',5:'#c8aad8',6:'#e8b87f',7:'#a1aaa0',
  8:'#999e94',9:'#89aaf5',a:'#b6d6a4',b:'#a0d8dd',c:'#f0a191',d:'#e0add2',e:'#e8cd81',f:'#f4ecd8'};

function styledText(host,text){
  let color='',bold=false,italic=false,underlined=false,struck=false;
  for(const token of text.split(/([&§][0-9a-fk-or])/gi)){
    if(/^[&§][0-9a-fk-or]$/i.test(token)){
      const code=token[1].toLowerCase();
      if(code==='r'||Object.hasOwn(colors,code)){
        color=colors[code]||'';bold=italic=underlined=struck=false;
      }else if(code==='l')bold=true;
      else if(code==='o')italic=true;
      else if(code==='n')underlined=true;
      else if(code==='m')struck=true;
    }else if(token){
      const span=element('span','',token);
      if(color)span.style.color=color;
      if(bold)span.style.fontWeight='700';
      if(italic)span.style.fontStyle='italic';
      span.style.textDecoration=[underlined?'underline':'',struck?'line-through':''].filter(Boolean).join(' ');
      host.append(span);
    }
  }
}

export async function setupProgression(root,api){
  const graph=await loadGraph();
  const storage=localStorage,data=readProfiles(storage,graph);
  let profile=data.profiles.find(row=>row.id===data.active),state=stateOf(graph,profile);
  let chapter=null,map=null,pending=0,detailRun=0,searchRun=0,routeIndex=0,live=true;
  let active=null,selectedQuest=null,selecting=false;
  const picks=new Set(),choices=new Map();
  let routePlan=null,highlights=new Set(),suggestions=[];
  const image=id=>graph.book.images[id]?new URL(graph.book.images[id],cacheRoot).href:null;
  const sprite=id=>spriteElement(id)||api.icon(id);
  const localName=(id,tag=false)=>tag?api.name(id,true):spriteLabel(id)||api.name(id);
  function questIcon(quest){
    const rendered=sprite(quest.displayIcon||quest.icon);
    if(quest.displayIcon)rendered.title='Предмет из условия квеста';
    return rendered;
  }
  const title=id=>plainTitle(graph.quests.get(id)?.title||id);
  const titleFor=q=>plainTitle(q.title);

  root.innerHTML=`
    <header class="sectionTitle quest-heading">
      <div><h2>Прогрессия</h2><p>Книга квестов · TerraFirmaGreg Modern 0.13.18</p></div>
      <div class="quest-modes" role="group" aria-label="Режим просмотра"></div>
    </header>
    <div class="quest-command">
      <div class="quest-search">
        <label for="questSearch" class="quest-sr">Поиск квестов</label>
        <input id="questSearch" class="search" type="search" placeholder="Квест, предмет, глава или ID" autocomplete="off">
        <select id="questSearchStatus" class="select" aria-label="Статус квеста">
          <option value="">Любой статус</option><option value="available">Доступные</option>
          <option value="locked">Заблокированные</option><option value="partial">Частичные</option><option value="complete">Выполненные</option>
        </select>
        <div class="quest-search-results" hidden></div>
      </div>
      <details class="quest-profile"><summary>Профили прохождения</summary><div class="quest-profile-controls"></div></details>
    </div>
    <p class="quest-notice small" role="status" hidden></p>
    <div class="quest-layout">
      <aside class="quest-sidebar">
        <label for="questChapter" class="quest-sr">Глава</label>
        <select id="questChapter" class="select"></select>
        <div class="quest-progress"></div>
        <nav class="quest-chapters" aria-label="Главы книги"></nav>
      </aside>
      <section class="quest-map-panel" aria-label="Карта квестов">
        <div class="quest-map-header"><div><h3></h3><span></span></div><div class="quest-map-actions">
          <button type="button" class="btn btnGhost" data-map="out" aria-label="Уменьшить масштаб">−</button>
          <button type="button" class="btn btnGhost" data-map="in" aria-label="Увеличить масштаб">+</button>
          <button type="button" class="btn btnGhost" data-map="center">Вся глава</button>
        </div></div>
        <div class="quest-map"><p class="skeleton skeleton-block">Открываю главу…</p></div>
        <div class="quest-map-footer"><span>Перетаскивание и масштабирование</span><button type="button" class="btn btnGhost quest-pick-mode" aria-pressed="false">Выбрать несколько</button></div>
      </section>
      <section class="quest-detail" aria-label="Описание квеста"></section>
    </div>
    <div class="quest-smart"></div>
    <section class="quest-batch" hidden></section>
  `;
  const $=selector=>root.querySelector(selector);
  const modes=$('.quest-modes'),profilePanel=$('.quest-profile-controls'),nav=$('.quest-chapters'),mapHost=$('.quest-map');
  const chapterSelect=$('#questChapter'),detail=$('.quest-detail'),smart=$('.quest-smart'),batch=$('.quest-batch');
  const search=$('#questSearch'),searchStatus=$('#questSearchStatus'),searchResult=$('.quest-search-results');
  let searchTimer,searchAbort,routeAbort,routeKey,routeStateRef,routePending=false,routeError;
  let plansForState;
  const cachedPlans=new Map();
  let notice=$('.quest-notice');
  const warn=message=>{notice.hidden=!message;notice.textContent=message};
  function persist(){
    if(!saveProfiles(storage,data))warn('Браузер не сохранил профиль. Экспортируй прогресс в JSON.');
  }
  function changeProgress(){
    state=stateOf(graph,profile);
    persist();
    update();
    drawBatch();
    drawDetail();
    if(search.value||searchStatus.value)runSearch();
  }
  function openProfile(id){
    profile=data.profiles.find(row=>row.id===id)||data.profiles[0];
    data.active=profile.id;
    state=stateOf(graph,profile);
    picks.clear();choices.clear();routeIndex=0;
    drawProfiles();
    drawBatch();
    openChapter(profile.chapter);
  }
  function labeled(title,control){
    const label=element('label','',title);
    label.append(control);
    return label;
  }
  function download(name,content){
    const url=URL.createObjectURL(new Blob([content],{type:'application/json'}));
    const a=element('a');
    a.href=url;
    a.download=name;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function drawProfiles(){
    const select=element('select','select');
    select.append(...data.profiles.map(row=>new Option(row.name+(row.world?' · '+row.world:''),row.id)));
    select.value=profile.id;
    select.onchange=()=>openProfile(select.value);
    const name=element('input','control'),world=element('input','control');
    name.value=profile.name;name.maxLength=80;
    world.value=profile.world;world.maxLength=100;
    name.onchange=()=>{profile.name=name.value.trim()||'Игрок';persist();select.selectedOptions[0].textContent=profile.name+(profile.world?' · '+profile.world:'')};
    world.onchange=()=>{profile.world=world.value.trim();persist();select.selectedOptions[0].textContent=profile.name+(profile.world?' · '+profile.world:'')};
    const toolbar=element('div','quest-actions');
    const importer=element('input','control');
    importer.type='file';importer.accept='application/json,.json';
    importer.onchange=async()=>{
      try{
        const file=importer.files[0];
        if(!file)return;
        if(file.size>2e6)throw Error('Файл профиля больше 2 МБ.');
        const added=importProfile(await file.text(),graph);
        data.profiles.push(added);openProfile(added.id);warn('Профиль импортирован.');
      }catch(error){warn(error.message)}
    };
    const cache=button('Скачать книгу для офлайна',async()=>{
      cache.disabled=true;
      try{
        await cacheQuestBook(graph,(done,total)=>{cache.textContent='Книга · '+done+'/'+total});
        warn('Книга сохранена для офлайна. Полный каталог крафтов скачивается отдельно.');
      }catch(error){warn(error.message)}
      finally{cache.disabled=false;cache.textContent='Скачать книгу для офлайна'}
    });
    toolbar.append(button('Новый',()=>{
      const added=newProfile('Игрок '+(data.profiles.length+1));
      data.profiles.push(added);openProfile(added.id);
    }),button('Экспорт JSON',()=>download('tfg-0.13.18-progress.json',exportProfile(profile))),cache);
    profilePanel.replaceChildren(labeled('Профиль',select),labeled('Имя профиля',name),labeled('Мир',world),toolbar,
      labeled('Импорт JSON',importer),element('small','small','Версия профиля · '+profile.version));
  }
  for(const [id,label] of Object.entries(modeLabels)){
    const toggle=button(label,()=>{profile.mode=id;persist();update();drawDetail()});
    toggle.dataset.mode=id;
    modes.append(toggle);
  }

  function progressContent(value,label){
    const box=element('div','quest-progress-part');
    const bar=element('progress');
    bar.max=Math.max(1,value.total);bar.value=value.complete;
    bar.setAttribute('aria-label',label);
    box.append(element('strong','',label),element('span','',value.complete+' / '+value.total+' · '+value.percent+'%'),bar);
    return box;
  }
  const chapterButtons=new Map();
  let progressState,stats,progressChapter;
  function buildChapterNav(){
    const grouped=[{id:'',label:'TerraFirmaGreg'},...graph.book.groups];
    for(const group of grouped){
      const members=[...graph.chapters.values()].filter(item=>item.group===group.id);
      if(!members.length)continue;
      nav.append(element('h4','',plainTitle(group.label)));
      const opt=document.createElement('optgroup');opt.label=plainTitle(group.label);
      for(const row of members){
        const choose=button('',()=>openChapter(row.id),'quest-chapter-link');
        const art=element('span','quest-chapter-art'),count=element('small');
        choose.append(art,element('span','',plainTitle(row.title)),count);
        chapterButtons.set(row.id,{choose,art,count,icon:row.icon});
        nav.append(choose);
        opt.append(new Option(plainTitle(row.title),row.id));
      }
      chapterSelect.append(opt);
    }
  }
  function drawChapterNav(){
    const changed=progressState!==state;
    if(changed){
      progressState=state;
      stats=new Map([...graph.chapters.keys(),null].map(id=>[id,{complete:0,total:0}]));
      for(const q of graph.quests.values()){
        for(const id of [null,q.chapter]){
          const row=stats.get(id);row.total++;
          if(state.get(q.id).complete)row.complete++;
        }
      }
      for(const row of stats.values())row.percent=row.total?Math.round(row.complete*100/row.total):0;
      for(const [id,{count}] of chapterButtons)count.textContent=stats.get(id).percent+'%';
    }
    if(changed||progressChapter!==profile.chapter){
      progressChapter=profile.chapter;
      for(const [id,{choose}] of chapterButtons)choose.setAttribute('aria-current',id===profile.chapter?'page':'false');
      chapterSelect.value=profile.chapter;
      $('.quest-progress').replaceChildren(progressContent(stats.get(profile.chapter),'Глава'),
        progressContent(stats.get(null),'Вся книга'));
    }
  }
  function refreshGuidance(){
    if(routeIndex>= (routePlan?.routes.length||1))routeIndex=0;
    const route=profile.mode==='smart'?routePlan?.routes[routeIndex]||[]:[];
    highlights=new Set(route.map(row=>row.id));
    if(profile.mode==='smart'&&profile.goal&&graph.quests.has(profile.goal))highlights.add(profile.goal);
    const prioritized=routePlan?{...routePlan,routes:[route,...routePlan.routes.filter((_,index)=>index!==routeIndex)]}:null;
    suggestions=profile.mode==='smart'?recommendations(graph,state,profile,profile.chapter,prioritized,notes):[];
    drawMapState();
    drawSmart();
  }
  function requestRoute(){
    const goal=profile.mode==='smart'?profile.goal:null;
    if(routeKey===goal&&routeStateRef===state)return;
    routeAbort?.abort();
    routeKey=goal;routeStateRef=state;
    if(plansForState!==state){plansForState=state;cachedPlans.clear()}
    routePlan=cachedPlans.get(goal)||null;
    routeError=null;routePending=Boolean(goal&&!routePlan);
    if(!routePending||!live)return;
    const request=new AbortController();
    routeAbort=request;
    const payload={goal,profile:{done:profile.done,tasks:profile.tasks}};
    const work=typeof Worker==='function'?compute('route',payload,request.signal):
      import('./planner.mjs').then(({planGoal})=>planGoal(graph,state,goal));
    work.then(plan=>{
      if(!live||request.signal.aborted)return;
      cachedPlans.set(goal,plan);
      if(cachedPlans.size>8)cachedPlans.delete(cachedPlans.keys().next().value);
      routePlan=plan;routePending=false;refreshGuidance();
    }).catch(error=>{
      if(!live||request.signal.aborted)return;
      routePending=false;routeError=error.message;refreshGuidance();
    });
  }
  function isVisible(q,entry){
    return entry.visible||(profile.mode==='smart'&&(profile.showHidden||selectedQuest===q.id||highlights.has(q.id)));
  }
  function drawMapState(){
    map?.update({state,visible:isVisible,selected:active,route:highlights,
      priorities:new Map(suggestions.map(row=>[row.id,row.level])),picks});
  }
  function update(){
    if(!live)return;
    drawChapterNav();
    for(const control of modes.children){
      const pressed=String(control.dataset.mode===profile.mode);
      if(control.getAttribute('aria-pressed')!==pressed)control.setAttribute('aria-pressed',pressed);
    }
    requestRoute();
    refreshGuidance();
  }
  async function openChapter(id,{quest=null,node=null,focus=false}={}){
    const metadata=graph.chapters.get(id);
    if(!metadata)return;
    const run=++pending,owner=profile;
    profile.chapter=id;
    persist();
    active=null;selectedQuest=quest;
    mapHost.querySelector('p')?.remove();
    delete mapHost.dataset.chapter;
    map?.dispose(); map=null;
    const heading=$('.quest-map-header h3'),subtitle=$('.quest-map-header span');
    heading.textContent=plainTitle(metadata.title);
    subtitle.textContent=metadata.quests+' квестов'+(metadata.links?' · '+metadata.links+' ссылок':'');
    mapHost.append(element('p','skeleton skeleton-block','Открываю главу…'));
    detail.replaceChildren(element('p','small','Выбери квест на карте.'));
    update();
    try{
      const data=await loadChapter(graph,id);
      if(!live||run!==pending)return;
      chapter=data;
      const selection=(node&&chapter.nodes.find(entry=>entry.id===node))||chapter.nodes.find(entry=>entry.quest===quest);
      if(selection)active=selection.id;
      mapHost.querySelector('p')?.remove();
      map=mountMap(mapHost,{graph,chapter,sprite:spriteFor,image,state,visible:isVisible,selected:active,route:highlights,
        priorities:new Map(suggestions.map(row=>[row.id,row.level])),picks,camera:profile.camera[id],
        onMove:camera=>{
          owner.camera[id]=camera;
          persist();
        },onSelect:position=>selectNode(position)});
      mapHost.dataset.chapter=id;
      if(selection&&focus)map.focus(selection);
      if(selectedQuest)drawDetail();
    }catch(error){
      if(!live||run!==pending)return;
      mapHost.querySelector('p')?.remove();
      const errorBox=element('p','small',error.message+' ');
      errorBox.append(button('Повторить',()=>openChapter(id,{quest,focus})));
      mapHost.append(errorBox);
    }
  }
  function selectNode(position){
    if(selecting){
      if(picks.has(position.quest))picks.delete(position.quest);
      else picks.add(position.quest);
      drawBatch();drawMapState();
      return;
    }
    active=position.id;
    selectedQuest=position.quest;
    drawMapState();
    drawDetail();
    if(matchMedia('(max-width:760px)').matches)detail.scrollIntoView({block:'nearest'});
  }
  async function openQuest(id){
    const q=graph.quests.get(id);
    if(!q)return;
    if(!state.get(id).visible&&profile.mode==='book'){profile.mode='smart';persist();update()}
    const local=chapter?.id===profile.chapter&&chapter.nodes.find(node=>node.quest===id);
    if(local&&map){
      active=local.id;
      selectedQuest=id;
      drawMapState();
      map.focus(local);drawDetail();
    }else await openChapter(q.chapter,{quest:id,focus:true});
  }
  chapterSelect.onchange=()=>openChapter(chapterSelect.value);
  for(const control of root.querySelectorAll('[data-map]'))control.onclick=()=>{
    if(control.dataset.map==='center')map?.fit();
    else map?.zoom(control.dataset.map==='in'?1.25:.8);
  };
  $('.quest-pick-mode').onclick=()=>{
    selecting=!selecting;
    $('.quest-pick-mode').setAttribute('aria-pressed',String(selecting));
    drawBatch();drawMapState();
  };

  function labelResource(option){
    return (option.kind==='tag'?'Группа · ':'')+localName(option.id,option.kind==='tag');
  }
  function taskName(task){
    const resources=taskOptions(task);
    return plainTitle(task.label)||(resources.length===1?labelResource(resources[0]):taskLabels[task.type]||task.type);
  }
  function toolLink(spec){
    const [target,label,query]=spec;
    return button(label,()=>api.tool(target,query));
  }
  function questLink(id,label=title(id)){
    const b=button(label,()=>openQuest(id),'quest-text-link');
    return b;
  }
  function decorateText(text,parent){
    const paragraphs=text.flatMap(line=>line.split('\n'));
    for(const raw of paragraphs){
      if(!raw.trim())continue;
      if(raw.trim()==='{@pagebreak}'){
        parent.append(element('hr','quest-page'));
        continue;
      }
      const media=/\{image:([a-z0-9_:/.-]+)[^}]*\}/i.exec(raw);
      const paragraph=element('p');
      if(!media){styledText(paragraph,raw);parent.append(paragraph);continue}
      const url=image(media[1]);
      if(url){
        const art=element('img','quest-description-image');
        art.src=url;art.alt='Иллюстрация к заданию';art.loading='lazy';
        parent.append(art);
      }else{
        parent.append(element('p','small','Иллюстрация доступна в игровой книге.'));
      }
    }
  }
  function taskRow(q,task,entry){
    const row=element('div','quest-task'),content=element('div','quest-task-text'),resources=taskOptions(task);
    const item=resources.length===1&&resources[0].kind==='item'?resources[0].id:task.itemId;
    if(item)row.append(sprite(item));
    content.append(element('strong','',taskName(task)),
      element('span','small',(taskLabels[task.type]||task.type)+(task.optional_task?' · необязательное':'')+
        (task.consume_items?' · расходует предметы':'')+(task.only_from_crafting?' · только из крафта':'')));
    if(task.type==='observation')content.append(element('span','small',localName(task.to_observe||'')+
      (task.timer?' · '+task.timer+' тиков':'')+(task.observe_type?' · '+task.observe_type:'')));
    for(const key of ['dimension','biome','entity','stage']){
      if(task[key])content.append(element('span','small',localName(task[key])));
    }
    if(task.match_nbt||task.weak_nbt_match)content.append(element('small','small','Игра проверяет данные предмета (NBT).'));
    if(resources.length){
      const links=element('div','quest-resource-links');
      for(const option of resources){
        links.append(button(labelResource(option),()=>api.craft(option.id,task.required,option.kind),'quest-text-link'));
      }
      content.append(links);
    }else if(task.filter){
      const code=element('details','quest-rule');
      code.append(element('summary','','Условие фильтра'),element('code','',task.filter));
      content.append(code);
    }
    const input=element('input','control quest-task-count');
    input.type='number';input.inputMode='numeric';input.min=0;input.max=task.required;input.step=1;
    input.value=entry.explicit?task.required:profile.tasks[q.id]?.[task.id]||0;
    input.disabled=entry.explicit;
    input.setAttribute('aria-label','Выполнено: '+taskName(task));
    input.onchange=()=>{setTask(profile,q,task.id,input.value);changeProgress()};
    const counter=element('div','quest-task-numbers');
    counter.append(input,element('span','small','/ '+task.required));
    row.append(content,counter);
    return row;
  }

  async function drawDetail(){
    const id=selectedQuest,run=++detailRun;
    if(!id){detail.replaceChildren(element('p','small','Выбери квест на карте.'));return}
    const q=graph.quests.get(id),entry=state.get(id);
    const titleBlock=element('div','quest-detail-heading');
    if(q.icon)titleBlock.append(questIcon(q));
    const heading=element('div');
    heading.append(element('h3','',titleFor(q)),element('span','quest-state',entry.informational?'Информационный':stateLabels[entry.status]));
    heading.lastChild.dataset.state=entry.status;
    titleBlock.append(heading);
    const actions=element('div','quest-actions');
    if(!entry.informational){
      const mark=button(entry.complete?'Отменить выполнение':'Отметить выполненным',()=>{
        markQuest(profile,id,!entry.complete);changeProgress();
      },entry.complete?'btn btnGhost':'btn btnPrimary');
      actions.append(mark);
    }
    if(profile.mode==='smart'){
      actions.append(button(profile.goal===id?'Убрать цель':'Выбрать целью',()=>{
        profile.goal=profile.goal===id?null:id;routeIndex=0;persist();update();drawDetail();
      }),button(picks.has(id)?'Убрать из расчёта':'К материалам',()=>{
        if(picks.has(id))picks.delete(id);else picks.add(id);
        drawMapState();drawBatch();drawDetail();
        if(picks.has(id))batch.scrollIntoView({block:'nearest'});
      }));
    }
    if(api.share)actions.append(api.share(id));
    detail.replaceChildren(titleBlock,actions);
    const content=element('div','quest-detail-body');
    content.append(element('p','small skeleton','Загрузка задания…'));
    detail.append(content);
    try{
      const source=await loadChapter(graph,q.chapter);
      if(run!==detailRun||selectedQuest!==id)return;
      const d=source.details[id];
      content.replaceChildren();
      if(!entry.available&&q.flags.hide_details_until_startable&&profile.mode==='book'){
        content.append(element('p','small','Условия появятся после открытия квеста.'));
      }else{
        if(d.subtitleText)styledText(content.appendChild(element('p','quest-subtitle')),d.subtitleText);
        if(!entry.complete&&q.flags.hide_text_until_complete&&profile.mode==='book'){
          content.append(element('p','small','Описание откроется после завершения.'));
        }else decorateText(d.localized,content);
        if(d.tasks.length){
          const requirements=element('div','quest-requirements');
          requirements.append(element('h4','','Официальные требования'));
          if(d.tasks.every(task=>task.optional_task))requirements.append(element('p','small','Чтобы закрыть квест, выполни любое из этих требований.'));
          requirements.append(...d.tasks.map(task=>taskRow(q,task,entry)));
          content.append(requirements);
        }
        if(d.rewards.length){
          content.append(element('h4','','Награды'));
          for(const reward of d.rewards){
            const row=element('div','quest-reward');
            if(reward.itemId)row.append(sprite(reward.itemId));
            row.append(element('span','',plainTitle(reward.label)||localName(reward.itemId)),element('strong','','×'+reward.required));
            content.append(row);
          }
        }
      }
      const deps=dependencyState(q,state);
      for(const [heading,ids] of [['Предшествующие',q.deps],['Следующие',graph.following.get(id)]]){
        if(!ids.length)continue;
        const links=element('details','quest-links');
        links.append(element('summary','',heading+' · '+ids.length));
        if(ids===q.deps){
          const type=deps.field==='started'?'начать':'завершить';
          links.append(element('p','small','Нужно '+type+' '+deps.needed+' из '+ids.length+'. Ещё '+deps.remaining+'.'));
        }
        links.append(...ids.map(id=>questLink(id,title(id)+(state.get(id).complete?' ✓':''))));
        content.append(links);
      }
      if(profile.mode==='smart'){
        const help=element('section','quest-help'),note=notes[id];
        help.append(element('h4','','Совет Kuznica'));
        if(note){
          help.append(element('p','',note.instructions),element('p','small',note.source));
          if(note.tools)help.append(...note.tools.map(toolLink));
        }else help.append(element('p','small','Практическая инструкция для этого квеста пока не проверена.'));
        content.append(help);
      }
    }catch(error){
      if(run===detailRun)content.replaceChildren(element('p','small',error.message),button('Повторить',drawDetail));
    }
  }

  function drawSmart(){
    smart.hidden=profile.mode!=='smart';
    if(smart.hidden)return;
    const recPanel=element('section','quest-panel'),goalPanel=element('section','quest-panel');
    recPanel.append(element('h3','','Что делать дальше'));
    if(!suggestions.length)recPanel.append(element('p','small','В этой главе пока нет доступных заданий. Выбери цель или проверь зависимости.'));
    for(const suggestion of suggestions){
      const row=element('article','quest-suggestion');
      const badge=element('span','quest-priority',priorityLevels[suggestion.level]);
      badge.dataset.level=suggestion.level;
      row.append(questLink(suggestion.id),badge,element('p','small',suggestion.reason));
      if(suggestion.remaining.length)row.append(element('p','small','Подготовить: '+suggestion.remaining.slice(0,3).map(task=>taskName(task)+' ×'+task.required).join(', ')+
        (suggestion.remaining.length>3?' и ещё '+(suggestion.remaining.length-3):'')));
      if(suggestion.verified)row.append(element('p','small',suggestion.verified+' · экспертная оценка'));
      if(suggestion.gates.length)row.append(element('p','small','Может открыть: '+suggestion.gates.slice(0,3).map(title).join(', ')));
      if(notes[suggestion.id]?.tools)row.append(...notes[suggestion.id].tools.map(toolLink));
      else{
        const task=suggestion.remaining.find(task=>taskOptions(task).length===1);
        const item=task&&taskOptions(task)[0];
        if(item)row.append(button('Открыть рецепт',()=>api.craft(item.id,task.required,item.kind)));
      }
      recPanel.append(row);
    }
    goalPanel.append(element('h3','','Маршрут к цели'));
    const controls=element('div','quest-actions');
    controls.append(button('Текущая глава — цель',()=>{
      profile.goal=profile.chapter;routeIndex=0;persist();update();drawDetail();
    }),button(profile.showHidden?'Скрыть спойлеры':'Показать скрытое',()=>{
      profile.showHidden=!profile.showHidden;persist();drawMapState();drawSmart();
    }),button('Сброс главы',()=>{
      if(confirm('Сбросить отметки квестов этой главы?')){resetChapter(profile,graph,profile.chapter);changeProgress()}
    }));
    goalPanel.append(controls);
    if(!profile.goal){
      goalPanel.append(element('p','small','Выбери любой квест на карте или поставь целью обязательные задания главы.'));
    }else{
      const target=graph.chapters.get(profile.goal)?.title||title(profile.goal);
      goalPanel.append(element('h4','',plainTitle(target)),button('Убрать цель',()=>{
        profile.goal=null;persist();update();drawDetail();
      }));
      if(routePending)goalPanel.append(element('p','small skeleton','Считаю маршрут…'));
      else if(routeError)goalPanel.append(element('p','small',routeError),button('Повторить расчёт',()=>{routeStateRef=null;update()}));
      else if(routePlan?.routes.length){
        const route=routePlan.routes[routeIndex];
        if(routePlan.routes.length>1){
          const select=element('select','select');
          select.setAttribute('aria-label','Маршрут');
          select.append(...routePlan.routes.map((entry,i)=>new Option('Вариант '+(i+1)+' · '+entry.filter(step=>!step.informational).length+' заданий',i)));
          select.value=routeIndex;
          select.onchange=()=>{routeIndex=Number(select.value);update()};
          goalPanel.append(select);
        }
        goalPanel.append(element('p','small','Цели выполнены: '+routePlan.completed+' / '+routePlan.targets.length+
          '. Варианты сравниваются по числу заданий. Стоимость ресурсов зависит от рецептов.'));
        const parallel=route.filter(step=>step.ready&&!step.informational);
        if(parallel.length>1)goalPanel.append(element('p','small','Можно начать параллельно · '+parallel.length));
        const satisfied=new Set();
        for(const row of route){
          const deps=dependencyState(graph.quests.get(row.id),state);
          for(const id of deps.met.slice(0,deps.needed))satisfied.add(id);
        }
        if(satisfied.size){
          const summary=element('details','quest-links');
          summary.append(element('summary','','Уже учтённые условия · '+satisfied.size),
            ...[...satisfied].map(id=>questLink(id,title(id)+(state.get(id).complete?' · завершён':' · начат'))));
          goalPanel.append(summary);
        }
        const list=element('ol','quest-route');
        for(const row of route){
          const li=element('li');
          li.append(questLink(row.id),element('small','',row.informational?'Информационный':row.ready?'Доступен':row.kind==='start'?'Достаточно начать':'Ждёт условий'));
          list.append(li);
        }
        if(!route.length)goalPanel.append(element('p','small','Цель выполнена.'));
        else{
          goalPanel.append(list,button('Материалы маршрута',()=>{
            for(const step of route)if(!step.informational&&step.kind==='complete')picks.add(step.id);
            drawBatch();drawMapState();batch.scrollIntoView({block:'nearest'});
          }));
        }
      }else goalPanel.append(element('p','small','Путь по известным условиям не найден.'));
    }
    smart.replaceChildren(recPanel,goalPanel);
  }

  function drawBatch(){
    batch.hidden=!selecting&&(!picks.size||profile.mode==='book');
    if(batch.hidden)return;
    batch.className='quest-batch quest-panel';
    const list=[...picks].map(id=>graph.quests.get(id)).filter(Boolean);
    batch.replaceChildren(element('h3','','Выбрано квестов · '+list.length));
    if(!list.length){batch.append(element('p','small','Выбирай квесты на карте для общего расчёта или отметки.'));return}
    const fields=element('div','quest-batch-options');
    for(const q of list){
      const row=element('details','quest-links');
      row.append(element('summary','',titleFor(q)));
      row.append(button('Убрать из списка',()=>{picks.delete(q.id);drawBatch();drawMapState()}));
      if(!state.get(q.id).complete)for(const task of q.tasks){
        const options=taskOptions(task);
        if(options.length>1||options.some(option=>option.kind==='tag')){
          const select=element('select','select');
          select.append(new Option('Уточни вариант',''),...options.filter(option=>option.kind==='item').map(option=>new Option(labelResource(option),option.id)));
          const previous=choices.get(task.id);
          if(previous&&!Array.from(select.options).some(option=>option.value===previous.id))select.append(new Option(api.name(previous.id),previous.id));
          select.value=previous?.id||'';
          select.onchange=()=>{
            if(select.value)choices.set(task.id,{id:select.value,kind:'item'});
            else choices.delete(task.id);
          };
          row.append(labeled(taskName(task),select));
          if(options.some(option=>option.kind==='tag')){
            const resolve=button('Показать предметы группы',async()=>{
              resolve.disabled=true;
              try{
                const tags=options.filter(option=>option.kind==='tag');
                const ids=[...new Set((await Promise.all(tags.map(option=>api.tag(option.id)))).flat())];
                const added=new Set(Array.from(select.options).map(option=>option.value));
                for(const id of ids.sort((a,b)=>api.name(a).localeCompare(api.name(b),'ru'))){
                  if(!added.has(id))select.append(new Option(api.name(id),id));
                }
                resolve.textContent=ids.length?'Варианты загружены':'В базе нет списка группы';
              }catch{resolve.textContent='Повторить загрузку группы';resolve.disabled=false}
            });
            row.append(resolve);
          }
        }
      }
      fields.append(row);
    }
    const actions=element('div','quest-actions'),output=element('div','quest-material-output');
    const bulk=value=>{
      if(!confirm((value?'Отметить':'Снять отметки и частичный прогресс у')+' выбранных квестов ('+list.length+')?'))return;
      for(const q of list)markQuest(profile,q.id,value);
      changeProgress();
    };
    const calculate=button('Рассчитать материалы',async()=>{
      const {items,unresolved}=requirementBatch(list,profile,state,choices);
      output.replaceChildren();
      if(unresolved.length)output.append(element('p','small','Требуют уточнения: '+unresolved.length+'. '+[...new Set(unresolved.map(row=>row.reason))].join(' ')));
      if(!items.length){output.append(element('p','small','Однозначных предметных требований для расчёта нет.'));return}
      calculate.disabled=true;
      const status=element('p','small skeleton','Собираю общую цепочку EMI…');
      output.append(status);
      try{
        const plan=await api.materials(items,()=>output.isConnected);
        if(!output.isConnected)return;
        status.remove();
        if(plan.metals.length){
          output.append(element('h4','','Металлы · подтверждённые формы'));
          for(const {id,count} of plan.metals)output.append(element('p','',api.name(id)+' · '+count+' мБ'));
        }
        if(plan.uncertain)output.append(element('p','small','Металлический эквивалент части компонентов требует выбора группы в крафтах.'));
        for(const [label,rows] of [['Материалы к подготовке',plan.leaves],['Промежуточное производство',plan.intermediate]]){
          const detail=element('details','quest-links');
          detail.append(element('summary','',label+' · '+rows.length));
          detail.open=label==='Материалы к подготовке';
          detail.append(...rows.map(row=>row.link?
            button(row.label+' · '+row.count+row.unit,()=>api.craft(row.link,row.count),'quest-text-link'):element('p','small',row.label+' · '+row.count+row.unit)));
          output.append(detail);
        }
        if(plan.equipment.length)output.append(element('p','small','Оборудование и инструменты: '+plan.equipment.join(', ')));
        if(plan.warnings.length)output.append(element('p','small',plan.warnings.join(' ')));
      }catch(error){status.classList.remove('skeleton');status.textContent=error.message}
      finally{calculate.disabled=false}
    },'btn btnPrimary');
    actions.append(calculate,button('Отметить',()=>bulk(true)),button('Снять отметки',()=>bulk(false)),button('Очистить выбор',()=>{
      picks.clear();choices.clear();drawBatch();drawMapState();
    }));
    batch.append(fields,actions,output);
  }

  async function runSearch(){
    if(!live)return;
    searchAbort?.abort();
    const request=new AbortController();
    searchAbort=request;
    const run=++searchRun;
    searchResult.hidden=!search.value.trim()&&!searchStatus.value;
    if(searchResult.hidden)return;
    searchResult.replaceChildren(element('p','small skeleton','Поиск…'));
    try{
      const matches=await searchQuests(graph,search.value,state,searchStatus.value,request.signal);
      if(run!==searchRun)return;
      searchResult.replaceChildren();
      for(const q of matches.slice(0,18)){
        const link=button('',()=>{
          search.value='';searchStatus.value='';searchResult.hidden=true;openQuest(q.id);
        },'quest-search-row');
        if(q.icon)link.append(questIcon(q));
        const text=element('span');
        text.append(element('strong','',titleFor(q)),element('small','small',plainTitle(graph.chapters.get(q.chapter).title)+' · '+stateLabels[state.get(q.id).status]));
        link.append(text);searchResult.append(link);
      }
      if(!matches.length)searchResult.append(element('p','small','Квесты не найдены.'));
      if(matches.length>18)searchResult.append(element('p','small','Найдено '+matches.length+' · уточни запрос или статус.'));
    }catch(error){
      if(run===searchRun&&!request.signal.aborted)searchResult.replaceChildren(element('p','small',error.message),button('Повторить',runSearch));
    }
  }
  search.oninput=()=>{clearTimeout(searchTimer);searchAbort?.abort();searchRun++;searchTimer=setTimeout(runSearch,125)};
  searchStatus.onchange=runSearch;
  search.onkeydown=event=>{
    if(event.key==='Escape'){searchResult.hidden=true;searchRun++;searchAbort?.abort();clearTimeout(searchTimer)}
    if(event.key==='Enter')searchResult.querySelector('button')?.click();
    if(event.key==='ArrowDown'){event.preventDefault();searchResult.querySelector('button')?.focus()}
  };
  buildChapterNav();
  drawProfiles();
  loadSprites().then(()=>{
    for(const {art,icon} of chapterButtons.values())if(icon)art.replaceChildren(sprite(icon));
    if(live){map?.refreshSprites();if(selectedQuest)drawDetail()}
  }).catch(()=>{});
  await openChapter(profile.chapter);
  return {
    openQuest,
    enter(selection){
      const reopen=!live;
      live=true;
      if(selection)return openQuest(selection);
      if(reopen)return openChapter(profile.chapter,{quest:selectedQuest,node:active});
    },
    leave(){
      live=false;
      pending++;detailRun++;searchRun++;
      routeAbort?.abort();searchAbort?.abort();clearTimeout(searchTimer);
      if(routePending)routeStateRef=null;
      stopCompute();
      map?.dispose();map=null;chapter=null;
      searchResult.hidden=true;
    }
  };
}
