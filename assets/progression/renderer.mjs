import {chapterEdges} from './graph.mjs';
import {lineVisible} from './dependencies.mjs';
import {clamp,lineInView,mapBounds,unit} from './geometry.mjs';

const palette={
  locked:['#56675a','#222c25'],available:['#b3b58a','#2e392d'],
  complete:['#8bb69a','#233d31'],partial:['#ddb36c','#3e3426']
};
const labels={complete:'выполнен',partial:'частично',available:'доступен',locked:'заблокирован'};
const symbols={complete:'✓',partial:'◐',available:'',locked:'–'};
const paths=new Map();
function frame(shape,radius){
  if(shape==='none')return null;
  const key=shape+':'+radius;
  if(paths.has(key))return paths.get(key);
  let path=new Path2D();
  const sides={hexagon:6,octagon:8,pentagon:5,diamond:4,gear:24}[shape];
  if(shape==='circle')path.arc(0,0,radius,0,Math.PI*2);
  else if(shape==='heart'){
    path.addPath(new Path2D('M0 9C-2 6-11 0-11-5C-11-12-3-13 0-7C3-13 11-12 11-5C11 0 2 6 0 9Z'),
      new DOMMatrix().scale(radius/11));
  }else if(sides){
    for(let i=0;i<sides;i++){
      const angle=i*2*Math.PI/sides-Math.PI/2;
      const r=shape==='gear'&&i%4>1?radius*.79:radius;
      path[i?'lineTo':'moveTo'](r*Math.cos(angle),r*Math.sin(angle));
    }
    path.closePath();
  }else path.roundRect(-radius,-radius,2*radius,2*radius,radius*(shape==='rsquare'?.23:.09));
  paths.set(key,path);
  return path;
}
const edgeCache=new WeakMap();
function visibleEdges(chapter,graph){
  if(!edgeCache.has(chapter))edgeCache.set(chapter,chapterEdges(chapter,graph).filter(({source,target})=>
    lineVisible(graph.quests.get(source.quest),graph.quests.get(target.quest),chapter)));
  return edgeCache.get(chapter);
}
const spriteImages=new Map();
const imageBudget=10;
function loadImage(url,onReady){
  let record=spriteImages.get(url);
  if(!record){
    const bitmap=new Image();
    record={bitmap,ready:false,pending:true,listeners:new Set()};
    spriteImages.set(url,record);
    function finish(ready){
      record.pending=false;record.ready=ready;
      for(const listener of record.listeners)listener();
      record.listeners.clear();
    }
    bitmap.onload=()=>finish(true);
    bitmap.onerror=()=>finish(false);
    bitmap.src=url;
  }
  spriteImages.delete(url);
  spriteImages.set(url,record);
  if(spriteImages.size>imageBudget){
    for(const [key,candidate] of spriteImages){
      if(!candidate.pending&&key!==url)spriteImages.delete(key);
      if(spriteImages.size<=imageBudget)break;
    }
  }
  if(record.pending)record.listeners.add(onReady);
  return record.ready?record.bitmap:null;
}

export function mountMap(host,{graph,chapter,sprite,image,camera,onMove,onSelect,...model}){
  const surface=document.createElement('canvas'),ctx=surface.getContext('2d',{alpha:false});
  surface.className='quest-canvas';
  surface.tabIndex=0;
  surface.setAttribute('role','group');
  surface.setAttribute('aria-label','Карта квестов. Стрелки выбирают узел, Enter открывает его.');
  const announcement=document.createElement('span');
  announcement.className='quest-sr';announcement.setAttribute('role','status');
  const tooltip=document.createElement('span');
  tooltip.className='quest-map-tooltip';tooltip.hidden=true;
  host.prepend(surface,announcement,tooltip);
  const nodes=chapter.nodes.map(position=>{
    const quest=graph.quests.get(position.quest),size=position.size??1,radius=size*unit/2;
    const original=position.icon||quest.icon;
    return {position,quest,radius,x:position.x*unit,y:position.y*unit,
      icon:original===quest.icon&&quest.displayIcon||original,
      iconSize:26*Math.max(.78,Math.min(size,2.4))*(position.iconScale||1),
      path:frame(position.shape||chapter.defaultShape,radius)};
  });
  const byId=new Map(nodes.map(node=>[node.position.id,node]));
  const edges=visibleEdges(chapter,graph).map(({source,target})=>[byId.get(source.id),byId.get(target.id)]);
  const decorations=chapter.images.flatMap(row=>{
    const url=image(row.image);
    if(!url&&row.image!=='ftbquests:textures/shapes/square/outline.png')return [];
    return [{url,x:row.x*unit,y:row.y*unit,w:row.width*unit,h:row.height*unit,alpha:(row.alpha??255)/255,
      angle:(row.rotation||0)*Math.PI/180}];
  });
  const bounds=mapBounds(chapter.nodes,chapter.images);
  const touches=new Map();
  const coarse=matchMedia('(pointer:coarse)').matches;
  let view=camera?{...camera}:null,width=0,height=0,ratio=1,screenX=0,screenY=0;
  let frameId=0,saveTimer,lastMove=0,disposed=false,moving=false,dragged=false,down=null,keyboardNode=null;
  let shown=[];
  function invalidate(){
    if(!disposed&&!frameId)frameId=requestAnimationFrame(paint);
  }
  const miniStatic=document.createElement('canvas'),mini=document.createElement('canvas');
  const miniGroup=document.createElement('div');
  miniGroup.className='quest-minimap';
  miniGroup.setAttribute('aria-hidden','true');
  miniGroup.append(miniStatic,mini);
  const miniWidth=92,miniHeight=68;
  mini.width=miniStatic.width=miniWidth;mini.height=miniStatic.height=miniHeight;
  const miniCtx=mini.getContext('2d'),staticCtx=miniStatic.getContext('2d');
  const miniScale=Math.min((miniWidth-6)/(bounds.right-bounds.left),(miniHeight-6)/(bounds.bottom-bounds.top));
  const mapLeft=(miniWidth-(bounds.right-bounds.left)*miniScale)/2;
  const mapTop=(miniHeight-(bounds.bottom-bounds.top)*miniScale)/2;
  const miniX=x=>mapLeft+(x-bounds.left)*miniScale;
  const miniY=y=>mapTop+(y-bounds.top)*miniScale;
  if(nodes.length>=26){
    staticCtx.fillStyle='#a1aaa0';
    for(const node of nodes)staticCtx.fillRect(miniX(node.x)-.6,miniY(node.y)-.6,1.2,1.2);
    host.append(miniGroup);
    mini.onclick=event=>{
      view.x=bounds.left+(event.offsetX*miniWidth/mini.clientWidth-mapLeft)/miniScale;
      view.y=bounds.top+(event.offsetY*miniHeight/mini.clientHeight-mapTop)/miniScale;
      invalidate();save();
    };
  }
  function fit(){
    view={x:(bounds.left+bounds.right)/2,y:(bounds.top+bounds.bottom)/2,
      scale:clamp(Math.min(Math.max(160,width-52)/(bounds.right-bounds.left),Math.max(140,height-48)/(bounds.bottom-bounds.top)),.12,1.5)};
    invalidate();
  }
  function refreshRect(){
    const rect=surface.getBoundingClientRect();
    screenX=rect.left;screenY=rect.top;
  }
  function resolution(){
    ratio=Math.min(devicePixelRatio||1,coarse?(moving?1:1.5):2,Math.sqrt(1000000/(width*height)));
    const columns=Math.max(1,Math.round(width*ratio)),rows=Math.max(1,Math.round(height*ratio));
    if(surface.width!==columns||surface.height!==rows){
      surface.width=columns;surface.height=rows;
    }
  }
  function resize(w,h){
    if(!w||!h||disposed||(width===w&&height===h))return;
    width=w;height=h;resolution();refreshRect();
    if(!view)fit();
    else invalidate();
  }
  const observer=new ResizeObserver(([entry])=>resize(entry.contentRect.width,entry.contentRect.height));
  observer.observe(host);
  resize(host.clientWidth,host.clientHeight);
  // A small repeating tile is drawn over the canvas surface, not over world bounds.
  const grid=document.createElement('canvas');
  grid.width=grid.height=21;
  const gridCtx=grid.getContext('2d');
  gridCtx.fillStyle='#425348';
  gridCtx.beginPath();gridCtx.arc(1,1,.8,0,Math.PI*2);gridCtx.fill();
  const pattern=ctx.createPattern(grid,'repeat');
  function paint(){
    frameId=0;
    if(!view||disposed||!width||!height)return;
    resolution();
    const {scale,x,y}=view,halfW=width/(2*scale),halfH=height/(2*scale),margin=26/scale;
    const bitmaps=new Map();
    function bitmapFor(url){
      if(!bitmaps.has(url))bitmaps.set(url,loadImage(url,invalidate));
      return bitmaps.get(url);
    }
    const clip={left:x-halfW-margin,top:y-halfH-margin,right:x+halfW+margin,bottom:y+halfH+margin};
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.fillStyle='#101612';ctx.fillRect(0,0,width,height);
    ctx.translate(width/2,height/2);ctx.scale(scale,scale);ctx.translate(-x,-y);
    ctx.fillStyle=pattern;ctx.fillRect(x-halfW,y-halfH,2*halfW,2*halfH);
    ctx.imageSmoothingEnabled=false;
    for(const item of decorations){
      const extent=Math.hypot(item.w,item.h)/2;
      if(item.x+extent<clip.left||item.x-extent>clip.right||item.y+extent<clip.top||item.y-extent>clip.bottom)continue;
      const bitmap=item.url&&bitmapFor(item.url);
      ctx.save();ctx.translate(item.x,item.y);ctx.rotate(item.angle);ctx.globalAlpha=item.alpha;
      if(bitmap){
        const scale=Math.min(item.w/bitmap.width,item.h/bitmap.height);
        const w=bitmap.width*scale,h=bitmap.height*scale;
        ctx.drawImage(bitmap,-w/2,-h/2,w,h);
      }
      else if(!item.url){
        ctx.beginPath();ctx.roundRect(-item.w/2,-item.h/2,item.w,item.h,5);
        ctx.fillStyle='#1e282180';ctx.fill();ctx.strokeStyle='#343e36';ctx.lineWidth=1.2;ctx.stroke();
      }
      ctx.restore();
    }
    // Batch the three edge styles. A line crossing the view is drawn even when
    // both endpoints are outside it.
    const strokes=[new Path2D(),new Path2D(),new Path2D()];
    for(const [source,target] of edges){
      if(!source.shown||!target.shown||!lineInView(source,target,clip))continue;
      const style=source.route&&target.route?2:source.status==='complete'?1:0;
      strokes[style].moveTo(source.x,source.y);
      strokes[style].lineTo(target.x,target.y);
    }
    for(const [i,color] of ['#59665db8','#8bb69ab8','#e8b87f'].entries()){
      ctx.strokeStyle=color;ctx.lineWidth=i===2?2.4:1.15;ctx.stroke(strokes[i]);
    }
    ctx.font='700 11px monospace';ctx.textAlign='center';ctx.textBaseline='middle';
    for(const node of shown){
      const {x,y,radius,status,path,icon,iconSize,descriptor}=node,extent=Math.max(radius+10,iconSize/2);
      if(x+extent<clip.left||x-extent>clip.right||y+extent<clip.top||y-extent>clip.bottom)continue;
      const selected=node.position.id===model.selected||node===keyboardNode;
      const picked=model.picks.has(node.quest.id);
      ctx.save();ctx.translate(x,y);
      const [edge,fill]=palette[status];
      if(path){
        ctx.fillStyle=selected||picked?'#50402f':fill;
        ctx.strokeStyle=selected||node.route?'#e8b87f':picked?'#f0d7b4':edge;
        ctx.lineWidth=(selected?3:1.55)/scale;ctx.fill(path);ctx.stroke(path);
      }
      const bitmap=descriptor&&bitmapFor(descriptor.url);
      if(bitmap){
        const {x,y,size}=descriptor;
        ctx.globalAlpha=status==='locked'&&!selected ? .63 : 1;
        ctx.drawImage(bitmap,x,y,size||bitmap.width,size||bitmap.height,-iconSize/2,-iconSize/2,iconSize,iconSize);
        ctx.globalAlpha=1;
      }else if(!descriptor&&icon){ctx.fillStyle='#a1aaa0';ctx.fillText('·',0,0)}
      ctx.fillStyle='#e8b87f';
      const priority=model.priorities.get(node.quest.id);
      if(priority!=null||node.position.link)ctx.fillText(priority!=null?String(priority+1):'↗',radius,-radius+2);
      ctx.fillStyle=status==='complete'?'#8bb69a':status==='partial'?'#ddb36c':'#a1aaa0';
      if(symbols[status])ctx.fillText(symbols[status],radius,radius+2);
      ctx.restore();
    }
    if(miniGroup.isConnected){
      miniCtx.clearRect(0,0,miniWidth,miniHeight);
      miniCtx.fillStyle='#e8b87f30';miniCtx.strokeStyle='#c9955f';
      miniCtx.fillRect(miniX(x-halfW),miniY(y-halfH),2*halfW*miniScale,2*halfH*miniScale);
      miniCtx.strokeRect(miniX(x-halfW),miniY(y-halfH),2*halfW*miniScale,2*halfH*miniScale);
    }
  }
  function settle(){
    saveTimer=0;
    const wait=170-(performance.now()-lastMove);
    if(wait>0){saveTimer=setTimeout(settle,wait);return}
    if(touches.size)return;
    if(moving){moving=false;invalidate()}
    if(view)onMove({...view});
  }
  function save(gesture=false){
    if(gesture)moving=true;
    lastMove=performance.now();
    if(!saveTimer)saveTimer=setTimeout(settle,170);
  }
  function zoom(scale,x=width/2,y=height/2){
    const next=clamp(scale,.12,4);
    if(next===view.scale)return;
    const offset=1/view.scale-1/next;
    view.x+=(x-width/2)*offset;view.y+=(y-height/2)*offset;view.scale=next;
    invalidate();
  }
  const point=event=>({x:event.clientX-screenX,y:event.clientY-screenY});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function hit(p){
    const x=view.x+(p.x-width/2)/view.scale,y=view.y+(p.y-height/2)/view.scale;
    for(let i=shown.length-1;i>=0;i--){
      const n=shown[i];
      if(Math.abs(x-n.x)>n.radius||Math.abs(y-n.y)>n.radius)continue;
      if(!n.path||hitContext.isPointInPath(n.path,x-n.x,y-n.y))return n;
    }
    return null;
  }
  const hitContext=document.createElement('canvas').getContext('2d');
  const label=node=>node.quest.title.replace(/[&§][0-9a-fk-or]/gi,'')+' · '+labels[node.status]+(node.position.link?' · ссылка':'');
  let needsRect=true,hoverPoint=null,hoverId=0;
  function dirtyRect(){needsRect=true}
  window.addEventListener('scroll',dirtyRect,{passive:true,capture:true});
  surface.addEventListener('wheel',event=>{
    if(!view)return;
    event.preventDefault();
    if(needsRect){refreshRect();needsRect=false}
    const p=point(event);
    zoom(view.scale*Math.exp(-event.deltaY*(event.deltaMode===1?.04:.0018)),p.x,p.y);
    tooltip.hidden=true;save(true);
  },{passive:false});
  surface.addEventListener('pointerdown',event=>{
    if(!view||(event.button!==0&&event.pointerType==='mouse'))return;
    if(!touches.size){
      refreshRect();needsRect=false;
      dragged=false;down=point(event);
    }else dragged=true;
    touches.set(event.pointerId,point(event));tooltip.hidden=true;
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener('pointermove',event=>{
    if(!view)return;
    const old=touches.get(event.pointerId);
    if(!old){
      if(event.pointerType!=='mouse'||touches.size)return;
      hoverPoint=event;
      if(!hoverId)hoverId=requestAnimationFrame(()=>{
        hoverId=0;
        if(needsRect){refreshRect();needsRect=false}
        const node=hit(point(hoverPoint));
        tooltip.hidden=!node;
        if(node){const name=label(node);if(tooltip.textContent!==name)tooltip.textContent=name}
      });
      return;
    }
    const p=point(event);
    const other=touches.size>1?[...touches].find(([id])=>id!==event.pointerId)?.[1]:null;
    if(other){
      moving=true;
      view.x+=(old.x-p.x)/(2*view.scale);view.y+=(old.y-p.y)/(2*view.scale);
      zoom(view.scale*distance(p,other)/Math.max(1,distance(old,other)),(p.x+other.x)/2,(p.y+other.y)/2);
      invalidate();
    }else if(dragged||distance(p,down)>5){
      dragged=true;moving=true;
      view.x+=(old.x-p.x)/view.scale;view.y+=(old.y-p.y)/view.scale;
      invalidate();
    }
    touches.set(event.pointerId,p);
  });
  function pointerEnd(event){
    if(!touches.delete(event.pointerId))return;
    if(event.type!=='pointerup')dragged=true;
    if(touches.size)return;
    if(dragged)save();
    else{
      const node=hit(point(event));
      if(node)onSelect(node.position);
    }
    down=null;
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'])surface.addEventListener(type,pointerEnd);
  surface.addEventListener('pointerleave',()=>{cancelAnimationFrame(hoverId);hoverId=0;tooltip.hidden=true});
  surface.addEventListener('keydown',event=>{
    if(event.key==='Enter'||event.key===' '){
      if(keyboardNode){event.preventDefault();onSelect(keyboardNode.position)}
      return;
    }
    const direction={ArrowUp:-1,ArrowLeft:-1,ArrowRight:1,ArrowDown:1}[event.key];
    if(!direction||!shown.length)return;
    event.preventDefault();
    const current=keyboardNode?shown.indexOf(keyboardNode):direction===1?-1:0;
    keyboardNode=shown[(current+direction+shown.length)%shown.length];
    announcement.textContent=label(keyboardNode);
    focus(keyboardNode.position);
  });
  surface.addEventListener('blur',()=>{keyboardNode=null;invalidate()});
  function update(next){
    model=next;
    shown=[];
    for(const node of nodes){
      const state=model.state.get(node.quest.id);
      node.shown=model.visible(node.quest,state);
      node.status=state.status;
      node.route=model.route.has(node.quest.id);
      if(node.shown)shown.push(node);
    }
    invalidate();
  }
  function focus(position){
    view={x:position.x*unit,y:position.y*unit,scale:Math.max(view?.scale||0,.85)};
    invalidate();save();
  }
  function refreshSprites(){
    for(const node of nodes)node.descriptor=node.icon&&sprite(node.icon);
    invalidate();
  }
  update(model);refreshSprites();
  return {
    update,refreshSprites,focus,fit(){fit();save()},zoom(factor){if(view){zoom(view.scale*factor);save()}},
    dispose(){
      disposed=true;
      observer.disconnect();
      window.removeEventListener('scroll',dirtyRect,true);
      cancelAnimationFrame(frameId);cancelAnimationFrame(hoverId);
      clearTimeout(saveTimer);
      if(view)onMove({...view});
      for(const record of spriteImages.values())record.listeners.delete(invalidate);
      surface.width=surface.height=0;
      surface.remove();announcement.remove();tooltip.remove();miniGroup.remove();
    }
  };
}
