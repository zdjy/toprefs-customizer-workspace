import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDocument } from 'yaml'
import { roleDefinitions } from '../harness/config.mjs'
import { BUILTIN_SKILLS } from './template-sync.mjs'
import { parseStrictCliArgs } from './cli-args.mjs'
import { collectCliHelpContractErrors, collectGuideCommandArgErrors, createWorkspaceCommandContract } from './command-contract.mjs'
import { createServer } from 'vite'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import MarkdownIt from 'markdown-it'
const CHECK_HARNESS_USAGE = '用法：npm run check:harness'
if (parseStrictCliArgs(process.argv.slice(2), { label: 'check:harness', usage: CHECK_HARNESS_USAGE, positionals: 'none' }).help) {
  console.log(CHECK_HARNESS_USAGE)
  process.exit(0)
}
const missing = () => Object.assign(new Error('missing'), { name: 'NotFoundError' })
function directory(name, onWrite) {
  const entries = new Map()
  return {
    name, kind: 'directory', entries,
    queryPermission: async () => 'granted', requestPermission: async () => 'granted',
    async *values() { yield* entries.values() },
    async removeEntry(entryName) { entries.delete(entryName) },
    async getDirectoryHandle(name, { create = false } = {}) {
      if (!entries.has(name)) { if (!create) throw missing(); entries.set(name, directory(name, onWrite)) }
      return entries.get(name)
    },
    async getFileHandle(name, { create = false } = {}) {
      if (!entries.has(name)) {
        if (!create) throw missing()
        let raw = ''
        entries.set(name, {
          name, kind: 'file',
          getFile: async () => ({ size: typeof raw === 'string' ? raw.length : raw.size, text: async () => (typeof raw === 'string' ? raw : await raw.text()) }),
          createWritable: async () => ({
            write: async value => {
              raw = value
              if (onWrite) await onWrite(name, value)
            },
            close: async () => {},
            abort: async () => {},
          }),
        })
      }
      return entries.get(name)
    },
  }
}
async function project(name) {
  const root = directory(name)
  await root.getFileHandle('package.json', { create: true })
  await (await root.getDirectoryHandle('src', { create: true })).getDirectoryHandle('content', { create: true })
  return root
}
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } })
const previousWindow = globalThis.window
try {
  let selected = await project('A')
  globalThis.window = { showDirectoryPicker: async () => selected }
  const { harnessFiles, validateHarnessFile, validateRoles, resolveHarnessLink } = await server.ssrLoadModule('/src/lib/harness-files.ts')
  for (const file of harnessFiles) validateHarnessFile(file.path, file.template)
  assert.throws(() => validateHarnessFile('src/App.vue', 'overwrite'), /只管理/)
  assert.throws(() => validateHarnessFile('../AGENTS.md', 'overwrite'), /只管理/)
  assert.throws(() => validateHarnessFile('AGENTS.md', ''), /不能为空/)
  assert.throws(() => validateHarnessFile('.agents/skills/workspace-pm/SKILL.md', '---\nname: wrong\ndescription: bad\n---\nbody'), /名称/)
  assert.equal(resolveHarnessLink('AGENTS.md', 'harness/rules/knowledge-governance.md'), 'harness/rules/knowledge-governance.md')
  assert.equal(harnessFiles.find(file => file.path === 'harness/rules/knowledge-governance.md')?.kind, 'markdown')
  const engineeringPaths = ['harness/rules/data-security.md', 'harness/rules/spec-development.md', 'harness/rules/coding-standards.md']
  for (const path of engineeringPaths) {
    const file = harnessFiles.find(file => file.path === path)
    assert(file, `${path} must have an explicit Harness entry`)
    assert.equal(file.kind, 'markdown')
    validateHarnessFile(path, file.template)
    assert.equal(resolveHarnessLink('AGENTS.md', path), path)
    assert.equal(resolveHarnessLink('harness/README.md', path.slice('harness/'.length)), path)
  }
  assert.equal(resolveHarnessLink(engineeringPaths[0], 'spec-development.md'), engineeringPaths[1])
  assert.equal(resolveHarnessLink(engineeringPaths[1], 'data-security.md'), engineeringPaths[0])
  assert.equal(resolveHarnessLink(engineeringPaths[2], 'data-security.md'), engineeringPaths[0])
  assert.equal(resolveHarnessLink(engineeringPaths[2], 'knowledge-governance.md'), 'harness/rules/knowledge-governance.md')
  assert.equal(resolveHarnessLink(engineeringPaths[0], '../../../other-project/README.md'), null)
  assert.throws(() => validateHarnessFile('harness/rules/unknown-engineering.md', 'overwrite'), /只管理/)
  // Test the links in the actual rule text, not only hypothetical href resolution.
  const markdown = new MarkdownIt({ html: false })
  const requiredLinks = {
    'AGENTS.md': ['harness/README.md', 'harness/rules/knowledge-governance.md', ...engineeringPaths],
    'harness/README.md': ['AGENTS.md', 'harness/rules/knowledge-governance.md', ...engineeringPaths],
  }
  function markdownHrefs(raw) {
    return markdown.parse(raw, {}).flatMap(token => (token.children || [])
      .filter(child => child.type === 'link_open')
      .map(child => child.attrGet('href'))).filter(Boolean)
  }
  function assertRequiredLinks(source, raw, targets) {
    const resolved = new Set(markdownHrefs(raw).map(href => resolveHarnessLink(source, href)))
    for (const target of targets) assert(resolved.has(target), `${source} 缺少指向 ${target} 的实际 Markdown 链接`)
  }
  for (const [source, targets] of Object.entries(requiredLinks)) {
    const raw = harnessFiles.find(file => file.path === source)?.template
    assert(raw, `${source} 必须是已登记的 Harness 文件`)
    assertRequiredLinks(source, raw, targets)
    assert.throws(() => assertRequiredLinks(source, '# 规则\n只写路径、没有链接。', targets), /实际 Markdown 链接/)
    assert.throws(() => assertRequiredLinks(source, raw.split('\n').map(line => `    ${line}`).join('\n'), targets), /实际 Markdown 链接/)
  }
  const pmPath = '.agents/skills/workspace-pm/SKILL.md'
  // Project rules are optional. Actual Markdown links to local rule files are promises.
  const root = new URL('../', import.meta.url)
  const rules = new URL('harness/rules/', root)
  function assertRoleRuleLinks(source, raw) {
    for (const href of markdownHrefs(raw)) {
      const target = new URL(href, new URL(source, root))
      if (target.href.startsWith(rules.href)) {
        assert(statSync(target, { throwIfNoEntry: false })?.isFile(), `${source} 引用了不存在的规则文件：${href}`)
      }
    }
  }
  for (const { skill } of Object.values(roleDefinitions)) {
    const source = `.agents/skills/${skill}/SKILL.md`
    assertRoleRuleLinks(source, harnessFiles.find(file => file.path === source).template)
  }
  assertRoleRuleLinks(pmPath, '[规范](../../../harness/rules/coding-standards.md#1)；可选：`harness/rules/project-*.md`')
  assert.throws(() => assertRoleRuleLinks(pmPath, '[坏链](../../../harness/rules/missing-fixture.md#scope)'), /不存在的规则文件/)
  for (const name of ['visual-explainer', 'mermaid-diagrams', 'workspace-pm-prototype', 'shadcn', 'frontend-design']) {
    const path = `.agents/skills/${name}/SKILL.md`
    const file = harnessFiles.find(file => file.path === path)
    assert(file, `${name} must have an explicit Harness entry`)
    assert.equal(file.kind, 'skill')
    validateHarnessFile(path, file.template)
    assert.throws(() => validateHarnessFile(path, '---\nname: wrong\ndescription: example\n---\nbody'), /名称/)
    assert.throws(() => validateHarnessFile(path, `---\nname: ${name}\n---\nbody`), /描述/)
    assert.equal(resolveHarnessLink(pmPath, `../${name}/SKILL.md`), path)
    assert.equal(resolveHarnessLink(pmPath, `../${name}/SKILL.md#workflow`), path)
  }
  const qaPath = '.agents/skills/workspace-qa/SKILL.md'
  assertRequiredLinks(qaPath, harnessFiles.find(file => file.path === qaPath).template, [
    '.agents/skills/verify-workspace/SKILL.md',
    '.agents/skills/create-verify-skill/SKILL.md',
  ])
  const rdPath = '.agents/skills/workspace-rd/SKILL.md'
  assertRequiredLinks(rdPath, harnessFiles.find(file => file.path === rdPath).template, [
    '.agents/skills/grill/SKILL.md',
    '.agents/skills/code-review/SKILL.md',
  ])
  assertRequiredLinks(pmPath, harnessFiles.find(file => file.path === pmPath).template, ['.agents/skills/grill/SKILL.md'])
  assertRequiredLinks('harness/rules/spec-development.md', harnessFiles.find(file => file.path === 'harness/rules/spec-development.md').template, [
    '.agents/skills/grill/SKILL.md',
    '.agents/skills/code-review/SKILL.md',
  ])
  assertRequiredLinks('harness/rules/coding-standards.md', harnessFiles.find(file => file.path === 'harness/rules/coding-standards.md').template, [
    '.agents/skills/code-review/SKILL.md',
  ])
  for (const name of ['code-review', 'create-verify-skill', 'grill', 'learn-rule', 'knowledge-lint']) {
    const skillPath = `.agents/skills/${name}/SKILL.md`
    const file = harnessFiles.find(entry => entry.path === skillPath)
    assert(file, `${name} must have an explicit Harness entry`)
    assert.equal(file.kind, 'skill')
    validateHarnessFile(skillPath, file.template)
    assert.throws(() => validateHarnessFile(skillPath, '---\nname: wrong\ndescription: example\n---\nbody'), /名称/)
  }
  // Guard always-loaded skill context pointers: compact description + negative trigger boundary on workflow skills.
  // First-party cap 220 chars (current max ~164 + headroom); vendored external skills allow up to 1000 chars.
  const externalVendoredSkills = new Set(['frontend-design', 'mermaid-diagrams', 'shadcn', 'visual-explainer'])
  const workflowNegativeBoundarySkills = new Set([
    'code-review', 'create-verify-skill', 'grill', 'knowledge-lint', 'learn-rule',
    'repo-onboard', 'spec-dev', 'task-intake', 'verify-workspace',
  ])
  // Heavy, explicitly requested flows stay out of auto-invocation (Agents without the field ignore it safely).
  const manualOnlySkills = new Set(['cover', 'create-verify-skill', 'repo-onboard', 'spec-dev', 'verify-workspace'])
  function parseSkillFrontmatter(name, raw) {
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
    assert(match, `${name} 技能缺少 YAML frontmatter`)
    const doc = parseDocument(match[1], { strict: true, uniqueKeys: true })
    assert.equal(
      doc.errors.length,
      0,
      `${name} 技能 YAML frontmatter 解析失败（含冒号空格等特殊字符的值请加引号）：${doc.errors[0]?.message.split('\n')[0]}`,
    )
    const meta = doc.toJS()
    assert(meta && typeof meta === 'object' && !Array.isArray(meta), `${name} 技能 frontmatter 必须为 YAML 键值对象`)
    assert.equal(meta.name, name, `${name} 技能 frontmatter.name 与目录名不一致`)
    const desc = typeof meta.description === 'string' ? meta.description.trim() : ''
    assert(desc.length > 0, `${name} 技能缺少 description`)
    return { meta, desc }
  }
  function readOptionalSkillFile(relativePath) {
    const fileUrl = new URL(relativePath, root)
    return statSync(fileUrl, { throwIfNoEntry: false })?.isFile() ? readFileSync(fileUrl, 'utf8') : null
  }
  function assertSkillInvocationPairing(name, meta, openaiYamlRaw) {
    const disableModel = meta?.['disable-model-invocation'] === true
    let allowImplicit
    if (openaiYamlRaw !== null) {
      const doc = parseDocument(openaiYamlRaw, { strict: true, uniqueKeys: true })
      assert.equal(
        doc.errors.length,
        0,
        `${name} 技能 agents/openai.yaml 解析失败：${doc.errors[0]?.message.split('\n')[0]}`,
      )
      const parsed = doc.toJS()
      assert(parsed && typeof parsed === 'object' && !Array.isArray(parsed), `${name} 技能 agents/openai.yaml 必须为 YAML 键值对象`)
      if (parsed.policy !== undefined) {
        assert(parsed.policy && typeof parsed.policy === 'object' && !Array.isArray(parsed.policy), `${name} 技能 agents/openai.yaml 的 policy 必须为键值对象`)
        allowImplicit = parsed.policy.allow_implicit_invocation
        if (allowImplicit !== undefined) {
          assert.equal(typeof allowImplicit, 'boolean', `${name} 技能 agents/openai.yaml 的 policy.allow_implicit_invocation 必须为布尔值`)
        }
      }
    }
    if (disableModel) {
      assert.equal(
        allowImplicit,
        false,
        `${name} 技能已声明 disable-model-invocation: true，须在 agents/openai.yaml 设置 policy.allow_implicit_invocation: false 以保持 Codex 与 Claude Code 一致`,
      )
    } else {
      assert.notEqual(
        allowImplicit,
        false,
        `${name} 技能未声明 disable-model-invocation: true，但 agents/openai.yaml 设置了 policy.allow_implicit_invocation: false，两处调用策略不一致`,
      )
    }
  }
  function assertSkillPointer(name, raw, { maxLen, requireNegativeBoundary, manualOnly = false, openaiYamlRaw = null }) {
    const { meta, desc } = parseSkillFrontmatter(name, raw)
    if (manualOnly) assert.equal(meta?.['disable-model-invocation'], true, `${name} 属于仅手动调用的重流程技能，frontmatter 须加 disable-model-invocation: true`)
    else assert.notEqual(meta?.['disable-model-invocation'], true, `${name} 不在手动调用清单，勿加 disable-model-invocation（如确需手动化，先登记到 check-harness 的 manualOnlySkills）`)
    assertSkillInvocationPairing(name, meta, openaiYamlRaw)
    assert(desc.length <= maxLen, `${name} 技能 description 过长（${desc.length} > ${maxLen}），请精简常驻上下文指针`)
    if (requireNegativeBoundary) {
      assert.match(desc, /(不启用|不用于|不替代|不自动启用|不承担)/, `${name} 流程编排技能 description 须明示负触发边界（何时不启用）`)
    }
  }
  const builtinSkillSet = new Set(BUILTIN_SKILLS)
  for (const name of BUILTIN_SKILLS) {
    const raw = readFileSync(new URL(`.agents/skills/${name}/SKILL.md`, root), 'utf8')
    const openaiYamlRaw = readOptionalSkillFile(`.agents/skills/${name}/agents/openai.yaml`)
    assertSkillPointer(name, raw, {
      maxLen: externalVendoredSkills.has(name) ? 1000 : 220,
      requireNegativeBoundary: workflowNegativeBoundarySkills.has(name),
      manualOnly: manualOnlySkills.has(name),
      openaiYamlRaw,
    })
  }
  // Strictly parse YAML frontmatter for project-owned skills (e.g. verify-*) so unquoted colons never silently break registration,
  // and keep Claude Code / Codex manual-invocation switches paired.
  for (const entry of readdirSync(new URL('.agents/skills/', root), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || builtinSkillSet.has(entry.name)) continue
    const skillFile = new URL(`.agents/skills/${entry.name}/SKILL.md`, root)
    if (!statSync(skillFile, { throwIfNoEntry: false })?.isFile()) continue
    const { meta } = parseSkillFrontmatter(entry.name, readFileSync(skillFile, 'utf8'))
    const openaiYamlRaw = readOptionalSkillFile(`.agents/skills/${entry.name}/agents/openai.yaml`)
    assertSkillInvocationPairing(entry.name, meta, openaiYamlRaw)
  }
  assert.throws(() => parseSkillFrontmatter('demo', '---\nname: demo\ndescription: 复验 demo: 包含登录\n---\nbody'), /YAML frontmatter 解析失败/)
  assert.throws(() => parseSkillFrontmatter('demo', '---\nname: demo\ndescription: a\ndescription: b\n---\nbody'), /YAML frontmatter 解析失败/)
  assert.throws(() => assertSkillPointer('demo', '---\nname: demo\ndescription: 描述。\n---\nbody', { maxLen: 220, requireNegativeBoundary: false, manualOnly: true }), /disable-model-invocation: true/)
  assert.throws(() => assertSkillPointer('demo', '---\nname: demo\ndescription: 描述。\ndisable-model-invocation: true\n---\nbody', { maxLen: 220, requireNegativeBoundary: false }), /手动调用清单/)
  assert.throws(() => assertSkillInvocationPairing('demo', { 'disable-model-invocation': true }, null), /allow_implicit_invocation: false/)
  assert.throws(() => assertSkillInvocationPairing('demo', { 'disable-model-invocation': true }, 'policy:\n  allow_implicit_invocation: true\n'), /allow_implicit_invocation: false/)
  assert.throws(() => assertSkillInvocationPairing('demo', { 'disable-model-invocation': true }, 'policy:\n  allow_implicit_invocation: "false"\n'), /必须为布尔值/)
  assert.throws(() => assertSkillInvocationPairing('demo', {}, 'policy:\n  allow_implicit_invocation: false\n'), /调用策略不一致/)
  assertSkillInvocationPairing('demo', { 'disable-model-invocation': true }, 'policy:\n  allow_implicit_invocation: false\n')
  assertSkillInvocationPairing('demo', {}, null)
  // Baseline guardrail: history-destroying git commands are denied at the tool layer (plain push stays rule-governed).
  const claudeSettings = JSON.parse(readFileSync(new URL('.claude/settings.json', root), 'utf8'))
  const denied = new Set(claudeSettings.permissions?.deny ?? [])
  for (const rule of ['Bash(git push --force*)', 'Bash(git push -f*)', 'Bash(git reset --hard*)', 'Bash(git clean -f*)', 'Bash(git branch -D*)',
    'Bash(git checkout -- *)', 'Bash(git stash clear*)', 'Bash(git -C * restore .)']) {
    assert(denied.has(rule), `.claude/settings.json 缺少危险 git 命令拦截：${rule}`)
  }
  assert(![...denied].some(rule => /^Bash\(git push\*?\)$/.test(rule)), '.claude/settings.json 不应整体禁止 git push，普通推送由“未经要求不推送”规则约束')
  // Always-loaded entry budget: generated managed-projects block grows per project, so it is excluded.
  function agentsEntryBytes(raw) {
    return Buffer.byteLength(raw.replace(/<!-- BEGIN ai-workspace managed projects -->[\s\S]*?<!-- END ai-workspace managed projects -->/g, ''), 'utf8')
  }
  const agentsLimit = 10 * 1024
  const agentsBytes = agentsEntryBytes(readFileSync(new URL('AGENTS.md', root), 'utf8'))
  assert(agentsBytes <= agentsLimit, `根 AGENTS.md 扣除受管工程块后 ${agentsBytes} 字节，超过 ${agentsLimit}；把细则下沉到 harness/rules 或技能，入口只留指针`)
  assert.equal(agentsEntryBytes(`a<!-- BEGIN ai-workspace managed projects -->${'x'.repeat(20000)}<!-- END ai-workspace managed projects -->`), 1)
  // Rule → enforcer table: every `npm run` enforcer must exist; text-only rows are surfaced, not failed.
  function checkRuleEnforcerTable(readme, scripts) {
    const section = readme.split(/^## 规则与执行方式对照[ \t]*$/m)[1]?.split(/^## /m)[0]
    assert(section, 'harness/README.md 缺少「规则与执行方式对照」小节')
    const rows = section.split(/\r?\n/).filter(line => line.startsWith('|') && !/^\|\s*(规则\s*\||-)/.test(line))
    assert(rows.length > 0, '「规则与执行方式对照」表不能为空')
    let textOnly = 0
    const missing = []
    for (const row of rows) {
      const cells = row.split('|').slice(1, -1).map(cell => cell.trim())
      assert.equal(cells.length, 3, `对照表每行须为 3 列：${row}`)
      if (cells[2].startsWith('仅文字')) textOnly++
      for (const [, name] of cells[2].matchAll(/npm run ([\w:-]+)/g)) {
        if (!Object.hasOwn(scripts, name)) {
          missing.push(`对照表引用了不存在的命令 npm run ${name}（${cells[0]}）`)
        }
      }
    }
    assert.equal(missing.length, 0, missing.join('\n'))
    return { rows: rows.length, textOnly }
  }
  const packageScripts = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).scripts ?? {}
  const rootDir = fileURLToPath(root)
  const INTERPRETER_RE = /^(?:sh|bash|zsh|dash|python(?:\d+(?:\.\d+)*)?|node|deno|bun)$/i
  const SCRIPT_PLACEHOLDER_RE = /[<>$*?{}\[\]]|\.\.\.|…/
  const REPO_SCRIPT_PREFIX_RE = /^(?:scripts|\.agents\/skills|tools)\/.+/

  function extractRepoScriptFromSegment(segment) {
    let rest = segment.trim().replace(/^\$\s+/, '')
    if (!rest || rest.startsWith('#')) return null
    while (true) {
      const envMatch = rest.match(/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)\s+/)
      if (envMatch) { rest = rest.slice(envMatch[0].length); continue }
      const wrapMatch = rest.match(/^(?:exec|time|nohup|sudo|env)\s+(?:-[^\s]+\s+)*/)
      if (wrapMatch) { rest = rest.slice(wrapMatch[0].length); continue }
      break
    }
    const tokens = rest.split(/\s+/).map(tok => tok.replace(/^["']|["']$/g, '')).filter(Boolean)
    if (!tokens.length) return null
    const first = tokens[0]
    const firstBase = path.posix.basename(first)
    if (INTERPRETER_RE.test(firstBase)) {
      if (/[\\/]/.test(first) && !first.startsWith('/usr/') && !first.startsWith('/bin/')) return null
      let candidate = null
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i]
        if (tok === '--') { candidate = tokens[i + 1] || null; break }
        if (/^(?:-[ecmp]|--eval|--print)$/.test(tok)) return null
        if (tok.startsWith('-')) continue
        candidate = tok
        break
      }
      if (!candidate || SCRIPT_PLACEHOLDER_RE.test(candidate)) return null
      const clean = candidate.replace(/^\.\//, '')
      return REPO_SCRIPT_PREFIX_RE.test(clean) && !clean.endsWith('/') ? clean : null
    }
    if (!SCRIPT_PLACEHOLDER_RE.test(first) && /^\.\/(?:scripts|\.agents\/skills|tools)\/.+/.test(first) && !first.endsWith('/')) {
      return first.slice(2)
    }
    return null
  }

  function collectGuideScriptErrors(file, raw, existsFile) {
    const errors = []
    let fence = null
    const inspectCodeText = (text, lineNo) => {
      for (const seg of text.split(/&&|\|\||[;|]/)) {
        const scriptRel = extractRepoScriptFromSegment(seg)
        if (scriptRel && !existsFile(scriptRel)) {
          errors.push(`${file}:${lineNo}：不存在的本仓脚本 ${scriptRel}；修正文档，或确认脚本路径存在`)
        }
      }
    }
    raw.split(/\r?\n/).forEach((line, index) => {
      const lineNo = index + 1
      if (!fence) {
        const open = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s`~]*)/)
        if (open) {
          fence = { ch: open[1][0], len: open[1].length, lang: (open[2] || '').toLowerCase() }
          return
        }
        for (const match of line.matchAll(/(`+)([^\r\n`]+?)\1/g)) {
          inspectCodeText(match[2], lineNo)
        }
      } else if (new RegExp(`^\\s{0,3}${fence.ch}{${fence.len},}\\s*$`).test(line)) {
        fence = null
      } else if (!fence.lang || /^(?:sh|bash|zsh|shell|console)$/.test(fence.lang)) {
        inspectCodeText(line, lineNo)
      }
    })
    return errors
  }

  function collectGuideLinkErrors(file, raw, { isTemplateRepo: templateMode, rootDir: baseDir, existsFile }) {
    if (file.startsWith('src/content/')) return []
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
    if (file.startsWith('harness/templates/') && fmMatch && /^lifecycle:/m.test(fmMatch[1])) return []
    const errors = []
    for (const token of markdown.parse(raw, {})) {
      if (token.type !== 'inline') continue
      const lineNo = (token.map ? token.map[0] : 0) + 1
      for (const child of token.children || []) {
        if (child.type !== 'link_open') continue
        const href = child.attrGet('href') || ''
        if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\/)/i.test(href)) continue
        let cleanPath
        try {
          cleanPath = decodeURIComponent(href.split(/[?#]/, 1)[0])
        } catch {
          errors.push(`${file}:${lineNo}：受管指南链接编码无效 ${href}`)
          continue
        }
        if (!cleanPath || /[<>$*{}]/.test(cleanPath)) continue
        const resolved = path.resolve(baseDir, path.dirname(file), cleanPath)
        const rel = path.relative(baseDir, resolved).split(path.sep).join('/')
        if (rel.startsWith('..') || path.isAbsolute(rel)) continue
        if (!templateMode && (rel === 'src/content' || rel.startsWith('src/content/'))) continue
        if (!existsFile(rel)) {
          errors.push(`${file}:${lineNo}：受管指南引用了不存在的本地文件 ${href}（解析路径 ${rel}）`)
        }
      }
    }
    return errors
  }

  // In these entry guides bare npm run means this workspace; examples for other repos use npm --prefix.
  function collectGuideCommandErrors(file, raw, scripts) {
    const errors = []
    for (const [index, line] of raw.split(/\r?\n/).entries()) {
      for (const [, name] of line.matchAll(/\bnpm[ \t]+run[ \t]+([a-zA-Z0-9@][\w.:/@-]*)/g)) {
        if (!Object.hasOwn(scripts, name)) {
          errors.push(`${file}:${index + 1}：不存在的本仓命令 npm run ${name}；修正文档，其他仓的命令用 npm --prefix <仓库路径> run 标明位置`)
        }
      }
    }
    return errors
  }
  function checkGuideCommands(file, raw, scripts) {
    const errors = collectGuideCommandErrors(file, raw, scripts)
    assert.equal(errors.length, 0, errors.join('\n'))
  }
  function checkAllGuideCommands(entries, scripts, { existsFile = null, isTemplateRepo: templateMode = true, rootDir: baseDir = rootDir, commandContract = null } = {}) {
    const errors = entries.flatMap(([file, raw]) => {
      const prepared = prepareGuideCommandContent(file, raw)
      return [
        ...collectGuideCommandErrors(file, prepared, scripts),
        ...(commandContract ? collectGuideCommandArgErrors(file, prepared, commandContract) : []),
        ...(existsFile ? collectGuideScriptErrors(file, prepared, existsFile) : []),
        ...(existsFile ? collectGuideLinkErrors(file, prepared, { isTemplateRepo: templateMode, rootDir: baseDir, existsFile }) : []),
      ]
    })
    assert.equal(errors.length, 0, errors.join('\n'))
  }
  const MANAGED_PROJECTS_BLOCK_RE = /<!-- BEGIN ai-workspace managed projects -->[\s\S]*?<!-- END ai-workspace managed projects -->/g
  function stripManagedProjectsKeepLines(raw) {
    return raw.replace(MANAGED_PROJECTS_BLOCK_RE, block => block.replace(/[^\r\n]/g, ''))
  }
  function prepareGuideCommandContent(file, raw) {
    return file === 'AGENTS.md' ? stripManagedProjectsKeepLines(raw) : raw
  }
  function listMarkdownFiles(relDir) {
    const out = []
    function walk(dir) {
      const dirUrl = new URL(`${dir}/`, root)
      if (!statSync(dirUrl, { throwIfNoEntry: false })?.isDirectory()) return
      for (const entry of readdirSync(dirUrl, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        if (entry.name.startsWith('.')) continue
        const child = `${dir}/${entry.name}`
        if (entry.isDirectory()) walk(child)
        else if (entry.isFile() && /\.md$/i.test(entry.name)) out.push(child)
      }
    }
    walk(relDir)
    return out
  }
  const SUBREPO_ENTRY_TEMPLATE = 'harness/templates/agent-entry.md'
  function collectGuideCommandFiles({
    isTemplateRepo,
    templateFiles = listMarkdownFiles('harness/templates'),
    skillFiles = BUILTIN_SKILLS.filter(name => !externalVendoredSkills.has(name)).flatMap(name => listMarkdownFiles(`.agents/skills/${name}`)),
    contentFiles = isTemplateRepo ? listMarkdownFiles('src/content') : [],
  }) {
    return [
      'AGENTS.md',
      'README.md',
      'code/README.md',
      'harness/README.md',
      'harness/tasks/README.md',
      ...engineeringPaths,
      'harness/rules/knowledge-governance.md',
      ...templateFiles.filter(file => file !== SUBREPO_ENTRY_TEMPLATE),
      ...skillFiles,
      ...(isTemplateRepo ? contentFiles : []),
    ]
  }
  assert.throws(() => checkGuideCommands('指南', 'npm run check && npm run missing', { check: '' }), /指南:1.*npm run missing/)
  checkGuideCommands('指南', 'npm --prefix ../other run external', {})
  const agentsSampleHeader = 'npm run check\n<!-- BEGIN ai-workspace managed projects -->\n- app: 改后跑 npm run external-only\n<!-- END ai-workspace managed projects -->\n'
  checkGuideCommands('AGENTS.md', prepareGuideCommandContent('AGENTS.md', `${agentsSampleHeader}ok`), { check: '' })
  assert.throws(
    () => checkGuideCommands('AGENTS.md', prepareGuideCommandContent('AGENTS.md', `${agentsSampleHeader}npm run broken-script`), { check: '' }),
    /AGENTS\.md:5：不存在的本仓命令 npm run broken-script/,
  )
  assert.throws(
    () => checkAllGuideCommands([
      ['AGENTS.md', 'npm run gone-a\n<!-- BEGIN ai-workspace managed projects -->\nnpm run ext-only\n<!-- END ai-workspace managed projects -->\n'],
      ['README.md', 'ok\nnpm run gone-b\n'],
      ['harness/README.md', 'npm run gone-a'],
    ], { ok: '' }),
    err => {
      assert.match(err.message, /AGENTS\.md:1：不存在的本仓命令 npm run gone-a/)
      assert.match(err.message, /README\.md:2：不存在的本仓命令 npm run gone-b/)
      assert.match(err.message, /harness\/README\.md:1：不存在的本仓命令 npm run gone-a/)
      assert.doesNotMatch(err.message, /ext-only/)
      return true
    },
  )
  const syntheticSampleInput = {
    templateFiles: [SUBREPO_ENTRY_TEMPLATE, 'harness/templates/task.md', 'harness/templates/new-unlisted-guide.md'],
    skillFiles: ['.agents/skills/workspace-pm/references/visual-standard.md'],
    contentFiles: ['src/content/04-运维空间/02-自定义发布流程.md'],
  }
  const templateSampleFiles = collectGuideCommandFiles({ isTemplateRepo: true, ...syntheticSampleInput })
  const downstreamSampleFiles = collectGuideCommandFiles({ isTemplateRepo: false, ...syntheticSampleInput })
  for (const files of [templateSampleFiles, downstreamSampleFiles]) {
    for (const requiredFile of [
      'AGENTS.md',
      'README.md',
      'code/README.md',
      'harness/README.md',
      'harness/tasks/README.md',
      'harness/rules/knowledge-governance.md',
      'harness/templates/new-unlisted-guide.md',
      '.agents/skills/workspace-pm/references/visual-standard.md',
    ]) {
      assert(files.includes(requiredFile), `命令扫描清单应包含 ${requiredFile}`)
    }
    assert(!files.includes(SUBREPO_ENTRY_TEMPLATE), '不应将业务子仓入口模板 agent-entry.md 纳入本仓命令校验')
  }
  assert(templateSampleFiles.includes('src/content/04-运维空间/02-自定义发布流程.md'), '模板仓分支应校验 src/content/ 操作文档')
  assert(!downstreamSampleFiles.some(file => file.startsWith('src/content/')), '下游项目空间不应拿本仓 scripts 校验 src/content/')
  const isTemplateRepo = !existsSync(new URL('.template-version.json', root))
  const guideCommandFiles = collectGuideCommandFiles({ isTemplateRepo })
  for (const requiredFile of [
    'AGENTS.md',
    'code/README.md',
    'harness/tasks/README.md',
    'harness/rules/knowledge-governance.md',
    'harness/templates/prompt-recipes.md',
    '.agents/skills/workspace-pm/references/visual-standard.md',
  ]) {
    assert(guideCommandFiles.includes(requiredFile), `命令扫描清单应包含 ${requiredFile}`)
  }
  assert(!guideCommandFiles.includes(SUBREPO_ENTRY_TEMPLATE), '不应将业务子仓入口模板 agent-entry.md 纳入本仓命令校验')
  if (isTemplateRepo) {
    assert(guideCommandFiles.includes('src/content/04-运维空间/02-知识空间发布手册.md'), '模板仓应校验 src/content/ 出厂操作文档')
  } else {
    assert(!guideCommandFiles.some(file => file.startsWith('src/content/')), '下游项目空间不应拿本仓 scripts 校验 src/content/')
  }
  const existingRepoFiles = new Set(['scripts/ok.mjs', 'tools/lan-wizard', '.agents/skills/demo/scripts/ok.sh'])
  const hasSyntheticFile = rel => existingRepoFiles.has(rel)
  assert.throws(
    () => checkAllGuideCommands([
      ['.agents/skills/workspace-pm-prototype/SKILL.md', '```sh\nnode .agents/skills/workspace-pm-prototype/scripts/missing.mjs --check\n```'],
      ['harness/README.md', '运行 `python3 tools/missing-wizard` 或 `./scripts/missing.sh`。\n忽略 `node tools/<脚本>.mjs`、`python -m unittest`、`node -e "ok"`。\n````text\nnode scripts/ignored-in-text.mjs\n````'],
      ['.agents/skills/demo/SKILL.md', '查看 [构建器](scripts/missing.mjs)，忽略 [外仓](../../../../other/README.md)。'],
    ], { ok: '' }, { existsFile: hasSyntheticFile, isTemplateRepo: false }),
    err => {
      assert.match(err.message, /workspace-pm-prototype\/SKILL\.md:2：不存在的本仓脚本 \.agents\/skills\/workspace-pm-prototype\/scripts\/missing\.mjs/)
      assert.match(err.message, /harness\/README\.md:1：不存在的本仓脚本 tools\/missing-wizard/)
      assert.match(err.message, /harness\/README\.md:1：不存在的本仓脚本 scripts\/missing\.sh/)
      assert.match(err.message, /demo\/SKILL\.md:1：受管指南引用了不存在的本地文件 scripts\/missing\.mjs/)
      assert.doesNotMatch(err.message, /ignored-in-text/)
      assert.doesNotMatch(err.message, /other\/README\.md/)
      return true
    },
  )
  checkAllGuideCommands([
    ['AGENTS.md', '[正文页](src/content/01-renamed.md)'],
    ['harness/README.md', '运行 `python3 tools/lan-wizard` 与 `node scripts/ok.mjs`。\n[正文页](../src/content/01-renamed.md)'],
    ['harness/templates/collaboration.md', '---\nlifecycle: current\n---\n[授权](../../06-空间配置/02-连接与授权说明.md)'],
  ], { ok: '' }, { existsFile: hasSyntheticFile, isTemplateRepo: false })
  const commandContract = createWorkspaceCommandContract({ rootDir })
  assert.throws(
    () => checkAllGuideCommands([
      ['.agents/skills/workspace-pom/SKILL.md', '运行 `npm run task:start -- --no-pul`'],
      ['README.md', '运行 `npm run task:start --no-pull`'],
      ['AGENTS.md', '<!-- BEGIN ai-workspace managed projects -->\n`npm run task:start -- --bad-ext`\n<!-- END ai-workspace managed projects -->\n'],
    ], packageScripts, { commandContract }),
    err => {
      assert.match(err.message, /workspace-pom\/SKILL\.md:1：本仓命令参数无效.*--no-pul/)
      assert.match(err.message, /README\.md:1：本仓命令参数无效.*加 --/)
      assert.doesNotMatch(err.message, /--bad-ext/)
      return true
    },
  )
  const diskFileExists = rel => Boolean(statSync(path.resolve(rootDir, rel), { throwIfNoEntry: false })?.isFile())
  checkAllGuideCommands(
    guideCommandFiles.map(file => [file, readFileSync(new URL(file, root), 'utf8')]),
    packageScripts,
    { existsFile: diskFileExists, isTemplateRepo, rootDir, commandContract },
  )
  const helpErrors = collectCliHelpContractErrors(commandContract, { rootDir })
  assert.equal(helpErrors.length, 0, helpErrors.join('\n'))
  assert.throws(
    () => {
      const broken = {
        ...commandContract,
        npmScripts: new Map([['demo:broken', { kind: 'node-script', scriptRel: 'scripts/demo-broken.mjs', presetArgs: [] }]]),
        scriptValidators: new Map([['scripts/demo-broken.mjs', () => ({ help: true, usage: '用法：npm run demo:broken [-- --a] [--b]' })]]),
      }
      const errs = collectCliHelpContractErrors(broken, { includeScriptValidators: false })
      assert.equal(errs.length, 0, errs.join('\n'))
    },
    /demo:broken.*加 --/,
  )
  const ruleTable = checkRuleEnforcerTable(readFileSync(new URL('harness/README.md', root), 'utf8'), packageScripts)
  console.log(`规则与执行方式对照：${ruleTable.rows} 条，其中 ${ruleTable.textOnly} 条仅靠文字约束（优先升级为检查）。`)
  const sampleTable = '## 规则与执行方式对照\n\n| 规则 | 出处 | 执行方式 |\n| --- | --- | --- |\n'
  assert.throws(() => checkRuleEnforcerTable(`${sampleTable}| 示例 | 本表 | \`npm run not-a-script\` |\n`, packageScripts), /不存在的命令/)
  assert.throws(
    () => checkRuleEnforcerTable(`${sampleTable}| 示例A | 本表 | \`npm run gone-one\` |\n| 示例B | 本表 | \`npm run gone-two\` |\n`, packageScripts),
    err => /npm run gone-one/.test(err.message) && /npm run gone-two/.test(err.message),
  )
  assert.throws(() => checkRuleEnforcerTable('# 无对照表\n', packageScripts), /缺少/)
  assert.throws(() => checkRuleEnforcerTable(`${sampleTable}| 缺列 | 本表 |\n`, packageScripts), /3 列/)
  assert.deepEqual(checkRuleEnforcerTable(`${sampleTable}| 示例 | 本表 | 仅文字 |\n\n## 下一节\n| a | b | \`npm run nope\` |\n`, {}), { rows: 1, textOnly: 1 })
  assert.throws(() => assertSkillPointer('demo', `---\nname: demo\ndescription: ${'长'.repeat(221)}\n---\nbody`, { maxLen: 220, requireNegativeBoundary: false }), /description 过长/)
  assert.throws(() => assertSkillPointer('demo', '---\nname: demo\ndescription: 用于执行某流程。\n---\nbody', { maxLen: 220, requireNegativeBoundary: true }), /负触发边界/)
  assert.throws(() => assertSkillPointer('demo', '---\nname: other\ndescription: 描述。\n---\nbody', { maxLen: 220, requireNegativeBoundary: false }), /目录名不一致/)
  const standardPath = '.agents/skills/workspace-pm/references/visual-standard.md'
  assert.equal(resolveHarnessLink(pmPath, 'references/visual-standard.md'), standardPath)
  assert.equal(resolveHarnessLink(standardPath, '../SKILL.md'), pmPath)
  assert.equal(harnessFiles.find(file => file.path === standardPath)?.kind, 'markdown')
  for (const href of ['https://example.com/SKILL.md', '//example.com/SKILL.md', '/AGENTS.md', '#local-heading',
    '../frontend-design/LICENSE.txt', 'scripts/render-visuals.mjs', 'references/unknown.md', '../../../../AGENTS.md',
    '../frontend-design/unknown.md', '..%5cfrontend-design%5cSKILL.md', '%00AGENTS.md', '%E0%A4%A']) {
    assert.equal(resolveHarnessLink(pmPath, href), null, `Must not navigate an unregistered link: ${href}`)
  }
  assert.equal(resolveHarnessLink('unknown.md', 'AGENTS.md'), null)
  for (const path of ['.agents/skills/frontend-design/LICENSE.txt', '.agents/skills/workspace-pm/scripts/render-visuals.mjs',
    '.agents/skills/workspace-pm/references/unknown.md', '.agents/skills/unknown/SKILL.md']) {
    assert.throws(() => validateHarnessFile(path, 'overwrite'), /只管理/)
  }
  const roles = JSON.parse(harnessFiles.find(file => file.kind === 'roles').template)
  roles.roles.PM.directories = ['src/content/../App.vue']
  assert.throws(() => validateRoles(roles), /路径跳转/)
  roles.roles.PM.directories = ['src/components']
  assert.throws(() => validateRoles(roles), /目录必须/)
  roles.roles.PM.directories = ['src/content/产品新目录']
  const api = await server.ssrLoadModule('/src/lib/local-workspace.ts')
  const { default: FolderConnection } = await server.ssrLoadModule('/src/components/WorkspaceFolderConnection.vue')
  const renderConnection = () => renderToString(h(FolderConnection, { busy: false }))
  // Model only the IndexedDB read transaction; the same stored handle survives each startup.
  let stored, finishRead, queries = 0, requests = 0, permission = 'prompt'
  const previousDB = globalThis.indexedDB
  globalThis.indexedDB = { open() {
    const open = { result: { close() {}, transaction() {
      const tx = { objectStore: () => ({ get: () => {
        const op = { result: stored }
        finishRead = () => { op.onsuccess(); tx.oncomplete() }
        return op
      } }) }
      return tx
    } } }
    queueMicrotask(() => open.onsuccess())
    return open
  } }
  async function startup() {
    const pending = api.restoreLocalProject()
    assert.equal(api.localProject.restoring, true)
    const loading = await renderConnection()
    assert.match(loading, /正在连接/); assert.doesNotMatch(loading, /<button/)
    finishRead(); await pending
    assert.equal(api.localProject.restoring, false)
  }
  try {
    await startup()
    assert.equal(api.localProject.rememberedName, '')
    assert.match(await renderConnection(), /选择 workspace 文件夹/)
    stored = await project('remembered')
    stored.queryPermission = undefined
    await startup()
    assert.equal(api.localProject.connected, false, 'A stored handle without a permission query is not a grant')
    stored.queryPermission = async ({ mode }) => { assert.equal(mode, 'readwrite'); queries++; return permission }
    stored.requestPermission = async ({ mode }) => { assert.equal(mode, 'readwrite'); requests++; return permission }
    await startup()
    assert.equal(api.localProject.rememberedName, stored.name)
    assert.equal(api.localProject.connected, false)
    const remembered = await renderConnection()
    assert.match(remembered, /允许访问并连接/); assert.doesNotMatch(remembered, /选择 workspace 文件夹/)
    assert.equal(requests, 0)
    await assert.rejects(api.reconnectRememberedProject(), /读写权限/)
    assert.equal(api.localProject.restoreError, '')
    permission = 'granted'
    await api.reconnectRememberedProject()
    assert.equal(api.localProject.name, stored.name)
    api.localProject.connected = false
    await startup()
    assert.equal(api.localProject.connected, true)
    await api.restoreLocalProject()
    assert.equal(queries, 2)
    api.localProject.connected = false
    stored.entries.delete('src')
    await startup()
    assert.equal(api.localProject.connected, false)
    assert.match(api.localProject.restoreError, /目录可能已移动/)
    assert.match(await renderConnection(), /重新选择/); assert.doesNotMatch(await renderConnection(), /允许访问并连接/)
    assert.equal(requests, 2)
  } finally {
    if (previousDB === undefined) delete globalThis.indexedDB
    else globalThis.indexedDB = previousDB
  }
  await api.connectLocalProject()
  const id = api.localProject.connectionId
  const content = await server.ssrLoadModule('/src/lib/content.ts')
  assert(content.docs.some(doc => doc.id === 'workspace-harness'), '连接没有任何文章的旧工程后，Harness 管理仍应可用')
  assert(content.docs.some(doc => doc.id === 'workspace-settings'), '旧工程应保留配置中心')
  const collision = { '06-空间配置/01-Harness管理.md': '---\nslug: custom-page\n---\nKeep my page' }
  const merged = content.withManagementPages(collision)
  assert.equal(merged['06-空间配置/01-Harness管理.md'], collision['06-空间配置/01-Harness管理.md'])
  assert.equal(content.buildKnowledge(merged).docs.filter(doc => doc.id === 'workspace-harness').length, 1)
  assert.equal(await api.readHarnessFile('AGENTS.md'), null)
  await api.writeHarnessFile('AGENTS.md', '# Team rules\nUse product context.', null, id)
  assert.equal(await api.readHarnessFile('AGENTS.md'), '# Team rules\nUse product context.')
  await assert.rejects(api.writeHarnessFile('AGENTS.md', '# changed', null, id), /其他编辑器/)
  await api.writeHarnessFile('harness/roles.json', JSON.stringify(roles), null, id)
  assert.deepEqual(api.localHarnessRoles.value.PM.directories, ['src/content/产品新目录'])
  const skill = harnessFiles.find(file => file.path.includes('workspace-pm/'))
  await api.writeHarnessFile(skill.path, skill.template, null, id)
  assert.equal(await api.readHarnessFile(skill.path), skill.template)
  for (const path of engineeringPaths) {
    const template = harnessFiles.find(file => file.path === path).template
    assert.equal(await api.readHarnessFile(path), null)
    await api.writeHarnessFile(path, template, null, id)
    assert.equal(await api.readHarnessFile(path), template)
    const edited = `${template}\n本工程的验证补充。\n`
    await api.writeHarnessFile(path, edited, template, id)
    assert.equal(await api.readHarnessFile(path), edited)
    await assert.rejects(api.writeHarnessFile(path, template, template, id), /其他编辑器/)
  }
  // Folder mode syncShared sanitizes personal paths into code/projects.example.json and AGENTS.md.
  const prevAgents = await api.readHarnessFile('AGENTS.md')
  await api.writeHarnessFile('AGENTS.md', `${prevAgents}\n<!-- BEGIN ai-workspace managed projects -->\nstale\n<!-- END ai-workspace managed projects -->\n`, prevAgents, id)
  await api.writeWorkspaceSettings(JSON.stringify({
    version: 1,
    workspace: { name: 'FolderHub' },
    roles: ['PM', 'FE'],
    projects: [{ id: 'unity-api', name: 'Unity API', path: '/Users/dev/Desktop/unity-api', repo: 'https://example.com/org/unity-api.git', note: 'Python 服务' }],
  }), null, id, { syncShared: true })
  const folderExample = JSON.parse(await api.readWorkspaceExampleSettings())
  assert.deepEqual(folderExample.roles, [])
  assert.equal(folderExample.projects[0].path, '../unity-api')
  const folderAgents = await api.readHarnessFile('AGENTS.md')
  assert.match(folderAgents, /`unity-api`（Unity API）：默认路径 `\.\.\/unity-api`/)
  assert.equal(folderAgents.includes('/Users/dev/Desktop'), false)
  // Damaged JSON must remain readable so the page can repair it.
  const handle = await (await selected.getDirectoryHandle('harness')).getFileHandle('roles.json')
  const stream = await handle.createWritable(); await stream.write('{broken'); await stream.close()
  assert.equal(await api.readHarnessFile('harness/roles.json'), '{broken')
  // Folder mode document saves: create/collision, update, external edit conflict, and media rollback on mid-save edit.
  const writeRaw = async (dir, relative, text) => {
    const segs = relative.split('/')
    const fileName = segs.pop()
    let cur = dir
    for (const seg of segs) cur = await cur.getDirectoryHandle(seg, { create: true })
    const fileHandle = await cur.getFileHandle(fileName, { create: true })
    const s = await fileHandle.createWritable(); await s.write(text); await s.close()
  }
  const readRaw = async (dir, relative) => {
    const segs = relative.split('/')
    const fileName = segs.pop()
    let cur = dir
    for (const seg of segs) cur = await cur.getDirectoryHandle(seg)
    return (await (await cur.getFileHandle(fileName)).getFile()).text()
  }
  const docTemplate = (body) => `---\ntitle: '保存冲突验收'\nslug: 'folder-save-probe'\ndescription: '验证文件夹直连防覆盖'\ndate: '2026-11-22'\nupdated: '2026-11-22'\nstatus: '测试'\nlifecycle: current\nkind: guide\nowner: 'QA'\ntopic: '保存冲突测试'\ntags:\n  - 测试\n---\n\n${body}\n`
  await api.createLocalFolder('', '01-验收')
  const docV1 = docTemplate('初始内容')
  const createdDoc = await api.saveLocalDocument('01-验收/probe.md', docV1, undefined, [])
  assert.equal(createdDoc.id, 'folder-save-probe')
  assert.equal(await readRaw(selected, 'src/content/01-验收/probe.md'), docV1)
  await assert.rejects(api.saveLocalDocument('01-验收/probe.md', docTemplate('撞名覆盖'), undefined, []), /同名文档已存在/)
  assert.equal(await readRaw(selected, 'src/content/01-验收/probe.md'), docV1)
  const docV2 = docTemplate('正常更新')
  await api.saveLocalDocument('01-验收/probe.md', docV2, docV1, [])
  assert.equal(await readRaw(selected, 'src/content/01-验收/probe.md'), docV2)
  const externalV1 = docTemplate('外部编辑器已改写')
  await writeRaw(selected, 'src/content/01-验收/probe.md', externalV1)
  await assert.rejects(api.saveLocalDocument('01-验收/probe.md', docTemplate('陈旧草稿'), docV2, []), /其他编辑器修改/)
  assert.equal(await readRaw(selected, 'src/content/01-验收/probe.md'), externalV1)
  let injectMidSave = null
  const rootWithHook = directory('hooked', async (writtenName) => {
    if (injectMidSave && writtenName === 'probe-conflict.png') {
      const fn = injectMidSave; injectMidSave = null; await fn()
    }
  })
  await rootWithHook.getFileHandle('package.json', { create: true })
  await (await rootWithHook.getDirectoryHandle('src', { create: true })).getDirectoryHandle('content', { create: true })
  selected = rootWithHook; await api.connectLocalProject()
  await api.createLocalFolder('', '01-验收')
  await api.saveLocalDocument('01-验收/probe.md', docV1, undefined, [])
  const externalMidSave = docTemplate('写媒体期间外部修改')
  injectMidSave = () => writeRaw(rootWithHook, 'src/content/01-验收/probe.md', externalMidSave)
  const draftWithMedia = docTemplate('带图草稿\n\n![p](./media/probe-conflict.png)')
  await assert.rejects(
    api.saveLocalDocument('01-验收/probe.md', draftWithMedia, docV1, [{ source: './media/probe-conflict.png', file: new File(['png-bytes'], 'probe-conflict.png', { type: 'image/png' }), objectUrl: 'blob:test' }]),
    /保存期间文件发生变化/,
  )
  assert.equal(await readRaw(rootWithHook, 'src/content/01-验收/probe.md'), externalMidSave)
  const mediaDir = await (await rootWithHook.getDirectoryHandle('public')).getDirectoryHandle('media')
  assert.equal(mediaDir.entries.has('probe-conflict.png'), false, '保存冲突后须回滚本次写入的媒体文件')
  selected = await project('B'); await api.connectLocalProject()
  await assert.rejects(api.writeHarnessFile('AGENTS.md', '# Old draft', null, id), /workspace 已变化/)
  assert.equal(selected.entries.has('AGENTS.md'), false)
  console.log('Harness validated: templates, scope, role forms, skill metadata, registered product-design and engineering links, rule creation and updates, folder document conflict & rollback, live role refresh, damaged-file recovery and project isolation.')
} finally {
  if (previousWindow === undefined) delete globalThis.window
  else globalThis.window = previousWindow
  await server.close()
}
