export const add = (a,b) => [a[0]+b[0],a[1]+b[1]];
export const sub = (a,b) => [a[0]-b[0],a[1]-b[1]];
export const times = (p,k) => [p[0]*k,p[1]*k];
export const length = p => Math.hypot(...p);
export const dot = (a,b) => a[0]*b[0]+a[1]*b[1];
export const cross = (a,b) => a[0]*b[1]-a[1]*b[0];
export const dist = (a,b) => length(sub(a,b));
export const mid = (a,b) => times(add(a,b),.5);
const tau = 2*Math.PI;
const wrap = a => (a%tau+tau)%tau;
const unitVector = p => { const n=length(p); return n>1e-10 ? times(p,1/n) : null; };
export const rounded = n => String(Number(n.toFixed(3)));
export const perUnit = (mm,unit) => unit==="in" ? mm/25.4 : mm;
export const measurement = (px,scale,unit) => rounded(px)+" px"+(scale>0?"  |  "+rounded(px*perUnit(scale,unit))+" "+unit:"");
const uuid = () => crypto.randomUUID();

export function arc(p) {
  const [a,through,end]=p, b=sub(through,a), c=sub(end,a);
  const d=2*cross(b,c);
  if(Math.abs(d)<1e-9*Math.max(1,length(b)*length(c)))return null;
  const bb=dot(b,b), cc=dot(c,c);
  const center=add(a,[(bb*c[1]-cc*b[1])/d,(cc*b[0]-bb*c[0])/d]);
  const radius=dist(a,center), angle=q=>Math.atan2(q[1]-center[1],q[0]-center[0]);
  const start=angle(a);
  let sweep=wrap(angle(end)-start);
  if(wrap(angle(through)-start)>sweep)sweep-=tau;
  return {center,radius,start,sweep};
}
export function atArc(a, t) {const angle=a.start+a.sweep*t;return add(a.center,times([Math.cos(angle),Math.sin(angle)],a.radius));}
export function boxShape(s) {return s.kind==="Rectangle"||s.kind==="Square";}
export function shapePoints(s) {
  if(boxShape(s)){const [a,b]=s.points;return [a,[b[0],a[1]],b,[a[0],b[1]]];}
  return s.closed ? s.points.slice(0,-1) : s.points;
}
export function makeShape(kind,points,extra={}) {
  const s={id:uuid(),kind,points:points.map(p=>p.slice()),closed:boxShape({kind}),infinite:false,...extra};
  s.vertices ??= shapePoints(s).map(uuid);
  return s;
}
export function segments(s) {
  if(!["Line","Construction","Rectangle","Square","Polyline","Ruler"].includes(s.kind))return [];
  const p=shapePoints(s), count=s.closed?p.length:p.length-1;
  return Array.from({length:count},(_,i)=>[p[i],p[(i+1)%p.length]]);
}
export function splines(s) {
  const p=s.points;
  return p.slice(0,-1).map((b,i)=>{
    const a=i>0?p[i-1]:s.closed?p[p.length-2]:b, c=p[i+1];
    const d=i+2<p.length?p[i+2]:s.closed?p[1]:c;
    return [b,add(b,times(sub(c,a),1/6)),sub(c,times(sub(d,b),1/6)),c];
  });
}
export function reflection(s,a,b) {
  const d=unitVector(sub(b,a));
  if(!d)return null;
  const reflect=p=>sub(times(add(a,times(d,dot(sub(p,a),d))),2),p);
  if(s.kind==="Text"){
    const outline=s.outline.map(cmd=>{
      const out={type:cmd.type};
      for(const k of ["","1","2"])if("x"+k in cmd){
        const p=reflect(add(s.points[0],[cmd["x"+k],cmd["y"+k]]));
        out["x"+k]=p[0];out["y"+k]=p[1];
      }
      return out;
    });
    return makeShape("Text",[[0,0]],{outline,width:s.width,height:s.height,label:s.label});
  }
  if(boxShape(s)){const p=shapePoints(s).map(reflect);return makeShape("Polyline",[...p,p[0]],{closed:true});}
  return makeShape(s.kind,s.points.map(reflect),{closed:s.closed,infinite:s.infinite});
}
export function validShape(s) {
  if(!s.points.every(p=>p.length===2&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e7)))return false;
  if(s.kind==="Point")return s.points.length===1&&!s.closed&&!s.infinite;
  if(s.kind==="Text")return s.points.length===1&&Array.isArray(s.outline)&&s.outline.length>0&&s.outline.every(c=>
    ["M","L","Q","C","Z"].includes(c.type)&&Object.entries(c).every(([k,v])=>k==="type"||["x","y","x1","y1","x2","y2"].includes(k)&&Number.isFinite(v)&&Math.abs(v)<=1e7));
  const n=s.points.length;
  if(n<2)return false;
  if(boxShape(s))return n===2&&Math.abs(s.points[0][0]-s.points[1][0])>.005&&Math.abs(s.points[0][1]-s.points[1][1])>.005;
  if(s.kind==="Arc"){const a=n===3&&arc(s.points);return a&&a.radius<1e7;}
  if(["Spline","Polyline"].includes(s.kind))return n<6000&&s.points.slice(1).every((p,i)=>dist(p,s.points[i])>.005);
  return ["Circle","Line","Construction","Ruler"].includes(s.kind)&&n===2&&dist(...s.points)>.005;
}
export function nearestSegment(p,a,b,infinite=false) {
  const d=sub(b,a), dd=dot(d,d);
  if(dd<1e-16)return a;
  const t=dot(sub(p,a),d)/dd;
  return add(a,times(d,infinite?t:Math.max(0,Math.min(1,t))));
}
export function intersection(a,b,c,d) {
  const u=sub(b,a), v=sub(d,c), det=cross(u,v);
  return Math.abs(det)<1e-8?null:add(a,times(u,cross(sub(c,a),v)/det));
}
export function moveVertex(s,index,p) {
  const q=structuredClone(s);
  if(boxShape(q)){q.points=shapePoints(q);q.points.push(q.points[0]);q.kind="Polyline";}
  if(q.kind==="Circle"&&index===0)q.points[1]=add(q.points[1],sub(p,q.points[0]));
  q.points[index]=p;
  if(q.closed&&index===0)q.points[q.points.length-1]=p;
  return q;
}
export function removePart(s,vertex,edge) {
  if(!boxShape(s)&&!["Polyline","Spline"].includes(s.kind))return [];
  const p=shapePoints(s), pairs=p.map((point,i)=>({point,id:s.vertices[i]}));
  function fragment(points,closed,id) {
    const positions=points.map(p=>p.point);
    const kind=s.kind==="Spline"?"Spline":!closed&&positions.length===2?"Line":"Polyline";
    return makeShape(kind,closed?[...positions,positions[0]]:positions,{closed,id,vertices:points.map(p=>p.id)});
  }
  if(vertex>=0){
    pairs.splice(vertex,1);
    return pairs.length>=2?[fragment(pairs,s.closed&&pairs.length>=3,s.id)]:[];
  }
  if(s.closed)return [fragment([...pairs.slice(edge+1),...pairs.slice(0,edge+1)],false,s.id)];
  return [pairs.slice(0,edge+1),pairs.slice(edge+1)].filter(points=>points.length>=2)
    .map((points,i)=>fragment(points,false,i?uuid():s.id));
}

export function trimSegment(shape,edge,first,second) {
  const segment=segments(shape)[edge];
  if(!segment||shape.infinite||shape.kind==="Ruler")return null;
  const [a,b]=segment, projected=[first,second].map(p=>nearestSegment(p,a,b));
  const [start,end]=projected.sort((p,q)=>dist(p,a)-dist(q,a));
  const minimum=.005;
  if(dist(start,end)<=minimum)return null;

  const vertices=shapePoints(shape).map((point,i)=>({point,id:shape.vertices[i]}));
  const left=vertices.slice(0,edge+1), right=vertices.slice(edge+1);
  const before=dist(a,start)>minimum?[{point:start,id:uuid()}]:[];
  const after=dist(end,b)>minimum?[{point:end,id:uuid()}]:[];
  const fragments=shape.closed?[[...after,...right,...left,...before]]:[[...left,...before],[...after,...right]];
  return fragments.filter(part=>part.length>1).map((part,i)=>{
    const kind=shape.kind==="Construction"?"Construction":part.length===2?"Line":"Polyline";
    return makeShape(kind,part.map(v=>v.point),{id:i?uuid():shape.id,vertices:part.map(v=>v.id)});
  });
}

export function parseValue(input, defaultUnit) {
  let source=input.trim().toLowerCase().replace(/^=/,"").replaceAll("×","*").replaceAll("÷","/").replaceAll("−","-");
  const suffix=source.match(/(mm|in|px|deg|°|")$/)?.[0];
  if(suffix)source=source.slice(0,-suffix.length);
  const mixed=source.trim().match(/^(\d+)\s+(\d+\s*\/\s*\d+)$/);
  if(mixed)source=mixed[1]+"+"+mixed[2];
  source=source.replaceAll("x","*").replaceAll(",",".");
  if(source.length>128)throw new Error("The expression is too long.");
  let index=0;
  function current(){while(/\s/.test(source[index]??""))index++;return source[index];}
  function read(ch){if(current()!==ch)return false;index++;return true;}
  function factor(){
    if(read("+"))return factor();
    if(read("-"))return -factor();
    if(read("(")){const n=sum();if(!read(")"))throw new Error("Close the parentheses.");return n;}
    current();
    const match=source.slice(index).match(/^(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?/);
    if(!match)throw new Error("Enter a number or an expression such as 5/8.");
    index+=match[0].length;return Number(match[0]);
  }
  function product(){let n=factor();while(true){if(read("*"))n*=factor();else if(read("/"))n/=factor();else return n;}}
  function sum(){let n=product();while(true){if(read("+"))n+=product();else if(read("-"))n-=product();else return n;}}
  const value=sum();
  if(current()!==undefined||!Number.isFinite(value)||value<=0)throw new Error("Enter a finite positive value.");
  return {value,unit:suffix==='"'?"in":suffix==="°"?"deg":suffix??defaultUnit};
}

export const dimensions=["Length","Width","Height","Offset","Angle","Radius","Diameter"];
export const relations=["Horizontal","Vertical","Collinear","Parallel","Perpendicular","Coradial","Coincident","Midpoint","Tangent","FixPoint"];
export const pointRef=r=>["Point","Origin","Center"].includes(r.part);
export const edgeRef=(s,i)=>({part:"Segment",a:s.vertices[i],b:s.vertices[(i+1)%s.vertices.length]});
export const axisRef=name=>({part:"Axis",a:name});
export const refEqual=(a,b)=>a.part===b.part && (a.part==="Origin" || (a.a===b.a && a.b===b.b) ||
  a.part==="Segment"&&a.a===b.b&&a.b===b.a);
export function resolve(project,ref) {
  if(ref.part==="Origin")return {part:"Origin",a:project.origin};
  if(ref.part==="Axis"){
    if(!["X","Y"].includes(ref.a))return null;
    const d=ref.a==="X"?[1,0]:[0,-1];
    return {part:"Segment",a:project.origin,b:add(project.origin,d),d,infinite:true,axis:ref.a};
  }
  if(ref.part==="Round"||ref.part==="Center"){
    const s=project.shapes.find(s=>s.id===ref.a), a=s?.kind==="Arc"?arc(s.points):null;
    if(a)return {part:ref.part,a:a.center,r:a.radius,arc:a,owner:s.id};
    if(s?.kind==="Circle")return {part:ref.part,a:s.points[0],r:dist(...s.points),owner:s.id};
    return null;
  }
  const s=project.shapes.find(item=>item.kind!=="Ruler"&&item.vertices.includes(ref.a));
  if(!s)return null;
  const p=shapePoints(s), first=s.vertices.indexOf(ref.a), second=s.vertices.indexOf(ref.b);
  if(ref.part==="Point")return {part:"Point",a:p[first],owner:s.id};
  const count=p.length, index=Math.abs(first-second)===1?Math.min(first,second):s.closed&&Math.abs(first-second)===count-1?count-1:-1;
  if(second<0||index<0||!segments(s)[index])return null;
  const direction=unitVector(sub(p[second],p[first]));
  return direction?{part:"Segment",a:p[first],b:p[second],d:direction,infinite:s.infinite,owner:s.id}:null;
}
const signed=(a,b)=>Math.atan2(cross(a.d,b.d),dot(a.d,b.d));
const anchor=g=>g.part==="Segment"&&!g.infinite?mid(g.a,g.b):g.a;
export function dimensionPoints(g) {
  const [a,b]=g;
  return b?[anchor(a),anchor(b)]:[a.a,a.b];
}
export function offsetGeometry(g) {
  const [a,b]=g, primary=(a.axis||(!b.axis&&a.part==="Segment"))?a:b;
  const target=anchor(primary===a?b:a);
  return {direction:primary.d,origin:primary.a,target,foot:nearestSegment(target,primary.a,primary.b,true)};
}
const signedOffset=g=>{
  const {direction,origin,target}=offsetGeometry(g);
  return cross(direction,sub(target,origin));
};
export function branchFor(kind,g) {
  const [a,b]=g;
  if(kind==="Width"||kind==="Height"){
    const [first,second]=dimensionPoints(g);
    return Math.sign(second[kind==="Width"?0:1]-first[kind==="Width"?0:1])||1;
  }
  if(kind==="Offset")return Math.sign(signedOffset(g))||1;
  if(kind==="Angle"||kind==="Perpendicular")return Math.sign(signed(a,b))||1;
  if(kind==="Parallel"||kind==="Collinear")return dot(a.d,b.d)<-1e-12?-1:1;
  if(kind!=="Tangent")return 0;
  if(b.part==="Segment")return Math.sign(cross(b.d,sub(a.a,b.a)))||1;
  const d=dist(a.a,b.a);
  return Math.abs(d-a.r-b.r)<=Math.abs(d-Math.abs(a.r-b.r))?0:(Math.sign(a.r-b.r)||1);
}
export function measured(kind,g) {
  const [a,b]=g;
  if(kind==="Angle")return Math.abs(signed(a,b))*180/Math.PI;
  if(kind==="Radius"||kind==="Diameter")return a.r*(kind==="Diameter"?2:1);
  if(kind==="Offset")return Math.abs(signedOffset(g));
  const [first,second]=dimensionPoints(g), d=sub(second,first);
  return kind==="Width"?Math.abs(d[0]):kind==="Height"?Math.abs(d[1]):length(d);
}
export function labelFor(c,project,g=c.refs.map(r=>resolve(project,r))) {
  const value=measured(c.kind,g);
  const label=c.kind==="Angle"?rounded(value)+"°":(c.kind==="Radius"?"R ":c.kind==="Diameter"?"Ø ":"")+
    (project.scale>0?rounded(value*perUnit(project.scale,project.units))+" "+project.units:rounded(value)+" px");
  return c.driven?"("+label+")":label;
}
function outside(geometry,p) {
  if(geometry.part==="Segment"&&!geometry.infinite){
    const t=dot(sub(p,geometry.a),geometry.d);
    return t<0?t:Math.max(0,t-dist(geometry.a,geometry.b));
  }
  if(!geometry.arc)return 0;
  const {start,sweep,radius}=geometry.arc, v=sub(p,geometry.a);
  const progress=wrap((Math.atan2(v[1],v[0])-start)*Math.sign(sweep));
  return progress<=Math.abs(sweep)?0:Math.min(progress-Math.abs(sweep),tau-progress)*radius;
}
function residual(c,g,scale,span) {
  const [a,b]=g, d=sub(b?.a??a.b??a.a,a.a);
  const angle=target=>(wrap(signed(a,b)-target+Math.PI)-Math.PI)/Math.PI;
  const one=x=>[x/span], pair=p=>times(p,1/span);
  if(dimensions.includes(c.kind)){
    if(c.kind==="Angle")return [angle(c.branch*c.value*Math.PI/180)];
    let actual;
    if(c.kind==="Width"||c.kind==="Height"){
      const [first,second]=dimensionPoints(g), axis=c.kind==="Width"?0:1;
      actual=c.branch*(second[axis]-first[axis]);
    }else actual=c.kind==="Offset"?c.branch*signedOffset(g):measured(c.kind,g);
    return one(actual-(c.unit==="mm"?c.value/scale:c.value));
  }
  switch(c.kind){
    case "Horizontal":return one(d[1]);
    case "Vertical":return one(d[0]);
    case "Parallel":return [angle(c.branch<0?Math.PI:0)];
    case "Perpendicular":return [angle(c.branch<0?-Math.PI/2:Math.PI/2)];
    case "Collinear":return [angle(c.branch<0?Math.PI:0),cross(a.d,d)/span];
    case "FixPoint":return pair(sub(a.a,c.place));
    case "Coradial":return [...pair(d),(a.r-b.r)/span];
    case "Midpoint":return pair(sub(a.a,mid(b.a,b.b)));
    case "Coincident":
      if(b.part==="Segment")return [cross(b.d,sub(a.a,b.a))/span,outside(b,a.a)/span];
      return b.part==="Round"?[(length(d)-b.r)/span,outside(b,a.a)/span]:pair(d);
    case "Tangent":
      if(b.part==="Segment"){
        const touch=nearestSegment(a.a,b.a,b.b,true);
        return [(cross(b.d,sub(a.a,b.a))-c.branch*a.r)/span,outside(a,touch)/span,outside(b,touch)/span];
      } else {
        const dir=unitVector(d)??[1,0];
        const ra=add(a.a,times(dir,a.r*(c.branch===-1?-1:1)));
        const rb=add(b.a,times(dir,b.r*(c.branch===1?1:-1)));
        return [(length(d)-(c.branch===0?a.r+b.r:c.branch*(a.r-b.r)))/span,outside(a,ra)/span,outside(b,rb)/span];
      }
    default:return [NaN];
  }
}
const norm=v=>v.reduce((sum,x)=>sum+x*x,0);
function linear(matrix,b) {
  const n=b.length;
  for(let k=0;k<n;k++){
    let best=k;
    for(let j=k+1;j<n;j++)if(Math.abs(matrix[j][k])>Math.abs(matrix[best][k]))best=j;
    if(Math.abs(matrix[best][k])<1e-13)return null;
    [matrix[k],matrix[best]]=[matrix[best],matrix[k]]; [b[k],b[best]]=[b[best],b[k]];
    for(let j=k+1;j<n;j++){
      const ratio=matrix[j][k]/matrix[k][k];
      for(let i=k+1;i<n;i++)matrix[j][i]-=ratio*matrix[k][i];
      b[j]-=ratio*b[k];
    }
  }
  for(let j=n-1;j>=0;j--){for(let i=j+1;i<n;i++)b[j]-=matrix[j][i]*b[i];b[j]/=matrix[j][j];}
  return b;
}
function solveGroup(next,chosen,ids,preferred) {
  const vars=next.shapes.filter(s=>ids.has(s.id));
  const sizes=vars.map(s=>dist(s.points[0],s.points[1]??s.points[0])).sort((a,b)=>a-b);
  const span=Math.max(1,sizes[Math.floor(sizes.length/2)]??1), isSquare=s=>s.kind==="Square";
  const entries=[], points=[], weights=[];
  for(const s of vars){
    const start=points.length, bound=s.closed&&!boxShape(s)?s.points.length-1:s.points.length;
    const slope=isSquare(s)?Math.sign((s.points[1][0]-s.points[0][0])*(s.points[1][1]-s.points[0][1]))||1:0;
    if(slope)points.push(...times(s.points[0],1/span),(s.points[1][0]-s.points[0][0])/span);
    else for(const p of s.points.slice(0,bound))points.push(...times(p,1/span));
    entries.push({s,start,bound,slope});
    while(weights.length<points.length)weights.push(s.id===preferred ? .035 : 1);
  }
  const evaluate=x=>{
    for(const {s,start,bound,slope} of entries){
      if(slope){
        const a=[x[start]*span,x[start+1]*span];s.points=[a,add(a,times([1,slope],x[start+2]*span))];
      } else {
        s.points=Array.from({length:bound},(_,i)=>[x[start+i*2]*span,x[start+i*2+1]*span]);
        if(s.closed&&!boxShape(s))s.points.push(s.points[0].slice());
      }
    }
    const result=[];
    for(const c of chosen){
      const g=c.refs.map(r=>resolve(next,r));if(g.some(r=>!r))return null;
      const r=residual(c,g,next.scale,span);if(r.some(v=>!Number.isFinite(v)))return null;
      result.push(...r);
    }
    return result;
  };
  let p=points, r=evaluate(p), damping=1e-5;
  if(!r)return false;
  for(let loop=0;loop<65;loop++){
    if(r.every(v=>Math.abs(v)<2e-8)){
      evaluate(p);
      return vars.every(validShape)&&chosen.every(c=>{
        if(c.kind!=="Tangent")return true;
        const [a,b]=c.refs.map(r=>resolve(next,r));
        return b.part!=="Round"||dist(a.a,b.a)>span*2e-8;
      });
    }
    const jacobian=r.map(()=>Array(p.length).fill(0)), step=1e-6;
    for(let j=0;j<p.length;j++){
      const probe=p.slice();probe[j]+=step;const trial=evaluate(probe);
      if(trial?.length===r.length)for(let i=0;i<r.length;i++)jacobian[i][j]=(trial[i]-r[i])/step;
    }
    const error=norm(r);let moved=false;
    for(let i=0;i<9;i++){
      const matrix=jacobian.map((row,m)=>jacobian.map((col,n)=>row.reduce((sum,v,k)=>sum+v*col[k]*weights[k],m===n?damping:0)));
      const dual=linear(matrix,r.map(v=>-v));
      if(dual){
        const delta=p.map((_,k)=>dual.reduce((s,v,j)=>s+v*jacobian[j][k]*weights[k],0));
        const limit=Math.max(1,...delta.map(d=>Math.abs(d)/6));
        const candidate=p.map((v,k)=>v+delta[k]/limit), trial=evaluate(candidate);
        if(trial&&norm(trial)<error){p=candidate;r=trial;damping=Math.max(1e-11,damping*.3);moved=true;break;}
      }
      damping*=10;
    }
    if(!moved)break;
  }
  return false;
}
export function solve(project,affected=null,preferred=null) {
  const next=structuredClone(project), owners=new Map(), pool=new Set();
  for(const c of next.constraints){
    const g=c.refs.map(r=>resolve(next,r));
    if(g.some(r=>!r)||!c.driven&&c.unit==="mm"&&!(next.scale>0))return null;
    if(c.driven)continue;
    owners.set(c,g.map(r=>r.owner).filter(Boolean));
    pool.add(c);
  }
  const roots=new Set(affected??next.shapes.map(s=>s.id));
  for(const seed of roots){
    const connected=new Set([seed]), group=[];
    for(let growing=true;growing;){
      growing=false;
      for(const c of pool){
        const targets=owners.get(c);
        if(!targets.some(id=>connected.has(id)))continue;
        group.push(c);pool.delete(c);
        for(const id of targets)if(!connected.has(id)){connected.add(id);growing=true;}
      }
    }
    if(group.length&&!solveGroup(next,group,connected,preferred))return null;
  }
  return next.shapes.every(validShape)?next:null;
}

export function seedAxisRelation(project,constraint) {
  const targetAxis=constraint.kind==="Horizontal"?0:constraint.kind==="Vertical"?1:-1;
  if(targetAxis<0)return;
  let ref=constraint.refs[0];
  if(constraint.refs.length===2){
    if(constraint.refs.some(r=>r.part!=="Point"))return;
    ref={part:"Segment",a:ref.a,b:constraint.refs[1].a};
  }
  if(ref.part!=="Segment")return;
  const segment=resolve(project,ref);
  if(!segment||Math.abs(segment.d[1-targetAxis])<1e-8)return;
  const shape=project.shapes.find(s=>s.id===segment.owner);
  if(!shape)return;
  const center=mid(segment.a,segment.b), target=targetAxis===0?[Math.sign(segment.d[0])||1,0]:[0,Math.sign(segment.d[1])||1];
  const sine=cross(segment.d,target), cosine=dot(segment.d,target);
  const rotate=p=>{
    const v=sub(p,center);
    return add(center,[v[0]*cosine-v[1]*sine,v[0]*sine+v[1]*cosine]);
  };
  if(boxShape(shape)){
    const points=shapePoints(shape).map(rotate);
    shape.kind="Polyline";shape.points=[...points,points[0].slice()];
    return true;
  }
  const points=shape.points.slice(), first=shape.vertices.indexOf(ref.a), second=shape.vertices.indexOf(ref.b);
  points[first]=rotate(points[first]);points[second]=rotate(points[second]);
  if(shape.closed)points[points.length-1]=points[0].slice();
  shape.points=points;
  return true;
}
