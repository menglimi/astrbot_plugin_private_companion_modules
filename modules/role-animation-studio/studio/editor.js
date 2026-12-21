"use strict";

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const builtin = ASSETS;
let manifest = builtin.manifest;
let clips = manifest.clips;
let originals = builtin.sheets;
const embedded = window.parent !== window &&
  (new URLSearchParams(location.search).has("cottage") || window.name==="companion-cottage-studio");
const clipOf = id => clips.find(clip => clip.id === id);
const frameNumbers = [1,2,3,4,5,6,7,8];
const anchorNames = {ground:"脚底", seat:"椅面", mattress:"床面"};
const slots = ["头饰","上装","下装","鞋靴","配饰","背包"];
const baseClothes = ["薄荷猫耳兜帽","蓝绿色短外套","藏青长裤","棕色短靴","金黄围巾","星扣小背包"];
const slotValues = values => Object.fromEntries(slots.map((slot, i) => [slot,values[i] || ""]));
const defaultOutfit = {name:"邮差常服",scope:"all",targets:[],enabled:true,priority:1,
  slots:slotValues(baseClothes),images:{}};
const rainOutfit = {name:"雨天外出",scope:"scene",targets:["雨天"],enabled:true,priority:1,
  slots:slotValues(["防雨兜帽","柠檬黄雨衣","","深绿雨靴","","防水背包"]),images:{}};

let state = {
  name:manifest.role, id:"walk", picked:{}, notes:{}, refs:{}, styles:[],
  outfits:structuredClone([defaultOutfit,rainOutfit]), outfit:0,
  mode:"按模板替换角色", scope:"clip", edits:{}, versions:[], queue:[]
};
let frame=1, playing=true, repeat=true, pane="reference", nextAt=0, noticeTimer;
let revision=0, savedRevision=0;
const sheets=new Map();
const imageCache=new Map();
const active=()=>clipOf(state.id);
const selection=()=>state.picked[state.id] || [];
const outfit=()=>state.outfits[state.outfit];
const currentSheet=id=>state.edits[id] || originals[id];
const pad=n=>String(n).padStart(2,"0");
const esc=value=>String(value).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const icon=name=>'<i data-lucide="'+name+'"></i>';
function icons() {
  lucide.createIcons({nodes:document.querySelectorAll("i[data-lucide]")});
}
function pressed(button,yes) {
  button.setAttribute("aria-pressed",String(yes));
}
function tip(button,title) {
  button.title=title;
  button.setAttribute("aria-label",title);
}
function notify(message) {
  clearTimeout(noticeTimer);
  $("toast").textContent=message;
  $("toast").hidden=false;
  noticeTimer=setTimeout(()=>$("toast").hidden=true,3600);
}
function dirty() {
  revision++;
  $("saved").textContent="待保存";
}
function dialog(title,html,buttons=[]) {
  delete $("modalBody").dataset.queue;
  $("modalTitle").textContent=title;
  $("modalBody").innerHTML=html;
  $("modalActions").replaceChildren(...buttons);
  $("modalBody").scrollTop=0;
  if (!$("modal").open) $("modal").showModal();
  icons();
}
function command(label,fn,primary=false,symbol="") {
  const button=document.createElement("button");
  button.textContent=label;
  if (primary) button.className="primary";
  if (symbol) button.insertAdjacentHTML("afterbegin",icon(symbol));
  button.onclick=fn;
  return button;
}
function done() { $("modal").close(); }
$("close").onclick=done;
$("modal").onclose=()=>{
  $("modalBody").replaceChildren();
  $("modalActions").replaceChildren();
};
function errorDialog(message) {
  dialog("操作提示",'<p class="warning">'+esc(message)+'</p>',[command("知道了",done)]);
}
function canvas(width=256,height=256) {
  const result=document.createElement("canvas");
  result.width=width;
  result.height=height;
  return result;
}
function decodeImage(url) {
  const img=new Image();
  img.src=url;
  return img.decode().then(()=>img);
}
async function loadSheet(id) {
  const url=currentSheet(id);
  if (imageCache.get(id)===url) return;
  const image=await decodeImage(url);
  if (currentSheet(id)===url) {
    sheets.set(id,image);
    imageCache.set(id,url);
  }
}
function drawFrame(target,image,n) {
  const ctx=target.getContext("2d");
  ctx.clearRect(0,0,target.width,target.height);
  const size=image.width/4;
  ctx.drawImage(image,((n-1)%4)*size,Math.floor((n-1)/4)*size,size,size,0,0,target.width,target.height);
}
function showFrame(n) {
  frame=n;
  drawFrame($("mainFrame"),sheets.get(state.id),n);
  $("counter").textContent=pad(n);
  all("#frames .frame").forEach((item,i)=>item.classList.toggle("now",n===i+1));
}
function setPlaying(value) {
  playing=value;
  nextAt=performance.now()+active().frame_ms[frame-1]/parseFloat($("speed").value);
  $("play").innerHTML=icon(value?"pause":"play");
  tip($("play"),value?"暂停":"播放");
  icons();
}
function tick(now) {
  if (playing && now>=nextAt && !$("modal").open && !document.hidden) {
    if (frame===8 && !repeat) setPlaying(false);
    else {
      showFrame(frame%8+1);
      const step=active().frame_ms[frame-1]/parseFloat($("speed").value);
      nextAt=Math.max(now-20,nextAt)+step;
    }
  }
  requestAnimationFrame(tick);
}
function seek(n) {
  showFrame(n);
  setPlaying(false);
}
$("prev").onclick=()=>seek(frame===1?8:frame-1);
$("next").onclick=()=>seek(frame%8+1);
$("play").onclick=()=>{
  if (!playing && frame===8 && !repeat) showFrame(1);
  setPlaying(!playing);
};
$("speed").onchange=()=>setPlaying(playing);
$("repeat").onclick=()=>{
  repeat=!repeat;
  pressed($("repeat"),repeat);
  tip($("repeat"),repeat?"关闭循环预览":"开启循环预览");
};
for (const [id,cls,labels] of [
  ["guide","guided",["显示锚点","隐藏锚点"]],["back","transparent",["切换透明底","切换小屋背景"]],
  ["expand","expanded",["放大预览","退出放大"]]
]) {
  $(id).onclick=()=>{
    const yes=(id==="expand"?document.body:$("stage")).classList.toggle(cls);
    pressed($(id),yes);
    tip($(id),labels[Number(yes)]);
    if (id==="expand") {
      $(id).innerHTML=icon(yes?"minimize-2":"maximize-2");
      icons();
    }
  };
}
window.addEventListener("keydown",e=>{
  if ($("modal").open) return;
  if (e.key==="Escape" && document.body.classList.contains("expanded")) $("expand").onclick();
  if (e.target.matches("textarea,input,select,button,a")) return;
  if (e.key==="ArrowLeft" || e.key==="ArrowRight" || e.code==="Space") {
    e.preventDefault();
    if (e.code==="Space") $("play").onclick();
    else seek((frame-1+(e.key==="ArrowLeft"?7:1))%8+1);
  }
});

const sample={walk:1,walk_left:1,walk_right:1,walk_up:1,wave:5,bow:5,jump:5,pet:5,
  wave_seated:5,read:5,shelf:5,water:5,snow:4,butterfly:5,lantern:3,music:3};
const categoryIcon={"移动":"footprints","待机":"person-standing","互动":"hand","家具":"armchair","场景":"sun"};
function renderLibrary() {
  const current=active();
  all("[data-group]").forEach(button=>pressed(button,button.dataset.group===current.set));
  const group=clips.filter(c=>c.set===current.set);
  const block=document.createDocumentFragment();
  for (const category of new Set(group.map(c=>c.category))) {
    const title=document.createElement("h3");
    title.className="category";
    title.innerHTML=icon(categoryIcon[category] || "clapperboard")+esc(category);
    const grid=document.createElement("div");
    grid.className="choices";
    for (const c of group.filter(c=>c.category===category)) {
      const button=command(c.label,()=>chooseClip(c.id));
      button.className="choice";
      button.dataset.clip=c.id;
      pressed(button,c.id===current.id);
      const thumbnail=canvas(170,170);
      drawFrame(thumbnail,sheets.get(c.id),sample[c.id] || 1);
      button.prepend(thumbnail);
      if (state.edits[c.id]) button.insertAdjacentHTML("beforeend",'<span class="changed" title="已更新"></span>');
      grid.append(button);
    }
    block.append(title,grid);
  }
  $("clips").replaceChildren(block);
}
function renderTimeline() {
  const clip=active();
  $("current").textContent=clip.label;
  const duration=clip.frame_ms.reduce((a,b)=>a+b,0);
  $("duration").textContent=Number((duration/1000).toFixed(2))+" 秒 · "+Number(clip.fps.toFixed(1))+" FPS";
  $("motion").textContent=clip.motion;
  $("anchor").textContent=anchorNames[clip.anchor.type]+"锚点 ("+clip.anchor.xy.join(", ")+")";
  $("anchorText").textContent=$("anchor").textContent;
  $("stage").style.setProperty("--ay",clip.anchor.xy[1]/256*100+"%");
  $("loop").textContent=clip.loop?"循环":"单次 · 返回"+(clipOf(clip.return_to)?.label || "起始姿势");
  $("context").textContent=clip.context || "256 × 256 px";
  $("sheet").href=originals[clip.id];
  $("sheet").download=clip.id+"-template.png";
  $("instruction").value=state.notes[clip.id] || "";
  $("frames").replaceChildren();
  for (const n of frameNumbers) {
    const cell=document.createElement("div");
    cell.className="frame";
    cell.innerHTML='<label>'+pad(n)+'<input type="checkbox" aria-label="重做第 '+n+' 帧"></label>';
    cell.querySelector("input").onchange=e=>{
      const picked=new Set(selection());
      if (e.target.checked) picked.add(n);
      else picked.delete(n);
      selectFrames([...picked]);
    };
    const button=document.createElement("button");
    tip(button,"查看第 "+n+" 帧");
    button.innerHTML='<small>'+clip.frame_ms[n-1]+' ms</small>';
    const image=canvas(192,192);
    drawFrame(image,sheets.get(clip.id),n);
    button.prepend(image);
    button.onclick=()=>seek(n);
    cell.append(button);
    $("frames").append(cell);
  }
  updatePicked();
  showFrame(1);
  setPlaying(playing);
}
function updatePicked() {
  $("selected").textContent="已选 "+selection().length+" / 8";
  all("#frames .frame").forEach((cell,i)=>{
    const checked=selection().includes(i+1);
    cell.classList.toggle("chosen",checked);
    cell.querySelector("input").checked=checked;
  });
  $("scope").options[0].textContent="已选帧（"+selection().length+" 帧）";
  $("scope").value=state.scope;
  updateSummary();
}
function selectFrames(numbers) {
  state.picked[state.id]=numbers.slice().sort((a,b)=>a-b);
  state.scope="selection";
  updatePicked();
  dirty();
}
$("all").onclick=()=>selectFrames(frameNumbers);
$("none").onclick=()=>selectFrames([]);
function chooseClip(id) {
  state.id=id;
  if (state.scope==="selection" && !selection().length) state.scope="clip";
  if (pane!=="closet" && state.scope!=="outfit") state.outfit=Math.max(0,winningIndex(active()));
  playing=true;
  const changed=!document.querySelector('[data-clip="'+id+'"]');
  renderLibrary();
  if (changed || window.innerWidth<=730) {
    document.querySelector('[data-clip="'+id+'"]').scrollIntoView({block:"nearest",inline:"nearest"});
  }
  renderTimeline();
  renderOutfits();
  icons();
}
all("[data-group]").forEach(button=>button.onclick=()=>{
  if (button.dataset.group!==active().set) {
    chooseClip(clips.find(c=>c.set===button.dataset.group).id);
    $("clips").scrollLeft=0;
  }
});

function changePane(name) {
  pane=name;
  all("[data-pane]").forEach(button=>{
    pressed(button,button.dataset.pane===name);
    $(button.dataset.pane).hidden=button.dataset.pane!==name;
  });
  renderOutfits();
  if (name==="products") renderProducts();
}
all("[data-pane]").forEach(button=>button.onclick=()=>changePane(button.dataset.pane));
function openClosetSection(targetId="closet",spotlightUpload=false,syncWinning=false) {
  if (syncWinning) state.outfit=Math.max(0,winningIndex(active()));
  changePane("closet");
  const reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const target=$(targetId);
  target?.scrollIntoView({behavior:reducedMotion?"auto":"smooth",block:"start"});
  if (spotlightUpload) spotlightReference($("fullOutfit")?.querySelector(".upload"));
}
$("editOutfit").onclick=$("outfitPreview").onclick=()=>openClosetSection("closet",false,true);
$("openClosetDetails").onclick=()=>openClosetSection("closet",true,false);

async function readRef(file) {
  const url=URL.createObjectURL(file);
  try {
    const img=await decodeImage(url);
    const scale=Math.min(1,1280/Math.max(img.width,img.height));
    const result=canvas(Math.max(1,Math.round(img.width*scale)),Math.max(1,Math.round(img.height*scale)));
    result.getContext("2d").drawImage(img,0,0,result.width,result.height);
    return {name:file.name,src:result.toDataURL(),weight:75};
  } finally { URL.revokeObjectURL(url); }
}
function upload(label,symbol,value,onChange,fallback="") {
  const node=document.createElement("div");
  node.className="ref";
  const place=document.createElement("label");
  place.className="upload";
  place.title=value?value.name+" · 替换"+label:"添加"+label;
  if (value || fallback) {
    const img=document.createElement("img");
    img.src=value?.src || fallback;
    img.alt=label;
    place.classList.add("filled");
    place.append(img);
  } else place.innerHTML=icon(symbol);
  const caption=document.createElement("span");
  caption.textContent=value?.name || label;
  const file=document.createElement("input");
  file.type="file";
  file.accept="image/jpeg,image/png,image/webp";
  file.setAttribute("aria-label",label);
  file.onchange=async()=>{
    if (!file.files.length) return;
    try {
      const result=await readRef(file.files[0]);
      if (node.isConnected) {
        onChange(result);
        dirty();
      }
    } catch { notify("无法读取图片，请选择 PNG、JPEG 或 WebP"); }
    file.value="";
  };
  place.append(caption,file);
  node.append(place);
  if (value) {
    const remove=command("",()=>{onChange(null);dirty()},false,"x");
    remove.className="icon";
    tip(remove,"移除"+label);
    node.append(remove);
  }
  return node;
}
function isUntouchedDefaultOutfit(entry) {
  return !!entry && entry.name===defaultOutfit.name && !entry.full &&
    !Object.values(entry.images || {}).some(Boolean) &&
    JSON.stringify(entry.slots)===JSON.stringify(defaultOutfit.slots);
}
function applyFullOutfitReference(value) {
  const entry=outfit();
  if (value && isUntouchedDefaultOutfit(entry)) {
    const baseName=String(value.name || "").replace(/\.[^.]+$/,"").trim() || "自定义服装";
    state.outfit=state.outfits.push({
      name:baseName.slice(0,50),scope:"all",enabled:true,targets:[],
      priority:10,slots:slotValues([]),images:{},full:value
    })-1;
  } else {
    entry.full=value;
  }
  renderOutfits();
}
function spotlightReference(label) {
  if (!label) return;
  label.classList.remove("is-spotlight");
  void label.offsetWidth;
  label.classList.add("is-spotlight");
  window.setTimeout(()=>label.classList.remove("is-spotlight"),950);
}
function renderPrimaryRef() {
  const outfitMode=state.mode==="仅替换服装";
  const entry=outfit();
  $("referenceCardTitle").textContent=outfitMode?"2. 选择服装参考":"2. 选择参考图";
  $("referenceCardHint").textContent=outfitMode
    ? "上传整套服装图，或从插件图库挑选已有服饰参考；与下方「服装方案」同步。"
    : "上传角色图，或从插件图库选择“星缘”等已有参考图。";
  $("openClosetDetails").hidden=!outfitMode;
  $("roleNameDetails").hidden=outfitMode;
  $("identityRefs").replaceChildren();
  if (outfitMode) {
    $("identityRefs").append(upload("整套服装参考","shirt",entry.full,value=>{
      applyFullOutfitReference(value);
    }));
  } else {
    $("identityRefs").append(upload("上传角色图","user-round",state.refs.identity,value=>{
      state.refs.identity=value;
      renderRefs();
    }));
  }
}
function renderRefs() {
  renderPrimaryRef();
  $("identityExtras").replaceChildren();
  for (const [key,label,symbol] of [["pose","姿势参考","person-standing"],["detail","细节参考","scan"]]) {
    $("identityExtras").append(upload(label,symbol,state.refs[key],value=>{
      state.refs[key]=value;
      renderRefs();
    }));
  }
  $("styles").replaceChildren();
  const kind=["主画风","辅助画风","材质参考"];
  for (let i=0;i<3;i++) {
    const value=state.styles[i];
    const ref=upload(kind[i],"image-plus",value,image=>{
      state.styles[i]=image;
      renderRefs();
    });
    if (value) {
      const slider=document.createElement("input");
      slider.type="range";
      slider.min=0;slider.max=100;slider.value=value.weight;
      slider.setAttribute("aria-label",kind[i]+"强度");
      const display=()=>{
        slider.title=kind[i]+" "+value.weight+"%";
        ref.querySelector("span").textContent=slider.title;
      };
      display();
      slider.oninput=()=>{value.weight=Number(slider.value);display();dirty()};
      ref.append(slider);
    }
    $("styles").append(ref);
  }
  $("styleCount").textContent=state.styles.filter(Boolean).length+" / 3";
  updateSummary();
  icons();
}

function renderProducts() {
  const root=$("productsList");
  if (!root) return;
  const ready=clips.filter(clip=>state.edits[clip.id]);
  $("productCount").textContent=String(ready.length);
  root.replaceChildren();
  if (!ready.length) {
    const empty=document.createElement("p");
    empty.className="product-empty";
    empty.textContent="当前模板还没有审核通过的改图。待审核结果会留在「生成与审核」，通过后才会出现在这里。";
    root.append(empty);
    return;
  }
  for (const clip of ready) {
    const record=state.versions.find(item=>item.id===clip.id);
    const row=document.createElement("article");
    row.className="product-item";
    const preview=canvas(96,96);
    drawFrame(preview,sheets.get(clip.id),1);
    const detail=document.createElement("div");
    const title=document.createElement("strong");
    title.textContent=clip.label;
    const meta=document.createElement("small");
    meta.textContent=(record?.numbers?.length || 8)+" 帧已采纳 · "+(record?.time || "当前模板成品");
    detail.append(title,meta);
    const actions=document.createElement("div");
    actions.className="product-actions";
    actions.append(command("查看",()=>{
      changePane("reference");
      chooseClip(clip.id);
    }));
    const exportLink=document.createElement("a");
    exportLink.href=currentSheet(clip.id);
    exportLink.download=clip.id+"-成品.png";
    exportLink.textContent="导出";
    actions.append(exportLink);
    row.append(preview,detail,actions);
    root.append(row);
  }
  icons();
}

function ruleApplies(entry,clip) {
  if (!entry.enabled) return false;
  if (entry.scope==="clip") return entry.targets.includes(clip.id);
  if (entry.scope==="scene") return entry.targets.some(name=>manifest.scenes[name].includes(clip.id));
  return entry.scope==="all" || entry.scope===clip.set;
}
function winningIndex(clip) {
  const rank={all:0,base:1,advanced:1,scene:2,clip:3};
  let best=-1,score=-1;
  state.outfits.forEach((entry,index)=>{
    if (!ruleApplies(entry,clip)) return;
    const value=rank[entry.scope]*100+entry.priority;
    if (value>=score) {
      best=index;
      score=value;
    }
  });
  return best;
}
const resolvedOutfit=c=>state.outfits[winningIndex(c)] || null;
function renderAssignment() {
  const i=winningIndex(active());
  const name=state.outfits[i]?.name || "沿用身份参考";
  const colors=i===1?["#ecd067","#3f8375","#e7ac63"]:["#80c6b5","#346d73","#f3b253"];
  $("outfitPreview").innerHTML=(i===0 || i===1?'<span class="swatches">'+colors.map(c=>'<i style="background:'+c+'"></i>').join("")+'</span>':icon("shirt"))+
    '<span>'+esc(name)+'</span>'+icon("chevron-down");
  $("ruleCount").textContent="生效 "+clips.filter(c=>winningIndex(c)===state.outfit).length+" 组";
  $("scope").options[3].textContent="方案 · "+(outfit().name || "未命名");
  updateSummary();
  icons();
}
function renderOutfits() {
  const entry=outfit();
  $("outfits").replaceChildren(...state.outfits.map((v,i)=>new Option(v.name || "未命名",i)));
  $("outfits").value=state.outfit;
  $("remove").disabled=state.outfits.length===1;
  $("outfitName").value=entry.name;
  $("enabled").checked=entry.enabled;
  $("priority").value=entry.priority;
  $("rule").value=entry.scope;
  $("matches").replaceChildren();
  let options=[];
  if (entry.scope==="scene") options=Object.keys(manifest.scenes).map(name=>[name,name]);
  if (entry.scope==="clip") options=clips.map(c=>[c.id,c.label]);
  for (const [key,title] of options) {
    const line=document.createElement("label");
    line.className="checkbox";
    line.innerHTML='<input type="checkbox">'+esc(title);
    const box=line.firstChild;
    box.checked=entry.targets.includes(key);
    box.onchange=()=>{
      entry.targets=box.checked?[...entry.targets,key]:entry.targets.filter(v=>v!==key);
      dirty();
      renderAssignment();
    };
    $("matches").append(line);
  }
  $("slots").replaceChildren();
  $("fullOutfit").replaceChildren(upload("整套服装","shirt",entry.full,value=>{
    applyFullOutfitReference(value);
  }));
  for (const slot of slots) {
    const row=document.createElement("div");
    row.className="slot";
    row.innerHTML='<label for="slot-'+slot+'">'+slot+'</label><input id="slot-'+slot+'" type="text" maxlength="90" placeholder="沿用身份参考">';
    const input=row.querySelector("input");
    input.value=entry.slots[slot];
    input.oninput=()=>{entry.slots[slot]=input.value;dirty()};
    row.append(upload(slot+"图","image-plus",entry.images[slot],file=>{
      entry.images[slot]=file;
      renderOutfits();
    }));
    $("slots").append(row);
  }
  renderPrimaryRef();
  renderAssignment();
}
function addOutfit(copy) {
  const next=copy?structuredClone(outfit()):{name:"新服装",enabled:true,priority:1,images:{},slots:slotValues([])};
  if (copy) next.name+=" 副本";
  next.scope="clip";
  next.targets=[state.id];
  state.outfit=state.outfits.push(next)-1;
  renderOutfits();
  dirty();
  $("outfitName").focus();
  $("outfitName").select();
}
$("add").onclick=()=>addOutfit(false);
$("clone").onclick=()=>addOutfit(true);
$("remove").onclick=()=>{
  if (state.outfits.length===1) return;
  dialog("删除服装方案","<p>确认删除「"+esc(outfit().name)+"」和对应的服装规则？</p>",
    [command("取消",done),command("删除",()=>{
      state.outfits.splice(state.outfit,1);
      state.outfit=0;
      renderOutfits();
      dirty();
      done();
    },true)]);
};
$("outfits").onchange=()=>{
  state.outfit=Number($("outfits").value);
  renderOutfits();
};
$("outfitName").oninput=()=>{
  outfit().name=$("outfitName").value.trim();
  $("outfits").selectedOptions[0].textContent=outfit().name || "未命名";
  renderAssignment();
  dirty();
};
$("enabled").onchange=()=>{
  outfit().enabled=$("enabled").checked;
  renderAssignment();
  dirty();
};
$("rule").onchange=()=>{
  outfit().scope=$("rule").value;
  outfit().targets=outfit().scope==="clip"?[state.id]:[];
  renderOutfits();
  dirty();
};
$("priority").onchange=()=>{
  outfit().priority=Math.min(99,Math.max(0,Math.round(Number($("priority").value)||0)));
  $("priority").value=outfit().priority;
  renderAssignment();
  dirty();
};
$("mapping").onclick=()=>{
  const rows=clips.map(c=>{
    const count=state.outfits.filter(entry=>ruleApplies(entry,c)).length;
    return '<div class="row"><span>'+esc(c.label)+'</span><small>'+count+' 条匹配</small><span>'+esc(resolvedOutfit(c)?.name || "沿用身份参考")+'</span></div>';
  });
  dialog("服装分配",'<p>指定动作优先于场景，其次是动作组、全部动作。同范围按优先级和新建顺序取最后一套。空槽沿用身份参考。</p>'+rows.join(""));
};
for (const key of ["name","instruction"]) {
  $(key).oninput=()=>{
    if (key==="instruction") state.notes[state.id]=$(key).value;
    else state[key]=$(key).value;
    updateSummary();
    dirty();
  };
}
for (const key of ["mode","scope"]) {
  $(key).onchange=()=>{
    state[key]=$(key).value;
    if (key==="mode") {
      syncGenerationType();
      renderPrimaryRef();
      if (state.mode==="仅替换服装") changePane("closet");
      icons();
    }
    updateSummary();
    dirty();
  };
}
function targets() {
  switch (state.scope) {
    case "selection":return selection().length?[active()]:[];
    case "clip":return [active()];
    case "set":return clips.filter(c=>c.set===active().set);
    case "outfit":return clips.filter(c=>winningIndex(c)===state.outfit);
    case "all":return clips;
    default:return [];
  }
}
function updateSummary() {
  const list=targets();
  const count=state.scope==="selection"?selection().length:list.length*8;
  $("summary").textContent=list.length+" 组 · "+count+" 帧";
  const scopeDescriptions={
    selection:selection().length?"将重做第 "+selection().join("、")+" 帧。":"请在中间时间轴勾选要重做的帧。",
    clip:"当前动作「"+active().label+"」的 8 帧。",
    set:"「"+(active().set==="base"?"基础动作":"进阶动作")+"」共 "+list.length+" 组动作。",
    outfit:list.length?"服装方案命中 "+list.length+" 组动作。":"当前服装方案没有命中动作，请检查服装范围。",
    all:"模板全部 "+list.length+" 组动作。"
  };
  $("scopeHint").textContent=scopeDescriptions[state.scope] || "";
  const identityReady=!!state.refs.identity;
  const roleSwap=state.mode==="按模板替换角色";
  const model=selectedImageModel();
  const outfitMode=state.mode==="仅替换服装";
  const currentOutfit=outfit();
  const outfitSlotReady=!!currentOutfit && Object.values(currentOutfit.images || {}).some(Boolean);
  const outfitReady=!!currentOutfit?.full || outfitSlotReady;
  const referenceReady=outfitMode?outfitReady:identityReady;
  $("identityStatus").textContent=outfitMode
    ? currentOutfit?.full
      ? "已选择「"+(currentOutfit.full.name || "整套服装参考")+"」作为服装参考（方案："+(currentOutfit.name || "未命名")+"）。"
      : outfitSlotReady
        ? "已添加单件服装参考图（方案："+(currentOutfit.name || "未命名")+"）。"
        : "尚未选择服装参考图。点击上方上传，或点右上角「从插件图库选」。"
    : identityReady
      ? "已选择「"+(state.refs.identity.name || "角色参考图")+"」作为换角目标。"
      : roleSwap?"尚未选择目标图。换角时会沿用当前模板角色。":"尚未添加身份参考。当前模式会沿用动作中的角色。";
  $("identityCard").classList.toggle("is-ready",referenceReady);
  $("identityStepState").textContent=!referenceReady?(outfitMode?"选服装参考":"选角色参考"):
    model?"已选图和模型":"选模型";
  document.querySelector('[data-flow-step="references"]').classList.toggle("is-ready",!!model&&referenceReady);
  const selectedTemplate=$("templates").selectedOptions?.[0]?.textContent?.trim() || "";
  $("templateStepState").textContent=count?selectedTemplate || "选模板":"先选帧";
  document.querySelector('[data-flow-step="template"]').classList.toggle("is-ready",!!selectedTemplate&&count>0);
  $("rangeCard").classList.toggle("is-ready",count>0);
  $("modelCard").classList.toggle("is-ready",!!model);
  $("modelCard").classList.toggle("needs-setup",embedded&&!model);
  const queueCount=state.queue.length;
  const readyCount=state.queue.filter(job=>job.status==="ready").length;
  const runningCount=state.queue.filter(job=>job.status==="running").length;
  const pendingCount=state.queue.filter(job=>job.status==="pending").length;
  const waitingCount=state.queue.filter(job=>job.status==="waiting").length;
  const failedCount=state.queue.filter(job=>job.status==="failed").length;
  const unknownCount=state.queue.filter(job=>job.status==="unknown").length;
  const adoptedCount=Object.keys(state.edits).length;
  const residentConfigured=$("residentName").textContent!=="尚未应用";
  const roomIsCurrent=$("visible").checked && window.roomAnimationMatchesCurrentTemplate &&
    $("residentName").textContent===state.name;
  const queueLabel=readyCount?"待审核 "+readyCount:runningCount?"生成中":pendingCount?"检查进度 "+pendingCount:
    waitingCount?"排队 "+waitingCount:unknownCount?"待确认 "+unknownCount:failedCount?"失败 "+failedCount:"生成与审核";
  $("queue").querySelector("span").textContent=queueLabel;
  $("queueSummary").textContent=queueCount?queueCount+" 组任务":"生成结果会在这里审核";
  $("reviewStepState").textContent=queueCount?"打开生成任务":"核对后开始生成";
  $("auditStepState").textContent=readyCount?"待审 "+readyCount:runningCount?"生成中":pendingCount?"查进度 "+pendingCount:
    unknownCount?"待确认 "+unknownCount:failedCount?"可重试 "+failedCount:queueCount?"查看任务":"待生成";
  document.querySelector('[data-flow-step="review"]').classList.toggle("is-ready",queueCount>0);
  document.querySelector('[data-flow-step="audit"]').classList.toggle("is-ready",readyCount>0||roomIsCurrent);
  $("review").classList.toggle("is-ready",readyCount>0);
  $("reviewLabel").textContent=readyCount?"审核已有结果":queueCount?"查看生成任务":
    roleSwap?"核对并开始换角":"核对生成任务";
  $("review").disabled=!count;
}
function renderEditor() {
  syncGenerationType();
  $("name").value=state.name;
  $("mode").value=state.mode;
  $("scope").value=state.scope;
  renderLibrary();
  renderTimeline();
  renderRefs();
  renderProducts();
  changePane(pane);
  syncModelPicker();
  updateSummary();
  icons();
}

all("[data-flow-step]").forEach(button=>button.onclick=()=>{
  const step=button.dataset.flowStep;
  if (step==="review") {
    showTasks(false);
    return;
  }
  if (step==="audit") {
    showQueue();
    return;
  }
  const outfitMode=state.mode==="仅替换服装";
  const referencePane=outfitMode?"closet":"reference";
  if (step==="references") {
    changePane(referencePane);
    renderPrimaryRef();
    icons();
  }
  const target={type:"roleTypeCard",references:"identityCard",template:"template-bar"}[step];
  const reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.querySelector("#"+target)?.scrollIntoView({behavior:reducedMotion?"auto":"smooth",block:"start"});
  if (step==="references") {
    const uploadLabel=$("identityRefs")?.querySelector(".upload");
    spotlightReference(uploadLabel);
    const control=uploadLabel?.querySelector("input");
    control?.focus?.({preventScroll:true});
  } else if (step==="template") {
    $("templates")?.focus?.({preventScroll:true});
  }
});
let defaultIdentity;
function db() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("companion-studio-v2",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("drafts");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
window.addEventListener("beforeunload",e=>{
  if (revision!==savedRevision || running) {
    e.preventDefault();
    e.returnValue=true;
  }
});
