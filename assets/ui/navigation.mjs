export const sections = [
  ['home','Мастерская','navHome','Инструменты и твоя история','home'],
  ['emi','Крафты','navFull','Рецепты, цепочки и расход металлов','craft'],
  ['forge','Кузница','navForge','План действий на наковальне','anvil'],
  ['alloys','Сплавы','navAlloys','Состав, запасы и оптимизация','alloy'],
  ['farm','Сельское хозяйство','navFarm','Культуры, почва и условия роста','farm'],
  ['cooking','Кулинария','navCooking','Блюда, ингредиенты и питание','food'],
  ['geo','Геология','navGeo','Руды, породы и высоты генерации','geo'],
  ['progression','Прогрессия','navProgression','Книга квестов и маршрут к цели','quests'],
  ['multi','Мультиблоки','navMulti','Слои, блоки и ведомости','multi']
];
const ids=new Set(sections.map(([id])=>id));
export const sectionFromHash=hash=>{
  const id=new URLSearchParams(hash.replace(/^#/,'')).get('section');
  return ids.has(id)?id:null;
};
export const sectionHash=id=>ids.has(id)?'#section='+id:'';

export function bindNavigation(root,navigate,appearance) {
  const menuToggle=root.querySelector('#menuToggle');
  const sidebar=root.querySelector('#terminalSidebar');
  const mobile=matchMedia('(max-width: 760px)');
  const setDrawer=open=>{
    document.documentElement.dataset.drawer=String(open);
    menuToggle.setAttribute('aria-expanded',String(open));
    sidebar.inert=mobile.matches&&!open;
    root.querySelector('#menuScrim').hidden=!open;
  };
  root.querySelector('#sidebarToggle').onclick=()=>
    appearance.set('sidebar',appearance.get('sidebar')==='expanded'?'collapsed':'expanded');
  menuToggle.onclick=()=>{
    const open=menuToggle.getAttribute('aria-expanded')!=='true';
    setDrawer(open);
    if(open)(sidebar.querySelector('[aria-current=page]')||sidebar.querySelector('button')).focus();
  };
  root.querySelector('#menuScrim').onclick=()=>{setDrawer(false);menuToggle.focus()};
  mobile.addEventListener('change',()=>setDrawer(false));
  root.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&menuToggle.getAttribute('aria-expanded')==='true'){
      setDrawer(false);
      menuToggle.focus();
    }
  });
  setDrawer(false);
  for(const [id,,buttonId] of sections){
    root.querySelector('#'+buttonId).onclick=()=>{setDrawer(false);navigate(id)};
  }
  return {
    active(id){
      setDrawer(false);
      for(const [section,label,buttonId] of sections){
        const button=root.querySelector('#'+buttonId);
        if(id===section){
          button.setAttribute('aria-current','page');
          root.querySelector('#terminalLocation').textContent=label;
        }else button.removeAttribute('aria-current');
      }
    }
  };
}
