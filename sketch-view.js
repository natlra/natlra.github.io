import {add,sub,times,dist,length,dot,arc,shapePoints,segments,splines,nearestSegment,intersection,rounded,
  perUnit,resolve,dimensions} from "./sketch-geometry.js?v=3";
import {bounds,outlinePath,marks} from "./sketch-files.js?v=3";

const point=(path,method,p)=>path[method](...p);
export function pathFor(shape){
  const path=new Path2D();
  const [a,b]=shape.points;
  if(shape.kind==="Circle"){path.arc(a[0],a[1],dist(a,b),0,2*Math.PI);return path;}
  if(shape.kind==="Arc"){
    const k=arc(shape.points);
    if(k)path.arc(...k.center,k.radius,k.start,k.start+k.sweep,k.sweep<0);
    return path;
  }
  if(shape.kind==="Text")return new Path2D(outlinePath(shape));
  point(path,"moveTo",a);
  if(shape.kind==="Spline"){
    for(const curve of splines(shape))path.bezierCurveTo(...curve[1],...curve[2],...curve[3]);
  }else for(const p of shapePoints(shape).slice(1))point(path,"lineTo",p);
  if(shape.closed)path.closePath();
  return path;
}

export class SketchView {
  constructor(canvas){
    this.canvas=canvas;
    this.ctx=canvas.getContext("2d");
    this.hit=document.createElement("canvas").getContext("2d");
    this.offset=[55,55];this.zoom=1;this.dims=[];
  }
  get width(){return this.canvas.clientWidth;}
  get height(){return this.canvas.clientHeight;}
  screen(world){return add(this.offset,times(world,this.zoom));}
  world(screen){return times(sub(screen,this.offset),1/this.zoom);}
  eventPoint(e){const rect=this.canvas.getBoundingClientRect();return [e.clientX-rect.left,e.clientY-rect.top];}
  zoomAt(screen,factor){
    const anchor=this.world(screen);
    this.zoom=Math.max(.001,Math.min(192,this.zoom*factor));
    this.offset=sub(screen,times(anchor,this.zoom));
  }
  fit(project,image){
    const geometry=project.shapes.filter(s=>!s.infinite);
    if(!geometry.length&&!image){this.offset=[55,55];this.zoom=1;return;}
    let [l,t,r,b]=geometry.length?bounds(geometry):[0,0,0,0];
    if(image){l=Math.min(l,0);t=Math.min(t,0);r=Math.max(r,image.width);b=Math.max(b,image.height);}
    this.zoom=Math.max(.001,Math.min(24,Math.min((this.width-55)/Math.max(1,r-l),(this.height-55)/Math.max(1,b-t))));
    this.offset=[(this.width-(r+l)*this.zoom)/2,(this.height-(b+t)*this.zoom)/2];
  }
  gridStep(project){
    const ratio=project.scale>0?perUnit(project.scale,project.units):1;
    const rough=31*ratio/this.zoom, base=10**Math.floor(Math.log10(rough));
    return (rough<2*base?2:rough<5*base?5:10)*base/ratio;
  }
  axes(project,guides){
    if(!guides)return [];
    const o=project.origin;
    return [[o,add(o,[1,0]),true],[o,add(o,[0,1]),true],...project.shapes.filter(s=>s.kind==="Construction")
      .map(s=>[s.points[0],s.points[1],s.infinite,s.id])];
  }
  snap(project,p,state,excluded){
    const tolerance=9/this.zoom, guide=this.axes(project,state.guides).filter(g=>g[3]!==excluded);
    let best=p, distance=tolerance;
    const tryPoint=q=>{const d=dist(q,p);if(d<distance){best=q;distance=d;}};
    if(state.snap){
      for(const s of project.shapes){
        if(s.id===excluded||s.kind==="Ruler"||s.kind==="Construction"&&!state.guides)continue;
        for(const q of shapePoints(s))tryPoint(q);
        if(s.kind==="Circle"){
          const [c,rim]=s.points,r=dist(c,rim);
          for(const q of [[r,0],[-r,0],[0,r],[0,-r]])tryPoint(add(c,q));
        }
        if(s.kind==="Arc")tryPoint(arc(s.points).center);
      }
      if(state.guides)tryPoint(project.origin);
      const nearby=guide.filter(([a,b,infinite])=>dist(nearestSegment(p,a,b,infinite),p)<tolerance);
      nearby.forEach(([a,b,infinite],i)=>nearby.slice(i+1).forEach(([c,d,extra])=>{
        const q=intersection(a,b,c,d);
        if(q&&dist(q,nearestSegment(q,a,b,infinite))<1e-7&&dist(q,nearestSegment(q,c,d,extra))<1e-7)tryPoint(q);
      }));
    }
    if(best===p&&state.gridSnap){
      const step=this.gridStep(project), v=sub(p,project.origin);
      tryPoint(add(project.origin,v.map(x=>Math.round(x/step)*step)));
    }
    if(best===p&&state.snap)for(const [a,b,infinite] of guide)tryPoint(nearestSegment(p,a,b,infinite));
    return best;
  }
  locate(project,p,includePoints,guides,filter=()=>true) {
    const radius=8/this.zoom;
    const shapes=project.shapes.slice().reverse().filter(s=>(guides||s.kind!=="Construction")&&filter(s));
    let nearest=null, best=radius;
    if(includePoints)for(const s of shapes)shapePoints(s).forEach((q,index)=>{
      const distance=dist(q,p);
      if(distance<best){nearest={shape:s,vertex:index,edge:-1};best=distance;}
    });
    if(nearest)return nearest;
    this.hit.lineWidth=radius*2;
    for(const s of shapes){
      if(s.kind==="Point"){
        if(dist(s.points[0],p)<radius)return {shape:s,vertex:0,edge:-1};
        continue;
      }
      const edges=segments(s);
      if(edges.length){
        for(let i=0;i<edges.length;i++)if(dist(nearestSegment(p,...edges[i],s.infinite),p)<radius)return {shape:s,vertex:-1,edge:i};
      }else{
        const path=pathFor(s);
        if(this.hit.isPointInStroke(path,...p)||s.kind==="Text"&&this.hit.isPointInPath(path,...p))return {shape:s,vertex:-1,edge:0};
      }
    }
    return null;
  }
  render(project,image,state) {
    const width=this.width,height=this.height,dpr=Math.min(devicePixelRatio,2);
    if(width<1||height<1)return;
    if(this.canvas.width!==Math.round(width*dpr)||this.canvas.height!==Math.round(height*dpr)){
      this.canvas.width=Math.round(width*dpr);this.canvas.height=Math.round(height*dpr);
    }
    const g=this.ctx;g.setTransform(dpr,0,0,dpr,0,0);g.fillStyle="#151515";g.fillRect(0,0,width,height);
    const zero=this.screen(project.origin);
    if(state.grid){
      const spacing=this.gridStep(project)*this.zoom;
      g.strokeStyle="#303030";g.lineWidth=1;g.beginPath();
      for(let x=zero[0]%spacing;x<width;x+=spacing){g.moveTo(x,0);g.lineTo(x,height);}
      for(let y=zero[1]%spacing;y<height;y+=spacing){g.moveTo(0,y);g.lineTo(width,y);}
      g.stroke();
    }
    g.save();
    g.translate(...this.offset);g.scale(this.zoom,this.zoom);
    if(image){
      g.globalAlpha=project.opacity/100;g.imageSmoothingEnabled=this.zoom<2;
      g.drawImage(image,0,0,image.width,image.height);g.globalAlpha=1;
    }
    const worldSize=1/this.zoom, center=this.world([width/2,height/2]), radius=Math.hypot(width,height)*worldSize;
    const line=(a,b)=>{g.beginPath();g.moveTo(...a);g.lineTo(...b);g.stroke();};
    const ring=(p,r)=>{g.beginPath();g.arc(...p,r*worldSize,0,Math.PI*2);g.stroke();};
    const axis=(a,b,infinite)=>{
      if(!infinite){line(a,b);return;}
      const direction=sub(b,a), n=length(direction);
      if(n<1e-10)return;
      const step=times(direction,radius/n), pivot=nearestSegment(center,a,b,true);
      line(sub(pivot,step),add(pivot,step));
    };
    if(state.guides){
      g.strokeStyle="#aeaeae";g.lineWidth=worldSize;g.setLineDash([2*worldSize,4*worldSize]);
      for(const [a,b] of this.axes(project,true).slice(0,2))axis(a,b,true);
      g.setLineDash([]);g.beginPath();g.arc(...project.origin,4*worldSize,0,Math.PI*2);g.stroke();
    }
    const visible=state.previewProject??project;
    const drawShape=(s,preview=false)=>{
      if(s.kind==="Construction"&&!state.guides&&!preview)return;
      const selected=state.selected.has(s.id), dash=s.kind==="Construction"||preview||s.kind==="Ruler";
      if(s.kind==="Point"){
        const p=s.points[0];
        g.strokeStyle="#181818";g.lineWidth=4*worldSize;ring(p,3.5);
        g.strokeStyle=selected?"#fff":"#ddd";g.lineWidth=1.6*worldSize;ring(p,3.5);
        if(selected)ring(p,6);
        return;
      }
      const path=pathFor(s);
      g.lineWidth=(selected?2.6:1.55)*worldSize;g.strokeStyle=selected?"#fff":preview?"#d6d6d6":"#f0f0f0";
      g.setLineDash(dash?[5*worldSize,4*worldSize]:[]);
      if(s.kind==="Construction"){axis(...s.points,s.infinite);}
      else if(s.kind==="Text"){g.fillStyle=preview?"#d8d8d8":"#f0f0f0";g.fill(path);if(selected)g.stroke(path);}
      else{
        if(!preview){g.strokeStyle="#151515";g.lineWidth=4*worldSize;g.stroke(path);}
        g.strokeStyle=selected?"#fff":"#ddd";g.lineWidth=(selected?2.6:1.45)*worldSize;g.stroke(path);
      }
      g.setLineDash([]);
    };
    for(const s of visible.shapes)drawShape(s);
    if(state.draft)drawShape(state.draft,true);
    if(state.trim){
      const {edge,start,end}=state.trim;
      g.strokeStyle="#eee";g.lineWidth=3*worldSize;line(...edge);
      if(start&&end){
        g.strokeStyle="#181818";g.lineWidth=5*worldSize;line(start,end);
        g.strokeStyle="#eee";g.lineWidth=1.5*worldSize;g.setLineDash([3*worldSize,4*worldSize]);
        line(start,end);g.setLineDash([]);
      }
      g.strokeStyle="#fff";g.lineWidth=1.5*worldSize;
      if(start)ring(start,5);
      if(end)ring(end,5);
    }
    if(state.pending.length){
      g.strokeStyle="#ddd";g.lineWidth=worldSize;
      for(const q of state.pending){g.beginPath();g.arc(...q,3*worldSize,0,Math.PI*2);g.stroke();}
    }
    for(const ref of state.refs){
      const v=resolve(project,ref);
      if(!v)continue;
      g.strokeStyle="#fff";g.lineWidth=2.5*worldSize;
      if(v.part==="Segment")axis(v.a,v.b,v.infinite);
      else{g.beginPath();g.arc(...v.a,v.part==="Round"?v.r:4*worldSize,0,Math.PI*2);g.stroke();}
    }
    for(const s of visible.shapes.filter(s=>state.selected.has(s.id)&&!["Text","Point"].includes(s.kind))){
      g.fillStyle="#1d1d1d";g.strokeStyle="#fff";g.lineWidth=worldSize;
      for(const p of shapePoints(s)){const [x,y]=p;g.fillRect(x-3*worldSize,y-3*worldSize,6*worldSize,6*worldSize);
        g.strokeRect(x-3*worldSize,y-3*worldSize,6*worldSize,6*worldSize);}
    }
    if(state.axis){g.strokeStyle="#fff";g.lineWidth=2*worldSize;g.setLineDash([6*worldSize,4*worldSize]);axis(...state.axis,true);g.setLineDash([]);}
    const notes=marks(visible,7*worldSize);
    const dimensionsByOrder=project.constraints.filter(c=>dimensions.includes(c.kind));
    const rulerCount=project.shapes.filter(s=>s.kind==="Ruler").length;
    g.strokeStyle="#f0f0f0";g.lineWidth=worldSize;
    for(const note of notes)for(const path of note.lines){g.beginPath();g.moveTo(...path[0]);for(const p of path.slice(1))g.lineTo(...p);g.stroke();}
    g.restore();
    this.dims=[];
    function label(p,text) {
      g.font='600 12px "Times New Roman", Times, serif';g.textBaseline="middle";g.textAlign="center";
      const w=g.measureText(text).width+10, box=[p[0]-w/2,p[1]-9,w,18];
      g.fillStyle="#242424";g.fillRect(...box);g.fillStyle="#fff";g.fillText(text,...p);return box;
    }
    if(state.guides)label(add(zero,[20,12]),"0, 0");
    notes.forEach((note,i)=>{
      const p=this.screen(note.place),box=label(p,note.label), source=dimensionsByOrder[i-rulerCount];
      if(source)this.dims.push({box,source});
    });
    if(state.tool==="Relations")for(const c of project.constraints.filter(c=>!dimensions.includes(c.kind))){
      const ref=resolve(project,c.refs[0]);if(!ref)continue;
      const position=this.screen(ref.b?times(add(ref.a,ref.b),.5):ref.a);
      label(add(position,[18,-13]),c.kind==="FixPoint"?"Fixed":c.kind);
    }
  }
  dimensionAt(p) {
    return this.dims.slice().reverse().find(({box:[x,y,w,h]})=>p[0]>=x&&p[0]<=x+w&&p[1]>=y&&p[1]<=y+h)?.source;
  }
  info(project,point){
    const p=sub(point,project.origin);
    return "X "+rounded(p[0])+"  Y "+rounded(-p[1])+" px · "+rounded(this.zoom*100)+"%";
  }
}
