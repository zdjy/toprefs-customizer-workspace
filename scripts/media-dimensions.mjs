import fs from 'node:fs/promises'
import path from 'node:path'
const root=process.cwd(),directory=path.join(root,'public/media'),output=path.join(root,'src/generated/media-dimensions.json')
const check=process.argv.includes('--check'),sizes={}
async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())await walk(p);else if(e.isFile()&&/\.(png|svg)$/i.test(e.name)){let width,height;const data=await fs.readFile(p);if(/\.png$/i.test(e.name)){if(data.length>=24&&data.toString('hex',0,8)==='89504e470d0a1a0a'){width=data.readUInt32BE(16);height=data.readUInt32BE(20)}}else{const tag=data.toString('utf8').match(/<svg\b[^>]*>/i)?.[0]||'';width=Number(tag.match(/\bwidth=["']([\d.]+)(?:px)?["']/)?.[1]);height=Number(tag.match(/\bheight=["']([\d.]+)(?:px)?["']/)?.[1]);if(!width||!height){const box=tag.match(/\bviewBox=["']([\d.\s,-]+)["']/)?.[1]?.split(/[\s,]+/).map(Number);width=box?.[2];height=box?.[3]}}if(width>0&&height>0&&Number.isFinite(width)&&Number.isFinite(height))sizes['./media/'+path.relative(directory,p).split(path.sep).join('/')]={width,height}}}}
await walk(directory)
const result=JSON.stringify(Object.fromEntries(Object.entries(sizes).sort(([a],[b])=>a.localeCompare(b))),null,2)+'\n'
if(check){if(await fs.readFile(output,'utf8')!==result)throw new Error('Media dimensions are stale; run npm run media:manifest')}else{await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,result)}
console.log(`${check?'Verified':'Generated'} intrinsic sizes for ${Object.keys(sizes).length} PNG/SVG assets.`)
