import {add,sub,times,dist,dot,cross,length,mid,arc,atArc,boxShape,shapePoints,segments,splines,nearestSegment,
  intersection,makeShape,validShape,dimensions,dimensionPoints,offsetGeometry,labelFor,resolve,rounded} from "./sketch-geometry.js?v=3";
import {readImage,zip,saveBlob} from "./web-codecs.js?v=2";

const f=n=>Number(n.toFixed(10)).toString();
const pair=p=>f(p[0])+" "+f(p[1]);
const xml=text=>String(text).replace(/[<>&"']/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"})[c]);
const norm=p=>length(p)>1e-10?times(p,1/length(p)):[1,0];
const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e7);

export function outlinePath(s,offset=s.points[0]) {
  return s.outline.map(cmd=>{
    if(cmd.type==="Z")return "Z";
    const p=[cmd.x+offset[0],cmd.y+offset[1]];
    if(cmd.type==="C")return "C "+pair([cmd.x1+offset[0],cmd.y1+offset[1]])+" "+
      pair([cmd.x2+offset[0],cmd.y2+offset[1]])+" "+pair(p);
    if(cmd.type==="Q")return "Q "+pair([cmd.x1+offset[0],cmd.y1+offset[1]])+" "+pair(p);
    return cmd.type+" "+pair(p);
  }).join(" ");
}
function subdivide(a,b,c,d,points,tolerance,depth=0) {
  if(depth>=12||Math.max(dist(b,nearestSegment(b,a,d)),dist(c,nearestSegment(c,a,d)))<=tolerance){points.push(d);return;}
  const ab=mid(a,b), bc=mid(b,c), cd=mid(c,d), abc=mid(ab,bc), bcd=mid(bc,cd), center=mid(abc,bcd);
  subdivide(a,ab,abc,center,points,tolerance,depth+1);
  subdivide(center,bcd,cd,d,points,tolerance,depth+1);
}
export function contours(s,tolerance=.15) {
  const contours=[];let chain=null;
  const offset=s.points[0], point=(cmd,suffix="")=>add(offset,[cmd["x"+suffix],cmd["y"+suffix]]);
  for(const cmd of s.outline){
    if(cmd.type==="M"){chain={p:[point(cmd)],closed:false};contours.push(chain);continue;}
    if(!chain)continue;
    const from=chain.p.at(-1);
    if(cmd.type==="Z"){chain.closed=true;continue;}
    const to=point(cmd);
    if(cmd.type==="L"){chain.p.push(to);continue;}
    if(cmd.type==="C")subdivide(from,point(cmd,"1"),point(cmd,"2"),to,chain.p,tolerance);
    if(cmd.type==="Q"){
      const c=point(cmd,"1");
      subdivide(from,add(from,times(sub(c,from),2/3)),add(to,times(sub(c,to),2/3)),to,chain.p,tolerance);
    }
  }
  return contours.filter(c=>c.p.length>1);
}
export function samples(s,tolerance=.15) {
  if(s.kind==="Text")return contours(s,tolerance).flatMap(c=>c.p);
  if(s.kind==="Circle"){
    const [p,q]=s.points,r=dist(p,q);
    return [[p[0]-r,p[1]-r],[p[0]+r,p[1]+r]];
  }
  if(s.kind==="Arc"){
    const a=arc(s.points);
    if(!a)return s.points;
    const result=[atArc(a,0),atArc(a,1)];
    for(let i=0;i<4;i++){
      const angle=i*Math.PI/2, progress=((angle-a.start)*Math.sign(a.sweep)%(2*Math.PI)+2*Math.PI)%(2*Math.PI);
      if(progress<=Math.abs(a.sweep))result.push(add(a.center,times([Math.cos(angle),Math.sin(angle)],a.radius)));
    }
    return result;
  }
  if(s.kind==="Spline")return splines(s).flat();
  return shapePoints(s);
}
export function bounds(shapes) {
  const limits=[Infinity,Infinity,-Infinity,-Infinity];
  for(const s of shapes)for(const [x,y] of samples(s)){
    limits[0]=Math.min(limits[0],x);limits[1]=Math.min(limits[1],y);
    limits[2]=Math.max(limits[2],x);limits[3]=Math.max(limits[3],y);
  }
  return Number.isFinite(limits[0])?limits:[0,0,1,1];
}
export const exported=project=>project.shapes.filter(s=>!["Construction","Ruler","Point"].includes(s.kind));

export function marks(project,size) {
  const result=[];
  function mark(a,b,label,place,kind,g) {
    const lines=[];
    function arrows(a,b,both) {
      lines.push([a,b]);
      const u=norm(sub(b,a)), r=Math.min(size,dist(a,b)/3), n=times([-u[1],u[0]],r*.42);
      const back=sub(b,times(u,r)), front=add(a,times(u,r));
      lines.push([add(back,n),b,sub(back,n)]);
      if(both)lines.push([add(front,n),a,sub(front,n)]);
    }
    if(kind==="Angle"){
      const middle=mid(g[0].a,g[1].a), cross=intersection(g[0].a,g[0].b,g[1].a,g[1].b);
      const span=dist(g[0].a,g[0].b)+dist(g[1].a,g[1].b)+dist(place,middle)+size;
      const center=cross&&dist(cross,middle)<span*12?cross:middle;
      const radius=Math.max(size*4,dist(place,center)), [x,y]=g[0].d, start=Math.atan2(y,x);
      const sweep=Math.atan2(g[0].d[0]*g[1].d[1]-g[0].d[1]*g[1].d[0],dot(g[0].d,g[1].d));
      const points=Array.from({length:25},(_,i)=>atArc({center,radius,start,sweep},i/24));
      lines.push(points,[center,points[0]],[center,points.at(-1)]);
    } else if(kind==="Radius"||kind==="Diameter"){
      const direction=norm(sub(place,a)), rim=add(a,times(direction,g[0].r));
      arrows(kind==="Diameter"?sub(a,times(direction,g[0].r)):a,rim,kind==="Diameter");
      lines.push([rim,place]);
    }else{
      let p,q;
      if(kind==="Width"){p=[a[0],place[1]];q=[b[0],place[1]];}
      else if(kind==="Height"){p=[place[0],a[1]];q=[place[0],b[1]];}
      else {const along=norm(sub(b,a)), n=[-along[1],along[0]], shift=times(n,dot(sub(place,a),n));p=add(a,shift);q=add(b,shift);}
      lines.push([a,p],[b,q]);arrows(p,q,true);
    }
    result.push({lines,label,place});
  }
  for(const s of project.shapes.filter(s=>s.kind==="Ruler")){
    const [a,b]=s.points,u=norm(sub(b,a)), n=times([u[1],-u[0]],size*2.5);
    const px=dist(a,b), label=project.scale>0?rounded(px*project.scale/(project.units==="in"?25.4:1))+" "+project.units:rounded(px)+" px";
    mark(a,b,label,add(mid(a,b),n),"Length");
  }
  for(const c of project.constraints.filter(c=>dimensions.includes(c.kind))){
    const g=c.refs.map(r=>resolve(project,r));
    if(g.some(r=>!r))continue;
    const label=labelFor(c,project,g);
    if(c.kind==="Offset"){
      const {foot,target}=offsetGeometry(g);
      mark(foot,target,label,c.place,"Length",g);
    }else if(["Length","Width","Height"].includes(c.kind)){
      const [a,b]=dimensionPoints(g);
      mark(a,b,label,c.place,c.kind,g);
    }else mark(g[0].a,g[1]?.a??g[0].b,label,c.place,c.kind,g);
  }
  return result;
}

export function svgExport(project,withLabels) {
  const geometry=exported(project);
  if(!geometry.length)throw new Error("Add geometry or text before exporting.");
  const limits=bounds(geometry);
  const measure=Math.max(limits[2]-limits[0],limits[3]-limits[1],1);
  const font=measure/36, stroke=measure/650, notes=withLabels?marks(project,font*.55):[];
  function include(x,y){limits[0]=Math.min(limits[0],x);limits[1]=Math.min(limits[1],y);limits[2]=Math.max(limits[2],x);limits[3]=Math.max(limits[3],y);}
  const annotations=notes.map(n=>{
    const [x,y]=n.place;
    include(x-n.label.length*font*.32,y-font);include(x+n.label.length*font*.32,y+font);
    for(const line of n.lines)for(const p of line)include(...p);
    return n.lines.map(p=>'<path d="M '+p.map(pair).join(" L ")+'"/>').join("")+
      '<text x="'+f(x)+'" y="'+f(y)+'" fill="#444" stroke="none" text-anchor="middle" font-family="Times New Roman, Times, serif" font-size="'+f(font)+'">'+xml(n.label)+'</text>';
  }).join("");
  const [l,t,r,b]=limits, width=r-l+4*stroke,height=b-t+4*stroke, unit=project.scale>0?project.units:"px";
  const scale=project.scale>0?project.scale/(unit==="in"?25.4:1):1;
  const paths=geometry.map(s=>{
    const [a,b]=s.points;
    switch(s.kind){
      case "Line":return '<path d="M '+pair(a)+" L "+pair(b)+'"/>';
      case "Rectangle":case "Square":
        return '<rect x="'+f(Math.min(a[0],b[0]))+'" y="'+f(Math.min(a[1],b[1]))+
          '" width="'+f(Math.abs(b[0]-a[0]))+'" height="'+f(Math.abs(b[1]-a[1]))+'"/>';
      case "Circle":return '<circle cx="'+f(a[0])+'" cy="'+f(a[1])+'" r="'+f(dist(a,b))+'"/>';
      case "Arc":{
        const k=arc(s.points),r=f(k.radius);
        return '<path d="M '+pair(a)+" A "+r+" "+r+" 0 "+(Math.abs(k.sweep)>Math.PI?1:0)+" "+(k.sweep>0?1:0)+" "+pair(s.points[2])+'"/>';
      }
      case "Spline":return '<path d="M '+pair(a)+" "+splines(s).map(c=>"C "+c.slice(1).map(pair).join(" ")).join(" ")+(s.closed?" Z":"")+'"/>';
      case "Polyline":return "<"+(s.closed?"polygon":"polyline")+' points="'+shapePoints(s).map(pair).join(" ")+'"/>';
      case "Text":return '<path d="'+outlinePath(s)+'" fill="#000" stroke="none" fill-rule="nonzero"/>';
      default:return "";
    }
  }).join("\n");
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+f(width*scale)+unit+'" height="'+f(height*scale)+unit+
    '" viewBox="'+[l-2*stroke,t-2*stroke,width,height].map(f).join(" ")+'"><g id="geometry" fill="none" stroke="#000" stroke-width="'+f(stroke)+'">'+paths+
    '</g>'+(annotations?'<g id="measurements" fill="none" stroke="#444" stroke-width="'+f(stroke)+'">'+annotations+'</g>':"")+'</svg>';
}

export function dxfExport(project,withLabels) {
  if(!(project.scale>0))throw new Error("Calibrate the sketch before exporting DXF.");
  const trace=exported(project);
  if(!trace.length)throw new Error("Add geometry or text before exporting.");
  const scale=project.scale/(project.units==="in"?25.4:1), lines=[];
  const put=(...items)=>lines.push(...items.map(v=>typeof v==="number"?f(v):String(v)));
  const section=name=>put(0,"SECTION",2,name);
  let handle=256;
  const id=()=>((handle++).toString(16).toUpperCase());
  const model=id(), paper=id();
  const table=(name,key,count)=>put(0,"TABLE",2,name,5,key,330,"0",100,"AcDbSymbolTable",70,count);
  const record=(type,table,klass,key=id())=>put(0,type,5,key,330,table,100,"AcDbSymbolTableRecord",100,klass);
  function position(code,p,dimension=3,origin=project.origin){
    const r=sub(p,origin);put(code,r[0]*scale,code+10,-r[1]*scale);if(dimension===3)put(code+20,0);
  }
  function block(owner,name){
    put(0,"BLOCK",5,id(),330,owner,100,"AcDbEntity",8,"0",100,"AcDbBlockBegin",2,name,70,0);
    position(10,[0,0],3,[0,0]);put(3,name,1,"",0,"ENDBLK",5,id(),330,owner,100,"AcDbEntity",8,"0",100,"AcDbBlockEnd");
  }
  section("HEADER");put(9,"$ACADVER",1,"AC1015",9,"$DWGCODEPAGE",3,"ANSI_1252",9,"$INSUNITS",70,project.units==="in"?1:4,
    9,"$MEASUREMENT",70,project.units==="in"?0:1,9,"$LUNITS",70,2,9,"$HANDSEED",5,"FFFFFF",0,"ENDSEC");
  section("CLASSES");put(0,"ENDSEC");section("TABLES");
  table("LTYPE","1",3);
  for(const name of ["BYBLOCK","BYLAYER","CONTINUOUS"]){record("LTYPE","1","AcDbLinetypeTableRecord");put(2,name,70,0,3,"",72,65,73,0,40,0);}
  put(0,"ENDTAB");table("LAYER","2",3);
  for(const [name,color] of [["0",7],["TRACE",7],["DIMENSIONS",8]]){record("LAYER","2","AcDbLayerTableRecord");put(2,name,70,0,62,color,6,"CONTINUOUS",290,1,370,-3);}
  put(0,"ENDTAB");table("STYLE","4",1);record("STYLE","4","AcDbTextStyleTableRecord");
  put(2,"STANDARD",70,0,40,0,41,1,50,0,71,0,42,2.5,3,"txt",4,"",0,"ENDTAB");
  table("BLOCK_RECORD","3",2);
  record("BLOCK_RECORD","3","AcDbBlockTableRecord",model);put(2,"*Model_Space");
  record("BLOCK_RECORD","3","AcDbBlockTableRecord",paper);put(2,"*Paper_Space",0,"ENDTAB",0,"ENDSEC");
  section("BLOCKS");block(model,"*Model_Space");block(paper,"*Paper_Space");put(0,"ENDSEC");section("ENTITIES");
  const entity=(name,klass,layer="TRACE")=>put(0,name,5,id(),330,model,100,"AcDbEntity",8,layer,100,klass);
  const line=(a,b,layer)=>{if(dist(a,b)>1e-8){entity("LINE","AcDbLine",layer);position(10,a);position(11,b);}};
  const poly=(p,closed)=>{entity("LWPOLYLINE","AcDbPolyline");put(90,p.length,70,closed?1:0);for(const v of p)position(10,v,2);};
  const angle=v=>((-v*180/Math.PI)%360+360)%360;
  for(const s of trace){
    const [a,b]=s.points;
    switch(s.kind){
      case "Line":line(a,b);break;
      case "Rectangle":case "Square":case "Polyline":poly(shapePoints(s),s.closed);break;
      case "Text":for(const contour of contours(s,Math.min(.2,(project.units==="in"?.001:.025)/scale)))poly(contour.p,contour.closed);break;
      case "Circle":entity("CIRCLE","AcDbCircle");position(10,a);put(40,dist(a,b)*scale);break;
      case "Arc":{
        const arcData=arc(s.points);
        entity("ARC","AcDbCircle");position(10,arcData.center);put(40,arcData.radius*scale,100,"AcDbArc");
        const from=angle(arcData.start),to=angle(arcData.start+arcData.sweep);
        put(50,arcData.sweep>0?to:from,51,arcData.sweep>0?from:to);break;
      }
      case "Spline":{
        const curves=splines(s), cp=[a,...curves.flatMap(curve=>curve.slice(1))];
        entity("SPLINE","AcDbSpline");put(210,0,220,0,230,1,70,s.closed?9:8,71,3,72,cp.length+4,73,cp.length,74,0);
        for(let i=0;i<=curves.length;i++)for(let j=0;j<(i===0||i===curves.length?4:3);j++)put(40,i);
        for(const p of cp)position(10,p);break;
      }
    }
  }
  if(withLabels){
    const [l,t,r,b]=bounds(trace), size=Math.max(r-l,b-t,1)/36;
    for(const mark of marks(project,size*.55)){
      for(const path of mark.lines)path.slice(1).forEach((p,i)=>line(path[i],p,"DIMENSIONS"));
      entity("TEXT","AcDbText","DIMENSIONS");position(10,mark.place);put(40,size*scale,1,mark.label.replace("Ø","%%c").replace("°","%%d"),
        7,"STANDARD",72,1);position(11,mark.place);put(100,"AcDbText",73,0);
    }
  }
  put(0,"ENDSEC");section("OBJECTS");put(0,"DICTIONARY",5,id(),330,"0",100,"AcDbDictionary",281,1,0,"ENDSEC",0,"EOF");
  return lines.join("\r\n")+"\r\n";
}

function validate(project) {
  if(!project||!validPoint(project.origin)||!Number.isFinite(project.scale)||project.scale<0||
     !["mm","in"].includes(project.units)||!Array.isArray(project.shapes)||project.shapes.length>5000||
     !Array.isArray(project.constraints)||project.constraints.length>1500)throw new Error("This project contains invalid drawing data.");
  const ids=new Set();
  for(const shape of project.shapes){
    if(!Array.isArray(shape.points)||!Array.isArray(shape.vertices)||!validShape(shape)||
       shape.vertices.length!==shapePoints(shape).length)throw new Error("Invalid project geometry.");
    for(const id of [shape.id,...shape.vertices]){
      if(typeof id!=="string"||ids.has(id))throw new Error("Duplicate or invalid project geometry ID.");
      ids.add(id);
    }
  }
  if(project.constraints.some(c=>!c||!validPoint(c.place)||!Array.isArray(c.refs)||c.refs.length>2||
    c.refs.length<1||c.refs.some(ref=>!ref||!resolve(project,ref))))throw new Error("A project constraint has a missing reference.");
  return project;
}
function fromDesktop(text) {
  const doc=new DOMParser().parseFromString(text,"application/xml"), root=doc.documentElement;
  if(root.localName!=="tracebench"||![1,2,3].includes(Number(root.getAttribute("version"))))throw new Error("This desktop project version is unsupported.");
  const direct=(node,tag)=>Array.from(node.children).filter(el=>el.localName===tag);
  const point=node=>[Number(node.getAttribute("x")),Number(node.getAttribute("y"))];
  const attr=(el,name)=>el.getAttribute(name)??"";
  const name=attr(root,"reference");
  const project={origin:[Number(attr(root,"originX")),Number(attr(root,"originY"))],scale:Number(attr(root,"scale")),
    units:attr(root,"units")==="in"?"in":"mm",opacity:Number(attr(root,"opacity")||80),name,shapes:[],constraints:[]};
  for(const el of direct(root,"shape")){
    const kind=attr(el,"kind"), p=direct(el,"p").map(point), ids=direct(el,"vertex").map(id=>attr(id,"id"));
    const closed=boxShape({kind})||(attr(el,"closed")?attr(el,"closed")==="true":p.length>3&&dist(p[0],p.at(-1))<1e-8);
    const shape=makeShape(kind,p,{closed,infinite:kind==="Construction"&&attr(el,"infinite")!=="false"});
    if(ids.length)shape.vertices=ids;
    if(attr(el,"id"))shape.id=attr(el,"id");
    project.shapes.push(shape);
  }
  for(const el of direct(root,"constraint")){
    const refs=direct(el,"ref").map(r=>{
      const ref={part:attr(r,"part")};
      if(ref.part!=="Origin")ref.a=attr(r,"a");
      if(ref.part==="Segment")ref.b=attr(r,"b");
      return ref;
    });
    project.constraints.push({id:attr(el,"id"),kind:attr(el,"kind"),refs,place:point(el),branch:Number(attr(el,"branch")),
      driven:attr(el,"driven")==="true",value:Number(attr(el,"value")),unit:attr(el,"unit"),expression:attr(el,"expression")});
  }
  return validate(project);
}
export async function readProject(file) {
  if(file.size>100000000)throw new Error("This project exceeds 100 MB.");
  if(file.name.endsWith(".json")){const project=validate(JSON.parse(await file.text()));return {project,image:null};}
  const JSZip=await zip(), archive=await JSZip.loadAsync(file);
  const model=archive.file("project.json"), desktop=archive.file("drawing.xml"), ref=archive.file("reference.png");
  if(!model&&!desktop)throw new Error("The project archive is missing its drawing.");
  const project=model?validate(JSON.parse(await model.async("string"))):fromDesktop(await desktop.async("string"));
  const image=ref?await readImage(await ref.async("blob")):null;
  return {project,image};
}
export async function saveProject(project,image,title) {
  const JSZip=await zip(), archive=new JSZip();
  archive.file("project.json",JSON.stringify(project));
  if(image){
    const canvas=document.createElement("canvas");
    canvas.width=image.width;canvas.height=image.height;
    canvas.getContext("2d").drawImage(image,0,0);
    const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if(!png)throw new Error("The reference image could not be saved.");
    archive.file("reference.png",png);
  }
  saveBlob(await archive.generateAsync({type:"blob",compression:"DEFLATE"}),title+".tracebench");
}
