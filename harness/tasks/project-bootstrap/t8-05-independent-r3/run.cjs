// Run from the workspace root with Node 22. No dependency installation.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const cp = require('node:child_process')
const assert = require('node:assert/strict')
const net = require('node:net')
const { createRequire } = require('node:module')
const from = path.resolve('../toprefs-customizer-app/.worktrees/t8-effect-export')
const hash = data => crypto.createHash('sha256').update(data).digest('hex')
const git = (...args) => cp.execFileSync('git',args,{cwd:from,encoding:'utf8'}).trim()
const digest = root => Object.fromEntries(files.map(k=>[k,hash(fs.readFileSync(path.join(root,k)))]))
const files = git('ls-files','-co','--exclude-standard','-z').split('\0').filter(Boolean).sort()
const source = digest(from)
const original = require(path.join(from,'.local-preview/t8-base.json'))
const delta = require(path.join(from,'.local-preview/t8-diff.json')).concat('tests/e2e/design-tmart.spec.ts').sort()
assert.equal(Object.keys(original).length,306)
assert.equal(files.length,316)
assert.equal(delta.length,19)
assert.equal(git('branch','--show-current'),'wt/t8-effect-export')
assert.equal(git('rev-parse','HEAD'),'c05fdd10b9fa51da778b84c1c9fa79403608195c')
assert.deepEqual(files.filter(k=>source[k]!==original[k]),delta)
assert.deepEqual(Object.keys(original).filter(k=>!source[k]),[])
const snapshot = hash(JSON.stringify(source))
const red = process.argv.includes('--red')
assert.equal(snapshot,red?'a9cc453a7a7c301388d7b8206d5855fdfe347f8ef92362b6f2da4689176e9b64':'4b755720448269782531b99ceee62c3ff0c96a37a8463c57417348fd0d5c3170')
const root = fs.mkdtempSync(path.join(os.tmpdir(),'t8r3-'))
const project = 'toprefs-customizer-t8r3-'+crypto.randomBytes(5).toString('hex')
const ports = {API_PORT:27351,WEB_PORT:27352,API_DEGRADED_PORT:27353,WEB_DEGRADED_PORT:27354,TEST_DB_PORT:27355,CLOSED_DB_PORT:27356,DB_PORT:27357}
const env = {...process.env,...ports,COMPOSE_PROJECT_NAME:project,PLAYWRIGHT_CHANNEL:'chrome',npm_config_offline:'true',DB_HOST:'127.0.0.1'}
for(const key of ['DATABASE_URL','DB_PASSWORD','DB_USER','DB_NAME','PRODUCT_STORAGE_DIR','CONTROL_CHECK_DIR','NODE_OPTIONS','NODE_PATH','ENABLE_PRODUCT_CATALOG','ENABLE_MALL_MOCK','ENABLE_TECHNICAL_CHECKS','DOCKER_HOST']) delete env[key]
const docker = (...args)=>cp.execFileSync('docker',args,{cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
const network = project+'_default'
const state = {baseline:Object.keys(original).length,deltaHashes:Object.fromEntries(delta.map(k=>[k,source[k]])),snapshot,ports,project,files:files.length,delta,lock:source['package-lock.json'],node:process.version,commands:[]}
const extra = process.argv.includes('--extra')
const save = ()=>fs.writeFileSync(path.join(__dirname,red?'red.json':extra?'extra.json':'suite.json'),JSON.stringify(state,null,2)+'\n')
function test(name) {
  const result=cp.spawnSync('npm run '+name,{shell:true,cwd:root,env,encoding:'utf8'})
  const text=(result.stdout+'\n'+result.stderr).replace(/\x1B\[[0-9;]*m/g,'')
  const totals=text.match(/\b\d+ (?:passed|failed|skipped)\b|# (?:pass|fail) \d+|error TS\d+|场景 [\w/-]+ 通过|(?:EADDRINUSE|ENOENT|EPERM|ETIMEDOUT|TimeoutError|Docker 操作失败|address pools|Cannot find module|executable doesn't exist)/gi)||[]
  state.commands.push({command:'npm run '+name,exit:result.status,totals,diagnostic:result.status?text.split(String.fromCharCode(10)).filter(line=>/Expected substring|Received string|effect-export.spec.ts:d+:d+|error TS|Expected:|Received:/.test(line)).map(line=>line.replace(/^.*effect-export.spec.ts:/,'effect-export.spec.ts:').trim()).slice(0,15):undefined})
  if(result.status!==0) process.exitCode=1
  save()
  console.log(name,result.status,totals)
}
async function main(){
  if(extra) for(const key of Object.keys(ports)) env[key]=ports[key]+=100
  for(const port of Object.values(ports)) await new Promise((ok,no)=>{
    const server=net.createServer().once('error',no).listen(port,'127.0.0.1',()=>server.close(ok))
  })
  const endpoint = docker('context','inspect','--format','{{.Endpoints.docker.Host}}')
  assert(endpoint.startsWith('unix:///') || endpoint.startsWith('npipe:////./pipe/'))
  docker('image','inspect','postgres:18-alpine','--format','{{.Id}}')
  assert.equal(docker('ps','-aq','--filter','label=com.docker.compose.project='+project),'')
  assert.equal(docker('network','ls','-q','--filter','name='+network),'')
  for(const file of files){
    const dest=path.join(root,file)
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.copyFileSync(path.join(from,file),dest)
  }
  assert.deepEqual(digest(root),source)
  cp.execFileSync('git',['init','-q'],{cwd:root})
  cp.execFileSync('git',['add','--intent-to-add','--','.'],{cwd:root,stdio:'ignore'})
  const lock=require(path.join(root,'package-lock.json')).packages
  const folders=['node_modules',...Object.keys(lock).filter(k=>k&&!k.includes('node_modules')).map(k=>k+'/node_modules')]
  for(const folder of folders){
    const src=path.join(from,folder)
    if(!fs.existsSync(src)) continue
    assert(!fs.lstatSync(src).isSymbolicLink())
    fs.cpSync(src,path.join(root,folder),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!['.vite','.cache','.vite-temp'].includes(path.basename(p))})
  }
  let checked=0
  for(const [key,pkg] of Object.entries(lock)){
    if(!key) continue
    if(pkg.link){
      const target=path.resolve(root,pkg.resolved)
      assert(target.startsWith(root+path.sep))
      fs.symlinkSync(target,path.resolve(root,key),'junction')
    }else if(pkg.version&&fs.existsSync(path.resolve(root,key,'package.json'))){
      assert.equal(require(path.resolve(root,key,'package.json')).version,pkg.version,key)
      checked++
    }
  }
  state.checkedVersions=checked
  save()
  const subnet=extra?'10.238.203.0/28':'10.238.202.0/28'
  state.subnet=subnet
  const networkId=docker('network','create','--label','com.docker.compose.project='+project,'--label','com.docker.compose.network=default','--subnet',subnet,network)
  try{
    if(red){
      test('test:e2e -- effect-export')
    }else if(!extra){
      test('check')
      for(const name of ['effect-export','design-save','design-reopen','design-tmart','mall-session','product-context','product-catalog','text-output','app-health','mall-login']){
        if(name!=='mall-login') test('test:integration -- '+name)
        test('test:e2e -- '+name)
      }
    }else{
      const req=createRequire(path.join(root,'package.json'))
      const settings=req('./tools/environment.cjs').load('test',env)
      const {database}=await import(require('node:url').pathToFileURL(path.join(root,'tools/compose.mjs')))
      const db=database(settings)
      assert(!db.exists())
      db.up()
      try{
        const storage=fs.mkdtempSync(path.join(os.tmpdir(),'catalog-test-'))
        try{
        const runtime={...env,...settings,ENABLE_MALL_MOCK:'1',ENABLE_PRODUCT_CATALOG:'1',PRODUCT_STORAGE_DIR:storage}
        const run=command=>{
          const r=cp.spawnSync(command,{cwd:root,shell:true,env:runtime,encoding:'utf8'})
          state.commands.push({command,exit:r.status,reason:r.status?String(r.stderr).match(/ENOENT|EACCES|EPERM|ECONNREFUSED|EEXIST|[一-鿿]{4,20}/g):undefined})
          save()
          assert.equal(r.status,0,command)
        }
        run('node tools/drizzle.mjs migrate --test')
        for(const name of ['design-core','contracts','worker','api','web']) run('npm run build --workspace @toprefs-customizer/'+name)
        run('node tools/import-catalog.cjs --test --product-template=6')
        const child=cp.fork(path.join(__dirname,'accept.cjs'),[],{cwd:root,env:runtime,stdio:['ignore','inherit','inherit','ipc']})
        child.on('message',data=>{Object.assign(state,data);save()})
        const [exit]=await require('node:events').once(child,'exit')
        state.acceptExit=exit
        if(exit!==0)process.exitCode=exit||2
        }finally{fs.rmSync(storage,{recursive:true,force:true,maxRetries:4})}
      }finally{db.remove()}
    }
    assert.deepEqual(digest(root),source)
    state.unchanged=true
  }finally{
    docker('network','rm',networkId)
    state.networkRemoved=true
    state.remaining=['ps','network','volume'].map(k=>docker(k,...(k==='ps'?['-aq']:['ls','-q']),'--filter','label=com.docker.compose.project='+project).split(/\r?\n/).filter(Boolean).length)
    assert.deepEqual(state.remaining,[0,0,0])
    save()
  }
}
main().catch(err=>{
  process.exitCode=2
  state.interrupted={code:err.code||err.name,lines:err.stack.split('\n').map(line=>line.match(/(?:run|accept)\.cjs:\d+/)?.[0]).filter(Boolean)}
  console.log(state.interrupted)
  save()
}).finally(()=>{
  fs.rmSync(root,{recursive:true,force:true,maxRetries:6})
  state.removed=!fs.existsSync(root)
  state.exit=process.exitCode||0
  save()
})
