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
  assert.equal(database.port,27455)
  assert.equal(path.dirname(catalogDir),require('node:os').tmpdir())
  assert.match(path.basename(catalogDir),/^catalog-test-[A-Za-z0-9]{6}$/)
  const db=new (req('pg').Pool)({...database,database:database.name})
  const web='http://127.0.0.1:'+runtime.WEB_PORT
  const api='http://127.0.0.1:'+runtime.API_PORT
  const children=[]
  const checks=state.checks=[]
  const sensitive=/(?:^|\s)[A-Z]:[\\/]|set-cookie|password|bearer\s|postgresql:|catalog-test-[a-z0-9]{6}/i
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
    const posts=[],writes=[],gets=[],sent=[],trace=[]
    page.on('request',r=>{
      if(r.url().endsWith('/v1/exports'))sent.push(r.postDataJSON())
      if(r.url().includes('/v1/exports/')&&r.method()==='GET')gets.push(r.url().split('/').pop())
      if(r.url().includes('/v1/exports'))trace.push(r.method()+' '+(r.url().endsWith('download')?'download':r.method()==='GET'?'status':'create'))
    })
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
    return {page,context,gets,sent,trace,posts,writes,button,act,trigger,effect,dialog,form,add,escape,login,ready}
  }
  const settle=async page=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))
    await page.waitForLoadState('networkidle')
  }
  async function stats(design){
    return (await db.query('select count(j.id)::int jobs,count(distinct j.operation)::int ops,count(distinct r.id)::int revisions,max(r.revision) latest from design_revisions r left join effect_jobs j on j.revision_id=r.id where r.design=$1',[design])).rows[0]
  }
  async function help(page,label,pattern){
    const text=(await page.locator('#unavailable-help').textContent()).trim()
    const linked=await page.locator('[aria-describedby="unavailable-help"]').count()
    const session=await page.context().newCDPSession(page)
    const {nodes}=await session.send('Accessibility.getFullAXTree')
    await session.detach()
    const tree=nodes.filter(n=>!n.ignored&&[n.name?.value,n.description?.value].includes(text)).map(n=>n.role.value)
    record(label+' C1',linked===1&&tree.length>0&&pattern.test(text)&&!text.includes('下载暂未开放'),{text,linked,tree})
  }
  async function prompt(v,accept,version,label){
    const {page,effect,dialog,ready,trace,writes,sent}=v
    const offset=trace.length,ws=writes.length
    const prompts=[]
    const onDialog=async d=>{prompts.push(d.message());await (accept?d.accept():d.dismiss())}
    page.on('dialog',onDialog)
    try{
      await Promise.all([page.waitForEvent('dialog'),effect()])
      if(accept)await ready(version)
      else await dialog.waitFor({state:'hidden'})
      await settle(page)
      const http=trace.slice(offset)
      const success=await dialog.getByText(/已生成/).isVisible()
      const right=prompts.length===1&&prompts[0].includes('第 '+version+' 版')&&prompts[0].includes('未保存')
      record(label,right&&writes.length===ws&&success===accept&&(accept?http.length>0&&sent.at(-1)?.revision===version:http.length===0),{asked:prompts.length,prompt:prompts[0],http,success,writes:writes.slice(ws),revision:sent.at(-1)?.revision})
    }finally{page.off('dialog',onDialog)}
  }
  async function journey(width,height,scheme,stress){
    const {page,context,gets,sent,trace,posts,writes,button,act,trigger,effect,dialog,form,add,escape,login,ready}=await view(width,height,scheme)
    const label=width+'-'+scheme
    try{
      await add()
      await effect()
      await form.waitFor()
      await escape()
      await form.waitFor({state:'hidden'})
      await settle(page)
      await help(page,label,/保存设计并下载效果图。制版资料暂未开放/)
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
      record(label+' layout',!layout.staleHelp&&layout.focus&&layout.overflow===0&&layout.pageOverflow===0&&layout.dark===(scheme==='dark'),layout)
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
      const before=await count(),p0=posts.length,g0=gets.length
      await page.route('**/api/v1/exports/*',r=>r.abort(),{times:1})
      await effect()
      await dialog.getByRole('alert').waitFor()
      const first=(await db.query('select id from effect_jobs where operation=$1',[posts.at(-1)])).rows[0].id
      const done=await terminal(first)
      const design=sent.at(-1).designId
      const priorStats=await stats(design)
      await act(button('重试'))
      await ready(3)
      await settle(page)
      const afterStats=await stats(design)
      const total=await count()-before
      const polls=gets.slice(g0)
      record(label+' poll retry',done.status==='succeeded'&&total===1&&posts.length===p0+1&&polls.length===2&&polls.every(id=>id===first)&&writes.length===3&&JSON.stringify(priorStats)===JSON.stringify(afterStats)&&afterStats.latest===3&&afterStats.revisions===3,{first:done.status,distinctOps:new Set(posts.slice(p0)).size,newJobs:total,posts:posts.length-p0,polls:polls.map(x=>hash(x).slice(0,10)),writes:[...writes],priorStats,afterStats})
      await escape()
      assert.equal((await listed(false)).rowCount,1)
      const v={page,effect,dialog,ready,trace,writes,sent,gets}
      await prompt(v,false,3,label+' delist unseen')
      const enabled=await button('保存设计').isEnabled()
      const edit=page.getByTestId('add-text')
      const available=await edit.isVisible()
      const status=page.getByTestId('save-state')
      const initial=await status.innerText()
      if(available)await add()
      await settle(page)
      const actual=await status.innerText()
      await page.screenshot({path:path.join(__dirname,label+'-after-cancel.png')})
      record(label+' B3 read-only on discovery',!enabled&&!available&&initial.includes('下架'),{enabled,available,initial,actual,layers:await page.getByTestId('layer-count').allTextContents()})
      if(!available){
        await listed(true)
        await act(button('检查上架状态'))
        await page.getByTestId('save-message').filter({hasText:/重新上架/}).waitFor()
        await add()
        await listed(false)
      }
      await effect()
      await page.getByTestId('save-message').filter({hasText:/下架/}).waitFor()
      await dialog.waitFor({state:'hidden'})
      await help(page,label+' delisted',/已保存版本的效果图。制版资料暂未开放/)
      await prompt(v,false,3,label+' known delist cancel')
      await page.screenshot({path:path.join(__dirname,label+'-known.png')})
      await prompt(v,true,3,label+' known delist accept')
      await escape()
      const dirty=await status.innerText()
      const current=await stats(design)
      record(label+' known delist accept state',/下架.*未保存/.test(dirty)&&current.revisions===3&&current.jobs===3,{dirty,writes:[...writes],current})
      await listed(true)
      await act(button('检查上架状态'))
      await page.getByTestId('save-message').filter({hasText:/重新上架/}).waitFor()
      const layers=await page.getByTestId('layer-count').textContent()
      const edited=await status.innerText()
      record(label+' relist',layers.trim()==='4 / 20'&&edited.includes('未保存'),{layers,edited})
      await act(button('保存设计'))
      await page.getByTestId('save-message').filter({hasText:/^已保存$/}).waitFor()
      const docs=(await db.query('select document from design_revisions where design=$1 order by revision',[design])).rows.map(r=>r.document.regions[0].layers)
      record(label+' B2 persisted after relist',docs.length===4&&docs[3].length===4&&JSON.stringify(docs[2])===JSON.stringify(docs[3].slice(0,3)),{counts:docs.map(x=>x.length)})
    }finally{await listed(true);await context.close()}
  }
  async function saved(width){
    const v=await view(width,width===390?844:900,'light')
    await v.add();await v.act(v.button('保存设计'));await v.login()
    await v.page.getByTestId('save-message').filter({hasText:/^已保存$/}).waitFor()
    return v
  }
  async function matrix(width,known,reuse){
    const v=await saved(width)
    const {page,context,effect,ready,escape,add,posts,gets,sent,dialog,act,button}=v
    const label=[width,known?'known':'fresh',reuse?'reuse':'first'].join(' ')
    try{
      if(reuse){await effect();await ready(1);await escape()}
      if(known)await add()
      await listed(false)
      if(known){
        const got=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().includes('/v2/designs/'))
        await effect();const response=await got
        await dialog.waitFor({state:'hidden'})
        record(label+' save refused',response.status()===410&&posts.length===Number(reuse),{status:response.status()})
      }
      await prompt(v,false,1,label+' cancel')
      async function checkLocked(action){
        const status=await page.getByTestId('save-state').innerText()
        const disabled=await button('保存设计').isDisabled()
        const edit=await page.getByTestId('add-text').isVisible()
        const recheck=await button('检查上架状态').isVisible()
        record(label+' B3 '+action,disabled&&!edit&&recheck&&status.includes('下架')&&(!known||status.includes('未保存')),{disabled,edit,recheck,status})
      }
      await checkLocked('cancel')
      if(!known){
        await listed(true)
        await act(button('检查上架状态'))
        await page.getByTestId('save-message').filter({hasText:/重新上架/}).waitFor()
        await listed(false)
      }
      await prompt(v,true,1,label+' accept')
      const design=sent[0].designId
      const data=await stats(design)
      const job=(await db.query('select id,files from effect_jobs where operation=$1',[posts[0]])).rows[0]
      const got=page.waitForEvent('download')
      await act(button('下载正面'))
      const png=fs.readFileSync(await (await got).path())
      const equal=hash(png)===job.files[0].digest
      await escape()
      await dialog.waitFor({state:'hidden'})
      await checkLocked('accept')
      const status=await page.getByTestId('save-state').innerText()
      record(label+' saved only',equal&&data.jobs===1&&data.ops===1&&data.revisions===1&&new Set(posts).size===1&&gets.every(x=>x===job.id)&&(!known||/下架.*未保存/.test(status)),{data,posts:posts.length,reads:gets.length,status,equal,front:hash(png)})
    }finally{await listed(true);await context.close()}
  }
  async function faults(width){
    const v=await saved(width)
    const {page,context,posts,gets,sent,effect,ready,dialog,button,act,escape}=v
    const alert=dialog.getByRole('alert')
    const retry=()=>act(button('重试'))
    const label=width+' faults '
    try{
      await page.route('**/api/v1/exports/*',r=>r.abort(),{times:2})
      await effect();await alert.waitFor()
      await retry();await alert.waitFor()
      const job=(await db.query('select id from effect_jobs where operation=$1',[posts[0]])).rows[0].id
      await terminal(job)
      await retry();await ready(1)
      record(label+' repeat',posts.length===1&&gets.length===3&&gets.every(x=>x===job),{posts:posts.length,gets:gets.length})
      await escape()
      let release,entered
      const blocked=new Promise(resolve=>{release=resolve})
      const fetched=new Promise(resolve=>{entered=resolve})
      await page.route('**/api/v1/exports/*',async route=>{
        const response=await route.fetch();entered(response.status());await blocked;await route.fulfill({response})
      },{times:1})
      await effect()
      const status=await Promise.race([fetched,delay(10000,0)])
      await escape()
      const finished=page.waitForEvent('requestfinished',r=>r.url().endsWith(job))
      release();await finished;await settle(page)
      record(label+' late',status===200&&!await dialog.isVisible()&&posts.length===1,{status,visible:await dialog.isVisible(),creates:posts.length})
      await effect();await ready(1)
      fs.unlinkSync(path.join(catalogDir,'effects',job,'overview.png'))
      const broken=page.waitForResponse(r=>r.url().endsWith('/download'))
      await act(button('下载正面'));await alert.waitFor()
      const failed=(await row(job)).status
      const hidden=!await button('下载正面').isVisible()
      await retry();await alert.filter({hasText:/未生成/}).waitFor();await settle(page)
      const msg=await alert.innerText()
      record(label+' confirmed failed',failed==='failed'&&hidden&&(await broken).status()===503&&posts.length===1&&msg.includes('未生成'),{msg,failed,hidden,creates:posts.length})
      await retry();await ready(1)
      const data=await stats(sent[0].designId)
      record(label+' regenerate',posts.length===2&&data.jobs===2&&data.ops===2&&data.revisions===1,{data,creates:posts.length})
      const headers={origin:web,'X-Mall-Action':'same-origin'}
      const url=web+'/api/v1/session'
      const logout=await context.request.delete(url,{headers})
      const login='demo-b'
      const other=await context.request.post(url,{headers,data:{login,password:login+'-test'}})
      const blockedDownload=page.waitForResponse(r=>r.url().endsWith('/download'))
      let downloads=0
      page.on('download',()=>downloads++)
      await act(button('下载正面'));await alert.waitFor()
      const denied=await blockedDownload
      await retry();await dialog.waitFor({state:'hidden'});await settle(page)
      const notice=await page.getByTestId('save-message').innerText()
      record(label+' switch',logout.ok()&&other.ok()&&!downloads&&!denied.ok()&&posts.length===2&&notice.includes('原账号'),{logout:logout.status(),login:other.status(),http:denied.status(),notice,downloads,noStore:denied.headers()['cache-control']})
    }finally{await context.close()}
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
    for(const width of [1280,390]){
      for(const known of [false,true])for(const reuse of [false,true])await scenario('matrix '+[width,known,reuse],()=>matrix(width,known,reuse))
      await scenario('faults '+width,()=>faults(width))
    }
    state.step='done'
    save()
  }finally{
    await browser?.close()
    for(const p of children) await stop(p)
    await db.end()
  }
}
if(require.main===module){
  assert(process.send)
  const root=process.cwd(),runtime=process.env,state={}
  const req=require('node:module').createRequire(path.join(root,'package.json'))
  const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('hex')
  const save=()=>process.send(state)
  module.exports({root,req,runtime,state,save,hash}).catch(e=>{
    process.exitCode=2
    state.abort={error:e.code||e.name,lines:e.stack.match(/accept\.cjs:\d+/g)}
  }).finally(save)
}

