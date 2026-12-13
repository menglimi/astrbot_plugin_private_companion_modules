"use strict";

// Keep original straight-alpha samples: browser canvas would premultiply RGB at translucent edges.
const PNG=window.png.PNG;
const Bytes=new PNG({width:1,height:1}).data.constructor;
const readPng=url=>PNG.sync.read(Bytes.from(url.split(",")[1],"base64"));
const writePng=image=>"data:image/png;base64,"+PNG.sync.write(image,{deflateLevel:5}).toString("base64");
const stamp=()=>new Date().toLocaleString("zh-CN",{hour12:false});
const cellX=n=>((n-1)%4)*256;
const cellY=n=>Math.floor((n-1)/4)*256;
function tile(sheet,n) {
  const result=new PNG({width:256,height:256});
  PNG.bitblt(sheet,result,cellX(n),cellY(n),256,256,0,0);
  return result;
}
function spliceFrames(source,candidate,numbers) {
  const result=readPng(source);
  const incoming=readPng(candidate);
  for (const n of numbers) {
    PNG.bitblt(incoming,result,cellX(n),cellY(n),256,256,cellX(n),cellY(n));
  }
  return writePng(result);
}
function bounds(data) {
  let left=256,top=256,right=-1,bottom=-1;
  for (let i=3;i<data.length;i+=4) {
    if (data[i]<28) continue;
    const x=(i>>2)%256;
    const y=i>>10;
    left=Math.min(left,x);
    top=Math.min(top,y);
    right=Math.max(right,x);
    bottom=Math.max(bottom,y);
  }
  return {left,top,right,bottom};
}
function inspect(id,src) {
  const image=readPng(src);
  if (image.width!==1024 || image.height!==512) throw Error("动作序列应为 1024 × 512");
  const standard=readPng(originals[id]);
  const warnings=[],empty=[],seen=[];
  for (const n of frameNumbers) {
    const data=tile(image,n).data;
    const b=bounds(data);
    if (b.right<0) {
      empty.push(n);
      continue;
    }
    if (Math.min(b.left,b.top,255-b.right,255-b.bottom)<2) warnings.push(n+" 帧碰到边界");
    const ref=bounds(tile(standard,n).data);
    if (Math.abs(ref.bottom-b.bottom)>5) warnings.push(n+" 帧底缘相对底稿偏移 "+(b.bottom-ref.bottom)+" px");
    const same=seen.findIndex(prior=>data.equals(prior));
    if (same>=0) warnings.push(n+" 帧与第 "+(same+1)+" 帧相同");
    seen.push(data);
  }
  return {warnings,empty};
}
function removeBackground(data) {
  // Flood from outside only. Enclosed highlights and white clothes retain their color.
  const visit=new Uint8Array(65536);
  const queue=new Int32Array(65536);
  let head=0,tail=0;
  function push(index) {
    if (visit[index]) return;
    visit[index]=1;
    const p=4*index;
    if (data[p+3]>12 && Math.min(data[p],data[p+1],data[p+2])<241) return;
    data[p+3]=0;
    queue[tail++]=index;
  }
  for (let i=0;i<256;i++) {
    push(i);push(65280+i);push(i*256);push(i*256+255);
  }
  while (head<tail) {
    const index=queue[head++];
    if (index>=256) push(index-256);
    if (index<65280) push(index+256);
    if (index%256) push(index-1);
    if (index%256<255) push(index+1);
  }
}
function prepareSheet(img,job,knockout,align) {
  const ratio=img.width/img.height;
  const single=ratio>.8 && ratio<1.2 && job.numbers.length===1;
  if (!single && (ratio<1.55 || ratio>2.45)) throw Error("请提供四列两行的八帧图，或只选中一帧并导入正方形图片。");
  const out=readPng(job.source);
  const standard=readPng(originals[job.id]);
  const width=img.width/(single?1:4),height=img.height/(single?1:2);
  for (const n of job.numbers) {
    const target=canvas();
    const ctx=target.getContext("2d",{willReadFrequently:true});
    ctx.imageSmoothingQuality="high";
    const size=Math.min(256/width,256/height);
    ctx.drawImage(img,single?0:(n-1)%4*width,single?0:Math.floor((n-1)/4)*height,width,height,
      (256-width*size)/2,(256-height*size)/2,width*size,height*size);
    let data=ctx.getImageData(0,0,256,256);
    if (knockout) removeBackground(data.data);
    const b=bounds(data.data);
    if (b.right<0) throw Error("第 "+n+" 帧为空白，请检查图片或去底选项。");
    if (align) {
      const ref=bounds(tile(standard,n).data);
      const zoom=Math.min((ref.bottom-ref.top+1)/(b.bottom-b.top+1),248/(b.right-b.left+1));
      const x=Math.round((ref.left+ref.right-(b.left+b.right)*zoom)/2);
      const y=Math.round(ref.bottom+1-(b.bottom+1)*zoom);
      ctx.putImageData(data,0,0);
      const dest=canvas().getContext("2d");
      dest.imageSmoothingQuality="high";
      dest.drawImage(target,x,y,256*zoom,256*zoom);
      data=dest.getImageData(0,0,256,256);
    }
    const replacement=new PNG({width:256,height:256});
    replacement.data.set(data.data);
    PNG.bitblt(replacement,out,0,0,256,256,cellX(n),cellY(n));
  }
  return writePng(out);
}
async function stageResult(job,data) {
  const image=await decodeImage(data);
  job.original=data;
  job.knockout=!hasTransparency(image);
  job.align=image.width!==1024 || image.height!==512;
  job.candidate=prepareSheet(image,job,job.knockout,job.align);
  job.status="ready";
  delete job.error;
}
function hasTransparency(image) {
  const ctx=canvas(8,8).getContext("2d");
  ctx.drawImage(image,0,0,8,8);
  return ctx.getImageData(0,0,1,1).data[3]<248;
}
function removeJob(job) {
  state.queue=state.queue.filter(item=>item!==job);
  dirty();
  updateSummary();
}
async function applySheet(id,source,after,numbers,label) {
  if (!numbers.length) return;
  if (source!==currentSheet(id)) throw Error("当前动作已更新，请重新核对版本。");
  const updated=spliceFrames(source,after,numbers);
  if (inspect(id,updated).empty.length) throw Error("选区存在空白帧。");
  const img=await decodeImage(updated);
  if (source!==currentSheet(id)) throw Error("当前动作已更新，请重新核对版本。");
  state.versions.unshift({id,src:source,numbers,label,time:stamp()});
  state.edits[id]=updated;
  window.roomAnimationMatchesCurrentTemplate=false;
  imageCache.set(id,updated);
  sheets.set(id,img);
  dirty();
  chooseClip(id);
}
async function compare(job,history=false) {
  const id=job.id;
  const clip=clipOf(id);
  const source=currentSheet(id);
  const numbers=history?frameNumbers:job.numbers;
  const kept=new Set(numbers);
  const stale=!history && job.source!==source;
  let current=numbers[0],auto=true;
  const apply=command(history?"恢复选中帧":"应用选中帧",async()=>{
    apply.disabled=true;
    try {
      const list=[...kept].sort((a,b)=>a-b);
      await applySheet(id,source,job.candidate,list,history?"恢复历史版本":job.label);
      if (!history) removeJob(job);
      done();
      notify(clip.label+" · 已更新 "+list.length+" 帧，原版已保留");
    } catch (e) { errorDialog(e.message); }
  },true,"check");
  const play=command("暂停",()=>{auto=!auto;play.textContent=auto?"暂停":"播放"});
  const controls=job.original?'<div class="line"><label class="checkbox"><input type="checkbox" id="white">去连通白底</label><label class="checkbox"><input type="checkbox" id="fit">按底稿轮廓对齐</label></div>':"";
  const note=stale?'<p class="warning">此动作已有新版，确认后将用候选帧覆盖新版中的勾选帧。</p>':"";
  dialog(clip.label+" · "+(history?"版本对比":"审核改图"),note+
    '<div class="review-grid"><div><canvas id="before" class="checker" width="256" height="256"></canvas><label>当前版本</label></div>'+
    '<div><canvas id="after" class="checker" width="256" height="256"></canvas><label>'+esc(job.label)+'</label></div></div>'+
    '<div class="tracks" id="reviewFrames"></div>'+controls+'<p id="findings"></p>',
    [command("返回",history?showHistory:showQueue),play,apply]);
  const panel=$("reviewFrames");
  const before=sheets.get(id);
  let after,report;
  async function refresh() {
    const src=job.candidate;
    const image=await decodeImage(src);
    if (!panel.isConnected || src!==job.candidate) return;
    after=image;
    report=inspect(id,src);
    panel.replaceChildren();
    for (const n of frameNumbers) {
      const entry=document.createElement("div");
      entry.className="frame";
      entry.innerHTML='<label>'+pad(n)+'<input type="checkbox" aria-label="应用第 '+n+' 帧"></label>';
      const box=entry.querySelector("input");
      box.disabled=!numbers.includes(n);
      box.checked=kept.has(n);
      box.onchange=()=>{
        if (box.checked) kept.add(n);
        else kept.delete(n);
        current=n;
        render();
      };
      const seekButton=command("",()=>{current=n;auto=false;play.textContent="播放";render()});
      const thumb=canvas(128,128);
      drawFrame(thumb,after,n);
      seekButton.append(thumb);
      tip(seekButton,"对比第 "+n+" 帧");
      entry.append(seekButton);
      panel.append(entry);
    }
    render();
  }
  function render() {
    if (!panel.isConnected || !after) return;
    drawFrame($("before"),before,current);
    drawFrame($("after"),kept.has(current)?after:before,current);
    [...panel.children].forEach((item,i)=>{
      item.classList.toggle("now",current===i+1);
      item.classList.toggle("chosen",kept.has(i+1));
    });
    apply.disabled=!kept.size || report.empty.some(n=>kept.has(n));
    $("findings").textContent="将替换 "+kept.size+" 帧。"+report.warnings.join("，");
    $("findings").className=report.warnings.length?"warning":"good";
  }
  if (job.original) {
    $("white").checked=job.knockout;
    $("fit").checked=job.align;
    $("white").onchange=$("fit").onchange=async()=>{
      apply.disabled=true;
      try {
        const original=await decodeImage(job.original);
        if (!panel.isConnected) return;
        const result=prepareSheet(original,job,$("white").checked,$("fit").checked);
        job.knockout=$("white").checked;
        job.align=$("fit").checked;
        job.candidate=result;
        dirty();
        await refresh();
      } catch (e) {errorDialog(e.message);}
    };
  }
  apply.disabled=true;
  await refresh();
  function rotate() {
    if (!panel.isConnected) return;
    if (auto) {
      current=current%8+1;
      render();
    }
    setTimeout(rotate,auto?clip.frame_ms[current-1]:110);
  }
  setTimeout(rotate,clip.frame_ms[current-1]);
}
function showHistory() {
  dialog("历史版本",state.versions.length?"":"<p>当前使用原始模板。</p>",
    [command("对比当前动作原稿",()=>compare({id:state.id,candidate:originals[state.id],label:"原始模板"},true))]);
  for (const version of state.versions) {
    const row=document.createElement("div");
    row.className="row";
    row.innerHTML='<span>'+esc(clipOf(version.id).label)+'<br><small>'+esc(version.time)+'</small></span><span>变更前 · '+version.numbers.join("、")+' 帧</span>';
    row.append(command("对比与恢复",()=>compare({id:version.id,candidate:version.src,label:"历史版本"},true)));
    $("modalBody").append(row);
  }
}
$("history").onclick=showHistory;
$("import").onclick=()=>{
  const allowed=state.scope==="selection"?selection():frameNumbers;
  if (!allowed.length) return notify("请先勾选要替换的帧");
  dialog("导入改图 · "+active().label,"<p>仅处理当前动作第 "+allowed.join("、")+" 帧。请提供四列两行的八帧图。"+
    (allowed.length===1?"也可直接提供单帧方图。":"")+"</p>");
  const label=document.createElement("label");
  label.className="pick-file";
  label.textContent="选择图片";
  label.append(picker);
  $("modalActions").append(label);
};
const picker=$("replacement");
picker.onchange=async()=>{
  const file=picker.files[0];
  if (!file) return;
  const id=state.id;
  const job={id,source:currentSheet(id),numbers:state.scope==="selection"?selection():frameNumbers,label:file.name};
  try {
    const original=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=reject;
      reader.readAsDataURL(file);
    });
    await stageResult(job,original);
    state.queue.push(job);
    updateSummary();
    dirty();
    await compare(job);
  } catch (e) { errorDialog("导入失败。"+e.message); }
  finally {picker.value=""; }
};
$("check").onclick=async()=>{
  dialog("图集检查",'<p id="checking">正在检查图集…</p><div id="reports"></div>');
  const container=$("reports");
  let flagged=0;
  for (const c of clips) {
    if (!container.isConnected) return;
    const result=inspect(c.id,currentSheet(c.id));
    const issues=result.warnings;
    if (result.empty.length) issues.push("空白帧 "+result.empty.join("、"));
    if (issues.length) flagged++;
    const box=document.createElement("div");
    box.className="row";
    box.innerHTML="<span>"+esc(c.label)+"</span><small>"+anchorNames[c.anchor.type]+" "+c.anchor.xy.join(", ")+"</small>";
    if (issues.length) {
      box.append(command("查看",()=>{done();chooseClip(c.id)}));
      box.insertAdjacentHTML("beforeend",'<small class="warning">'+esc(issues.join("，"))+"</small>");
    } else box.insertAdjacentHTML("beforeend",'<small class="good">8 帧通过</small>');
    container.append(box);
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  if (container.isConnected) $("checking").textContent=clips.length+" 组 · "+clips.length*8+" 帧 · "+flagged+" 组需复核。检查空帧、重复帧、透明边界和相对底缘。";
};
function downloadLink(text,href,name) {
  const a=document.createElement("a");
  a.textContent=text;
  a.download=name;
  a.href=href;
  a.className="primary";
  if (href.startsWith("blob:")) $("modal").addEventListener("close",()=>URL.revokeObjectURL(href),{once:true});
  return a;
}
function packModule(ids,sources) {
  const atlas=new PNG({width:2048,height:ids.length*256});
  const config={atlas:"atlas.png",columns:8,rows:ids.length,foot_y:236,
    frame_width:256,frame_height:256,origin:"top-left",actions:{}};
  ids.forEach((id,row)=>{
    const {set,category,id:key,preview,source,template,...action}=clipOf(id);
    config.actions[id]={...action,set,category,row};
    const sheet=readPng(sources[id]);
    PNG.bitblt(sheet,atlas,0,0,1024,256,0,row*256);
    PNG.bitblt(sheet,atlas,0,256,1024,256,1024,row*256);
  });
  return {atlas:PNG.sync.write(atlas,{deflateLevel:5}),config};
}
async function exportPack() {
  const snap=Object.fromEntries(clips.map(c=>[c.id,currentSheet(c.id)]));
  const name=state.name || "角色";
  dialog("导出图集",'<p id="progress"></p>');
  const message=$("progress");
  const archive=new JSZip();
  const sets=manifest.sets.filter(group=>group.clips.length);
  if (manifest.room.clips.every(clipOf)) sets.push({name:"小屋六动作",clips:manifest.room.clips});
  try {
    for (const group of sets) {
      if (!message.isConnected) return;
      message.textContent="正在合成"+group.name+"…";
      await new Promise(resolve=>setTimeout(resolve,40));
      const result=packModule(group.clips,snap);
      const folder=archive.folder(group.name);
      folder.file("module.json",JSON.stringify(result.config,null,2));
      folder.file("atlas.png",new Uint8Array(result.atlas));
    }
    const blob=await archive.generateAsync({type:"blob"});
    if (message.isConnected) dialog("导出图集","<p>"+sets.map(s=>esc(s.name)).join("、")+"各含 atlas.png 和 module.json。</p>",
      [downloadLink("下载图集 ZIP",URL.createObjectURL(blob),name+"-图集.zip")]);
  } catch(e) {errorDialog(e.message);}
}
$("export").onclick=()=>{
  const task=command("生成任务 JSON",()=>showTasks(true),false,"file-json");
  task.disabled=!targets().length;
  dialog("导出 · "+(state.name.trim() || "角色"),"<p>当前动作 1024 × 512 px，透明 PNG。整包导出使用已应用的版本。</p>",
    [task,downloadLink(active().label+" PNG",currentSheet(state.id),state.id+".png"),command("分组图集",exportPack),command("导出模板 ZIP",exportTemplate,true,"package-open")]);
};
