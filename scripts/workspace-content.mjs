import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, unlink, link, readdir, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { MAX_NAVIGATION_BYTES, parseNavigationOrder } from './navigation-order.mjs'

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024
const MAX_ASSET_BYTES = 20 * 1024 * 1024
const MAX_ASSETS_BYTES = 40 * 1024 * 1024
const MAX_LIBRARY_BYTES = 64 * 1024 * 1024
const mimeTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime' }
const sourceExtension = /\.(?:sql|java|kt|kts|groovy|gradle|js|mjs|cjs|jsx|ts|tsx|vue|html?|xml|css|scss|less|json|ya?ml|properties|toml|sh|bash|zsh|fish|ps1|py|go|rs|c|h|cc|cpp|hpp|cs|php|rb|swift|dart|lua|pl|r)$/i
const readableContent = name => /\.md$/i.test(name) || sourceExtension.test(name) || /^(?:Dockerfile|Makefile)$/i.test(name)
export class ContentError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const fail = (status, message) => { throw new ContentError(status, message) }
const missing = error => error?.code === 'ENOENT'
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino
function nameParts(value, allowRoot = false) {
  if (allowRoot && value === '') return []
  if (typeof value !== 'string' || value.length > 2048) fail(400, '内容路径无效。')
  const parts = value.split('/')
  if (parts.length > 30 || parts.some(part => !part || part !== part.trim() || part.startsWith('.') || /[\\<>:"|?*\x00-\x1f\x7f]/.test(part) || /[. ]$/.test(part) || part.length > 120)) fail(400, '名称不能包含路径跳转、隐藏文件或特殊字符。')
  return parts
}
function objectFields(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !fields.includes(key))) fail(400, '请求包含无效字段。')
}
function decodeAssets(assets) {
  if (!Array.isArray(assets) || assets.length > 100) fail(400, '媒体列表无效，单次最多保存 100 个文件。')
  let total = 0
  const names = new Set()
  return assets.map(asset => {
    objectFields(asset, ['name', 'type', 'data'])
    const extension = typeof asset.name === 'string' && asset.name.match(/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}\.(png|jpe?g|webp|gif|avif|mp4|webm|ogv|mov)$/i)?.[1]?.toLowerCase()
    if (!extension || names.has(asset.name.toLowerCase())) fail(400, '媒体文件必须使用不重复的 UUID 文件名和受支持的扩展名。')
    names.add(asset.name.toLowerCase())
    if (typeof asset.type !== 'string' || (asset.type && asset.type.toLowerCase().split(';')[0] !== mimeTypes[extension])) fail(400, '媒体类型与文件扩展名不匹配。')
    if (typeof asset.data !== 'string') fail(400, '媒体内容必须为有效的 Base64。')
    if (asset.data.length > Math.ceil(MAX_ASSET_BYTES / 3) * 4) fail(413, '单个媒体文件不能超过 20 MB。')
    if (asset.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(asset.data)) fail(400, '媒体内容必须为有效的 Base64。')
    const data = Buffer.from(asset.data, 'base64')
    if (!data.length || data.toString('base64') !== asset.data) fail(400, '媒体文件内容无效。')
    if (data.length > MAX_ASSET_BYTES || (total += data.length) > MAX_ASSETS_BYTES) fail(413, '单个媒体文件不能超过 20 MB，单次媒体总量不能超过 40 MB。')
    return { name: asset.name, data }
  })
}

// The validator comes from the same buildKnowledge() used by the browser.
export async function createContentStore(root, { validateKnowledge }) {
  if (typeof validateKnowledge !== 'function') throw new TypeError('validateKnowledge is required')
  const workspace = await realpath(root)
  const workspaceInfo = await lstat(workspace)
  let pending = Promise.resolve()
  const serialize = operation => {
    const result = pending.then(operation)
    pending = result.catch(() => {})
    return result
  }

  async function directory(relative, create = false) {
    if (await realpath(workspace) !== workspace || !sameFile(workspaceInfo, await lstat(workspace))) fail(409, '空间目录已变化，请重新启动服务并授权。')
    let absolute = workspace, info = workspaceInfo
    for (const segment of relative.split('/').filter(Boolean)) {
      absolute = path.join(absolute, segment)
      if (create) {
        try { await mkdir(absolute) } catch (error) { if (error.code !== 'EEXIST') throw error }
      }
      try { info = await lstat(absolute) } catch (error) { if (missing(error)) fail(404, '内容目录不存在，请重新读取空间。'); throw error }
      if (!info.isDirectory() || info.isSymbolicLink() || await realpath(absolute) !== absolute) fail(409, '内容和媒体目录必须是当前空间内的真实目录，不能使用链接。')
    }
    return { relative, absolute, info }
  }
  async function unchangedDirectory(original) {
    const current = await directory(original.relative)
    if (!sameFile(original.info, current.info)) fail(409, '目录已被其他程序替换，请重新读取。')
  }
  async function readFile(relative, limit = MAX_DOCUMENT_BYTES, sizeError = '文档不能超过 2 MB。') {
    const parent = await directory(path.posix.dirname(relative))
    const absolute = path.join(workspace, relative)
    let info
    try { info = await lstat(absolute) } catch (error) { if (missing(error)) return null; throw error }
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail(409, '文档和媒体必须是独立的普通文件，不能使用链接。')
    if (info.size > limit) fail(413, sizeError)
    const handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.nlink !== 1 || !sameFile(info, opened)) fail(409, '文件已变化，请重新读取。')
      const buffer = Buffer.alloc(Math.min(limit + 1, opened.size + 1))
      let bytes = 0
      while (bytes < buffer.length) {
        const result = await handle.read(buffer, bytes, buffer.length - bytes, bytes)
        if (!result.bytesRead) break
        bytes += result.bytesRead
      }
      const after = await handle.stat()
      if (after.size > limit || bytes > limit) fail(413, sizeError)
      if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || bytes !== after.size) fail(409, '读取期间文件发生变化，请重试。')
      await unchangedDirectory(parent)
      const current = await lstat(absolute)
      if (!sameFile(current, opened) || current.nlink !== 1 || current.isSymbolicLink()) fail(409, '文件已变化，请重新读取。')
      return buffer.subarray(0, bytes).toString('utf8')
    } finally { await handle.close() }
  }

  async function readContent() {
    const files = Object.create(null), folders = []
    let bytes = 0, entries = 0
    async function walk(relative = '') {
      const location = await directory(`src/content${relative ? '/' + relative : ''}`)
      for (const entry of await readdir(location.absolute, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue
        if (++entries > 10000) fail(413, '内容数量过多，请缩小当前空间。')
        const child = relative ? `${relative}/${entry.name}` : entry.name
        nameParts(child)
        if (entry.isSymbolicLink()) fail(409, '内容目录中不能使用符号链接。')
        if (entry.isDirectory()) { folders.push(child); await walk(child) }
        else if (readableContent(entry.name)) {
          const raw = await readFile(`src/content/${child}`)
          if (raw === null) fail(409, '读取期间文档已被删除，请重试。')
          bytes += Buffer.byteLength(raw)
          if (bytes > MAX_LIBRARY_BYTES) fail(413, '空间内容总量不能超过 64 MB。')
          files[child] = raw
        }
      }
      await unchangedDirectory(location)
    }
    await walk()
    const navigationRaw = await readNavigation()
    return { files, folders: folders.sort(), navigationRaw }
  }

  const readNavigation = () => readFile('src/content/.navigation.json', MAX_NAVIGATION_BYTES, '排序配置不能超过 256 KiB。')

  function navigation(raw) {
    try { return parseNavigationOrder(raw) }
    catch (error) { fail(400, `排序配置无效：${error.message}`) }
  }

  async function validateNavigationTargets(next, previous) {
    const { files, folders } = await readContent()
    const available = new Set([...Object.keys(files), ...folders])
    const directories = new Set(['', ...folders])
    for (const [parent, names] of Object.entries(next.order)) {
      const oldNames = previous.order[parent] || []
      if (!directories.has(parent)) {
        // An unrelated sort may preserve an obsolete branch after an external
        // delete. It cannot add or change entries beneath that missing branch.
        if (Object.hasOwn(previous.order, parent) && JSON.stringify(oldNames) === JSON.stringify(names)) continue
        fail(409, '排序目标目录已不存在，请刷新目录树后重试。')
      }
      for (const name of names) {
        if (!available.has(parent ? `${parent}/${name}` : name) && !oldNames.includes(name)) fail(409, '排序目标已变化，请刷新目录树后重试。')
      }
    }
  }

  function saveNavigation(body, authorize = () => {}) {
    return serialize(async () => {
      objectFields(body, ['raw', 'expected'])
      if (typeof body.raw !== 'string' || !(body.expected === null || typeof body.expected === 'string')) fail(400, '请提供排序内容和上次读取的原文。')
      if (Buffer.byteLength(body.raw) > MAX_NAVIGATION_BYTES || (body.expected !== null && Buffer.byteLength(body.expected) > MAX_NAVIGATION_BYTES)) fail(413, '排序配置不能超过 256 KiB。')
      const next = navigation(body.raw)
      // A malformed on-disk file can be repaired without treating its invalid
      // entries as permission to introduce missing paths into the new order.
      let previous
      try { previous = parseNavigationOrder(body.expected) } catch { previous = parseNavigationOrder(null) }
      authorize()
      const parent = await directory('src/content')
      const compare = async () => {
        if (await readNavigation() !== body.expected) fail(409, '排序已被其他窗口或程序修改，请刷新目录树后重新排列。')
      }
      await compare()
      await validateNavigationTargets(next, previous)
      const temp = await temporary(parent, body.raw)
      try {
        await validateNavigationTargets(next, previous)
        await compare()
        await unchangedDirectory(parent)
        authorize()
        if (body.expected === null) await publishNew(temp, '.navigation.json')
        else await rename(temp.absolute, path.join(parent.absolute, '.navigation.json'))
        return { raw: body.raw }
      } finally { await cleanCreated(temp) }
    })
  }

  async function validate(files, folders, change) {
    try { await validateKnowledge(files, folders, change) }
    catch (error) { fail(400, `文档校验失败：${error.message || '请检查文档格式和 slug。'}`) }
  }
  async function cleanCreated(entry) {
    try {
      await unchangedDirectory(entry.parent)
      const current = await lstat(entry.absolute)
      if (current.isFile() && !current.isSymbolicLink() && sameFile(entry.info, current)) await unlink(entry.absolute)
    } catch { /* Rollback must not delete files another program has replaced. */ }
  }
  async function temporary(parent, data) {
    await unchangedDirectory(parent)
    const absolute = path.join(parent.absolute, `.workspace-content-${randomBytes(16).toString('hex')}.tmp`)
    const handle = await open(absolute, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    const entry = { absolute, parent, info: await handle.stat() }
    try { await handle.writeFile(data); await handle.sync() }
    catch (error) { await handle.close(); await cleanCreated(entry); throw error }
    await handle.close()
    return entry
  }
  async function publishNew(temp, name) {
    await unchangedDirectory(temp.parent)
    const absolute = path.join(temp.parent.absolute, name)
    try { await link(temp.absolute, absolute) }
    catch (error) { if (error.code === 'EEXIST') fail(409, '同名文档或媒体已存在，请重新读取或重新插入媒体。'); throw error }
    const entry = { absolute, parent: temp.parent, info: temp.info }
    try { await unlink(temp.absolute) }
    catch (error) { await cleanCreated(entry); throw error }
    return entry
  }

  function saveDocument(body, authorize = () => {}) {
    return serialize(async () => {
      objectFields(body, ['path', 'raw', 'expected', 'assets'])
      const parts = nameParts(body.path)
      if (!/\.md$/i.test(parts.at(-1)) || typeof body.raw !== 'string' || !(body.expected === null || typeof body.expected === 'string')) fail(400, '请提供 Markdown 文档、当前原文和上次读取的原文。')
      if (Buffer.byteLength(body.raw) > MAX_DOCUMENT_BYTES || (body.expected !== null && Buffer.byteLength(body.expected) > MAX_DOCUMENT_BYTES)) fail(413, '文档不能超过 2 MB。')
      const assets = decodeAssets(body.assets)
      authorize()
      const relative = `src/content/${body.path}`
      const parent = await directory(path.posix.dirname(relative))
      const compare = async () => {
        if (await readFile(relative) !== body.expected) fail(409, '文档已被其他窗口或程序修改，请保留草稿并重新读取后合并。')
      }
      await compare()
      const before = await readContent()
      await validate({ ...before.files, [body.path]: body.raw }, before.folders, { previousFiles: before.files, path: body.path, raw: body.raw })
      const created = [], temps = []
      let documentWritten = false
      try {
        if (assets.length) {
          const media = await directory('public/media', true)
          for (const asset of assets) {
            authorize()
            const temp = await temporary(media, asset.data)
            temps.push(temp)
            created.push(await publishNew(temp, asset.name))
          }
        }
        const temp = await temporary(parent, body.raw)
        temps.push(temp)
        await compare()
        const latest = await readContent()
        await validate({ ...latest.files, [body.path]: body.raw }, latest.folders, { previousFiles: latest.files, path: body.path, raw: body.raw })
        await compare()
        await unchangedDirectory(parent)
        authorize()
        if (body.expected === null) await publishNew(temp, parts.at(-1))
        else await rename(temp.absolute, path.join(parent.absolute, parts.at(-1)))
        documentWritten = true
        return { saved: true }
      } finally {
        for (const temp of temps) await cleanCreated(temp)
        if (!documentWritten) for (const entry of created.reverse()) await cleanCreated(entry)
      }
    })
  }

  function createFolder(body, authorize = () => {}) {
    return serialize(async () => {
      objectFields(body, ['parent', 'name'])
      nameParts(body.parent, true)
      if (nameParts(body.name).length !== 1) fail(400, '目录名称不能包含路径分隔符。')
      authorize()
      const parent = await directory(`src/content${body.parent ? '/' + body.parent : ''}`)
      const relative = `${parent.relative}/${body.name}`
      const absolute = path.join(parent.absolute, body.name)
      try { await mkdir(absolute) }
      catch (error) { if (error.code === 'EEXIST') fail(409, '这个目录已存在，请换一个名称。'); throw error }
      const folder = await directory(relative)
      const temps = []
      try {
        authorize()
        const marker = await temporary(folder, '')
        temps.push(marker)
        await publishNew(marker, '.gitkeep')
        return { created: true }
      } catch (error) {
        for (const temp of temps) await cleanCreated(temp)
        try { await unchangedDirectory(folder); await rmdir(absolute) } catch { /* Preserve any unrelated new files. */ }
        throw error
      }
    })
  }

  async function deletionSnapshot(body) {
    objectFields(body, ['path', 'kind'])
    nameParts(body.path)
    if (!['document', 'folder'].includes(body.kind) || (body.kind === 'document' && !/\.md$/i.test(body.path))) fail(400, '只能删除知识文档或目录。')
    const relative = `src/content/${body.path}`
    const parent = await directory(path.posix.dirname(relative))
    const entries = []
    let documents = 0, folders = 0, otherFiles = 0
    async function walk(target, depth = 0) {
      if (depth > 30 || entries.length >= 10000) fail(413, '目录内容过多，请分批删除。')
      const absolute = path.join(workspace, target)
      let info
      try { info = await lstat(absolute) } catch (error) { if (missing(error)) fail(409, '待删除内容已变化或不存在，请重新读取后确认。'); throw error }
      if (info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink !== 1))) fail(409, '待删除内容含链接或特殊文件，请先在本地处理。')
      if (target === relative && (body.kind === 'folder' ? !info.isDirectory() : !info.isFile())) fail(409, '目标类型已变化，请重新读取后确认。')
      entries.push([target, info.isDirectory() ? 'folder' : 'file', info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs])
      if (info.isDirectory()) {
        if (target !== relative) folders++
        const location = await directory(target)
        for (const name of (await readdir(absolute)).sort()) await walk(`${target}/${name}`, depth + 1)
        await unchangedDirectory(location)
        const after = await lstat(absolute)
        if (after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs) fail(409, '读取期间目录内容发生变化，请重新读取后确认。')
      } else if (/\.md$/i.test(target)) documents++
      else otherFiles++
    }
    await walk(relative)
    // Recheck entries collected early in a large traversal. Directory identity
    // alone does not detect additions, and parent timestamps miss file edits.
    // Check descendants before directories, leaving the root check until last.
    for (const [name, kind, dev, ino, size, mtimeMs, ctimeMs] of [...entries].reverse()) {
      let latest
      try { latest = await lstat(path.join(workspace, name)) }
      catch (error) { if (missing(error)) fail(409, '读取期间内容发生变化，请重新读取后确认。'); throw error }
      if (latest.isSymbolicLink() || latest.dev !== dev || latest.ino !== ino || latest.size !== size || latest.mtimeMs !== mtimeMs || latest.ctimeMs !== ctimeMs || (kind === 'file' && latest.nlink !== 1)) fail(409, '读取期间内容发生变化，请重新读取后确认。')
    }
    await unchangedDirectory(parent)
    return {
      path: body.path, kind: body.kind,
      revision: createHash('sha256').update(JSON.stringify(entries)).digest('hex'),
      documents, folders, otherFiles,
      entries: entries.slice(0, 100).map(([name, kind]) => ({ path: name.slice('src/content/'.length), kind })),
      totalEntries: entries.length,
    }
  }

  function previewDeletion(body, authorize = () => {}) {
    return serialize(async () => {
      authorize()
      const result = await deletionSnapshot(body)
      authorize()
      return result
    })
  }

  async function pruneDeletedNavigation(target) {
    const raw = await readNavigation()
    if (raw === null) return
    const previous = parseNavigationOrder(raw)
    const within = value => value === target || value.startsWith(target + '/')
    const order = Object.fromEntries(Object.entries(previous.order)
      .filter(([parent]) => !within(parent))
      .map(([parent, names]) => [parent, names.filter(name => !within(parent ? `${parent}/${name}` : name))]))
    const next = JSON.stringify({ ...previous, order }, null, 2) + '\n'
    if (JSON.stringify(previous.order) === JSON.stringify(order)) return
    const parent = await directory('src/content')
    const temp = await temporary(parent, next)
    try {
      if (await readNavigation() !== raw) fail(409, '导航顺序已被其他程序修改。')
      await unchangedDirectory(parent)
      await rename(temp.absolute, path.join(parent.absolute, '.navigation.json'))
    } finally { await cleanCreated(temp) }
  }

  function deleteContent(body, authorize = () => {}) {
    return serialize(async () => {
      objectFields(body, ['path', 'kind', 'revision', 'confirmed'])
      if (body.confirmed !== true || typeof body.revision !== 'string' || !/^[a-f0-9]{64}$/.test(body.revision)) fail(400, '请先读取删除范围，再进行二次确认。')
      authorize()
      const target = { path: body.path, kind: body.kind }
      const preview = await deletionSnapshot(target)
      if (preview.revision !== body.revision) fail(409, '确认期间内容发生变化，请重新读取删除范围并再次确认。')
      const parent = await directory(path.posix.dirname(`src/content/${body.path}`))
      const trash = await directory('.workspace-trash', true)
      const id = `${Date.now()}-${randomBytes(12).toString('hex')}`
      await mkdir(path.join(trash.absolute, id))
      const archive = await directory(`.workspace-trash/${id}`)
      const backupPath = `${archive.relative}/deleted-${path.posix.basename(body.path)}`
      const metadata = await temporary(archive, JSON.stringify({
        originalPath: `src/content/${body.path}`, backupPath, kind: body.kind,
        deletedAt: new Date().toISOString(), documents: preview.documents,
        folders: preview.folders, otherFiles: preview.otherFiles,
      }, null, 2) + '\n')
      let moved = false
      try {
        await publishNew(metadata, 'deletion.json')
        authorize()
        if ((await deletionSnapshot(target)).revision !== body.revision) fail(409, '确认期间内容发生变化，请重新读取删除范围并再次确认。')
        await unchangedDirectory(parent)
        await unchangedDirectory(trash)
        await unchangedDirectory(archive)
        authorize()
        // An atomic move removes the entire confirmed subtree from content,
        // retaining all files for recovery outside the public/build directories.
        await rename(path.join(workspace, 'src/content', body.path), path.join(workspace, backupPath))
        moved = true
        let warning = ''
        try { authorize(); await pruneDeletedNavigation(body.path) }
        catch { warning = '内容已删除，目录排序清理未完成，请重新读取；恢复副本已保留。' }
        return { deleted: true, path: body.path, backupPath, warning }
      } finally {
        await cleanCreated(metadata)
        if (!moved) {
          // Leave diagnostic metadata if cleanup is interrupted; never remove a
          // target or unrelated archive entry while rolling back preparation.
          try { await unchangedDirectory(archive); await unlink(path.join(archive.absolute, 'deletion.json')); await rmdir(archive.absolute) } catch { /* No content was moved. */ }
        }
      }
    })
  }

  return { readContent, saveDocument, createFolder, saveNavigation, previewDeletion, deleteContent }
}
