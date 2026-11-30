import {chapterEdges} from './graph.mjs';
import {lineVisible} from './dependencies.mjs';

const ns='http://www.w3.org/2000/svg';
const unit=42;
const svg=(name,attrs={})=>{
  const node=document.createElementNS(ns,name);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  return node;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const polar=(count,radius)=>Array.from({length:count},(_,i)=>{
  const angle=i*2*Math.PI/count-Math.PI/2;
  const r=Array.isArray(radius)?radius[i%radius.length]:radius;
  return [r*Math.cos(angle),r*Math.sin(angle)].join(',');
}).join(' ');

function frame(shape,radius){
  if(shape==='none')return null;
  if(shape==='circle')return svg('circle',{r:radius,class:'quest-frame'});
  if(shape==='heart'){
    const path=svg('path',{d:'M0 9C-2 6-11 0-11-5C-11-12-3-13 0-7C3-13 11-12 11-5C11 0 2 6 0 9Z',
      transform:'scale('+radius/11+')',class:'quest-frame'});
    return path;
  }
  if(shape==='diamond')return svg('polygon',{points:polar(4,radius),class:'quest-frame'});
  if(shape==='gear')return svg('polygon',{points:polar(24,[radius,radius,radius*.79,radius*.79]),class:'quest-frame'});
  if(['hexagon','octagon','pentagon'].includes(shape)){
    return svg('polygon',{points:polar({hexagon:6,octagon:8,pentagon:5}[shape],radius),class:'quest-frame'});
  }
  return svg('rect',{x:-radius,y:-radius,width:2*radius,height:2*radius,rx:shape==='rsquare'?radius*.23:radius*.09,class:'quest-frame'});
}

export function mapBounds(nodes,images=[]){
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const node of [...nodes,...images]){
    const x=node.x*unit,y=node.y*unit,halfWidth=(node.width||node.size||1)*unit/2,halfHeight=(node.height||node.size||1)*unit/2;
    left=Math.min(left,x-halfWidth);top=Math.min(top,y-halfHeight);right=Math.max(right,x+halfWidth);bottom=Math.max(bottom,y+halfHeight);
  }
  return nodes.length?{left,top,right,bottom}:{left:-unit,top:-unit,right:unit,bottom:unit};
}

export function mountMap(host,{graph,chapter,icon,image,state,visible,selected,route,priorities,picks,camera,onMove,onSelect}){
  const viewport=svg('svg',{class:'quest-svg',role:'group','aria-label':'Карта квестов'});
  const defs=svg('defs'),pattern=svg('pattern',{id:'questMapGrid',width:unit/2,height:unit/2,patternUnits:'userSpaceOnUse'});
  pattern.append(svg('circle',{cx:1,cy:1,r:.8,class:'quest-grid-dot'}));
  defs.append(pattern);
  viewport.append(defs);
  const scene=svg('g'),decorations=svg('g',{'aria-hidden':'true'}),connections=svg('g',{'aria-hidden':'true'});
  const nodes=svg('g');
  viewport.append(scene);
  scene.append(svg('rect',{x:-1e4,y:-1e4,width:2e4,height:2e4,fill:'url(#questMapGrid)'}),decorations,connections,nodes);
  host.prepend(viewport);
  const sizes=chapter.nodes.map(node=>({...node,size:node.size??1}));
  const bounds=mapBounds(sizes,chapter.images);
  const initial=camera?{...camera}:null;
  let view=initial,width=host.clientWidth,height=host.clientHeight;
  const entries=new Map(),edges=[];
  const touches=new Map();
  let dragged=false,down=null;
  for(const drawing of chapter.images){
    const href=image(drawing.image);
    if(!href&&drawing.image!=='ftbquests:textures/shapes/square/outline.png')continue;
    const x=drawing.x*unit,y=drawing.y*unit,w=drawing.width*unit,h=drawing.height*unit;
    const attrs={x:x-w/2,y:y-h/2,width:w,height:h,
      opacity:(drawing.alpha??255)/255,transform:'rotate('+(drawing.rotation||0)+' '+x+' '+y+')'};
    decorations.append(href?svg('image',{...attrs,href}):svg('rect',{...attrs,rx:5,class:'quest-decoration-frame'}));
  }
  for(const {source,target} of chapterEdges(chapter,graph)){
    const before=graph.quests.get(source.quest),after=graph.quests.get(target.quest);
    if(!lineVisible(before,after,chapter))continue;
    const edge=svg('line',{x1:source.x*unit,y1:source.y*unit,x2:target.x*unit,y2:target.y*unit,class:'quest-edge'});
    connections.append(edge);edges.push({edge,source,target});
  }
  for(const position of sizes){
    const quest=graph.quests.get(position.quest);
    if(!quest)continue;
    const size=position.size*unit,group=svg('g',{
      class:'quest-node','data-node':position.id,'data-quest':quest.id,role:'button',tabindex:0,
      transform:'translate('+position.x*unit+' '+position.y*unit+')'
    });
    const label=svg('title');
    const outline=frame(position.shape||chapter.defaultShape,size/2);
    const iconSize=26*Math.max(.78,Math.min(position.size,2.4))*(position.iconScale||1);
    const foreign=svg('foreignObject',{x:-iconSize/2,y:-iconSize/2,width:iconSize,height:iconSize,'aria-hidden':'true'});
    const item=document.createElement('span');
    item.className='quest-node-icon';
    const original=position.icon||quest.icon;
    const fallback=original===quest.icon&&quest.displayIcon;
    if(original){
      const sprite=icon(fallback||original);
      if(fallback)sprite.title='Предмет из условия квеста';
      item.append(sprite);
    }
    const badge=svg('text',{x:size/2,y:-size/2+2,class:'quest-badge','text-anchor':'middle','aria-hidden':'true'});
    const status=svg('text',{x:size/2,y:size/2+2,class:'quest-node-status','text-anchor':'middle','aria-hidden':'true'});
    group.append(label);
    if(outline)group.append(outline);
    else group.append(svg('rect',{x:-size/2,y:-size/2,width:size,height:size,fill:'transparent'}));
    foreign.append(item);
    group.append(foreign,badge,status);
    group.addEventListener('keydown',event=>{
      if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelect(position)}
    });
    // Playwright and assistive software can activate a node without pointer events.
    group.addEventListener('click',event=>{if(event.detail===0)onSelect(position)});
    nodes.append(group);
    entries.set(position.id,{quest,position,group,label,badge,status});
  }

  function fit(){
    const available=Math.max(160,width-52),vertical=Math.max(140,height-48);
    view={x:(bounds.left+bounds.right)/2,y:(bounds.top+bounds.bottom)/2,
      scale:clamp(Math.min(available/(bounds.right-bounds.left),vertical/(bounds.bottom-bounds.top)),.12,1.5)};
    paint();
  }
  const mini=svg('svg',{class:'quest-mini',viewBox:[bounds.left,bounds.top,bounds.right-bounds.left,bounds.bottom-bounds.top].join(' '),
    'aria-hidden':'true'});
  const marker=svg('rect',{class:'quest-mini-view'});
  if(sizes.length>=26){
    for(const node of sizes)mini.append(svg('circle',{cx:node.x*unit,cy:node.y*unit,r:4,class:'quest-mini-node'}));
    mini.append(marker);
    host.append(mini);
    mini.addEventListener('click',event=>{
      const matrix=mini.getScreenCTM();
      if(!matrix)return;
      const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
      view.x=p.x;view.y=p.y;paint();onMove({...view});
    });
  }
  function paint(){
    if(!view)return;
    scene.setAttribute('transform','translate('+width/2+' '+height/2+') scale('+view.scale+') translate('+(-view.x)+' '+(-view.y)+')');
    const mw=width/view.scale,mh=height/view.scale;
    for(const [key,value] of Object.entries({x:view.x-mw/2,y:view.y-mh/2,width:mw,height:mh}))marker.setAttribute(key,value);
  }
  function resize(){
    width=host.clientWidth;height=host.clientHeight;
    viewport.setAttribute('viewBox','0 0 '+width+' '+height);
    if(!view)fit();
    else paint();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(host);
  resize();
  function point(event){
    const rect=viewport.getBoundingClientRect();
    return {x:event.clientX-rect.left,y:event.clientY-rect.top};
  }
  function zoom(scale,x=width/2,y=height/2){
    const next=clamp(scale,.12,4),offset=1/view.scale-1/next;
    view.x+=(x-width/2)*offset;
    view.y+=(y-height/2)*offset;
    view.scale=next;
    paint();
  }
  viewport.addEventListener('wheel',event=>{
    event.preventDefault();
    const p=point(event);
    zoom(view.scale*Math.exp(-event.deltaY*(event.deltaMode===1?.04:.0018)),p.x,p.y);
    onMove({...view});
  },{passive:false});
  viewport.addEventListener('pointerdown',event=>{
    if(event.button!==0&&event.pointerType==='mouse')return;
    if(!touches.size){
      dragged=false;
      down={id:event.target.closest('[data-node]')?.dataset.node,point:point(event)};
    }
    touches.set(event.pointerId,point(event));
    viewport.setPointerCapture(event.pointerId);
  });
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  viewport.addEventListener('pointermove',event=>{
    const old=touches.get(event.pointerId);
    if(!old)return;
    const p=point(event),other=[...touches].find(([id])=>id!==event.pointerId)?.[1];
    if(other){
      dragged=true;
      view.x+=(old.x-p.x)/(2*view.scale);view.y+=(old.y-p.y)/(2*view.scale);
      zoom(view.scale*distance(p,other)/Math.max(1,distance(old,other)),(p.x+other.x)/2,(p.y+other.y)/2);
    }else if(dragged||distance(p,down.point)>4){
      dragged=true;
      view.x+=(old.x-p.x)/view.scale;view.y+=(old.y-p.y)/view.scale;
      paint();
    }
    touches.set(event.pointerId,p);
  });
  function pointerEnd(event){
    if(!touches.delete(event.pointerId)||touches.size)return;
    if(dragged)onMove({...view});
    else if(event.type==='pointerup'&&entries.has(down?.id))onSelect(entries.get(down.id).position);
    down=null;
  }
  viewport.addEventListener('pointerup',pointerEnd);
  viewport.addEventListener('pointercancel',pointerEnd);

  function update(next){
    ({state,visible,selected,route,priorities,picks}=next);
    for(const {quest,position,group,label,badge,status} of entries.values()){
      const entry=state.get(quest.id),name=quest.title.replace(/[&§][0-9a-fk-or]/gi,'');
      const statusText={complete:'выполнен',partial:'частично',available:'доступен',locked:'заблокирован'}[entry.status];
      const labelText=name+' · '+statusText+(position.link?' · ссылка':'');
      group.style.display=visible(quest,entry)?'':'none';
      group.dataset.status=entry.status;
      group.dataset.route=String(route.has(quest.id));
      group.dataset.selected=String(selected===position.id);
      group.dataset.picked=String(picks.has(quest.id));
      group.setAttribute('aria-label',labelText);
      group.setAttribute('aria-pressed',String(selected===position.id));
      label.textContent=labelText;
      const priority=priorities.get(quest.id);
      badge.textContent=priority!=null?String(priority+1):position.link?'↗':'';
      status.textContent={complete:'✓',partial:'◐',available:'',locked:'–'}[entry.status];
    }
    for(const {edge,source,target} of edges){
      edge.style.display=entries.get(source.id)?.group.style.display||entries.get(target.id)?.group.style.display?'none':'';
      edge.dataset.route=String(route.has(source.quest)&&route.has(target.quest));
      edge.dataset.met=String(state.get(source.quest).complete);
    }
  }
  update({state,visible,selected,route,priorities,picks});
  return {
    update,
    focus(position){
      view={x:position.x*unit,y:position.y*unit,scale:Math.max(view.scale,.85)};paint();onMove({...view});
    },
    fit(){fit();onMove({...view})},
    zoom(factor){zoom(view.scale*factor);onMove({...view})},
    dispose(){observer.disconnect();viewport.remove();mini.remove()}
  };
}
