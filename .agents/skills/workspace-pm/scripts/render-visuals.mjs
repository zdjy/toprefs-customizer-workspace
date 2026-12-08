import { realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// Deterministic, offline ink-and-paper diagrams. JSON is the only editable fact source.
const USAGE = 'Usage: node .agents/skills/workspace-pm/scripts/render-visuals.mjs <diagrams.json> <output-directory> [--check]'
export function validateRenderVisualsCliArgs(rawArgs) {
  const args = (Array.isArray(rawArgs) ? rawArgs : []).map(String)
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { help: true, usage: USAGE, checkOnly: false, source: '', destination: '' }
  let checkOnly = false
  const positionalArgs = []
  for (const arg of args) {
    if (arg === '--check') { checkOnly = true; continue }
    if (arg.startsWith('-')) throw new Error(`Unsupported argument: ${arg} (${USAGE})`)
    if (!arg.trim()) throw new Error(`Empty positional argument (${USAGE})`)
    positionalArgs.push(arg)
  }
  if (positionalArgs.length !== 2) throw new Error(USAGE)
  return { help: false, usage: USAGE, checkOnly, source: positionalArgs[0], destination: positionalArgs[1] }
}
function isEntrypoint() {
  if (!process.argv[1]) return false
  const norm = target => { try { return realpathSync(target) } catch { return path.resolve(target) } }
  return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url))
}
if (isEntrypoint()) {
const { help, usage, checkOnly, source, destination } = validateRenderVisualsCliArgs(process.argv.slice(2))
if (help) { console.log(usage); process.exit(0) }
const diagrams = JSON.parse(await fs.readFile(source, 'utf8'))
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
const palette = [ ['#e6edff','#395aa0'], ['#e5f2e9','#39765e'], ['#fff0bd','#92671f'], ['#f7e4ef','#975474'], ['#eee7fb','#73569f'], ['#ffeadb','#a96136'] ]
const ink='#2b3544', muted='#596777', paper='#fffdf7'
const widthOf=(s,size)=>[...String(s)].reduce((n,c)=>n+(c.charCodeAt(0)>255?1:.55),0)*size
function wrap(s,max,size=16){const out=[];let line='';for(const c of String(s)){if(c==='\n'||widthOf(line+c,size)>max){out.push(line);line=''}if(c!=='\n')line+=c}if(line)out.push(line);return out}
const text=(x,y,s,size=16,color=ink,weight=400,extra='')=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" ${extra}>${esc(s)}</text>`
const para=(x,y,s,max,size=16,color=muted,line=24)=>wrap(s,max,size).map((v,i)=>text(x,y+i*line,v,size,color)).join('')
const rect=(x,y,w,h,fill,stroke='none',r=10)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`
function sketch(x,y,w,h,fill=paper,stroke=ink,tape=false){
 const r=10;
 return `<path d="M${x+r} ${y} Q${x+w*.48} ${y-2} ${x+w-r} ${y+1} Q${x+w+1} ${y} ${x+w} ${y+r} L${x+w-1} ${y+h-r} Q${x+w+1} ${y+h+1} ${x+w-r} ${y+h} Q${x+w*.47} ${y+h+2} ${x+r} ${y+h-1} Q${x-1} ${y+h} ${x} ${y+h-r} L${x+1} ${y+r} Q${x} ${y} ${x+r} ${y}Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/><path d="M${x+12} ${y+3} Q${x+w*.5} ${y+1} ${x+w-12} ${y+3} M${x+w-3} ${y+13} L${x+w-4} ${y+h-14}" fill="none" stroke="${stroke}" opacity=".2" stroke-width="1"/>${tape?`<path d="M${x+w/2-30} ${y-6} l58 -3 2 17 -60 3Z" fill="${fill}" stroke="${stroke}" stroke-opacity=".25" opacity=".95"/>`:''}`
}
const sticker=(x,y,n,i=0)=>`<circle cx="${x}" cy="${y}" r="15" fill="${palette[i%6][0]}" stroke="${palette[i%6][1]}" stroke-width="1.5"/>${text(x,y+5,n,14,palette[i%6][1],700,'text-anchor="middle"')}`
function arrow(points,color=muted,dashed=false,headed=true){return `<polyline points="${points.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${dashed?' stroke-dasharray="5 5"':''} ${headed?'marker-end="url(#arrow)"':''}/>`}
function shell(d,W,H,label){return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="title desc" data-generator="workspace-sketch-v3"><title id="title">${esc(d.title)}</title><desc id="desc">${esc(d.subtitle+'。'+d.source+'。'+d.note)}</desc><style>text{font-family:'PingFang SC','Microsoft YaHei',sans-serif}.hand{font-family:'Kaiti SC',STKaiti,'KaiTi','PingFang SC',sans-serif}</style><defs><pattern id="paper" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".7" fill="#deded4"/></pattern><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="context-stroke" stroke-width="1.5" stroke-linecap="round"/></marker></defs>${rect(0,0,W,H,paper,'#e5e2d8',16)}${rect(0,138,W,H-236,'url(#paper)','none',0)}${sketch(30,20,75,26,palette[0][0],palette[0][1])}${text(67,38,'WORKSPACE',13,palette[0][1],700,'text-anchor="middle"')}${text(120,38,d.header||'产品评审手记 / 2026.09',12,muted)}${text(W-30,38,label,13,muted,500,'text-anchor="end"')}${text(32,86,d.title,30,ink,600,'class="hand"')}${text(34,118,d.subtitle,15,muted)}<path d="M32 132 Q${W/2} 136 ${W-32} 132" fill="none" stroke="#cccac0"/>`}
function footer(d,W,H){return `<path d="M30 ${H-88}H${W-30}" stroke="#d8d7cc"/>${para(34,H-61,d.note,W-68,14,muted,20)}${text(34,H-19,d.source,11,muted)}${text(W-34,H-19,'示意 · 待评审',11,muted,400,'text-anchor="end"')}</svg>\n`}
function flow(d){const W=1160,H=946,pos=[[44,200],[420,200],[796,200],[796,425],[420,425],[44,425]],cw=320,ch=154;let s=shell(d,W,H,'工作流 · 正常路径与异常处理');
 s+=text(44,171,'先顺着实线走；遇到异常，再看下面的返回步骤。',15,muted);
 s+=arrow([[366,277],[412,277]])+arrow([[742,277],[788,277]])+arrow([[956,355],[956,413]])+text(976,394,'继续',13,muted)+arrow([[792,502],[746,502]])+arrow([[416,502],[370,502]]);
 for(const[n,a]of d.steps.entries()){const[x,y]=pos[n],[fill,color]=palette[n];s+=`<g data-node-id="step-${n+1}" data-node-box="${x},${y},${cw},${ch}">${sketch(x,y,cw,ch,fill,color,true)}${sticker(x+27,y+30,n+1,n)}${text(x+53,y+35,a.role,13,color,600)}${text(x+22,y+80,a.title,23,ink,600,'class="hand"')}${para(x+22,y+114,a.detail,cw-44,16,muted)}</g>`}
 s+=text(44,634,'遇到这些情况怎么办？',23,ink,600,'class="hand"');
 for(const[i,b]of d.branches.entries()){const x=44+i*550,y=660;s+=sketch(x,y,522,177,'#fff9ef','#af7645')+text(x+20,y+30,`第 ${b.from+1} 步发生：${b.title}`,18,'#874f23',600)+para(x+20,y+65,b.detail,475,16)+arrow([[x+23,y+94],[x+23,y+123],[x+57,y+123]],'#af7645',true)+para(x+71,y+128,`${b.returnLabel} → 第 ${b.to+1} 步「${d.steps[b.to].title}」`,429,15,'#874f23',22)}
 return s+footer(d,W,H)
}
function screen(d){const W=1160,H=900;let s=shell(d,W,H,'页面示意 · 彩色手绘 / 组件标注');
 s+=sketch(34,161,778,602,'#fff','#536277')+rect(38,165,770,40,'#f0f2f3','none',6);
 for(let i=0;i<3;i++)s+=`<circle cx="${56+i*16}" cy="184" r="4" fill="${palette[i][1]}" opacity=".6"/>`;
 s+=text(117,188,'WORKSPACE / '+d.title,13,muted)+text(60,242,d.title,23,ink,600,'class="hand"')+text(60,269,'示例内容 · 组件位置与关键操作',13,muted);
 const colors=palette;
 const field=(i,x,y,w=692,h=63)=>{const f=d.fields[i];return `${text(x,y,f.label,14,muted,500)}${sketch(x,y+13,w,h,colors[i][0],colors[i][1])}${para(x+16,y+40,f.value,w-35,17,ink,25)}`};
 const layout=d.layout;
 if(layout==='editor'){
   s+=sketch(60,296,205,359,colors[0][0],colors[0][1])+text(78,328,'内容目录',17,ink,600);
   for(const[i,label]of ['第1章 · 从需求开始','✓ 01 明确用户任务','▶ 02 做出第一版','＋ 新增课节','↕ 调整顺序'].entries())s+=text(77,371+i*47,label,15,i===2?colors[0][1]:ink,i===2?650:400);
   s+=text(289,318,'课节编辑 · 第2节',19,ink,600)+text(289,350,'名称 *',14,muted)+sketch(289,360,467,43,'#fff',colors[1][1])+text(303,388,'做出第一版可体验作品',16,ink);
   s+=text(289,432,'视频资产 *',14,muted)+sketch(289,442,467,78,colors[1][0],colors[1][1])+text(305,471,'first-version.mp4 · 处理完成',16,ink)+text(305,501,'替换资产 / 查看预览',14,colors[1][1]);
   s+=sketch(290,544,22,22,'#fff',colors[2][1])+text(323,562,'允许试看（仅授权本课节）',15,ink)+text(289,600,'交付安排',14,muted)+para(289,628,d.fields[2].value,463,16,ink,23);
   s+=sketch(61,682,695,53,colors[3][0],colors[3][1])+text(78,715,'检查：资格 / 内容 / 退款政策',15,ink)+text(522,715,'保存草稿   预览   提交审核',15,colors[3][1],600);
 }else if(['form','onboarding'].includes(layout)){
   s+=rect(60,288,692,36,'#f4f3ed','none',7)+text(75,312,'页面结构示意 · 完整字段、校验和反馈见正文',14,muted);
   for(let i=0;i<4;i++)s+=field(i,64,352+i*86,690,i===3?48:49);
 }else if(['home','catalog','community'].includes(layout)){
   s+=sketch(60,296,696,78,colors[0][0],colors[0][1])+text(80,322,d.fields[0].label,14,colors[0][1],600)+para(80,351,d.fields[0].value,650,17,ink);
   s+=field(1,62,410,691,50);
   for(let i=2;i<4;i++){let x=62+(i-2)*354;s+=sketch(x,512,336,166,colors[i][0],colors[i][1],true)+text(x+20,548,d.fields[i].label,19,ink,600)+para(x+20,583,d.fields[i].value,294,17,ink,29)}
   s+=text(62,721,'打开详情 → 了解内容 → 选择下一步',15,muted);
 }else if(['detail','purchase','learning'].includes(layout)){
   s+=sketch(60,298,431,240,colors[0][0],colors[0][1])+text(80,332,d.fields[0].label,16,colors[0][1],600)+para(80,377,d.fields[0].value,389,20,ink,32);
   if(layout==='learning'){s+=`<circle cx="275" cy="455" r="25" fill="#fff" stroke="${colors[0][1]}" stroke-width="1.6"/><path d="M269 443L285 455L269 467Z" fill="${colors[0][1]}"/>`+`<path d="M82 510H468" stroke="#b5c6e9" stroke-width="4"/><path d="M82 510H252" stroke="${colors[0][1]}" stroke-width="4"/>`+text(85,530,'12:30 / 28:00',11,muted)}
   s+=field(1,514,312,242,189);
   s+=field(2,62,574,692,47)+field(3,62,670,692,43);
 }else if(layout==='chat'){
   s+=sketch(60,295,178,418,'#f4f3ed','#abb1b4')+text(80,330,'本次会话',17,ink,600)+para(80,370,'社区规则\n我的订单\n提交工单',142,15,muted,31);
   for(let i=0;i<4;i++){const x=i%2?289:257; s+=sketch(x,297+i*106,756-x,84,colors[i][0],colors[i][1])+text(x+14,321+i*106,d.fields[i].label,13,colors[i][1],600)+para(x+14,349+i*106,d.fields[i].value,756-x-30,16,ink,23)}
 }else{
   s+=field(0,62,306,692,48);
   s+=sketch(62,402,694,274,'#fff','#9aa5b0')+rect(64,404,690,40,'#edf1f4','none',6)+text(82,431,'项目 / 状态',14,muted)+text(483,431,'内容与可用操作',14,muted);
   for(let i=1;i<4;i++){const y=467+(i-1)*75;s+=rect(65,y-14,688,67,colors[i][0],'none',3)+text(82,y+13,d.fields[i].label,16,ink,600)+para(269,y+7,d.fields[i].value,463,16,ink,24)}
   s+=text(65,719,'查看明细  ·  重要操作先核对，再确认',15,muted);
 }
 s+=text(854,191,'评审时看这三处',22,ink,600,'class="hand"');
 for(let i=0;i<3;i++){const y=233+i*159,[fill,color]=palette[i];s+=sketch(847,y,277,133,fill,color,true)+sticker(868,y+27,i+1,i)+para(890,y+32,d.notes[i],212,18,ink,28);s+=sticker(794,250+i*203,i+1,i)}
 s+=para(853,739,'使用示意，不等于完整可点击页面。\n全部字段与状态见同页功能表。',266,14,muted,22);
 return s+footer(d,W,H)
}
function legacy(d){const W=1120,H=d.height+70,X=x=>x+40,Y=y=>y+24;let s=shell(d,W,H,d.id==='scope-map'?'范围脑图 · 从用户任务出发':'业务逻辑 · 条件与返回路径');const nodes=new Set(d.nodes.map(n=>n.id));if(nodes.size!==d.nodes.length)throw new Error('Duplicate node');
 for(const lane of d.lanes||[]){let[x,y,w,h]=lane.box;s+=sketch(X(x),Y(y),w,h,'#f4f3ec','#d6d2bf')+text(X(x)+16,Y(y)+25,lane.label,15,muted)}
 for(const[i,e]of(d.edges||[]).entries()){if(!nodes.has(e.from)||!nodes.has(e.to))throw new Error('Broken edge');const color=palette[i%6][1];let p=e.points.map(([x,y])=>[X(x),Y(y)]);if(d.id==='scope-map'){const n=d.nodes.find(n=>n.id===e.to),c=d.nodes.find(n=>n.id==='center'),left=n.box[0]<c.box[0],sx=X(c.box[0]+(left?0:c.box[2])),sy=Y(c.box[1]+c.box[3]/2),tx=X(n.box[0]+(left?n.box[2]:0)),ty=Y(n.box[1]+n.box[3]/2);s+=`<path d="M${sx} ${sy}C${(sx+tx)/2} ${sy} ${(sx+tx)/2} ${ty} ${tx} ${ty}" fill="none" stroke="${color}" stroke-width="2.3"/>`}else s+=arrow(p,color,e.dashed,e.arrow!==false);
 if(e.label){const x=X(e.at[0]),y=Y(e.at[1]),w=widthOf(e.label,13)+14;s+=rect(x-7,y-16,w,23,paper,'none',4)+text(x,y,e.label,13,color,500)}}
 for(const[i,n]of d.nodes.entries()){const[ox,oy,w,h]=n.box,x=X(ox),y=Y(oy),[fill,color]=palette[i%6];s+=`<g data-node-id="${n.id}" data-node-box="${x},${y},${w},${h}">${sketch(x,y,w,h,n.warn?'#fff0db':fill,n.warn?'#a56a32':color,true)}`;let titleLines=wrap(n.title,w-34,20),yy=y+32;for(const a of titleLines){s+=text(x+18,yy,a,20,ink,650,'class="hand"');yy+=25}yy+=7;let ls=(n.lines||[]).flatMap(a=>wrap(a,w-36,15));if(yy+ls.length*21>y+h+5)throw new Error(`Node overflow: ${d.id}/${n.id}`);for(const a of ls){s+=text(x+18,yy,a,15,muted);yy+=21}s+='</g>'}
 return s+footer(d,W,H)
}
async function output(file,content){if(checkOnly){if(await fs.readFile(file,'utf8')!==content)throw new Error(`Stale visual output: ${file}`)}else await fs.writeFile(file,content)}
if(!checkOnly)await fs.mkdir(path.join(destination,'sources'),{recursive:true})
const ids=new Set()
for(const d of diagrams){
 if(d.kind==='workflow'&&(d.steps?.length!==6||d.branches?.length!==2||d.branches.some(b=>![b.from,b.to].every(n=>Number.isInteger(n)&&n>=0&&n<6))))throw new Error(`Invalid workflow shape: ${d.id}`)
 if(d.kind==='screen'&&(d.fields?.length!==4||d.notes?.length!==3))throw new Error(`Invalid screen shape: ${d.id}`)
 if(!/^[a-z][a-z0-9-]+$/.test(d.id)||ids.has(d.id))throw new Error('Invalid diagram ID');ids.add(d.id);const svg=d.kind==='workflow'?flow(d):d.kind==='screen'?screen(d):legacy(d);await output(path.join(destination,`${d.id}.svg`),svg);
 let m=`%% ${d.title}\n%% ${d.source}\n%% ${d.note}\nflowchart TB\n`,quote=v=>String(v).replaceAll('"','&quot;');
 if(d.kind==='workflow'){d.steps.forEach((n,i)=>m+=`  s${i+1}["${quote(n.role+'：'+n.title+'<br/>'+n.detail)}"]\n`);d.steps.slice(1).forEach((_,i)=>m+=`  s${i+1} --> s${i+2}\n`);d.branches.forEach((n,i)=>m+=`  s${n.from+1} -.-> b${i}["${quote(n.title+'<br/>'+n.detail)}"]\n  b${i} -->|"${quote(n.returnLabel)}"| s${n.to+1}\n`)}
 else if(d.kind==='screen'){m+='  page["页面结构：'+quote(d.title)+'"]\n';d.fields.forEach((f,i)=>m+=`  page --- f${i}["${quote(f.label+'<br/>'+f.value)}"]\n`)}
 else{for(const n of d.nodes)m+=`  ${n.id}["${quote([n.title,...n.lines||[]].join('<br/>'))}"]\n`;for(const e of d.edges||[])m+=`  ${e.from} ${e.dashed?'-.->':e.arrow===false?'---':'-->'}${e.label?'|"'+quote(e.label)+'"|':''} ${e.to}\n`}
 await output(path.join(destination,'sources',`${d.id}.mmd`),m);
 await output(path.join(destination,'sources',`${d.id}.html`),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.title)}</title><style>body{margin:0;background:${paper}}svg{display:block;width:100%;height:auto}</style>${svg}</html>\n`)
}
console.log(`${checkOnly?'Verified':'Rendered'} ${diagrams.length} colorful sketch SVG/HTML diagrams with matching semantic sources.`)
}
