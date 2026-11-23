import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
const require=createRequire(path.join(process.cwd(),'package.json'))
const { compile }=await import(pathToFileURL(require.resolve('@tailwindcss/node')).href)
const args=process.argv.slice(2),check=args.includes('--check')
const directory=path.resolve(args.find(a=>!a.startsWith('--'))||'public/media/pm/prototype')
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
