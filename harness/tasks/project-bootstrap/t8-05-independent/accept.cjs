const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const delay = require('node:timers/promises').setTimeout

module.exports = async function accept({root,req,runtime,state,save,hash}) {
  const {chromium}=req('@playwright/test')
  const sharp=req('sharp')
  const config = Object.fromEntries(Object.entries(runtime).map(([key,value])=>[key,String(value)]))
  const {database,catalogDir}=req('./apps/api/dist/config/env.js').loadApiSettings(config)
  assert.equal(database.host,'127.0.0.1')
  assert.equal(database.name,'customizer_test')
  assert.equal(database.port,24455)
  assert.equal(path.dirname(catalogDir),require('node:os').tmpdir())
  assert.match(path.basename(catalogDir),/^catalog-test-[A-Za-z0-9]{6}$/)
  const db=new (req('pg').Pool)({...database,database:database.name})
  const web='http://127.0.0.1:'+runtime.WEB_PORT
  const api='http://127.0.0.1:'+runtime.API_PORT
  const children=[]
  const checks=state.checks=[]
  const sensitive=/[A-Z]:[\/]|set-cookie|password|bearer\s|postgresql:|catalog-test-extra/i
  state.logFlags=0
  function record(name,ok,details){
    checks.push({name,ok,details})
    if(!ok) process.exitCode=1
    save()
    console.log(name,ok,JSON.stringify(details)?.slice(0,250))
  }
  async function scenario(name,fn){
    state.step=name
    save()
    try{await fn()}catch(e){
      record(name,false,{error:e.code||e.name,lines:e.stack.split('\n').map(line=>line.match(/accept\.cjs:\d+/)?.[0]).filter(Boolean),status:e.httpStatus})
    }
  }
  async function start(cwd,args,url){
    const p=spawn(process.execPath,args,{cwd,env:runtime,stdio:['ignore','pipe','pipe']})
    children.push(p)
    for(const stream of [p.stdout,p.stderr]) stream.on('data',buf=>{if(sensitive.test(String(buf))) state.logFlags++})
    for(let i=0;i<100 && p.exitCode===null;i++){
      if(await fetch(url).then(r=>r.ok).catch(()=>false)) return p
      await delay(150)
    }
    throw Error('start')
  }
  async function stop(p){
    if(p.exitCode!==null||p.signalCode) return
    const done=once(p,'exit')
    p.kill('SIGKILL')
    await done
  }
  const boot=()=>start(root,['apps/api/dist/main.js'],api+'/api/health')
  const count=async()=>Number((await db.query('select count(*) from effect_jobs')).rows[0].count)
  const row=async id=>(await db.query('select status, files from effect_jobs where id=$1',[id])).rows[0]
  async function terminal(id){
    for(let i=0;i<200;i++){
      const j=await row(id)
      if(['failed','succeeded'].includes(j?.status)) return j
      await delay(200)
    }
    throw Error('timeout')
  }
  const listed=value=>db.query("update products set listed=$1 where external='1' and source='tmart-local'",[value])
  let browser,server
  async function view(width,height,scheme){
    const touch=width<1000
    const context=await browser.newContext({viewport:{width,height},hasTouch:touch,colorScheme:scheme,acceptDownloads:true})
    const page=await context.newPage()
    page.setDefaultTimeout(9000)
    await page.route('**/*',r=>r.request().url().startsWith(web+'/')?r.continue():r.abort())
    const posts=[],writes=[]
    page.on('request',r=>{
      if(r.method()==='GET') return
      if(r.url().endsWith('/v1/exports')) posts.push(r.postDataJSON().operationId)
      if(/\/v2\/designs(\/|$)/.test(r.url())) writes.push(r.method())
    })
    await page.goto(web+'/editor/1?variant=1')
    const button=name=>page.getByRole('button',{name,exact:true})
    const act=loc=>touch?loc.tap():loc.press('Enter')
    const trigger=button('下载')
    const effect=async()=>{await act(trigger);await act(button('下载效果图'))}
    const dialog=page.getByRole('dialog',{name:'下载效果图'})
    const form=page.getByRole('dialog',{name:'登录后继续'})
    const add=()=>act(page.getByTestId('add-text'))
    const escape=()=>page.keyboard.press('Escape')
    async function login(){
      const name='demo-a'
      await form.getByLabel('RefOne 账号',{exact:true}).fill(name)
      await form.getByLabel('密码',{exact:true}).fill(name+'-test')
      await act(form.getByRole('button',{name:'登录',exact:true}))
    }
    const ready=version=>dialog.getByText('已生成第 '+version+' 版',{exact:false}).waitFor({timeout:40000})
    return {page,context,posts,writes,button,act,trigger,effect,dialog,form,add,escape,login,ready}
  }
  async function journey(width,height,scheme,stress){
    const {page,context,posts,writes,button,act,trigger,effect,dialog,form,add,escape,login,ready}=await view(width,height,scheme)
    const label=width+'-'+scheme
    try{
      await add()
      await effect()
      await form.waitFor()
      await escape()
      await form.waitFor({state:'hidden'})
      record(label+' cancel',!writes.length&&!posts.length,{focus:await trigger.evaluate(e=>e===document.activeElement)})
      await effect()
      await login()
      await ready(1)
      const layout=await dialog.evaluate(d=>({
        focus:d.contains(document.activeElement),scroll:d.scrollHeight-d.clientHeight,overflow:d.scrollWidth-d.clientWidth,
        pageOverflow:document.documentElement.scrollWidth-innerWidth,
        buttons:[...d.querySelectorAll('button')].map(b=>[b.offsetWidth,b.offsetHeight]),
        dark:matchMedia('(prefers-color-scheme:dark)').matches,
        staleHelp:document.body.innerText.includes('下载暂未开放')
      }))
      record(label+' layout',layout.focus&&layout.overflow===0&&layout.pageOverflow===0&&layout.dark===(scheme==='dark'),layout)
      record(label+' target44',layout.buttons.every(([w,h])=>w>=44&&h>=44))
      await dialog.screenshot({path:path.join(__dirname,label+'.png')})
      for(const [i,key] of ['正面','背面','多面总览'].entries()){
        const got=page.waitForEvent('download')
        await act(button('下载'+key))
        const file=await got
        const png=fs.readFileSync(await file.path())
        const image=sharp(png,{failOn:'warning'})
        const m=await image.metadata()
        const raw=await image.removeAlpha().raw().toBuffer()
        record(label+' '+key,m.format==='png'&&m.space==='srgb'&&m.hasProfile&&Math.max(m.width,m.height)===(i===2?4096:2048)&&raw.length===3*m.width*m.height,{size:[m.width,m.height],sha256:hash(png),icc:hash(m.icc),name:file.suggestedFilename()})
      }
      await escape()
      await dialog.waitFor({state:'hidden'})
      record(label+' focus after Escape',await trigger.evaluate(e=>e===document.activeElement))
      await effect()
      await ready(1)
      record(label+' reuse',new Set(posts).size===1&&writes.length===1,{posts:posts.length,unique:new Set(posts).size,writes:[...writes]})
      await escape()
      if(!stress) return
      await add()
      await page.route('**/api/v2/designs/*',async r=>{const saved=await r.fetch();state.lostSaveStatus=saved.status();await r.abort()},{times:1})
      await page.route('**/api/v1/design-operations/*',r=>r.abort(),{times:1})
      const prior=posts.length
      await effect()
      await page.getByTestId('save-message').filter({hasText:/结果待确认/}).waitFor()
      record(label+' uncertain save',state.lostSaveStatus===200&&posts.length===prior)
      await effect()
      await ready(2)
      record(label+' resolved once',posts.length===prior+1&&writes.length===2,{writes:[...writes]})
      await escape()
      await add()
      const before=await count()
      await page.route('**/api/v1/exports/*',r=>r.abort(),{times:1})
      await effect()
      await dialog.getByRole('alert').waitFor()
      const first=(await db.query('select id from effect_jobs where operation=$1',[posts.at(-1)])).rows[0].id
      const done=await terminal(first)
      await act(button('重试'))
      await ready(3)
      const total=await count()-before
      record(label+' poll retry',total===1,{first:done.status,distinctOps:new Set(posts.slice(-2)).size,newJobs:total,writes:[...writes]})
      await escape()
      assert.equal((await listed(false)).rowCount,1)
      let asked=0
      page.on('dialog',async d=>{asked++;await d.dismiss()})
      const old=posts.length
      await effect()
      await page.waitForTimeout(1000)
      record(label+' delist unseen',asked===1&&posts.length===old,{asked,posts:posts.length-old,success:await dialog.getByText(/已生成/).isVisible()})
      await escape()
      await add()
      await effect()
      await page.getByTestId('save-message').filter({hasText:/下架/}).waitFor()
      const priorAsk=asked
      const priorPosts=posts.length
      await effect()
      record(label+' known delist cancel',asked===priorAsk+1&&posts.length===priorPosts)
      page.removeAllListeners('dialog')
      page.once('dialog',d=>d.accept())
      await effect()
      await ready(3)
      record(label+' known delist accept',await page.getByTestId('save-state').filter({hasText:/未保存/}).count()===1,{writes:[...writes]})
    }finally{await listed(true);await context.close()}
  }
  async function pixels(){
    const context=await browser.newContext()
    const client=context.request
    const headers={origin:web,'X-Mall-Action':'same-origin'}
    const call=(url,data,method=data?'POST':'GET')=>client.fetch(web+'/api/'+url,{method,headers,data})
    async function body(url,data,method){
      const res=await call(url,data,method)
      if(res.status()!==200) throw Object.assign(Error('http'),{httpStatus:res.status()})
      const envelope=await res.json()
      assert(envelope.ok)
      return envelope.data
    }
    async function signin(){
      const login='demo-b'
      const customer=await body('v1/session',{login,password:login+'-test'})
      headers['X-Expected-Account']=customer.id
    }
    await signin()
    const {emptyEditorDocument,newTextLayer}=req('@toprefs-customizer/design-core')
    const opened=await body('v2/editing-contexts',{productId:'1',variantId:'1'})
    const doc=emptyEditorDocument(opened.context)
    async function asset(rgb){
      const id=randomUUID()
      const data=await sharp(Buffer.from(rgb.flat()),{raw:{width:2,height:2,channels:3}}).png().toBuffer()
      await body('v1/design-assets/'+id,data)
      return id
    }
    const red=[255,0,0],blue=[0,0,255],green=[0,255,0],yellow=[255,255,0]
    const solid=await asset([red,red,red,red])
    const quad=await asset([blue,green,yellow,red])
    const layer=(id,assetId,xMm,yMm,widthMm,heightMm,opts={})=>({id,kind:'image',assetId,xMm,yMm,widthMm,heightMm,rotationDeg:0,flipX:false,flipY:false,opacity:1,...opts})
    doc.regions[0].layers.push(layer('base',solid,10,20,80,40),layer('top',quad,10,20,20,20,{flipX:true,rotationDeg:90}))
    doc.regions[1].layers.push(layer('over',quad,0,0,40,30,{opacity:0.5}))
    doc.regions[2].layers.push({...newTextLayer('mark'),text:'测试',color:'#ff00ff'})
    const draft={document:doc,contextId:opened.contextId,expectedRevision:0,operationId:randomUUID()}
    const {designId}=await body('v2/designs',draft)
    const request={purpose:'effect',designId,revision:1,operationId:randomUUID()}
    const jobs=await Promise.all([body('v1/exports',request),body('v1/exports',request)])
    const id=jobs[0].jobId
    const url='v1/exports/'+id
    const active=(await row(id)).status
    const change={...draft,expectedRevision:1,operationId:randomUUID(),document:emptyEditorDocument(opened.context)}
    await body('v2/designs/'+designId,change,'PUT')
    const conflict=await call('v2/designs/'+designId,{...change,operationId:randomUUID()},'PUT')
    record('overlap',jobs[1].jobId===id&&['queued','running'].includes(active)&&conflict.status()===409,{active,stale:conflict.status()})
    const files=(await terminal(id)).files
    const get=async(route,key)=>{
      const res=await call(route+'/download',{key})
      assert.equal(res.status(),200)
      assert.match(res.headers()['cache-control'],/no-store/)
      const image=sharp(await res.body(),{failOn:'warning'})
      const meta=await image.metadata()
      const rgb=await image.removeAlpha().raw().toBuffer()
      return {rgb,w:meta.width,h:meta.height,icc:hash(meta.icc),srgb:meta.space==='srgb'}
    }
    const [front,back,overview]=await Promise.all(files.map(f=>get(url,f.key)))
    const source=path.join(root,'fixtures/mock/mall/tmart/images/001-variant-1.png')
    const src=await sharp(source).metadata()
    const {w,h}=front
    record('aspect + icc',Math.abs(w-src.width*h/src.height)<=1&&overview.w===w*2&&overview.h===h&&[front,back,overview].every(x=>x.srgb&&x.icc===front.icc),{src:[src.width,src.height],face:[w,h],overview:[overview.w,overview.h],icc:front.icc})
    const scale=Math.min(w,h)/220
    function sample(x,y){
      const i=(Math.round(h/2+y*scale)*w+Math.round(w/2+x*scale))*3
      return [...front.rgb.subarray(i,i+3)]
    }
    for(const [x,y,expected] of [[30,10,red],[-38,-18,red],[-22,-18,green],[-38,-2,yellow],[-22,-2,blue],[-17,-12,[127,0,128]],[17,-12,[127,128,0]],[-17,12,[255,128,0]]]){
      const actual=sample(x,y)
      record(`at ${x},${y}`,actual.every((v,i)=>Math.abs(v-expected[i])<=4),{actual,expected})
    }
    let letters=0,unexpected=0,overviewDiff=0
    const later=await body('v1/exports',{...request,revision:2,operationId:randomUUID()})
    await terminal(later.jobId)
    const blank=await get('v1/exports/'+later.jobId,'face-0')
    const reference=await sharp(source).resize(w,h).flatten({background:doc.color}).removeAlpha().raw().toBuffer()
    let backgroundDiff=0
    for(let y=0;y<h;y++) for(let x=0;x<w;x++){
      const i=(y*w+x)*3
      const u=(x-w/2)/scale,v=(y-h/2)/scale
      if(u<-20&&u>-47&&v<-22&&v>-37&&back.rgb[i]>245&&back.rgb[i+1]<10&&back.rgb[i+2]>245) letters++
      for(let c=i;c<i+3;c++){
        if((Math.abs(u)>41||Math.abs(v)>21)&&front.rgb[c]!==blank.rgb[c]) unexpected++
        if(Math.abs(blank.rgb[c]-reference[c])>3) backgroundDiff++
        if(overview.rgb[c+y*w*3]!==front.rgb[c]||overview.rgb[c+(y+1)*w*3]!==back.rgb[c]) overviewDiff++
      }
    }
    record('background, guides, text, revision, overview',letters>100&&!unexpected&&!overviewDiff&&!backgroundDiff,{letters,unexpected,overviewDiff,backgroundDiff,sha:[front,back,overview,blank].map(f=>hash(f.rgb))})
    await sharp(front.rgb,{raw:{width:w,height:h,channels:3}}).extract({left:Math.floor(w/2-42*scale),top:Math.floor(h/2-22*scale),width:Math.floor(84*scale),height:Math.floor(44*scale)}).resize(420).png().toFile(path.join(__dirname,'layers.png'))
    const dir=key=>path.join(catalogDir,'effects',key)
    fs.unlinkSync(path.join(dir(id),'overview.png'))
    const status=(await body(url)).status
    const missing=await call(url+'/download',{key:'face-0'})
    const failed=await body(url)
    record('missing sibling',missing.status()===503&&failed.status==='failed'&&!failed.files.length&&!fs.existsSync(dir(id)),{beforeDownload:status,http:missing.status(),after:failed.status})
    const retry=()=>body('v1/exports',{...request,revision:2,operationId:randomUUID()})
    const interrupted=await retry()
    for(let i=0;i<100&&!fs.existsSync(path.join(dir(interrupted.jobId),'input.json'));i++) await delay(15)
    const staged=fs.existsSync(path.join(dir(interrupted.jobId),'input.json'))
    await stop(server)
    server=await boot()
    await signin()
    const recovered=await body('v1/exports/'+interrupted.jobId)
    const next=await retry()
    const success=await terminal(next.jobId)
    record('kill after stage + restart',staged&&recovered.status==='failed'&&!fs.existsSync(dir(interrupted.jobId))&&success.status==='succeeded',{staged,after:recovered.status,retry:success.status})
    await context.close()
  }
  try{
    server=await boot()
    await start(path.join(root,'apps/web'),[path.join(root,'node_modules/vite/bin/vite.js'),'preview','--port',String(runtime.WEB_PORT),'--strictPort','--bypass-lock'],web)
    browser=await chromium.launch({channel:'chrome'})
    state.chrome=browser.version()
    await scenario('pixel',pixels)
    for(const [w,h] of [[1280,900],[390,844],[320,640],[844,390]]){
      for(const scheme of ['light','dark']) await scenario('journey '+w+' '+scheme,()=>journey(w,h,scheme,w===1280&&scheme==='light'||w===390&&scheme==='dark'))
    }
    state.step='done'
    save()
  }finally{
    await browser?.close()
    for(const p of children) await stop(p)
    await db.end()
  }
}

