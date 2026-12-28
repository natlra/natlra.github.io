import {readPdf,rasterPdf,pdfWriter,saveBlob} from "./web-codecs.js?v=2";

const $=id=>document.getElementById(id), msg=text=>{$("status").textContent=text;};
const files=[];
let dragging=null, output=null, previewDocument=null, page=1, revision=0, pending=false, renderId=0;
function node(tag,text){const item=document.createElement(tag);if(text!==undefined)item.textContent=text;return item;}
function button(label,title,action){
  const item=node("button",label);item.type="button";item.title=title;item.setAttribute("aria-label",title);
  item.addEventListener("click",action);return item;
}
function invalidate(){
  revision++;renderId++;output=null;
  if(previewDocument){void previewDocument.destroy().catch(()=>{});previewDocument=null;}
  $("page").textContent="";$("paging").hidden=true;
  const tip=node("p",files.length<2?"Add two PDFs to preview the combined document.":"Preview the current document order.");
  tip.className="fine";$("preview").replaceChildren(tip);
}
function move(from,to){
  if(from===to||from<0||to<0||to>=files.length)return;
  files.splice(to,0,files.splice(from,1)[0]);invalidate();refresh();msg("Document order updated.");
}
function refresh(){
  $("merge").disabled=pending||files.length<2||files.some(doc=>!doc.pages||doc.error);
  $("download").disabled=!output||pending;
  $("list").replaceChildren(...files.map((doc,i)=>{
    const card=node("li");card.className="pdf-card";card.draggable=true;
    card.addEventListener("dragstart",e=>{dragging=doc.id;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",doc.id);});
    card.addEventListener("dragover",e=>{if(dragging&&dragging!==doc.id){e.preventDefault();e.dataTransfer.dropEffect="move";card.classList.add("dragover");}});
    card.addEventListener("dragleave",()=>card.classList.remove("dragover"));
    card.addEventListener("dragend",()=>{dragging=null;for(const el of $("list").children)el.classList.remove("dragover");});
    card.addEventListener("drop",e=>{
      if(!dragging)return;
      e.preventDefault();e.stopPropagation();
      const from=files.findIndex(item=>item.id===dragging);dragging=null;move(from,i);
    });
    const cover=node("div");cover.className="thumb-space";
    if(doc.thumb){doc.thumb.setAttribute("aria-label","First page of "+doc.file.name);cover.append(doc.thumb);}
    else{const stub=node("small","PDF");stub.className="fine";cover.append(stub);}
    const details=node("div"), name=node("p",(i+1)+". "+doc.file.name);
    details.append(name,node("output",doc.error??(doc.pages?doc.pages+" page"+(doc.pages===1?"":"s"):"Reading PDF…")));
    const buttons=node("div");buttons.className="row";
    const up=button("↑","Move "+doc.file.name+" up",()=>move(i,i-1));up.disabled=i===0;
    const down=button("↓","Move "+doc.file.name+" down",()=>move(i,i+1));down.disabled=i===files.length-1;
    buttons.append(up,down,button("Remove","Remove "+doc.file.name,()=>{
      files.splice(i,1);invalidate();refresh();msg("Document removed.");
    }));
    details.append(buttons);card.append(cover,details);return card;
  }));
}
async function addFiles(list){
  const additions=Array.from(list).filter(file=>file.type==="application/pdf"||/\.pdf$/i.test(file.name))
    .map(file=>({id:crypto.randomUUID(),file,pages:0,thumb:null,error:null}));
  if(!additions.length){msg("Choose PDF files.");return;}
  files.push(...additions);invalidate();refresh();
  for(const entry of additions){
    let document;
    try{
      document=await readPdf(new Uint8Array(await entry.file.arrayBuffer()));
      entry.pages=document.numPages;
      entry.thumb=await rasterPdf(await document.getPage(1),112,144,2);
    }catch(error){entry.error=/password/i.test(error.message)?"Password-protected PDF":error.message||"PDF preview unavailable";}
    finally {if(document)await document.destroy();}
    refresh();
  }
  msg("Drag documents or use the arrow buttons to set the merge order.");
}
async function renderPage(){
  if(!previewDocument)return;
  const expected=++renderId, doc=previewDocument,current=page;
  $("prev").disabled=current<=1;$("next").disabled=current>=doc.numPages;
  $("page").textContent="Page "+current+" of "+doc.numPages;
  try {
    const raster=await rasterPdf(await doc.getPage(current),Math.max(360,Math.min(1850,$("preview").clientWidth*1.65)),2200);
    if(renderId!==expected)return;
    raster.setAttribute("aria-label","Merged PDF page "+current);$("preview").replaceChildren(raster);
  }catch(error){if(renderId===expected)msg(error.message||"Could not render this page.");}
}
async function previewMerge(){
  if(files.length<2||pending)return;
  const order=files.slice(),token=revision;
  pending=true;refresh();msg("Combining "+order.length+" PDFs…");
  try{
    const {PDFDocument}=await pdfWriter(), merged=await PDFDocument.create();
    for(const doc of order){
      const source=await PDFDocument.load(await doc.file.arrayBuffer());
      for(const page of await merged.copyPages(source,source.getPageIndices()))merged.addPage(page);
    }
    const bytes=await merged.save();
    if(token!==revision)return;
    const pdf=await readPdf(bytes.slice());
    if(token!==revision){await pdf.destroy();return;}
    if(previewDocument)await previewDocument.destroy();
    previewDocument=pdf;output=new Blob([bytes],{type:"application/pdf"});page=1;
    $("paging").hidden=false;await renderPage();
    if(token===revision)msg("Preview ready · "+pdf.numPages+" pages.");
  }catch(error){if(token===revision)msg(error.message||"Unable to combine these PDFs.");}
  finally{pending=false;refresh();}
}
$("add").addEventListener("click",()=>$("files").click());
$("files").addEventListener("change",e=>{const collection=Array.from(e.target.files);e.target.value="";void addFiles(collection);});
$("merge").addEventListener("click",previewMerge);
$("download").addEventListener("click",()=>{if(output)saveBlob(output,"combined.pdf");});
$("prev").addEventListener("click",()=>{if(page>1){page--;void renderPage();}});
$("next").addEventListener("click",()=>{if(page<previewDocument?.numPages){page++;void renderPage();}});
const drop=$("drop");
drop.addEventListener("dragover",e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();drop.classList.add("drag");}});
drop.addEventListener("dragleave",()=>drop.classList.remove("drag"));
drop.addEventListener("drop",e=>{e.preventDefault();drop.classList.remove("drag");void addFiles(e.dataTransfer.files);});
refresh();
