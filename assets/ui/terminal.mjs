import {sections,bindNavigation,sectionHash,sectionFromHash} from './navigation.mjs';
import {bindAppearance} from './preferences.mjs';
import {bindSearch} from './search.mjs';

export function uiIcon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use=document.createElementNS(svg.namespaceURI,'use');
  svg.classList.add('icon-ui');
  svg.setAttribute('aria-hidden','true');
  use.setAttribute('href',new URL('../brand/icons.svg#'+name,import.meta.url));
  svg.append(use);
  return svg;
}

export function mountTerminal({routes,sources,activity,openShared,initialSection}) {
  const get=id=>document.getElementById(id);
  for(const node of document.querySelectorAll('[data-ui-icon]'))node.prepend(uiIcon(node.dataset.uiIcon));
  const tools=get('homeTools');
  const toolEntries=sections.slice(1).map(([id,label,,description,symbol])=>{
    const button=document.createElement('button'),icon=document.createElement('span'),text=document.createElement('span');
    const title=document.createElement('strong'),details=document.createElement('small');
    button.type='button';
    button.className='home-tool';
    button.onclick=()=>navigate(id);
    icon.className='home-tool-icon';
    icon.append(uiIcon(symbol));
    title.textContent=label;
    details.textContent=description;
    text.append(title,details);
    button.append(icon,text);
    tools.append(button);
    return {id,label,symbol,aliases:[description],open:()=>navigate(id)};
  });
  const appearance=bindAppearance(document.documentElement,{
    density:get('appearanceDensity'),sidebar:get('appearanceSidebar'),motion:get('appearanceMotion')
  },localStorage);
  const preferenceDialog=get('appearanceDialog');
  get('terminalPreferences').onclick=()=>preferenceDialog.showModal();

  function navigate(id){
    if(!routes[id])return;
    if(location.hash!==sectionHash(id))history.pushState(null,'',sectionHash(id));
    routes[id]();
    window.scrollTo(0,0);
    document.querySelector('main:not([hidden])')?.focus({preventScroll:true});
  }
  const navigation=bindNavigation(document,navigate,appearance);
  bindSearch({
    dialog:get('globalSearchDialog'),input:get('globalQuery'),results:get('globalResults'),status:get('globalSearchStatus'),
    openers:[get('terminalSearch'),get('homeSearch')],
    sources:[{title:'Инструменты',entries:()=>toolEntries},...sources],
    icon:entry=>entry.icon?.()||uiIcon(entry.symbol||'craft')
  });

  function renderActivity(){
    for(const {id,entries,empty} of activity()){
      const list=get(id);
      list.replaceChildren();
      for(const entry of entries){
        const button=document.createElement('button'),label=document.createElement('span');
        button.type='button';
        button.className='home-entry';
        button.append(entry.icon?.()||uiIcon(entry.symbol||'saved'),label);
        label.textContent=entry.label;
        button.onclick=entry.open;
        list.append(button);
      }
      if(!entries.length){
        const text=document.createElement('p');
        text.textContent=empty;
        list.append(text);
      }
    }
  }

  let previousLocation;
  function openLocation(){
    if(previousLocation===location.href)return;
    previousLocation=location.href;
    if(openShared())return;
    const section=sectionFromHash(location.hash);
    routes[section||(!location.hash&&routes[initialSection]?initialSection:'home')]();
  }
  function updateConnection(){
    const indicator=get('terminalConnection');
    indicator.textContent=navigator.onLine?'В сети':'Без сети';
    indicator.dataset.online=String(navigator.onLine);
  }
  window.addEventListener('online',updateConnection);
  window.addEventListener('offline',updateConnection);
  updateConnection();
  window.addEventListener('hashchange',openLocation);
  window.addEventListener('popstate',openLocation);
  return {
    active(id,workspace){
      if(sectionFromHash(location.hash)&&location.hash!==sectionHash(id)){
        history.replaceState(null,'',sectionHash(id));
      }
      previousLocation=location.href;
      navigation.active(id);
      workspace.classList.remove('terminal-section-enter');
      requestAnimationFrame(()=>{if(!workspace.hidden)workspace.classList.add('terminal-section-enter')});
      if(id==='home')renderActivity();
    },
    renderActivity, openLocation, navigate
  };
}
