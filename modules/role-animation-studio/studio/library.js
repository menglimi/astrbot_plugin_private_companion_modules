"use strict";

const fresh=structuredClone(state);
const firstEntry={id:"builtin",name:mint.role,count:mint.clips.length,history:[]};
let catalog={active:"builtin",items:[firstEntry]};
let resident=null;
window.roomAnimationMatchesCurrentTemplate=false;
let temporary=false;
let port;
const versions=new Map();
const pending=new Map();
const memory=new Map();
let storage;
const selectedEntry=()=>catalog.items.find(entry=>entry.id===catalog.active);

async function connectHost() {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("连接小屋超时，请重新打开工作台")),12000);
    function accept(event) {
      if (event.source!==parent || event.data!=="cottage-animation" || !event.ports[0]) return;
      clearTimeout(timer);
      window.removeEventListener("message",accept);
      port=event.ports[0];
      port.onmessage=({data})=>{
        const task=pending.get(data.id);
        if (task) {
          pending.delete(data.id);
          if (data.error) task.reject(Object.assign(Error(data.error), {
            code:data.code || "",confirmed:data.confirmed===true
          }));
          else task.resolve(data.result);
        }
      };
      resolve();
    }
    window.addEventListener("message",accept);
    parent.postMessage("animation-ready","*");
  });
}
function host(action,params={}) {
  return new Promise((resolve,reject)=>{
    const id=newId();
    pending.set(id,{resolve,reject});
    port.postMessage({id,action,...params});
  });
}
async function localDocument(key,value) {
  if (!storage) {
    if (value) memory.set(key,{value,version:newId()});
    return memory.get(key);
  }
  return new Promise((resolve,reject)=>{
    const tx=storage.transaction("drafts",value?"readwrite":"readonly");
    const store=tx.objectStore("drafts");
    const req=store.get("v3/"+key);
    let result;
    req.onsuccess=()=>{
      result=req.result;
      if (!value) return;
      if ((result?.version || "")!==(versions.get(key) || "")) return tx.abort();
      result={version:newId(),value};
      store.put(result,"v3/"+key);
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(Error("保存失败，请检查存储空间，或重新打开以载入其他窗口的更新"));
  });
}
async function documentValue(key,value) {
  const doc=embedded ? await host("document",{key,value,version:versions.get(key) || ""}) : await localDocument(key,value);
  versions.set(key,doc?.version || "");
  return doc?.value;
}

// Intern repeated sheets shared by generation jobs, edits and history in a single draft.
function encodeDraft() {
  const images=new Map();
  const json=JSON.stringify(state,(_,value)=>{
    if (typeof value!=="string" || !value.startsWith("data:image/") || value.length<256) return value;
    if (!images.has(value)) images.set(value,images.size);
    return {imageIndex:images.get(value)};
  });
  return {json,images:[...images.keys()]};
}
async function saveDraft() {
  const snapshot=revision;
  await documentValue("draft-"+catalog.active,encodeDraft());
  savedRevision=snapshot;
  $("saved").textContent=temporary?"仅本页":snapshot===revision?"已保存":"待保存";
}
async function guard(fn) {
  if (document.body.inert) return;
  document.body.inert=true;
  try { await fn(); }
  catch (error) {
    $("templates").value=catalog.active;
    errorDialog(error.message);
  } finally { document.body.inert=false; }
}
async function switchTemplate(next,pack) {
  if (running) throw Error("请等待本组生成完成后切换模板");
  const previousName=selectedEntry()?.name || state.name || "当前模板";
  const savedPrevious=revision!==savedRevision;
  const previousTasks=state.queue.length;
  if (savedPrevious) await saveDraft();
  const id=next.active;
  const data=id==="builtin"?builtin:pack || await documentValue("template-"+id);
  if (!data) throw Error("找不到模板文件");
  const nextClips=data.clips || mint.clips;
  const prepared=new Map();
  const draft=await documentValue("draft-"+id);
  let legacy;
  if (!draft && id==="builtin" && storage) {
    legacy=await new Promise((resolve,reject)=>{
      const request=storage.transaction("drafts").objectStore("drafts").get(location.pathname);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }
  let nextState;
  if (draft || legacy) {
    nextState=legacy || JSON.parse(draft.json,(_,item)=>Number.isInteger(item?.imageIndex)?draft.images[item.imageIndex]:item);
    for (const job of nextState.queue) if (job.status==="running") job.status="waiting";
  } else {
    nextState=structuredClone(fresh);
    if (id!=="builtin") {
      nextState.name=data.name;
      nextState.id=nextClips[0].id;
      nextState.outfits=[{...structuredClone(defaultOutfit),name:"原造型",slots:slotValues([])}];
    }
  }
  for (const clip of nextClips) {
    const url=nextState.edits[clip.id] || data.sheets[clip.id];
    prepared.set(clip.id,await decodeImage(url));
  }
  if (next!==catalog) await documentValue("index",next);
  catalog=next;
  state=nextState;
  clips=nextClips;
  manifest={...mint,sets:mint.sets.map(group=>({...group,clips:clips.filter(c=>c.set===group.id).map(c=>c.id)}))};
  originals=data.sheets;
  sheets.clear();
  imageCache.clear();
  for (const [key,img] of prepared) {
    sheets.set(key,img);
    imageCache.set(key,currentSheet(key));
  }
  const target=canvas();
  drawFrame(target,sheets.get("idle") || sheets.get(clips[0].id),1);
  defaultIdentity=target.toDataURL();
  revision=savedRevision=0;
  $("saved").textContent=temporary?"仅本页":savedPrevious?"已保存「"+previousName+"」草稿":draft || legacy?"已恢复草稿":"";
  $("templates").replaceChildren(...catalog.items.map(item=>new Option(item.name,item.id)));
  $("templates").value=id;
  $("clipCount").textContent=clips.length+" 组动作";
  for (const button of all("[data-group]")) button.disabled=!clips.some(c=>c.set===button.dataset.group);
  updateCoverage();
  playing=true;
  renderEditor();
  residentStatus();
  done();
  if (previousTasks) notify("已切换模板；「"+previousName+"」的 "+previousTasks+" 组任务仍保存在该模板草稿中。");
}
function selectTemplate(id) {
  if (id===catalog.active) return;
  const next={...catalog,active:id};
  if (state.queue.length) {
    $("templates").value=catalog.active;
    dialog("切换模板","<p>当前模板还有 "+state.queue.length+" 组生成或审核任务。切换前会保存草稿，任务仍归属于当前模板。</p>",[
      command("留在当前模板",done),
      command("保存并切换",()=>guard(()=>switchTemplate(next)),true,"save")
    ]);
    return;
  }
  return switchTemplate(next);
}
async function install(pack,mode) {
  if (running) throw Error("请等待本组生成完成");
  if (mode==="merge") {
    const byId=new Map(clips.map(c=>[c.id,c]));
    for (const clip of pack.clips) byId.set(clip.id,clip);
    if (byId.size>64) throw Error("合并后动作超过 64 组");
    pack={...pack,clips:[...byId.values()],sheets:{...sourceMap(),...pack.sheets}};
  }
  const next=structuredClone(catalog);
  const id=newId();
  const entry={id,name:pack.name,count:pack.clips.length,history:[],time:stamp()};
  const index=next.items.findIndex(item=>item.id===next.active);
  if (mode==="add") next.items.push(entry);
  else {
    const {history,...prior}=next.items[index];
    entry.history=[prior,...history];
    next.items[index]=entry;
  }
  next.active=id;
  await documentValue("template-"+id,pack);
  await switchTemplate(next,pack);
  notify("已载入 "+entry.name);
}
async function restoreVersion(item,version) {
  const next=structuredClone(catalog);
  const index=next.items.findIndex(entry=>entry.id===item.id);
  const {history,...prior}=next.items[index];
  next.items[index]={...version,history:[prior,...history.filter(e=>e.id!==version.id)]};
  next.active=version.id;
  await switchTemplate(next);
}
async function importDialog(file) {
  dialog("读取模板","<p>正在检查图集…</p>");
  const pack=await parseTemplate(file);
  const preview=canvas();
  drawFrame(preview,await decodeImage(pack.sheets[pack.clips[0].id]),1);
  const count=pack.clips.filter(c=>clipOf(c.id)).length;
  const submit=(label,mode,primary=false)=>command(label,()=>guard(async()=>{
    pack.name=safeName($("packName").value.trim() || pack.name);
    await install(pack,mode);
  }),primary);
  dialog("导入模板",'<div class="import-info"><img class="checker" src="'+preview.toDataURL()+'"><div>'+
    '<label for="packName">模板名称</label><input id="packName" maxlength="64"><small>'+pack.clips.length+
    " 组 · "+pack.clips.length*8+" 帧</small></div></div><p>"+pack.clips.map(c=>esc(c.label)).join("、")+
    "</p><p>当前模板「"+esc(selectedEntry().name)+"」。合并将更新 "+count+" 个同名动作，新增 "+
    (pack.clips.length-count)+" 个动作。替换和合并前均保留旧版。</p>",
    [submit("合并动作","merge"),submit("替换当前","replace"),submit("新增模板","add",true)]);
  $("packName").value=pack.name;
}
function manageTemplates() {
  dialog("模板库","",[command("当前版本另存为模板",()=>{
    const name=safeName(state.name+" 副本");
    return guard(()=>install({name,clips,sheets:sourceMap()},"add"));
  },true,"copy-plus")]);
  for (const item of catalog.items) {
    const row=document.createElement("div");
    row.className="template-row";
    row.innerHTML="<div>"+esc(item.name)+"<small>"+item.count+" 组 · "+esc(item.time || "内置")+"</small></div>";
    const use=command(item.id===catalog.active?"编辑中":"切换",()=>guard(()=>selectTemplate(item.id)));
    use.disabled=item.id===catalog.active;
    row.append(use);
    if (item.history.length) row.append(command("历史 "+item.history.length,()=>{
      dialog(item.name+" · 版本记录","",[command("返回",manageTemplates)]);
      for (const version of item.history) {
        const line=document.createElement("div");
        line.className="template-row";
        line.innerHTML="<div>"+esc(version.name)+"<small>"+version.count+" 组 · "+esc(version.time || "内置")+"</small></div>";
        line.append(command("恢复",()=>guard(()=>restoreVersion(item,version)),false,"history"));
        $("modalBody").append(line);
      }
    },false,"history"));
    $("modalBody").append(row);
  }
  icons();
}
function updateCoverage() {
  const present=new Set(clips.map(clip=>clip.id));
  const baseline=mint.clips;
  const missing=baseline.filter(clip=>!present.has(clip.id));
  const covered=baseline.length-missing.length;
  $("coverage").textContent="覆盖 "+covered+" / "+baseline.length+" 标准动作 · "+clips.length+" 组";
  const fill=$("fillMissing");
  fill.hidden=!missing.length || catalog.active==="builtin";
  fill.textContent=missing.length?"补齐 "+missing.length+" 个动作":"补齐缺失动作";
  fill.title=missing.length?"从内置模板补齐："+missing.map(clip=>clip.label).join("、"):"当前模板已包含全部标准动作";
  icons();
}
function fillMissingActions() {
  const present=new Set(clips.map(clip=>clip.id));
  const missing=mint.clips.filter(clip=>!present.has(clip.id));
  if (!missing.length) return notify("当前模板已包含全部标准动作。");
  const names=missing.map(clip=>clip.label).join("、");
  dialog("补齐缺失动作","<p>将从内置模板加入 "+missing.length+" 组动作。</p><p>已有动作、已采纳改图和模板历史会保留。</p><p>缺少："+esc(names)+"</p>",[
    command("取消",done),
    command("补齐并保留旧版",()=>guard(()=>{
      const sheets=sourceMap();
      for (const clip of missing) sheets[clip.id]=builtin.sheets[clip.id];
      const pack={name:selectedEntry()?.name || state.name,clips:[...clips,...missing],sheets};
      return install(pack,"replace");
    }),true,"list-plus")
  ]);
}
function residentStatus() {
  $("visible").checked=!!resident?.enabled;
  $("residentName").textContent=resident?.name || "尚未应用";
  $("residentName").title=resident?.name || "";
  window.roomAnimationMatchesCurrentTemplate=false;
  if (resident?.enabled && resident.module) {
    try {
      window.roomAnimationMatchesCurrentTemplate=
        JSON.stringify(resident.module)===JSON.stringify(renderModule());
    } catch { window.roomAnimationMatchesCurrentTemplate=false; }
  }
  updateSummary();
}
async function applyResident(enabled=true,replace=true) {
  const value=replace || !resident?.module ?
    {enabled,name:state.name || selectedEntry().name,id:newId(),module:renderModule()} : {...resident,enabled};
  await documentValue("resident",value);
  resident=value;
  residentStatus();
  notify(enabled?"已在小屋显示 "+value.name:"小屋角色已隐藏");
}
async function gallery() {
  dialog("从插件图库选择参考","<p>正在获取当前角色的参考图…</p>");
  const rawList=await host("references");
  const list=Array.isArray(rawList)?rawList:[];
  dialog("从插件图库选择参考",list.length?"<p>选择图片用途后应用到工作台。</p>":"<p>当前角色还没有可用参考图。</p>");
  const outfitMode=state.mode==="仅替换服装";
  for (const item of list) {
    const row=document.createElement("div");
    row.className="template-row";
    row.innerHTML="<div>"+esc(item.label)+"</div>";
    const select=document.createElement("select");
    select.setAttribute("aria-label","参考图用途");
    const names={identity:"角色身份",full:"新建整套服装",style:"主画风",pose:"姿态补充",detail:"局部细节"};
    for (const [key,name] of Object.entries(names)) select.append(new Option(name,key));
    select.value=outfitMode?"full":item.roles?.includes("outfit")?"full":item.roles?.includes("style")?"style":"identity";
    const use=command("设为目标角色",()=>guard(async()=>{
      const data=await host("reference",{asset_id:item.asset_id});
      const blob=await (await fetch(data)).blob();
      const ref=await readRef(new File([blob],item.label,{type:blob.type}));
      if (select.value==="full") {
        state.outfit=state.outfits.push({name:item.label,scope:"all",enabled:true,targets:[],
          priority:10,slots:slotValues([]),images:{},full:ref})-1;
      } else if (select.value==="style") state.styles[0]=ref;
      else {
        state.refs[select.value]=ref;
        if (select.value==="identity") {
          state.name=item.role;
          if (JSON.stringify(state.outfits)===JSON.stringify(fresh.outfits)) {
            state.outfits=[{...structuredClone(defaultOutfit),name:"沿用身份参考",slots:slotValues([])}];
            state.outfit=0;
          }
        }
      }
      dirty();
      renderEditor();
      done();
    }),true);
    const updateUseLabel=()=>use.textContent=select.value==="identity"?"设为目标角色":
      select.value==="full"?"作为整套服装":select.value==="style"?"作为画风参考":"作为补充参考";
    select.onchange=updateUseLabel;
    updateUseLabel();
    row.append(select,use);
    $("modalBody").append(row);
  }
}
function leave() {
  if (running) return notify("请先暂停任务并等待本组完成");
  const exit=()=>host("close");
  if (revision===savedRevision) return exit();
  dialog("草稿尚未保存","<p>保存当前模板的修改后返回小屋？</p>",[
    command("放弃本次修改",exit),command("保存并返回",()=>guard(async()=>{await saveDraft();exit();}),true)]);
}
$("save").onclick=()=>guard(saveDraft);
$("manage").onclick=manageTemplates;
$("templates").onchange=()=>guard(()=>selectTemplate($("templates").value));
$("fillMissing").onclick=fillMissingActions;
$("importPack").onchange=event=>{
  const file=event.target.files[0];
  event.target.value="";
  if (file) guard(()=>importDialog(file));
};
$("applyRoom").onclick=()=>guard(()=>applyResident());
$("visible").onchange=()=>{
  const enabled=$("visible").checked;
  residentStatus();
  guard(()=>applyResident(enabled,false));
};
$("gallery").onclick=()=>guard(gallery);
$("closetGallery").onclick=()=>guard(gallery);
$("leave").onclick=leave;
window.addEventListener("keydown",event=>{
  if (embedded && event.key==="Escape" && !$("modal").open && !document.body.classList.contains("expanded")) {
    event.preventDefault();
    leave();
  }
},true);

async function downloadFromDashboard(link) {
  const buffer=await (await fetch(link.href)).arrayBuffer();
  await host("download",{data:Bytes.from(buffer).toString("base64"),filename:safeName(link.download)});
}
async function start() {
  if (embedded) {
    await connectHost();
    const info=await host("info");
    temporary=info.temporary;
    if (info.downloads) document.addEventListener("click",event=>{
      const link=event.target.closest("a[download]");
      if (!link) return;
      event.preventDefault();
      guard(()=>downloadFromDashboard(link));
    });
    $("leave").hidden=$("resident").hidden=false;
    $("gallery").hidden=!info.gallery;
    $("closetGallery").hidden=!info.gallery;
    $("submitNote").textContent="先审核候选帧；确认后再点顶部「应用到小屋」同步角色。";
    resident=await documentValue("resident");
    residentStatus();
    if (info.lite) notify("3D 已关闭，可在外观与设置中恢复");
  } else {
    try { storage=await db(); }
    catch { temporary=true; }
    $("reviewStepName").textContent="审核成品";
    document.querySelector('[data-flow-step="audit"]').setAttribute("aria-label","第 5 步，审核并导出");
    $("submitNote").textContent="审核通过后会写入本地模板，可通过顶部「导出」打包。";
  }
  if (temporary) notify("当前仅保存在本页，关闭前请导出模板");
  catalog=await documentValue("index") || catalog;
  await loadImageModels();
  await switchTemplate(catalog);
  const query=new URLSearchParams(location.search);
  const requestedType=document.body.dataset.roleFlow==="generate"
    ? document.body.dataset.generationType
    : query.get("flow")==="generate"?query.get("type"):"";
  if (["character","outfit"].includes(requestedType)) {
    chooseGenerationType(requestedType);
  }
  requestAnimationFrame(tick);
}
guard(start);
