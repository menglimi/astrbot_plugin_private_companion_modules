"use strict";

const mint = builtin.manifest;
const roomIds = mint.room.clips;
const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
const safeName=text=>String(text || "角色").replace(/[\\/:*?"<>|\x00-\x1f]/g,"_").slice(0,64);
const sourceMap=()=>Object.fromEntries(clips.map(c=>[c.id,currentSheet(c.id)]));

function normalizeClip(id,action,rows) {
  if (!/^[a-z][a-z0-9_]{0,47}$/.test(id) || id in Object.prototype) throw Error("无效动作编号 "+id);
  if (!Number.isInteger(action.row) || action.row<0 || action.row>=rows || action.frames!==8)
    throw Error(id+" 需要有效行号和 8 帧");
  const base=mint.clips.find(c=>c.id===id);
  const anchor=action.anchor ?? base?.anchor ?? {type:"ground",xy:[128,236]};
  if (typeof anchor.type!=="string" || !Object.hasOwn(anchorNames,anchor.type) || !Array.isArray(anchor.xy) || anchor.xy.length!==2 ||
      !anchor.xy.every(x=>Number.isInteger(x) && x>=0 && x<256)) throw Error(id+" 锚点错误");
  const times=action.frame_ms ?? Array(8).fill(Math.round(1000/(action.fps ?? 10)));
  if (!Array.isArray(times) || times.length!==8 || !times.every(n=>Number.isInteger(n)&&n>0&&n<=60000))
    throw Error(id+" 帧时长错误");
  const set=action.set ?? base?.set ?? "base";
  if (action.loop!==undefined && typeof action.loop!=="boolean") throw Error(id+" 循环标志应为布尔值");
  if (!["base","advanced"].includes(set)) throw Error(id+" 的动作组应为 base 或 advanced");
  return {id,set,row:action.row,frames:8,frame_ms:times,fps:8000/times.reduce((a,b)=>a+b),
    loop:action.loop ?? base?.loop ?? true, anchor:{type:anchor.type,xy:anchor.xy},
    label:String(action.label || base?.label || id).slice(0,64),
    motion:String(action.motion ?? base?.motion ?? "").slice(0,1024),
    category:String(action.category || base?.category || "自定义").slice(0,32),
    direction:String(action.direction ?? base?.direction ?? ""),context:String(action.context ?? base?.context ?? ""),
    return_to:String(action.return_to ?? base?.return_to ?? "")};
}

async function limitedBytes(entry,max) {
  if (!entry) throw Error("缺少图集或配置");
  return new Promise((resolve,reject)=>{
    const chunks=[];
    let length=0;
    const stream=entry.internalStream("uint8array");
    stream.on("data",chunk=>{
      length+=chunk.length;
      if (length>max) {
        stream.pause();
        reject(Error("模板文件超过尺寸上限"));
      } else chunks.push(Bytes.from(chunk));
    }).on("end",()=>resolve(Bytes.concat(chunks))).on("error",reject).resume();
  });
}

async function parseTemplate(file) {
  if (file.size>96*1024*1024) throw Error("请选择 96 MB 以内的模板 ZIP");
  const zip=await JSZip.loadAsync(await file.arrayBuffer());
  let files=zip.file(/(^|\/)module\.json$/);
  if (!files.length) throw Error("压缩包中找不到 module.json");
  const grouped=files.filter(f=>!/(^|\/)小屋六动作\//.test(f.name));
  if (grouped.length) files=grouped;
  const list=[],sources={};
  let name=file.name.replace(/\.zip$/i,"");
  for (const json of files) {
    const config=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await limitedBytes(json,512*1024)));
    const {rows,actions}=config;
    if (config.columns!==8 || config.frame_width!==256 || config.frame_height!==256 ||
        !Number.isInteger(rows) || rows<1 || rows+list.length>64 ||
        !actions || typeof actions!=="object" || Object.keys(actions).length!==rows ||
        (config.origin && config.origin!=="top-left"))
      throw Error("每行一个动作，8 个 256 × 256 帧，整包最多 64 组");
    if (config.name) name=String(config.name);
    const leaf=config.atlas || "atlas.png";
    if (!/^[^\\/:]+\.png$/i.test(leaf)) throw Error("atlas 必须为同目录 PNG 文件");
    const raw=await limitedBytes(zip.file(json.name.slice(0,-11)+leaf),rows*2200000+65536);
    if (raw.readUInt32BE(16)!==2048 || raw.readUInt32BE(20)!==rows*256 || raw[24]!==8 || raw[25]!==6)
      throw Error("请提供 2048 × "+rows*256+" 的 RGBA 8 位 PNG");
    const atlas=PNG.sync.read(raw);
    const used=new Set();
    for (const [id,action] of Object.entries(actions)) {
      const clip=normalizeClip(id,action,rows);
      if (used.has(clip.row) || Object.hasOwn(sources,id)) throw Error(id+" 行号或编号重复");
      used.add(clip.row);
      const sheet=new PNG({width:1024,height:512});
      PNG.bitblt(atlas,sheet,0,clip.row*256,1024,256,0,0);
      PNG.bitblt(atlas,sheet,1024,clip.row*256,1024,256,0,256);
      for (const n of frameNumbers) {
        const data=tile(sheet,n).data;
        if (bounds(data).right<0) throw Error(id+" 第 "+n+" 帧为空白");
        if (!data.some((v,i)=>i%4===3 && !v)) throw Error(id+" 第 "+n+" 帧缺少透明背景");
      }
      sources[id]=writePng(sheet);
      list.push(clip);
    }
  }
  return {name:safeName(name),clips:list,sheets:sources};
}

async function templateBlob() {
  const result=packModule(clips.map(c=>c.id),sourceMap());
  result.config.name=state.name || "角色";
  result.config.schema_version=2;
  const zip=new JSZip();
  zip.file("module.json",JSON.stringify(result.config,null,2));
  zip.file("atlas.png",new Uint8Array(result.atlas));
  return zip.generateAsync({type:"blob"});
}

async function exportTemplate() {
  dialog("导出模板","<p>正在合成 "+clips.length+" 组动画…</p>");
  try {
    const blob=await templateBlob();
    dialog("导出模板","<p>已打包 "+clips.length+" 组动画、锚点和播放时长。</p>",
      [downloadLink("下载模板 ZIP",URL.createObjectURL(blob),safeName(state.name)+"-模板.zip")]);
  } catch (error) { errorDialog(error.message); }
}

function renderModule() {
  const ids=roomIds.filter(clipOf);
  if (!ids.includes("idle")) throw Error("应用到小屋需要 idle 待机动作。可以在模板库中合并动作。");
  const {config,atlas}=packModule(ids,sourceMap());
  const actions=config.actions;
  for (const id of roomIds) {
    actions[id] ??= ["read","wave_seated"].includes(id) && actions.sit ? actions.sit : actions.idle;
  }
  config.atlas="data:image/png;base64,"+atlas.toString("base64");
  return config;
}
