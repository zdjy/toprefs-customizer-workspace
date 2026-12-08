import { realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
const USAGE='Usage: node .agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs [prototype-dir] [--check]'
export function validateBuildPrototypeCliArgs(rawArgs){
  const args=(Array.isArray(rawArgs)?rawArgs:[]).map(String)
  if(args.length===1&&(args[0]==='--help'||args[0]==='-h'))return {help:true,usage:USAGE,check:false,dirArg:null}
  let check=false,dirArg=null
  for(const arg of args){
    if(arg==='--check'){check=true;continue}
    if(arg.startsWith('-'))throw new Error(`Unsupported argument: ${arg} (${USAGE})`)
    if(!arg.trim())throw new Error(`Empty positional argument (${USAGE})`)
    if(dirArg!==null)throw new Error(`Unexpected positional argument: ${arg} (${USAGE})`)
    dirArg=arg
  }
  return {help:false,usage:USAGE,check,dirArg}
}
function isEntrypoint(){
  if(!process.argv[1])return false
  const norm=target=>{try{return realpathSync(target)}catch{return path.resolve(target)}}
  return norm(process.argv[1])===norm(fileURLToPath(import.meta.url))
}
if(isEntrypoint()){
const {help,usage,check,dirArg}=validateBuildPrototypeCliArgs(process.argv.slice(2))
if(help){console.log(usage);process.exit(0)}
const require=createRequire(path.join(process.cwd(),'package.json'))
const { compile }=await import(pathToFileURL(require.resolve('@tailwindcss/node')).href)
const directory=path.resolve(dirArg||'public/media/pm/prototype')
const tokens=await fs.readFile(new URL('../assets/tokens.css',import.meta.url),'utf8')
const source=await fs.readFile(path.join(directory,'source.html'),'utf8')
const styles=await fs.readFile(path.join(directory,'prototype.css'),'utf8')
const marker='<!-- PROTOTYPE_STYLES -->'
if(source.split(marker).length!==2)throw new Error('Prototype source must contain exactly one style marker')
const compiler=await compile('@import "tailwindcss" source(none);\n'+tokens+'\n'+styles,{base:process.cwd(),onDependency(){}})
const candidates=[...new Set([...source.matchAll(/class=["']([^"']*)["']/g)].flatMap(m=>m[1].split(/\s+/)).filter(Boolean))]
const css=compiler.build(candidates)
const result=source.replace(marker,'<style>\n'+css+'\n</style>')
const output=path.join(directory,'index.html')
if(check){if(await fs.readFile(output,'utf8')!==result)throw new Error('Prototype HTML is stale; run node .agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs')}else await fs.writeFile(output,result)
console.log(`${check?'Verified':'Built'} self-contained shadcn / Tailwind prototype (${Math.round(result.length/1024)} KiB).`)
}
