export const unit=42;
export const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export function mapBounds(nodes,images=[]){
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const node of [...nodes,...images]){
    const x=node.x*unit,y=node.y*unit,halfWidth=(node.width||node.size||1)*unit/2,halfHeight=(node.height||node.size||1)*unit/2;
    left=Math.min(left,x-halfWidth);top=Math.min(top,y-halfHeight);right=Math.max(right,x+halfWidth);bottom=Math.max(bottom,y+halfHeight);
  }
  return nodes.length?{left,top,right,bottom}:{left:-unit,top:-unit,right:unit,bottom:unit};
}
export function lineInView(a,b,{left,top,right,bottom}){
  let first=0,last=1;
  for(const [delta,near,far] of [[b.x-a.x,left-a.x,right-a.x],[b.y-a.y,top-a.y,bottom-a.y]]){
    if(!delta){
      if(near>0||far<0)return false;
      continue;
    }
    const p=near/delta,q=far/delta;
    first=Math.max(first,Math.min(p,q));
    last=Math.min(last,Math.max(p,q));
    if(first>last)return false;
  }
  return true;
}
