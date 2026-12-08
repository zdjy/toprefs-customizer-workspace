import fs from 'node:fs/promises'
import path from 'node:path'
import { isCliEntrypoint, parseStrictCliArgs } from './cli-args.mjs'

async function collectMediaDimensions(workspaceRoot = process.cwd()) {
  const directory = path.join(workspaceRoot, 'public/media')
  const sizes = {}
  async function walk(dir) {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile() && /\.(png|svg)$/i.test(e.name)) {
        let width, height
        const data = await fs.readFile(p)
        if (/\.png$/i.test(e.name)) {
          if (data.length >= 24 && data.toString('hex', 0, 8) === '89504e470d0a1a0a') {
            width = data.readUInt32BE(16)
            height = data.readUInt32BE(20)
          }
        } else {
          const tag = data.toString('utf8').match(/<svg\b[^>]*>/i)?.[0] || ''
          width = Number(tag.match(/\bwidth=["']([\d.]+)(?:px)?["']/)?.[1])
          height = Number(tag.match(/\bheight=["']([\d.]+)(?:px)?["']/)?.[1])
          if (!width || !height) {
            const box = tag.match(/\bviewBox=["']([\d.\s,-]+)["']/)?.[1]?.split(/[\s,]+/).map(Number)
            width = box?.[2]
            height = box?.[3]
          }
        }
        if (width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)) {
          sizes['./media/' + path.relative(directory, p).split(path.sep).join('/')] = { width, height }
        }
      }
    }
  }
  await walk(directory)
  const sorted = Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => a.localeCompare(b)))
  return { result: JSON.stringify(sorted, null, 2) + '\n', count: Object.keys(sorted).length }
}

export async function generateMediaManifest(workspaceRoot = process.cwd()) {
  const output = path.join(workspaceRoot, 'src/generated/media-dimensions.json')
  const { result, count } = await collectMediaDimensions(workspaceRoot)
  await fs.mkdir(path.dirname(output), { recursive: true })
  await fs.writeFile(output, result)
  return { count, output }
}

export async function ensureMediaManifest(workspaceRoot = process.cwd()) {
  const directory = path.join(workspaceRoot, 'public/media')
  const output = path.join(workspaceRoot, 'src/generated/media-dimensions.json')
  const mediaStat = await fs.stat(directory).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)))
  if (!mediaStat || !mediaStat.isDirectory()) return false
  const existing = await fs.lstat(output).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)))
  if (existing) return false
  await generateMediaManifest(workspaceRoot)
  return true
}

export async function checkMediaManifest(workspaceRoot = process.cwd()) {
  const output = path.join(workspaceRoot, 'src/generated/media-dimensions.json')
  const { result, count } = await collectMediaDimensions(workspaceRoot)
  let current
  try {
    current = await fs.readFile(output, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('Media dimensions manifest is missing; run npm run workspace:init or npm run media:manifest')
    }
    throw error
  }
  if (current !== result) throw new Error('Media dimensions are stale; run npm run media:manifest')
  return { count, output }
}

const MEDIA_USAGE = '用法：node scripts/media-dimensions.mjs [--check | --ensure]'

export function validateMediaCliArgs(argv) {
  const parsed = parseStrictCliArgs(argv, {
    label: 'media-dimensions',
    usage: MEDIA_USAGE,
    boolFlags: ['check', 'ensure'],
    positionals: 'none',
  })
  if (parsed.help) return { help: true, usage: MEDIA_USAGE }
  const check = Boolean(parsed.bools.check)
  const ensure = Boolean(parsed.bools.ensure)
  if (check && ensure) throw new Error('media-dimensions 不能同时传入 --check 与 --ensure')
  return { help: false, check, ensure }
}

async function main() {
  const validated = validateMediaCliArgs(process.argv.slice(2))
  if (validated.help) {
    console.log(validated.usage)
    return
  }
  const { check, ensure } = validated
  if (check) {
    const { count } = await checkMediaManifest(process.cwd())
    console.log(`Verified intrinsic sizes for ${count} PNG/SVG assets.`)
  } else if (ensure) {
    const created = await ensureMediaManifest(process.cwd())
    console.log(created ? 'Generated missing media dimensions manifest.' : 'Media dimensions manifest already present (unchanged).')
  } else {
    const { count } = await generateMediaManifest(process.cwd())
    console.log(`Generated intrinsic sizes for ${count} PNG/SVG assets.`)
  }
}

if (isCliEntrypoint(import.meta.url)) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
