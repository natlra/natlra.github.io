import {add,sub,times,dist,cross,arc,segments,shapePoints,makeShape,validShape,nearestSegment,intersection,reflection,
  moveVertex,removePart,trimSegment,parseValue,resolve,edgeRef,axisRef,refEqual,pointRef,branchFor,measured,labelFor,relations,dimensions,
  dimensionPoints,seedAxisRelation,solve,
  perUnit,measurement,rounded} from "./sketch-geometry.js?v=3";
import {svgExport,dxfExport,exported,readProject,saveProject} from "./sketch-files.js?v=4";
import {SketchView} from "./sketch-view.js?v=4";
import {readImage,readHeif,readPdf,rasterPdf,fontOutline,saveBlob} from "./web-codecs.js?v=2";

const $=id=>document.getElementById(id), canvas=$("drawing"), view=new SketchView(canvas);
const keys={v:"Select",c:"Calibrate",m:"Ruler",l:"Line",r:"Rectangle",q:"Square",o:"Circle",a:"Arc",s:"Spline",
  n:"Point",k:"Trim",p:"Origin",i:"Mirror",t:"Relations",d:"Smart Dimension",x:"Text"};
const names={FixPoint:"Fix point",Length:"Aligned",Width:"Horizontal",Height:"Vertical",Offset:"Distance between",
  HorizontalAngle:"Horizontal angle"};
const starter=()=>({origin:[0,0],scale:0,units:"mm",opacity:80,name:"",shapes:[],constraints:[]});
let project=starter(), image=null, tool="Select", dirty=false, working=false, hover=null, pending=[], pick=[], choiceAxis=false,
  textTemplate=null, textJob=0, relocating=null, drag=null, panning=null, space=false, previewProject=null, trimTarget=null;
let selection=new Set();
const undo=[],redo=[];
const mode=()=> $("dimension").value;
const relation=()=> $("relation").value;
const controls=()=>({grid:$("grid").checked,guides:$("guides").checked,snap:$("snap").checked,gridSnap:$("snap-grid").checked});
const notice=text=>{ $("status").textContent=text; };
const selectedShape=()=>project.shapes.find(s=>selection.has(s.id));
const projectName=()=> (project.name||"tracebench").replace(/\.[^.]+$/,"").replace(/[<>:"/\\|?*]/g,"_");
const el=(tag,text)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;return element;};
function button(text,action){const e=el("button",text);e.type="button";e.addEventListener("click",action);return e;}
function option(select,value,text=value){const item=el("option",text);item.value=value;select.append(item);}
for(const value of [...relations,"Angle"])option($("relation"),value,names[value]??value);
for(const value of ["Auto",...dimensions,"HorizontalAngle"])option($("dimension"),value,names[value]??value);
for(const [key,name] of Object.entries(keys)){
  const b=button(name,()=>selectTool(name));b.dataset.tool=name;b.title=name+" ("+key.toUpperCase()+")";$("tools").append(b);
}

function draw() {
  const draft=hover?draftShape(hover):null;
  const edge=trimEdge(), trim=edge?{edge,start:pending[0],end:hover?trimPoint(hover,edge):null}:null;
  view.render(project,image,{...controls(),tool,selected:selection,pending:trim?[]:pending,refs:pick,draft,trim,
    previewProject,axis:choiceAxis&&hover?mirrorAxis(hover):null});
  $("coordinates").textContent=hover?view.info(project,hover):rounded(view.zoom*100)+"%";
  const readout=$("measurement");
  if(hover&&tool==="Smart Dimension"&&ready()){
    const dim=dimensionAt(hover);
    readout.textContent=dim?labelFor(dim,project).replace(/^\(|\)$/g,""):"";
  }else if(trim?.start&&trim.end)readout.textContent=measurement(dist(trim.start,trim.end),project.scale,project.units);
  else readout.textContent=hover&&pending.length===1&&["Line","Ruler","Calibrate","Circle"].includes(tool)?
    measurement(dist(hover,pending[0]),project.scale,project.units):"";
}
function refresh(){
  for(const b of $("tools").children)b.setAttribute("aria-pressed",String(b.dataset.tool===tool));
  $("current-tool").textContent=tool;
  $("instruction").textContent=instructions();
  $("line-settings").hidden=tool!=="Line";
  $("infinite").disabled=$("line-type").value!=="Construction";
  $("relation-settings").hidden=tool!=="Relations";
  $("dimension-settings").hidden=tool!=="Smart Dimension";
  $("text-settings").hidden=tool!=="Text";
  $("finish").hidden=!(tool==="Spline"&&pending.length>=2||tool==="Mirror"&&!choiceAxis&&selection.size>0);
  $("finish").textContent=tool==="Mirror"?"Choose mirror axis":"Finish spline";
  $("filename").textContent=project.name||"No reference loaded";
  $("scale").textContent=project.scale?Number(perUnit(project.scale,project.units).toPrecision(7))+" "+project.units+" / px":"Uncalibrated · pixels";
  $("units").value=project.units;
  $("opacity").value=project.opacity;
  $("opacity").disabled=!image;
  $("empty").hidden=Boolean(image||project.shapes.length||tool!=="Select");
  $("undo").disabled=!undo.length||working;$("redo").disabled=!redo.length||working;
  $("export").disabled=!exported(project).length||working;$("save").disabled=!project.shapes.length&&!image&&!project.scale||working;
  $("import").disabled=working;$("open-project").disabled=working;
  $("constraints").disabled=!project.constraints.length;
  $("constraints").textContent="Sketch constraints"+(project.constraints.length?" ("+project.constraints.length+")":"");
  $("delete-selected").disabled=selection.size===0||working;
  const objects=$("objects");objects.replaceChildren();
  project.shapes.forEach((shape,i)=>{
    const row=el("li"), b=button((i+1)+". "+(shape.kind==="Text"?shape.label:shape.infinite?"Infinite guide":shape.kind),event=>{
      if(event.ctrlKey||event.metaKey){if(selection.has(shape.id))selection.delete(shape.id);else selection.add(shape.id);}
      else selection=new Set([shape.id]);
      refresh();
    });
    b.setAttribute("aria-pressed",String(selection.has(shape.id)));row.append(b);objects.append(row);
    b.addEventListener("contextmenu",event=>{
      event.preventDefault();
      contextAt(view.world(view.eventPoint(event)),view.eventPoint(event),{shape,vertex:-1,edge:-1});
    });
    b.addEventListener("keydown",event=>{
      if(event.key==="ContextMenu"||event.shiftKey&&event.key==="F10"){
        event.preventDefault();
        const rect=b.getBoundingClientRect(), local=view.eventPoint({clientX:rect.left,clientY:rect.top});
        contextAt(view.world(local),local,{shape,vertex:-1,edge:-1});
      }
    });
  });
  const obj=selectedShape();
  $("selection").textContent=selection.size>1?selection.size+" objects selected":obj?.kind==="Circle"?
    "Diameter "+measurement(2*dist(...obj.points),project.scale,project.units):obj?.kind==="Line"||obj?.kind==="Ruler"?
      "Length "+measurement(dist(...obj.points),project.scale,project.units):"";
  draw();
}
function instructions(){
  if(relocating)return "Click the new position. Esc cancels.";
  if(tool==="Calibrate")return pending.length?"Click the other end of the known distance.":"Click the first end of a known distance.";
  if(tool==="Select")return "Click to select. Ctrl adds objects. Right-click to edit.";
  if(tool==="Origin")return "Click the new zero for the grid and DXF.";
  if(tool==="Point")return "Click to place a reference point. You can snap to it and use it in dimensions.";
  if(tool==="Trim"){
    if(!trimTarget)return "Click a finite straight segment to trim.";
    return pending.length?"Click the second cut point to remove the dashed span.":"Click the first cut point on the highlighted segment.";
  }
  if(tool==="Circle")return pending.length?"Click the circumference.":"Click the center.";
  if(["Rectangle","Square"].includes(tool))return pending.length?"Click the opposite corner.":"Click the first corner.";
  if(tool==="Arc")return ["Click the start point.","Click a point along the arc.","Click the end point."][pending.length];
  if(tool==="Spline")return "Click curve points. Enter finishes the spline.";
  if(tool==="Mirror")return choiceAxis?"Click a straight segment, guide, or origin axis.":"Click objects to mirror, then choose an axis.";
  if(tool==="Text")return textTemplate?"Click to place outlined text.":"Choose text and size. Loading the outline font.";
  if(tool==="Smart Dimension"){
    if(ready())return canExtendDimension()?"Pick another point, segment, or axis. Click open space to label this length.":"Click where the dimension label should go.";
    if(pick.length)return "Click the second point, segment, or origin axis.";
    if(mode()==="HorizontalAngle")return "Click a segment to measure its angle from the X axis.";
    if(mode()==="Angle")return "Click the first segment or origin axis.";
    if(mode()==="Offset")return "Click a point, segment, or origin axis.";
    return "Click a line, circle, arc, or the first of two points.";
  }
  if(tool==="Relations"){
    if(relation()==="FixPoint")return "Click the point to lock.";
    if(relation()==="Angle")return pick.length?"Click the second segment or guide.":"Click a segment, construction line, or origin axis.";
    if(["Coincident","Midpoint"].includes(relation()))return pick.length?"Click the geometry to attach to.":"Click a point or the origin.";
    if(["Coradial","Tangent"].includes(relation()))return pick.length?"Click the second curve or eligible line.":"Click a circle or arc.";
    return pick.length?"Click the second target.":"Click a straight segment or an eligible point.";
  }
  return pending.length?"Click the end point. Shift holds an axis.":"Click the first point.";
}
function stash(to){to.push({project:structuredClone(project),image});if(to.length>65)to.shift();}
function apply(next,nextImage=image) {
  stash(undo);redo.length=0;project=next;image=nextImage;dirty=true;
  selection=new Set([...selection].filter(id=>project.shapes.some(s=>s.id===id)));
  refresh();
}
function restore(from,to){
  if(!from.length||working)return;
  stash(to);({project,image}=from.pop());dirty=true;selection.clear();clearAction();refresh();
}
function clearAction(){
  pending=[];pick=[];choiceAxis=false;relocating=null;drag=null;panning=null;previewProject=null;trimTarget=null;closeMenu();
}
function selectTool(next){
  clearAction();tool=next;
  if(next==="Mirror")choiceAxis=project.shapes.some(s=>selection.has(s.id)&&s.kind!=="Ruler"&&s.kind!=="Construction");
  if(next==="Text")scheduleText();
  refresh();canvas.focus({preventScroll:true});
}
function setProject(next,raster){
  undo.length=redo.length=0;project=next;image=raster;selection.clear();dirty=false;
  selectTool(raster&&!next.scale?"Calibrate":"Select");view.fit(project,image);draw();
}
function draftShape(p){
  if(tool==="Trim")return null;
  if(relocating){
    const shape=project.shapes.find(s=>s.id===relocating.id);
    if(shape){const moved=transformTarget(shape,relocating,p);return validShape(moved)?moved:null;}
  }
  if(tool==="Text"&&textTemplate)return {...textTemplate,points:[p]};
  if(tool==="Point")return makeShape("Point",[p]);
  if(!pending.length||dist(p,pending.at(-1))<.005)return null;
  if(tool==="Calibrate")return makeShape("Line",[pending[0],p]);
  if(tool==="Arc"&&pending.length===1)return makeShape("Line",[pending[0],p]);
  const shape=placedShape([...pending,p]);
  return shape&&validShape(shape)?shape:null;
}
function placedShape(p){
  const kind=tool==="Line"?$("line-type").value:tool;
  if(kind==="Arc"&&p.length!==3)return null;
  return makeShape(kind,p,{infinite:kind==="Construction"&&$("infinite").checked,closed:kind==="Square"||kind==="Rectangle"});
}
function addShape(shape){
  if(!validShape(shape)){notice("Choose points that give the shape a valid size.");return false;}
  const next=structuredClone(project);next.shapes.push(shape);selection=new Set([shape.id]);pending=[];apply(next);return true;
}
function placement(p,event){
  if(["Select","Relations","Smart Dimension","Mirror","Trim"].includes(tool)&&!relocating)return p;
  const q=view.snap(project,p,controls(),relocating?.id);
  if(pending.length!==1)return q;
  const a=pending[0],v=sub(q,a);
  if(tool==="Square"){const side=Math.max(Math.abs(v[0]),Math.abs(v[1]));return add(a,[Math.sign(v[0]||1)*side,Math.sign(v[1]||1)*side]);}
  if(event?.shiftKey&&["Calibrate","Ruler","Line"].includes(tool))return add(a,Math.abs(v[0])>=Math.abs(v[1])?[v[0],0]:[0,v[1]]);
  return q;
}
function finish(){
  if(tool==="Spline"&&pending.length>=2)addShape(makeShape("Spline",pending));
  else if(tool==="Mirror"&&selection.size){choiceAxis=true;refresh();}
}

const dialog=$("dialog");
let promptAction=null;
function dismissDialog(accepted=false){
  const action=promptAction;
  promptAction=null;
  dialog.close();
  action?.resolve(accepted);
}
$("dialog-form").addEventListener("submit",event=>{
  event.preventDefault();
  if(!promptAction)return;
  try{
    if(promptAction.onAccept())dismissDialog(true);
  }catch(error){
    $("field-error")?.remove();
    const p=el("p",error.message);p.id="field-error";p.className="fine";p.setAttribute("role","alert");$("dialog-content").append(p);
  }
});
$("dialog-cancel").addEventListener("click",()=>dismissDialog());
dialog.addEventListener("cancel",event=>{
  event.preventDefault();dismissDialog();
});
function ask(title,content,verb="Apply",onAccept=()=>true){
  if(dialog.open)return Promise.resolve(false);
  $("dialog-title").textContent=title;$("dialog-content").replaceChildren(...content);
  $("dialog-accept").textContent=verb;$("dialog-accept").disabled=false;
  return new Promise(resolve=>{
    promptAction={onAccept,resolve};
    dialog.showModal();
  });
}
function field(caption,control){
  const label=el("label",caption);label.className="panel-field";label.append(control);return label;
}
function textInput(value=""){const e=el("input");e.type="text";e.value=value;e.autocomplete="off";e.maxLength=128;return e;}
async function calibrate(px){
  const input=textInput(), units=el("select");for(const u of ["mm","in"])option(units,u);units.value=project.units;
  const ok=await ask("Calibrate scale",[el("p","Known length across "+rounded(px)+" pixels."),field("Length",input),field("Units",units)],
    "Set scale",()=>{
      const {value,unit}=parseValue(input.value,units.value);
      if(!["in","mm"].includes(unit))throw new Error("Choose millimeters or inches.");
      const next=structuredClone(project); next.scale=value*(unit==="in"?25.4:1)/px;next.units=unit;
      const solved=solve(next);
      if(!solved)throw new Error("The new scale conflicts with a driving dimension.");
      apply(solved);return true;
    });
  if(ok){selectTool("Ruler");notice("Scale calibrated.");}
}
async function scheduleText(){
  const job=++textJob;
  textTemplate=null;
  try{
    const text=$("text-value").value, result=parseValue($("text-height").value,project.scale>0?project.units:"px");
    if(!["px","mm","in"].includes(result.unit)||result.unit!=="px"&&!(project.scale>0))throw new Error("Calibrate first or enter the height in pixels.");
    const pixels=result.unit==="px"?result.value:result.value/perUnit(project.scale,result.unit);
    if(pixels>100000)throw new Error("Choose a smaller text height.");
    const outline=await fontOutline(text,pixels,$("font-file").files[0]);
    if(job!==textJob)return;
    textTemplate=makeShape("Text",[[0,0]],{...outline,label:text});
    if(tool==="Text")refresh();
  }catch(error){if(job===textJob&&tool==="Text"){notice(error.message);$("instruction").textContent="Enter text and height, or choose a font file.";}}
}
async function importFile(file){
  if(!file||working)return;
  if(dirty&&!(await ask("Open a different reference?",[el("p","The current edits are unsaved.")],"Open")))return;
  working=true;refresh();notice("Opening "+file.name+"…");
  try {
    if(/\.tracebench$|\.json$/i.test(file.name)){
      const opened=await readProject(file);setProject(opened.project,opened.image);notice("Project opened.");return;
    }
    let raster,name=file.name;
    if(/\.pdf$/i.test(name)){
      const pdf=await readPdf(new Uint8Array(await file.arrayBuffer()));
      try{
        let page=1;
        if(pdf.numPages>1){
          const input=el("input");input.type="number";input.min=1;input.max=pdf.numPages;input.value=1;input.required=true;
          if(!await ask("Choose a PDF page",[field("Page 1–"+pdf.numPages,input)],"Import page")){notice("Import cancelled.");return;}
          page=Number(input.value);name+=" · p"+page;
        }
        raster=await rasterPdf(await pdf.getPage(page),6000,6000);
      }finally{await pdf.destroy();}
    }else if(/\.(heic|heif|hif)$/i.test(name)){
      try{raster=await readImage(file);}catch{raster=await readHeif(file);}
    }else{
      const source=/\.svg$/i.test(name)?new Blob([file],{type:"image/svg+xml"}):file;
      raster=await readImage(source);
    }
    if(raster.width*raster.height>42000000)throw new Error("Choose an image under 42 megapixels.");
    const next=starter();next.name=name;next.units=project.units;
    setProject(next,raster);notice("Reference opened · "+raster.width+" × "+raster.height+" pixels.");
  }catch(error){notice(error.message||"Unable to open the file.");}
  finally{working=false;refresh();}
}
async function exportFile(){
  const format=el("select"),labels=el("input");labels.type="checkbox";
  option(format,"svg","SVG");option(format,"dxf","DXF");format.value=project.scale>0?"dxf":"svg";
  await ask("Export sketch",[field("Format",format),field("Include dimension labels",labels)],"Download",()=>{
    const dxf=format.value==="dxf", data=dxf?dxfExport(project,labels.checked):svgExport(project,labels.checked);
    saveBlob(new Blob([data],{type:dxf?"application/dxf":"image/svg+xml"}),projectName()+"."+format.value);return true;
  });
}
function loadSample(){
  const next=starter();next.scale=.125;next.name="Sample plate";
  next.shapes=[makeShape("Rectangle",[[50,70],[626,390]]),makeShape("Circle",[[155,230],[198,230]]),
    makeShape("Circle",[[520,230],[563,230]]),makeShape("Ruler",[[50,70],[626,70]])];
  const plate=el("canvas");plate.width=680;plate.height=460;
  const context=plate.getContext("2d");context.fillStyle="#707070";context.fillRect(0,0,680,460);
  const gradient=context.createLinearGradient(0,70,660,360);gradient.addColorStop(0,"#a9a9a9");gradient.addColorStop(1,"#444");
  context.fillStyle=gradient;context.fillRect(50,70,576,320);context.fillStyle="#262626";
  for(const x of [155,520]){context.beginPath();context.arc(x,230,43,0,Math.PI*2);context.fill();}
  setProject(next,plate);notice("Sample plate · the marked width is 72 mm.");
}

function picksAxes(){
  return tool==="Smart Dimension"||tool==="Relations"&&relation()==="Angle";
}
function eligible(ref){
  if(pick.some(r=>refEqual(ref,r)))return false;
  const g=resolve(project,ref);
  if(!g)return false;
  const point=pointRef(ref), line=g.part==="Segment", round=ref.part==="Round", first=!pick.length;
  if(tool==="Smart Dimension"){
    if(mode()==="Angle")return line;
    if(mode()==="HorizontalAngle")return first&&line&&!g.axis;
    if(["Radius","Diameter"].includes(mode()))return round;
    if(!first&&pick[0].part==="Round")return false;
    return point||line||first&&mode()==="Auto"&&round;
  }
  if(ref.part==="Axis"&&!picksAxes())return false;
  switch(relation()){
    case "Horizontal":case "Vertical":return point||first&&line;
    case "Coincident":return !first||point;
    case "Midpoint":return first?point:line&&!g.infinite;
    case "Coradial":return round;
    case "Tangent":return round||!first&&line;
    case "FixPoint":return point&&ref.part!=="Origin";
    default:return line;
  }
}
function pickReference(world){
  let best=8/view.zoom, result=null;
  const choices=project.shapes.filter(s=>!["Ruler","Text"].includes(s.kind)&&($("guides").checked||s.kind!=="Construction"));
  function tryPoint(ref,p){const d=dist(p,world);if(d<best&&eligible(ref)){result=ref;best=d;}}
  if($("guides").checked)tryPoint({part:"Origin"},project.origin);
  for(const s of choices.slice().reverse()){
    shapePoints(s).forEach((p,i)=>tryPoint({part:"Point",a:s.vertices[i]},p));
    if(s.kind==="Arc")tryPoint({part:"Center",a:s.id},arc(s.points).center);
  }
  if(result)return result;
  const radius=8/view.zoom;
  for(const s of choices.slice().reverse()){
    if(["Circle","Arc"].includes(s.kind)){
      const ref={part:"Round",a:s.id};
      if(eligible(ref)&&view.locate(project,world,false,$("guides").checked,current=>current.id===s.id))return ref;
      continue;
    }
    const edges=segments(s);
    for(let i=0;i<edges.length;i++){
      const ref=edgeRef(s,i);
      if(eligible(ref)&&dist(world,nearestSegment(world,...edges[i],s.infinite))<radius)return ref;
    }
  }
  if($("guides").checked&&picksAxes()){
    let nearest=null, distance=radius;
    for(const name of ["X","Y"]){
      const ref=axisRef(name);
      if(!eligible(ref))continue;
      const g=resolve(project,ref), separation=dist(world,nearestSegment(world,g.a,g.b,true));
      if(separation<distance){nearest=ref;distance=separation;}
    }
    return nearest;
  }
  return null;
}
function newConstraint(kind,refs,place,driven=false){
  const g=refs.map(r=>resolve(project,r));
  return {id:crypto.randomUUID(),kind,refs:refs.slice(),place:kind==="FixPoint"?g[0].a:place,driven,
    branch:branchFor(kind,g),unit:"",value:0,expression:""};
}
function canExtendDimension(){
  return pick.length===1&&pick[0].part==="Segment"&&mode()!=="HorizontalAngle"&&
    !["Angle","Offset"].includes(mode())&&!resolve(project,pick[0]).infinite;
}
function ready(){return pick.length>1||pick.length===1&&(mode()==="HorizontalAngle"||pick[0].part==="Round"||canExtendDimension());}
function dimensionAt(p){
  if(!ready())return null;
  let kind=mode();
  const refs=kind==="HorizontalAngle"?[axisRef("X"),...pick]:pick.slice();
  const g=refs.map(r=>resolve(project,r)), [a,b]=g;
  if(kind==="HorizontalAngle")kind="Angle";
  else if(kind==="Auto"){
    if(a.part==="Round")kind=a.arc?"Radius":"Diameter";
    else if(b&&a.part==="Segment"&&b.part==="Segment"&&
      (a.axis&&b.axis||!a.axis&&!b.axis&&Math.abs(cross(a.d,b.d))>1e-3))kind="Angle";
    else if(b&&g.some(r=>r.part==="Segment"))kind="Offset";
    else{
      const [start,end]=dimensionPoints(g);
      const horizontal=p[0]>=Math.min(start[0],end[0])&&p[0]<=Math.max(start[0],end[0]);
      const vertical=p[1]>=Math.min(start[1],end[1])&&p[1]<=Math.max(start[1],end[1]);
      kind=horizontal&&!vertical&&Math.abs(start[0]-end[0])>1e-8?"Width":
        vertical&&!horizontal&&Math.abs(start[1]-end[1])>1e-8?"Height":"Length";
    }
  }
  if(kind==="Offset"&&!g.some(r=>r.part==="Segment"))kind="Length";
  return newConstraint(kind,refs,p,true);
}
const sameTargets=(item,c)=>item.refs.length===c.refs.length&&item.refs.every(r=>c.refs.some(q=>refEqual(r,q)));
function commitConstraint(c){
  const existing=project.constraints.find(item=>item.id!==c.id&&item.kind===c.kind&&item.driven===c.driven&&sameTargets(item,c));
  if(existing)throw new Error((names[existing.kind]??existing.kind)+" already exists on these targets. Open Sketch constraints to edit it.");
  const next=structuredClone(project), index=next.constraints.findIndex(item=>item.id===c.id);
  if(index<0)next.constraints.push(c);else next.constraints[index]=c;
  const affected=c.refs.map(r=>resolve(project,r)?.owner).filter(Boolean);
  if(!c.driven&&affected.length===0)throw new Error("Select movable sketch geometry or use a reference dimension.");
  let solved=solve(next,affected);
  if(!solved&&index<0&&!c.driven&&seedAxisRelation(next,c))solved=solve(next,affected);
  if(!solved)throw new Error("Constraint conflict. The sketch kept its previous geometry.");
  apply(solved);
  notice(c.driven?"Reference dimension saved.":(names[c.kind]??c.kind)+" applied.");
}
async function editDimension(c){
  const angle=c.kind==="Angle", g=c.refs.map(r=>resolve(project,r));
  if(g.some(r=>!r))return;
  const current=measured(c.kind,g), units=el("select");
  for(const unit of angle?["deg"]:project.scale>0?["mm","in","px"]:["px"])option(units,unit);
  const defaultUnit=angle?"deg":project.scale>0?project.units:"px";units.value=defaultUnit;
  const initial=angle||!project.scale?current:current*perUnit(project.scale,project.units);
  const input=textInput(!c.driven&&c.expression?c.expression:String(Number(initial.toPrecision(10))));
  input.autofocus=true;
  const submitted=ask((names[c.kind]??c.kind)+" dimension",[el("p","Current measurement "+labelFor(c,project,g)),field("Value or expression",input),
    field("Units",units)],"Set dimension",()=>{
      const {value,unit}=parseValue(input.value,units.value);
      if(angle&&(unit!=="deg"||value>=180))throw new Error("Enter an angle between 0 and 180 degrees.");
      if(!angle&&(!["mm","in","px"].includes(unit)||unit!=="px"&&!project.scale))throw new Error("Calibrate first or enter a pixel dimension.");
      const expr=input.value.trim(), expression=/(mm|in|px|deg|°|")$/i.test(expr)?expr:expr+" "+unit;
      commitConstraint({...c,driven:false,value:value*(unit==="in"?25.4:1),unit:unit==="in"?"mm":unit,expression});
      return true;
    });
  input.select();
  await submitted;
  canvas.focus({preventScroll:true});
}
function chooseConstraint(p){
  const hit=pickReference(p);
  if(tool==="Smart Dimension"&&ready()){
    if(canExtendDimension()&&hit){pick.push(hit);refresh();return;}
    const c=dimensionAt(p);pick=[];
    const reference=$("reference-dimension").checked;
    const candidates=project.constraints.filter(item=>dimensions.includes(item.kind)&&item.driven===reference&&sameTargets(item,c));
    const existing=candidates.find(item=>item.kind===c.kind)??(mode()==="Auto"&&candidates.length===1?candidates[0]:null);
    if(reference){
      try{commitConstraint(existing?{...existing,place:c.place}:c);}catch(error){notice(error.message);}
    }else void editDimension(existing??c);
    refresh();return;
  }
  if(!hit){notice("Choose eligible sketch geometry.");return;}
  pick.push(hit);
  const kind=relation();
  if(tool==="Relations"&&(pick.length===2||kind==="FixPoint"||["Horizontal","Vertical"].includes(kind)&&hit.part==="Segment")){
    const place=kind==="Angle"?add(p,times([24,-18],1/view.zoom)):p;
    const c=newConstraint(kind,pick,place);pick=[];
    if(kind==="Angle"){
      const existing=project.constraints.find(item=>item.kind===kind&&!item.driven&&sameTargets(item,c));
      void editDimension(existing??c);
    }else{
      try{commitConstraint(c);}catch(error){notice(error.message);}
    }
  }
  refresh();
}
function removeConstraint(c) {
  const next=structuredClone(project);next.constraints=next.constraints.filter(item=>item.id!==c.id);
  pick=[];previewProject=null;
  apply(next);notice((names[c.kind]??c.kind)+" removed.");
}
async function showConstraints(){
  pick=[];pending=[];previewProject=null;refresh();
  const list=el("select");list.size=Math.min(9,Math.max(2,project.constraints.length));list.style.width="100%";
  list.setAttribute("aria-label","Sketch constraint to manage");
  for(const c of project.constraints){
    const name=dimensions.includes(c.kind)?(names[c.kind]??c.kind)+" "+labelFor(c,project):names[c.kind]??c.kind;
    const targets=c.refs.map(ref=>{
      if(ref.part==="Axis")return ref.a+" axis";
      if(ref.part==="Origin")return "origin";
      const owner=resolve(project,ref)?.owner, index=project.shapes.findIndex(shape=>shape.id===owner);
      return index<0?"point":"object "+(index+1);
    });
    option(list,c.id,name+" · "+targets.join(", "));
  }
  list.selectedIndex=0;
  const remove=button("Remove",()=>{const c=project.constraints.find(c=>c.id===list.value);if(c){removeConstraint(c);dismissDialog();}});
  const reference=button("Make reference",()=>{
    const c=project.constraints.find(c=>c.id===list.value);
    if(!c)return;
    try{commitConstraint({...c,driven:true});dismissDialog();}catch(error){notice(error.message);}
  });
  function sync(){
    const c=project.constraints.find(c=>c.id===list.value);
    $("dialog-accept").disabled=!c||!dimensions.includes(c.kind);
    reference.disabled=!c||!dimensions.includes(c.kind)||c.driven;
  }
  list.addEventListener("change",sync);
  const row=el("div");row.className="row";row.append(reference,remove);
  const wait=ask("Sketch constraints",[list,row],"Edit dimension");sync();
  if(await wait){
    const c=project.constraints.find(c=>c.id===list.value);if(c&&dimensions.includes(c.kind))await editDimension(c);
  }
}
function mirrorAxis(p){
  const hit=view.locate(project,p,false,$("guides").checked,s=>s.kind!=="Ruler"&&segments(s).length>0);
  if(hit)return segments(hit.shape)[hit.edge];
  let closest=null, distance=8/view.zoom;
  for(const [a,b,infinite] of view.axes(project,$("guides").checked)){
    const value=dist(nearestSegment(p,a,b,infinite),p);if(value<distance){distance=value;closest=[a,b];}
  }
  return closest;
}
function mirrorClick(p){
  if(!choiceAxis){
    const hit=view.locate(project,p,false,false,s=>s.kind!=="Ruler");
    if(hit){if(selection.has(hit.shape.id))selection.delete(hit.shape.id);else selection.add(hit.shape.id);refresh();}
    return;
  }
  const axis=mirrorAxis(p);
  if(!axis){notice("Choose a straight sketch segment or construction axis.");return;}
  const next=structuredClone(project), clones=project.shapes.filter(s=>selection.has(s.id)&&!["Ruler","Construction"].includes(s.kind)).map(s=>{
    const handles=s.kind==="Circle"?s.points.slice(0,1):s.points;
    if(s.kind!=="Text"&&handles.every(q=>dist(q,nearestSegment(q,...axis,true))<1e-8))return null;
    return reflection(s,...axis);
  }).filter(Boolean);
  if(!clones.length||clones.some(s=>!validShape(s))){notice("Choose an axis that produces a distinct shape.");return;}
  selection=new Set(clones.map(s=>s.id));next.shapes.push(...clones);apply(next);selectTool("Select");notice("Mirrored "+clones.length+" object"+(clones.length===1?".":"s."));
}
function prune(next){next.constraints=next.constraints.filter(c=>c.refs.every(ref=>resolve(next,ref)));}
function deleteGeometry(id,target){
  const next=structuredClone(project), index=next.shapes.findIndex(s=>s.id===id);
  if(index<0)return;
  const fragments=target?removePart(next.shapes[index],target.vertex,target.edge):[];
  next.shapes.splice(index,1,...fragments);
  const n=next.constraints.length;prune(next);clearAction();apply(next);
  if(n>next.constraints.length)notice("Removed the geometry and its attached constraints.");
}
function deleteSelected(){
  if(!selection.size||working)return;
  const next=structuredClone(project), count=selection.size;
  next.shapes=next.shapes.filter(shape=>!selection.has(shape.id));
  prune(next);clearAction();apply(next);
  notice(count===1?"Deleted the selected object.":"Deleted "+count+" selected objects.");
}
function trimEdge(){
  if(!trimTarget)return null;
  const shape=project.shapes.find(s=>s.id===trimTarget.id);
  return shape?segments(shape)[trimTarget.edge]:null;
}
function trimPoint(p,edge){
  const projected=nearestSegment(p,...edge), tolerance=9/view.zoom;
  if(dist(p,projected)>tolerance)return null;
  const state=controls(), snapped=view.snap(project,p,state);
  let best=projected, distance=tolerance;
  function tryBoundary(q){
    const offset=dist(p,q);
    if(offset<distance&&dist(q,nearestSegment(q,...edge))<1e-7){best=q;distance=offset;}
  }
  if(snapped!==p)tryBoundary(snapped);
  if(state.snap){
    function tryIntersection([a,b,infinite]){
      const q=intersection(...edge,a,b);
      if(q&&dist(q,nearestSegment(q,a,b,infinite))<1e-7)tryBoundary(q);
    }
    for(const guide of view.axes(project,state.guides))tryIntersection(guide);
    for(const shape of project.shapes){
      if(shape.kind==="Construction"||shape.kind==="Ruler")continue;
      for(const segment of segments(shape))tryIntersection(segment);
    }
  }
  return best;
}
function trimClick(p){
  const edge=trimEdge();
  if(!edge){
    const hit=view.locate(project,p,false,$("guides").checked,s=>!s.infinite&&s.kind!=="Ruler"&&segments(s).length>0);
    if(!hit){notice("Choose a finite straight segment.");return;}
    trimTarget={id:hit.shape.id,edge:hit.edge};
    refresh();return;
  }
  const point=trimPoint(p,edge);
  if(!point){notice("Click a cut point on the highlighted segment.");return;}
  if(!pending.length){pending=[point];refresh();return;}
  const index=project.shapes.findIndex(s=>s.id===trimTarget.id);
  const parts=trimSegment(project.shapes[index],trimTarget.edge,pending[0],point);
  if(!parts){notice("Choose two distinct cut points.");return;}
  const next=structuredClone(project);
  next.shapes.splice(index,1,...parts);
  prune(next);
  const removed=project.constraints.length-next.constraints.length;
  clearAction();apply(next);
  notice(removed?"Trimmed the segment and removed its invalidated sketch constraints.":"Trimmed the segment.");
}
function transformTarget(shape,target,p){
  if(target.vertex>=0)return moveVertex(shape,target.vertex,p);
  const delta=sub(p,target.anchor);
  if(target.part&&target.edge>=0&&segments(shape).length>1){
    const vertices=shapePoints(shape), i=target.edge,j=(i+1)%vertices.length;
    return moveVertex(moveVertex(shape,i,add(vertices[i],delta)),j,add(vertices[j],delta));
  }
  return {...shape,points:shape.points.map(q=>add(q,delta))};
}
function proposedMove(target,p){
  const next=structuredClone(project), index=next.shapes.findIndex(s=>s.id===target.id);
  if(index<0)return null;
  const moved=transformTarget(next.shapes[index],target,p);
  if(!validShape(moved))return null;
  next.shapes[index]=moved;return solve(next,[moved.id],moved.id);
}
function originAt(p){
  const next=structuredClone(project);next.origin=p;
  const solved=solve(next);
  if(!solved){notice("That origin conflicts with a driving constraint.");return;}
  apply(solved);selectTool("Select");notice("Origin set.");
}
function convertLine(shape,kind,infinite=false){
  const next=structuredClone(project), index=next.shapes.findIndex(s=>s.id===shape.id);
  next.shapes[index]={...shape,kind,infinite};
  const solved=solve(next,[shape.id]);
  if(solved)apply(solved);else notice("Remove the driving dimension before making an infinite guide.");
}
function closeMenu(){$("sketch-menu").hidden=true;}
function contextAt(p,local,object=null){
  const menu=$("sketch-menu");menu.replaceChildren();
  const addAction=(text,action)=>menu.append(button(text,()=>{closeMenu();action();}));
  const dim=object?null:view.dimensionAt(local);
  if(dim){
    addAction(dim.driven?"Make driving":"Edit dimension",()=>void editDimension(dim));
    if(!dim.driven)addAction("Make reference",()=>commitConstraint({...dim,driven:true}));
    addAction("Delete dimension",()=>removeConstraint(dim));
  }else{
    const hit=object??view.locate(project,p,true,$("guides").checked);
    if(hit){
      const {shape,vertex,edge}=hit;
      if(!selection.has(shape.id))selection=new Set([shape.id]);
      const label=object?"object":vertex>=0?"point":"segment";
      addAction("Move "+label,()=>{
        selectTool("Select");relocating={id:shape.id,vertex,edge,part:!object,anchor:vertex>=0?shapePoints(shape)[vertex]:object?shape.points[0]:p};refresh();
      });
      if(object)addAction("Delete object",()=>deleteGeometry(shape.id));
      else{
        addAction("Delete "+(segments(shape).length>1||shape.kind==="Spline"?label:"object"),
          ()=>deleteGeometry(shape.id,{vertex,edge}));
        if(segments(shape).length>1||shape.kind==="Spline")addAction("Delete object",()=>deleteGeometry(shape.id));
      }
      if(vertex>=0)addAction("Set origin at point",()=>originAt(shapePoints(shape)[vertex]));
      if(shape.kind==="Line")addAction("Convert to construction",()=>convertLine(shape,"Construction"));
      if(shape.kind==="Construction"){
        addAction("Convert to sketch line",()=>convertLine(shape,"Line"));
        addAction(shape.infinite?"Make finite":"Make infinite",()=>convertLine(shape,"Construction",!shape.infinite));
      }
      if(!["Construction","Ruler"].includes(shape.kind))addAction("Mirror selection",()=>selectTool("Mirror"));
    }else addAction("Set origin here",()=>originAt(p));
  }
  menu.hidden=false;menu.style.left=Math.max(0,Math.min(local[0],view.width-menu.offsetWidth-3))+"px";
  menu.style.top=Math.max(0,Math.min(local[1],view.height-menu.offsetHeight-3))+"px";refresh();
  if(object)menu.firstElementChild?.focus({preventScroll:true});
}
function clickCanvas(p,event){
  if(relocating){
    const solved=proposedMove(relocating,p);
    if(!solved){notice("That position conflicts with the sketch geometry.");return;}
    relocating=null;apply(solved);return;
  }
  if(tool==="Origin"){originAt(p);return;}
  if(tool==="Point"){addShape(makeShape("Point",[p]));return;}
  if(tool==="Trim"){trimClick(p);return;}
  if(tool==="Mirror"){mirrorClick(p);return;}
  if(tool==="Relations"||tool==="Smart Dimension"){
    const label=tool==="Smart Dimension"&&pick.length===0?view.dimensionAt(view.eventPoint(event)):null;
    if(label)void editDimension(label);else chooseConstraint(p);
    return;
  }
  if(tool==="Text"){
    if(textTemplate)addShape({...textTemplate,id:crypto.randomUUID(),vertices:[crypto.randomUUID()],points:[p]});
    else notice("The text outline is still loading.");
    return;
  }
  if(tool==="Calibrate"){
    if(!pending.length){pending=[p];refresh();return;}
    const px=dist(p,pending[0]);
    if(px<.005)return;
    pending=[];refresh();void calibrate(px);return;
  }
  if(tool==="Spline"){
    if(event.detail>1&&pending.length>=2){finish();return;}
    if(pending.length>2&&controls().snap&&dist(p,pending[0])<9/view.zoom){
      addShape(makeShape("Spline",[...pending,pending[0]],{closed:true}));return;
    }
    if(!pending.length||dist(p,pending.at(-1))>.005)pending.push(p);
    refresh();return;
  }
  if(pending.length+1<(tool==="Arc"?3:2)){pending.push(p);refresh();return;}
  const s=placedShape([...pending,p]);
  if(s)addShape(s);
}

canvas.addEventListener("pointerdown",e=>{
  if(working||dialog.open)return;
  canvas.focus({preventScroll:true});closeMenu();
  const local=view.eventPoint(e), world=view.world(local);
  if(e.button===1||e.button===0&&space){
    e.preventDefault();panning={start:local,offset:view.offset.slice()};canvas.setPointerCapture(e.pointerId);return;
  }
  if(e.button!==0)return;
  if(tool==="Select"&&!relocating){
    const hit=view.locate(project,world,true,$("guides").checked);
    if(e.ctrlKey||e.metaKey){
      if(hit){if(selection.has(hit.shape.id))selection.delete(hit.shape.id);else selection.add(hit.shape.id);}
    }else{
      selection=new Set(hit?[hit.shape.id]:[]);
      if(hit){drag={id:hit.shape.id,anchor:world,start:local,vertex:hit.vertex,edge:hit.edge,part:false};canvas.setPointerCapture(e.pointerId);}
    }
    refresh();return;
  }
  hover=placement(world,e);clickCanvas(hover,e);
  if(dialog.open)e.preventDefault();
});
canvas.addEventListener("pointermove",e=>{
  const local=view.eventPoint(e), world=view.world(local);
  if(panning){view.offset=add(panning.offset,sub(local,panning.start));draw();return;}
  hover=placement(world,e);
  if(drag&&dist(local,drag.start)>4){
    drag.changed=true;previewProject=proposedMove(drag,world);
  }
  draw();
});
canvas.addEventListener("pointerup",e=>{
  if(drag?.changed&&e.button===0){
    const next=proposedMove(drag,view.world(view.eventPoint(e)));
    if(next){previewProject=null;apply(next);}else notice("The constraints prevent that move.");
  }
  drag=null;panning=null;previewProject=null;draw();
});
canvas.addEventListener("pointercancel",()=>{drag=null;panning=null;previewProject=null;draw();});
canvas.addEventListener("pointerleave",()=>{hover=null;draw();});
canvas.addEventListener("contextmenu",e=>{
  e.preventDefault();
  const local=view.eventPoint(e);
  if(view.dimensionAt(local)){clearAction();contextAt(view.world(local),local);return;}
  if(pending.length||pick.length||relocating||trimTarget){if(tool==="Spline"&&pending.length>=2)finish();else {clearAction();refresh();}return;}
  contextAt(view.world(local),local);
});
canvas.addEventListener("wheel",e=>{
  e.preventDefault();const p=view.eventPoint(e);
  view.zoomAt(p,Math.exp(-Math.max(-400,Math.min(400,e.deltaY))*.0016));hover=view.world(p);draw();
},{passive:false});
document.addEventListener("keydown",e=>{
  const key=e.key.toLowerCase();
  if(dialog.open||["INPUT","SELECT","TEXTAREA"].includes(document.activeElement?.tagName))return;
  if((e.ctrlKey||e.metaKey)&&key==="z"){e.preventDefault();if(e.shiftKey)restore(redo,undo);else restore(undo,redo);return;}
  if((e.ctrlKey||e.metaKey)&&key==="y"){e.preventDefault();restore(redo,undo);return;}
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(key===" "&&document.activeElement===canvas){e.preventDefault();space=true;}
  else if(key==="enter"&&document.activeElement===canvas){e.preventDefault();finish();}
  else if(key==="escape"){clearAction();refresh();}
  else if(key==="backspace"&&(pending.length||pick.length)){e.preventDefault();if(pending.length)pending.pop();else pick.pop();refresh();}
  else if(key==="delete"&&selection.size){
    deleteSelected();
  }else if(key==="f"){view.fit(project,image);draw();}
  else if(key==="g"){$("line-type").value="Construction";selectTool("Line");}
  else if(keys[key])selectTool(keys[key]);
});
document.addEventListener("keyup",e=>{if(e.key===" ")space=false;});
window.addEventListener("blur",()=>{space=false;});
window.addEventListener("beforeunload",e=>{if(dirty){e.preventDefault();e.returnValue="";}});
document.addEventListener("pointerdown",e=>{if(!e.target.closest("#sketch-menu")&&e.target!==canvas)closeMenu();});

const uiEvents={
  "delete-selected":deleteSelected,
  "import":()=> $("image-file").click(),"open-project":()=> $("project-file").click(),
  "save":async()=>{working=true;refresh();try{await saveProject(project,image,projectName());dirty=false;notice("Project saved.");}
    catch(error){notice(error.message);}finally{working=false;refresh();}},
  "export":exportFile,"undo":()=>restore(undo,redo),"redo":()=>restore(redo,undo),
  "fit":()=>{view.fit(project,image);draw();},"sample":async()=>{
    if(!dirty||await ask("Open sample sketch?",[el("p","The current edits are unsaved.")],"Open sample"))loadSample();
  },"finish":finish,"constraints":showConstraints
};
for(const [id,action] of Object.entries(uiEvents))$(id).addEventListener("click",action);
for(const id of ["image-file","project-file"])$(id).addEventListener("change",e=>{const file=e.target.files[0];e.target.value="";void importFile(file);});
for(const id of ["grid","snap","snap-grid","guides","reference-dimension"])$(id).addEventListener("change",draw);
for(const id of ["line-type","infinite"])$(id).addEventListener("change",refresh);
for(const id of ["relation","dimension"])$(id).addEventListener("change",()=>{pick=[];refresh();});
$("units").addEventListener("change",e=>{const next=structuredClone(project);next.units=e.target.value;apply(next);if(tool==="Text")scheduleText();});
$("opacity").addEventListener("input",e=>{project.opacity=Number(e.target.value);dirty=true;draw();});
let fontDebounce;
for(const id of ["text-value","text-height","font-file"])$(id).addEventListener("input",()=>{
  clearTimeout(fontDebounce);textTemplate=null;fontDebounce=setTimeout(scheduleText,140);
});
const board=$("board");
board.addEventListener("dragover",e=>{if(e.dataTransfer?.types.includes("Files"))e.preventDefault();});
board.addEventListener("drop",e=>{e.preventDefault();void importFile(e.dataTransfer.files[0]);});
new ResizeObserver(draw).observe(canvas);
refresh();
