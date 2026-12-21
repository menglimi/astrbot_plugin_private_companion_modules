"use strict";

let imageModels=[];
let running=false,stopAfterCurrent=false;
const description={
  "按模板替换角色":"用身份图的角色逐格重绘动作。原动作图只提供构图、动作、相邻过渡及道具。",
  "修正动作细节":"以当前序列为准，只修改描述指明的动作细节。维持五官、服装、画风与光照。",
  "仅替换服装":"只绘制服装与指定配件，保留当前序列的脸、发型、表情、体态、姿势、道具和画风。",
  "仅调整画风":"只改变线稿、材质、上色及阴影。保留原人物、所有服装、道具、造型和动作。"
};
const useClothes=mode=>mode==="按模板替换角色" || mode==="仅替换服装";
const newRequestId=()=>typeof crypto.randomUUID==="function"?crypto.randomUUID():
  Array.from(crypto.getRandomValues(new Uint8Array(16)),value=>value.toString(16).padStart(2,"0")).join("");
const selectedImageModel=()=>imageModels.find(model=>model.id===state.imageModelId) || null;
function syncGenerationType() {
  const selected=state.mode==="仅替换服装"?"outfit":
    state.mode==="按模板替换角色"?"character":"";
  all("[data-generation-type]").forEach(button=>{
    const active=button.dataset.generationType===selected;
    button.setAttribute("aria-pressed",String(active));
    button.classList.toggle("is-selected",active);
  });
  $("typeStepState").textContent=selected==="character"?"新建角色形象":
    selected==="outfit"?"添加服装形象":"选择类型";
  document.querySelector('[data-flow-step="type"]').classList.toggle("is-ready",!!selected);
}
function chooseGenerationType(type) {
  const next=type==="outfit"?"仅替换服装":"按模板替换角色";
  if (state.mode!==next) {
    state.mode=next;
    $("mode").value=next;
    dirty();
  }
  changePane(type==="outfit"?"closet":"reference");
  syncGenerationType();
  renderPrimaryRef();
  updateSummary();
  icons();
}
function syncModelPicker() {
  syncGenerationType();
  const select=$("imageModel");
  if (!select) return;
  const selected=selectedImageModel() || imageModels[0];
  state.imageModelId=selected?.id || "";
  select.value=state.imageModelId;
  select.disabled=!imageModels.length || running;
  $("modelState").textContent=selected?.name || (embedded?"无可用改图模型":"离线编辑");
  $("routeHint").textContent=!embedded
    ? "可离线编辑模板。从陪伴小屋打开工作台后可调用插件生图模型。"
    : imageModels.length
    ? "每组动作提交一次，生成一张含 8 帧的序列图。"
    : "请在「模型与连接 → 生图模型」启用支持改图的插件模型。";
  updateSummary();
}
async function loadImageModels() {
  const select=$("imageModel");
  if (!embedded) {
    imageModels=[];
    select.replaceChildren(new Option("请从陪伴小屋打开工作台",""));
    syncModelPicker();
    return;
  }
  select.disabled=true;
  $("modelState").textContent="读取中";
  try {
    const result=await host("image-models");
    imageModels=Array.isArray(result?.models)?result.models:[];
    select.replaceChildren(...imageModels.map(model=>new Option(model.name,model.id)));
    const preferred=state.imageModelId;
    state.imageModelId=imageModels.some(model=>model.id===preferred)?preferred:imageModels[0]?.id || "";
    if (!imageModels.length) select.append(new Option("没有可用的改图模型",""));
    syncModelPicker();
  } catch {
    imageModels=[];
    select.replaceChildren(new Option("插件生图模型暂不可读",""));
    syncModelPicker();
    $("routeHint").textContent="请检查当前小屋角色的模型管理接口和生图模型配置。";
  }
}
all("[data-generation-type]").forEach(button=>{
  button.onclick=()=>chooseGenerationType(button.dataset.generationType);
});
$("imageModel").onchange=()=>{
  state.imageModelId=$("imageModel").value;
  dirty();
  syncModelPicker();
};
$("refreshModels").onclick=loadImageModels;
function neighbors(clip,numbers) {
  const result=new Set();
  for (const n of numbers) {
    for (let other of [n-1,n+1]) {
      if (clip.loop) other=(other+7)%8+1;
      if (other>=1 && other<=8 && !numbers.includes(other)) result.add(other);
    }
  }
  return [...result].sort((a,b)=>a-b);
}
function makeJob(clip) {
  const id=clip.id;
  const numbers=state.scope==="selection"?selection().slice():frameNumbers.slice();
  const source=currentSheet(id);
  const adjacent=neighbors(clip,numbers);
  const outfit=useClothes(state.mode)?resolvedOutfit(clip):null;
  const inputs=[];
  function add(role,src,modelRole) {
    if (src) inputs.push({role,src,modelRole});
  }
  add("当前动作，四列两行，严格复用每格动作、原有道具、视角和构图",source,"edit_source");
  if (state.mode==="按模板替换角色" || state.refs.identity && state.mode==="修正动作细节") {
    add("身份参考，锁定脸、发型、身材比例及识别特征",state.refs.identity?.src || defaultIdentity,"identity");
  }
  if (state.mode!=="仅调整画风" && state.mode!=="仅替换服装") {
    add("姿态补充，仅提供动作细节",state.refs.pose?.src,"pose");
    add("细节参考，仅参考说明中的局部特征",state.refs.detail?.src,"continuity");
  }
  if (["按模板替换角色","仅调整画风"].includes(state.mode)) {
    state.styles.forEach((ref,i)=>{
      if (ref?.weight) add(["主画风","辅助画风","材质"][i]+"，仅画风，影响强度 "+ref.weight+"%",ref.src,"style");
    });
  }
  if (outfit) {
    add("整套服装，只使用图中的服饰和配色，身份以角色参考为准。单件要求优先",outfit.full?.src,"outfit");
    for (const slot of slots) add(slot+"单件参考，仅影响"+slot,outfit.images[slot]?.src,"outfit");
  }
  const rules=outfit?Object.entries(outfit.slots).filter(([,v])=>v.trim()).map(([slot,v])=>slot+"为"+v).join("，"):"";
  const prompt=[
    "绘制一张专业 Q 版游戏动画序列图。"+description[state.mode],
    ...inputs.map((input,i)=>"图 "+(i+1)+" 用作"+input.role+"。"),
    "动作「"+clip.label+"」。"+clip.motion,
    "从左向右播放上排四格，再从左向右播放下排四格。"+(clip.loop?"第八格自然过渡到第一格。":"动作完成后收势，准备返回"+(clipOf(clip.return_to)?.label || "起始姿势")+"。"),
    "本次只重画第 "+numbers.join("、")+" 格。"+(adjacent.length?"衔接参考为第 "+adjacent.join("、")+" 格。其余格沿用当前序列。":""),
    "格内以左上角为原点，按 256×256 坐标定位，"+anchorNames[clip.anchor.type]+"锚点 ("+clip.anchor.xy.join(", ")+")。保留原格的腾空距离、重心起伏与道具接触点。",
    outfit?"服装「"+outfit.name+"」。"+rules+"。指定单件优先，其余衣物沿用"+(state.mode==="仅替换服装"?"当前动作。":"身份参考。"):"", 
    state.notes[id]?"补充要求。"+state.notes[id]:"",
    "输出一张横向 2:1 图，完整四列两行，恰好 8 格同尺寸全身像，第一排 1 到 4，第二排 5 到 8。保持比例、镜头、左右配饰、光照和配色连贯。耳尖、双脚和全部道具完整入镜，格间留白。纯白底，无阴影、文字、编号、格线、水印、场景或附加人物。"
  ].filter(Boolean).join("\n");
  return {id,source,numbers,adjacent,label:state.mode,inputs,prompt,
    modelId:state.imageModelId || "",requestId:newRequestId(),
    outfit:outfit?{name:outfit.name,scope:outfit.scope,targets:outfit.targets.slice(),priority:outfit.priority,slots:{...outfit.slots}}:null,
    status:"waiting"};
}
function taskFile(jobs) {
  const assets=[];
  const rows=jobs.map(job=>{
    const refs=job.inputs.map(input=>{
      let asset=assets.indexOf(input.src);
      if (asset<0) asset=assets.push(input.src)-1;
      return {role:input.role,model_role:input.modelRole,asset};
    });
    return {clip:clipOf(job.id),model_id:job.modelId,mode:job.label,frame_numbers:job.numbers,context_frames:job.adjacent,
      references:refs,outfit:job.outfit,prompt:job.prompt};
  });
  const result={schema_version:2,model:jobs[0]?.modelId || "",role:state.name,scope:state.scope,
    output:{columns:4,rows:2,cell_size:256,order:"row-major"},jobs:rows,assets};
  return new Blob([JSON.stringify(result,null,2)],{type:"application/json;charset=utf-8"});
}
function showTasks(exportOnly=false) {
  const jobs=targets().map(makeJob);
  if (!jobs.length) return notify("请先选择动作或帧");
  const counts=jobs.reduce((a,j)=>a+j.numbers.length,0);
  const model=selectedImageModel();
  const actions=[];
  const rows=jobs.map(j=>'<div class="row"><span>'+esc(clipOf(j.id).label)+'</span><span class="grow">'+
    (j.numbers.length===8?"全部 8 帧":"第 "+j.numbers.join("、")+" 帧")+
    (j.adjacent.length?'<br><small>衔接 '+j.adjacent.join("、")+'</small>':"")+
    '</span><span>'+esc(j.outfit?.name || "沿用原造型")+'</span><small>'+j.inputs.length+' 张素材</small></div>'+
    '<details><summary>查看提示词</summary><pre>'+esc(j.prompt)+'</pre></details>').join("");
  let issue="";
  if (!model) issue="请选择插件已注册并支持改图的生图模型。";
  if (!issue && state.mode==="仅调整画风" && !state.styles.some(v=>v?.weight) && jobs.some(j=>!state.notes[j.id]?.trim())) issue="请添加画风参考或填写各动作的画风要求。";
  if (!issue && state.mode==="仅替换服装" && jobs.some(j=>!j.outfit)) issue="存在没有匹配服装的动作，请调整范围。";
  const url=URL.createObjectURL(taskFile(jobs));
  actions.push(downloadLink("下载任务 JSON",url,"任务-"+jobs[0].id+".json"));
  if (!exportOnly) {
    if (model) {
      const submit=command((state.mode==="按模板替换角色"?"开始换角 · ":"开始生成 · ")+jobs.length+" 组",()=>{
        state.queue.push(...jobs);
        startQueue(jobs);
      },true,"sparkles");
      submit.disabled=running || !!issue;
      actions.push(submit);
    } else actions.push(command("重新读取模型",loadImageModels,false,"refresh-cw"));
  }
  const identityNote=state.mode==="按模板替换角色" && !state.refs.identity
    ? '<p class="warning">尚未选择目标角色图。本次会使用动作底稿中的角色作为身份参考。</p>' : "";
  const missingOutfitRef=state.mode==="仅替换服装" && jobs.some(j=>{
    const resolved=resolvedOutfit(clipOf(j.id));
    return resolved && !resolved.full?.src && !Object.values(resolved.images || {}).some(Boolean);
  });
  const outfitNote=missingOutfitRef
    ? '<p class="warning">当前服装方案尚未上传服装参考图，将仅按文字描述换装。如需按图换装，请先在第 2 步上传整套服装参考。</p>' : "";
  dialog(state.mode==="按模板替换角色"?"核对换角任务":"核对生成任务","<p>"+jobs.length+" 组 · "+counts+" 帧 · "+esc(state.mode)+"<br>"+esc(model?.name || "插件生图模型")+
    " · "+jobs.length+" 次请求</p><p>改图模型："+esc(model?.name || "尚未选择")+"。每组动作一次请求，共返回 8 帧候选图。</p>"+
    identityNote+outfitNote+(issue?'<p class="warning">'+issue+"</p>":"")+rows,actions);
}
async function modelInfo() {
  await loadImageModels();
  const lines=imageModels.map(model=>'<div class="row"><strong>'+esc(model.name)+"</strong><small>插件已注册 · 支持参考图改图</small></div>").join("");
  dialog("插件生图模型",(imageModels.length?"<p>模型列表来自当前小屋角色的插件生图路由。</p>"+
    lines:"<p class=\"warning\">没有可用于参考图改图的生图模型。请在「模型与连接 → 生图模型」启用模型，并配置改图路由。</p>")+"<p>模型密钥由插件管理，工作台不会单独保存或发送渠道密钥。</p>",[
    command("重新读取",()=>modelInfo(),false,"refresh-cw"),command("关闭",done)
  ]);
}
async function requestImage(job) {
  try {
    const result=await host("image-generate",{request:{
      request_id:job.requestId,model_id:job.modelId,prompt:job.prompt,
      images:job.inputs.map(input=>({role:input.modelRole,data_url:input.src}))
    }});
    if (result?.status==="succeeded" && result.data_url) return result.data_url;
    const error=new Error(result?.error || (result?.status==="pending"?"模型仍在处理。可检查同一任务进度。":"模型未返回可审核的图像。"));
    error.taskStatus=["pending","failed","unknown"].includes(result?.status)?result.status:"unknown";
    throw error;
  } catch (error) {
    if (error.confirmed) error.taskStatus="failed";
    else if (!error.taskStatus) error.taskStatus="unknown";
    throw error;
  }
}
function recoverKnownRejectedRequests() {
  let changed=false;
  for (const job of state.queue) {
    if (job.status!=="unknown" || !/(?:错误码|code)\s*[：:]\s*model_request_invalid/i.test(job.error || "")) continue;
    job.status="failed";
    job.error="插件在提交前拒绝了这次请求，生图模型没有收到任务。修复后可安全重试。";
    changed=true;
  }
  if (changed) dirty();
}
function showQueue() {
  recoverKnownRejectedRequests();
  const waiting=state.queue.filter(j=>["waiting","pending"].includes(j.status));
  const actions=[];
  if (running) {
    const pause=command(stopAfterCurrent?"本组完成后暂停":"暂停后续任务",()=>{
      stopAfterCurrent=true;
      showQueue();
    });
    pause.disabled=stopAfterCurrent;
    actions.push(pause);
  } else {
    if (waiting.length && imageModels.length) actions.push(command("继续未完成任务",()=>startQueue(waiting),true,"play"));
    actions.push(command("新建换角任务",()=>showTasks(false),false,"sparkles"));
  }
  dialog("生成与审核",state.queue.length?"":"<p>暂无待审核的改图。</p>",actions);
  $("modalBody").dataset.queue="yes";
  const statuses={running:"生成中",waiting:"等待生成",pending:"检查远端进度",failed:"生成失败",unknown:"结果待确认",ready:"待审核"};
  for (const job of state.queue) {
    const row=document.createElement("div");
    row.className="row";
    row.innerHTML='<span>'+esc(clipOf(job.id).label)+' · '+job.numbers.length+' 帧<br><small>'+esc(job.label)+'</small></span><small>'+statuses[job.status]+"</small>";
    if (job.status==="ready") row.append(command("审核",()=>compare(job),true));
    if (job.status==="failed" || job.status==="pending") {
      const retry=command(job.status==="pending"?"检查进度":"重试本组",()=>{
        if (job.status==="failed") job.requestId=newRequestId();
        job.status="waiting";
        startQueue([job]);
      });
      retry.disabled=running || !imageModels.length;
      row.append(retry);
      const error=document.createElement("small");
      error.className="warning";
      error.textContent=job.error;
      row.append(error);
      if (job.original) row.append(downloadLink("原图",job.original,job.id+"-source.png"));
    }
    if (job.status==="unknown") {
      const error=document.createElement("small");
      error.className="warning";
      error.textContent=(job.error || "")+" 请求结果未确认。为避免重复计费，请先查看插件生图记录。";
      row.append(error);
    }
    if (job.status!=="running") {
      const discard=command("",()=>{removeJob(job);showQueue()},false,"trash-2");
      tip(discard,"丢弃任务");
      row.append(discard);
    }
    $("modalBody").append(row);
  }
  icons();
}
function updateQueue() {
  dirty();
  updateSummary();
  const activeView=$("modal").open && $("modalBody").dataset.queue==="yes";
  if (activeView) showQueue();
  $("queue").querySelector("span").textContent=running?"生成中 · "+state.queue.filter(j=>j.status==="ready").length:"任务 "+state.queue.length;
}
async function startQueue(jobs) {
  if (running) return;
  running=true;
  stopAfterCurrent=false;
  showQueue();
  try {
    for (const job of jobs) {
      if (!state.queue.includes(job)) continue;
      if (stopAfterCurrent) break;
      job.status="running";
      updateQueue();
      try {
        const result=await requestImage(job);
        job.original=result;
        await stageResult(job,result);
      } catch (e) {
        job.status=e.taskStatus || "unknown";
        job.error=e.message;
        break;
      }
      updateQueue();
    }
  } finally {
    running=false;
    updateQueue();
  }
}
$("model").onclick=modelInfo;
$("review").onclick=()=>state.queue.length?showQueue():showTasks(false);
$("queue").onclick=showQueue;
syncModelPicker();
