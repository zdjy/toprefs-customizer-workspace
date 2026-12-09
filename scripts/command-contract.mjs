import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseStrictCliArgs } from './cli-args.mjs'
import { validateWorkspaceCliArgs, WORKSPACE_CLI_SPECS } from './workspace.mjs'
import { validateWorktreeCliArgs, WORKTREE_CLI_SPECS } from './worktree.mjs'
import { validateTemplateCliArgs } from './template-sync.mjs'
import { validateKnowledgeCliArgs, KNOWLEDGE_CLI_SPECS } from './knowledge.mjs'
import { validateMediaCliArgs } from './media-dimensions.mjs'
import { validateCheckContentCliArgs } from './check-content.mjs'
import { validateCheckEngineCliArgs } from './check-content-engine.mjs'
import { validateBuildPrototypeCliArgs } from '../.agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs'
import { validateRenderVisualsCliArgs } from '../.agents/skills/workspace-pm/scripts/render-visuals.mjs'

const defaultRoot = fileURLToPath(new URL('../', import.meta.url))
const SHELL_FENCE_LANG_RE = /^(?:sh|bash|zsh|shell|console)$/i
const INTERPRETER_RE = /^(?:sh|bash|zsh|dash|python(?:\d+(?:\.\d+)*)?|node|deno|bun)$/i
const WRAPPER_RE = /^(?:exec|time|nohup|sudo|env)$/
const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)$/
const REDIRECT_TOKEN_RE = /^(?:\d*(?:>>?|<<?|<>)(?:&\d+|\S*)?|\d*>&\d+)$/
const SCRIPT_PLACEHOLDER_RE = /[<>$*?{}\[\]]|\.\.\.|…/

const DEFAULT_VERIFY_START_USAGE = '用法：[VERIFY_PORT=5197] sh .agents/skills/verify-workspace/scripts/start.sh'

function readVerifyStartUsage(rootDir = defaultRoot) {
  const scriptPath = path.join(rootDir, '.agents/skills/verify-workspace/scripts/start.sh')
  if (!existsSync(scriptPath)) return DEFAULT_VERIFY_START_USAGE
  const raw = readFileSync(scriptPath, 'utf8')
  const match = raw.match(/printf\s+'(用法：[^'\r\n]+?)(?:\\n)?'/)
  return match ? match[1] : DEFAULT_VERIFY_START_USAGE
}

function validateVerifyStartShArgs(argv, { rootDir = defaultRoot } = {}) {
  const args = (Array.isArray(argv) ? argv : []).map(String)
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    return { help: true, usage: readVerifyStartUsage(rootDir) }
  }
  if (args.length > 0) {
    throw new Error(`verify-workspace/scripts/start.sh 不支持的参数：${args[0]}；端口请通过环境变量 VERIFY_PORT 指定`)
  }
  return { help: false }
}

const SCRIPT_VALIDATORS = new Map([
  ['scripts/workspace.mjs', (argv, opts) => validateWorkspaceCliArgs(argv, opts)],
  ['scripts/worktree.mjs', argv => validateWorktreeCliArgs(argv)],
  ['scripts/template-sync.mjs', argv => validateTemplateCliArgs(argv)],
  ['scripts/knowledge.mjs', (argv, opts) => validateKnowledgeCliArgs(argv, opts)],
  ['scripts/media-dimensions.mjs', argv => validateMediaCliArgs(argv)],
  ['scripts/check-content.mjs', argv => validateCheckContentCliArgs(argv)],
  ['scripts/check-content-engine.mjs', argv => validateCheckEngineCliArgs(argv)],
  ['scripts/check-harness.mjs', argv => parseStrictCliArgs(argv, {
    label: 'check:harness',
    usage: '用法：npm run check:harness',
    positionals: 'none',
  })],
  ['.agents/skills/workspace-pm-prototype/scripts/build-prototype.mjs', argv => validateBuildPrototypeCliArgs(argv)],
  ['.agents/skills/workspace-pm/scripts/render-visuals.mjs', argv => validateRenderVisualsCliArgs(argv)],
  ['.agents/skills/verify-workspace/scripts/start.sh', (argv, opts) => validateVerifyStartShArgs(argv, opts)],
])

function unquoteToken(raw) {
  if (raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))) {
    return raw.slice(1, -1)
  }
  return raw
}

function splitTopLevelPipes(text) {
  const parts = []
  let cur = ''
  let quote = null
  let angle = 0
  let bracket = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      cur += ch
      if (ch === '\\' && quote === '"' && i + 1 < text.length) cur += text[++i]
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue }
    if (ch === '<') { angle++; cur += ch; continue }
    if (ch === '>' && angle > 0) { angle--; cur += ch; continue }
    if (ch === '[') { bracket++; cur += ch; continue }
    if (ch === ']' && bracket > 0) { bracket--; cur += ch; continue }
    if (ch === '|' && angle === 0 && bracket === 0) {
      parts.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  parts.push(cur)
  return parts
}

function splitShellCommands(raw) {
  const segments = []
  let cur = ''
  let quote = null
  let angle = 0
  let bracket = 0
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    const next = raw[i + 1] || ''
    if (quote) {
      cur += ch
      if (ch === '\\' && quote === '"' && i + 1 < raw.length) cur += raw[++i]
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue }
    if (ch === '<') { angle++; cur += ch; continue }
    if (ch === '>' && angle > 0) { angle--; cur += ch; continue }
    if (ch === '[') { bracket++; cur += ch; continue }
    if (ch === ']' && bracket > 0) { bracket--; cur += ch; continue }
    if (angle === 0 && bracket === 0) {
      if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
        segments.push(cur)
        cur = ''
        i++
        continue
      }
      if (ch === ';' || ch === '|') {
        segments.push(cur)
        cur = ''
        continue
      }
    }
    cur += ch
  }
  segments.push(cur)
  return segments
}

function stripOuterParens(text) {
  let trimmed = text.trim()
  while (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    let depth = 0
    let quote = null
    let balanced = true
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i]
      if (quote) {
        if (ch === '\\' && quote === '"' && i + 1 < trimmed.length) i++
        else if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'") { quote = ch; continue }
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0 && i < trimmed.length - 1) { balanced = false; break }
      }
    }
    if (!balanced || depth !== 0) break
    trimmed = trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function tokenizeShellSegment(segment) {
  const cleaned = stripOuterParens(segment).replace(/^\$\s+/, '')
  if (!cleaned || cleaned.startsWith('#')) return []
  const tokens = []
  let i = 0
  const len = cleaned.length
  while (i < len) {
    while (i < len && /\s/.test(cleaned[i])) i++
    if (i >= len) break
    if (cleaned[i] === '#') break
    if (cleaned[i] === '[') {
      let depth = 0
      let quote = null
      const start = i
      while (i < len) {
        const ch = cleaned[i]
        if (quote) {
          if (ch === '\\' && quote === '"' && i + 1 < len) i += 2
          else { if (ch === quote) quote = null; i++ }
          continue
        }
        if (ch === '"' || ch === "'") { quote = ch; i++; continue }
        if (ch === '[') depth++
        else if (ch === ']') {
          depth--
          if (depth === 0) { i++; break }
        }
        i++
      }
      tokens.push({ text: cleaned.slice(start, i), raw: cleaned.slice(start, i), bracketed: true })
      continue
    }

    let raw = ''
    let text = ''
    let quote = null
    let angle = 0
    while (i < len) {
      const ch = cleaned[i]
      if (quote) {
        raw += ch
        if (ch === '\\' && quote === '"' && i + 1 < len) {
          const escaped = cleaned[++i]
          raw += escaped
          text += escaped
        } else if (ch === quote) {
          quote = null
        } else {
          text += ch
        }
        i++
        continue
      }
      if (angle > 0) {
        raw += ch
        text += ch
        if (ch === '<') angle++
        else if (ch === '>') angle--
        i++
        continue
      }
      if (/\s/.test(ch)) break
      if (ch === '"' || ch === "'") { quote = ch; raw += ch; i++; continue }
      if (ch === '<') { angle++; raw += ch; text += ch; i++; continue }
      if (ch === '[') break
      raw += ch
      text += ch
      i++
    }
    if (raw) tokens.push({ text, raw, bracketed: false })
  }
  return tokens
}

function stripLeadingCommandWrappers(tokens) {
  let idx = 0
  while (idx < tokens.length) {
    const tok = tokens[idx]
    if (tok.bracketed) {
      const inner = tok.text.slice(1, -1).trim()
      if (ENV_ASSIGN_RE.test(inner)) { idx++; continue }
      break
    }
    if (ENV_ASSIGN_RE.test(tok.raw)) { idx++; continue }
    if (WRAPPER_RE.test(tok.text)) {
      idx++
      while (idx < tokens.length && !tokens[idx].bracketed && tokens[idx].text.startsWith('-')) idx++
      continue
    }
    break
  }
  return tokens.slice(idx)
}

function stripShellRedirections(tokens) {
  const out = []
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    const isAnglePlaceholder = tok.raw.startsWith('<') && tok.raw.endsWith('>') && tok.raw.length > 2
    if (!tok.bracketed && !isAnglePlaceholder && REDIRECT_TOKEN_RE.test(tok.raw)) {
      if (/^(?:\d*(?:>>?|<<?|<>))$/.test(tok.raw) && i + 1 < tokens.length) i++
      continue
    }
    out.push(tok)
  }
  return out
}

function expandOptionalBracketToken(token) {
  const inner = token.text.slice(1, -1).trim()
  if (!inner) return []
  const variants = []
  for (const branch of splitTopLevelPipes(inner)) {
    const branchTokens = tokenizeShellSegment(branch)
    if (!branchTokens.length) continue
    const base = branchTokens.filter(item => !item.bracketed).map(item => item.text)
    const nestedTokens = branchTokens.filter(item => item.bracketed)
    const isBareDoubleDashGroup = base.length === 1 && base[0] === '--' && nestedTokens.length > 0
    if (base.length && !isBareDoubleDashGroup) variants.push(base)
    for (const nested of nestedTokens) {
      for (const nestedVariant of expandOptionalBracketToken(nested)) {
        variants.push([...base, ...nestedVariant])
      }
    }
  }
  return variants
}

function expandDocArgVariants(rawTokens) {
  for (const tok of rawTokens) {
    if (!tok.bracketed && (tok.text === '$@' || tok.raw === '"$@"')) return null
  }
  const baseArgs = rawTokens.filter(tok => !tok.bracketed).map(tok => tok.text)
  const optionalTokens = rawTokens.filter(tok => tok.bracketed)
  const variants = [baseArgs]
  for (const opt of optionalTokens) {
    for (const item of expandOptionalBracketToken(opt)) {
      variants.push([...baseArgs, ...item])
    }
  }
  return { baseArgs, variants, hasOptional: optionalTokens.length > 0 }
}

const NODE_VALUE_FLAG_RE = /^(?:-[rC]|--(?:require|import|loader|env-file|env-file-if-exists|conditions|title|redirect-warnings))$/

function resolveNodeScriptTokens(tokens) {
  let scriptIdx = -1
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.bracketed) return { kind: 'passthrough' }
    if (tok.text === '--') { scriptIdx = i + 1; break }
    if (/^(?:-[ecmp]|--eval|--print|--test(?:-[a-z-]+)?)$/.test(tok.text)) return { kind: 'passthrough' }
    if (NODE_VALUE_FLAG_RE.test(tok.text)) {
      i++
      continue
    }
    if (tok.text.startsWith('-')) continue
    scriptIdx = i
    break
  }
  if (scriptIdx === -1 || scriptIdx >= tokens.length || tokens[scriptIdx].bracketed) return { kind: 'passthrough' }
  return {
    kind: 'resolved',
    scriptRel: tokens[scriptIdx].text.replace(/^\.\//, ''),
    presetArgs: tokens.slice(scriptIdx + 1).map(tok => tok.text),
  }
}

function classifyPackageScript(rawCmd) {
  const segments = splitShellCommands(rawCmd).map(s => s.trim()).filter(Boolean)
  if (segments.length !== 1) return { kind: 'composite', raw: rawCmd }
  const tokens = stripLeadingCommandWrappers(tokenizeShellSegment(segments[0]))
  if (tokens.length >= 2 && tokens[0].text === 'node') {
    const resolved = resolveNodeScriptTokens(tokens)
    if (resolved.kind === 'resolved') {
      const { scriptRel, presetArgs } = resolved
      if (SCRIPT_VALIDATORS.has(scriptRel)) {
        return { kind: 'node-script', scriptRel, presetArgs }
      }
      if (scriptRel.startsWith('scripts/')) {
        return { kind: 'unregistered-node-script', scriptRel, raw: rawCmd }
      }
    }
  }
  return { kind: 'passthrough', raw: rawCmd }
}

export function createWorkspaceCommandContract({ rootDir = defaultRoot, packageJson = null } = {}) {
  const pkg = packageJson ?? JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
  const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {}
  const npmScripts = new Map()
  const unregistered = []
  for (const [name, cmd] of Object.entries(scripts)) {
    if (typeof cmd !== 'string') continue
    const classified = classifyPackageScript(cmd)
    if (classified.kind === 'unregistered-node-script') {
      unregistered.push(`npm run ${name} -> ${classified.scriptRel}`)
      continue
    }
    npmScripts.set(name, classified)
  }
  if (unregistered.length) {
    throw new Error(
      `package.json 中以下自有 scripts/ 命令未在 scripts/command-contract.mjs 的 SCRIPT_VALIDATORS 登记参数校验器：\n${unregistered.join('\n')}`,
    )
  }
  return { npmScripts, scriptValidators: SCRIPT_VALIDATORS }
}

function validateNpmRunInvocation(contract, scriptName, userArgs, { allowPlaceholders = true } = {}) {
  const entry = contract.npmScripts.get(scriptName)
  if (!entry) return null
  if (entry.kind === 'composite') {
    if (userArgs.length > 0) {
      return `复合命令 npm run ${scriptName} 不支持通过命令行追加参数`
    }
    return null
  }
  if (userArgs.length > 0) {
    if (userArgs[0] !== '--') {
      return `npm run ${scriptName} 传参须在参数前加 --（避免被 npm 静默吞掉参数）`
    }
    if (userArgs.length === 1) {
      return `npm run ${scriptName} 的 -- 后缺少实际参数`
    }
  }
  if (entry.kind === 'passthrough') return null
  const validator = contract.scriptValidators.get(entry.scriptRel)
  if (!validator) return null
  const forwarded = userArgs.length > 1 ? userArgs.slice(1) : []
  try {
    validator([...entry.presetArgs, ...forwarded], { allowPlaceholders })
    return null
  } catch (error) {
    return error?.message || String(error)
  }
}

function validateDirectScriptInvocation(contract, scriptRel, userArgs, { allowPlaceholders = true } = {}) {
  const validator = contract.scriptValidators.get(scriptRel)
  if (!validator) return null
  try {
    validator(userArgs, { allowPlaceholders })
    return null
  } catch (error) {
    return error?.message || String(error)
  }
}

function extractCommandInvocation(segment, contract) {
  const tokens = stripShellRedirections(stripLeadingCommandWrappers(tokenizeShellSegment(segment)))
  if (!tokens.length || tokens[0].bracketed) return null
  const first = tokens[0].text
  if (first === 'npm' && tokens[1] && !tokens[1].bracketed && tokens[1].text === 'run') {
    if (!tokens[2] || tokens[2].bracketed) return null
    const scriptName = unquoteToken(tokens[2].text)
    if (!scriptName || SCRIPT_PLACEHOLDER_RE.test(scriptName)) return null
    if (!contract.npmScripts.has(scriptName)) return null
    return {
      kind: 'npm',
      label: `npm run ${scriptName}`,
      scriptName,
      rawArgTokens: tokens.slice(3),
    }
  }

  const firstBase = path.posix.basename(first)
  if (INTERPRETER_RE.test(firstBase)) {
    if (/[\\/]/.test(first) && !first.startsWith('/usr/') && !first.startsWith('/bin/')) return null
    let scriptIdx = -1
    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i]
      if (tok.bracketed) return null
      if (tok.text === '--') { scriptIdx = i + 1; break }
      if (/^(?:-[ecmp]|--eval|--print)$/.test(tok.text)) return null
      if (tok.text.startsWith('-')) continue
      scriptIdx = i
      break
    }
    if (scriptIdx === -1 || scriptIdx >= tokens.length || tokens[scriptIdx].bracketed) return null
    const candidate = tokens[scriptIdx].text
    if (!candidate || SCRIPT_PLACEHOLDER_RE.test(candidate)) return null
    const scriptRel = candidate.replace(/^\.\//, '')
    if (!contract.scriptValidators.has(scriptRel)) return null
    return {
      kind: 'script',
      label: `${first} ${scriptRel}`,
      scriptRel,
      rawArgTokens: tokens.slice(scriptIdx + 1),
    }
  }

  if (/^\.\//.test(first) && !SCRIPT_PLACEHOLDER_RE.test(first)) {
    const scriptRel = first.slice(2)
    if (contract.scriptValidators.has(scriptRel)) {
      return {
        kind: 'script',
        label: first,
        scriptRel,
        rawArgTokens: tokens.slice(1),
      }
    }
  }

  return null
}

function extractShellSnippets(raw) {
  const snippets = []
  const lines = String(raw || '').split(/\r?\n/)
  let fence = null
  let pendingLine = ''
  let pendingStartLine = 0

  const flushFenceLine = () => {
    if (pendingLine.trim()) snippets.push({ text: pendingLine, lineNo: pendingStartLine, inFence: true })
    pendingLine = ''
    pendingStartLine = 0
  }

  lines.forEach((line, index) => {
    const lineNo = index + 1
    if (!fence) {
      const open = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s`~]*)/)
      if (open) {
        fence = { ch: open[1][0], len: open[1].length, lang: (open[2] || '').toLowerCase() }
        return
      }
      for (const match of line.matchAll(/(`+)([^\r\n`]+?)\1/g)) {
        snippets.push({ text: match[2], lineNo, inFence: false })
      }
      return
    }
    if (new RegExp(`^\\s{0,3}${fence.ch}{${fence.len},}\\s*$`).test(line)) {
      flushFenceLine()
      fence = null
      return
    }
    if (fence.lang && !SHELL_FENCE_LANG_RE.test(fence.lang)) return
    const continued = line.replace(/\s+$/, '').endsWith('\\') && !line.trimStart().startsWith('#')
    const part = continued ? line.replace(/\s+$/, '').slice(0, -1) : line
    if (!pendingLine) pendingStartLine = lineNo
    pendingLine = pendingLine ? `${pendingLine} ${part.trimStart()}` : part
    if (!continued) flushFenceLine()
  })
  flushFenceLine()
  return snippets
}

function validateInvocationVariants(inv, contract, { skipEmptyBaseWithOptional = false } = {}) {
  const expanded = expandDocArgVariants(inv.rawArgTokens)
  if (!expanded) return null
  const candidates = (skipEmptyBaseWithOptional && expanded.hasOptional && expanded.baseArgs.length === 0)
    ? expanded.variants.slice(1)
    : expanded.variants

  const seen = new Set()
  for (const args of candidates) {
    const key = JSON.stringify(args)
    if (seen.has(key)) continue
    seen.add(key)
    const err = inv.kind === 'npm'
      ? validateNpmRunInvocation(contract, inv.scriptName, args, { allowPlaceholders: true })
      : validateDirectScriptInvocation(contract, inv.scriptRel, args, { allowPlaceholders: true })
    if (err) {
      const shown = args.length ? `${inv.label} ${args.join(' ')}` : inv.label
      return { shown, err }
    }
  }
  return null
}

const DANGLING_NPM_PASSTHROUGH_RE = /^--\s+--\S/

export function collectGuideCommandArgErrors(file, raw, contract) {
  if (!contract) return []
  const errors = []
  for (const snippet of extractShellSnippets(raw)) {
    const trimmedSnippet = snippet.text.trim()
    if (!snippet.inFence && DANGLING_NPM_PASSTHROUGH_RE.test(trimmedSnippet)) {
      errors.push(`${file}:${snippet.lineNo}：悬空的 npm 透传参数片段（${trimmedSnippet}）——请写为包含 npm run <命令> -- ... 的完整可复制命令`)
      continue
    }
    for (const seg of splitShellCommands(snippet.text)) {
      const inv = extractCommandInvocation(seg, contract)
      if (!inv) continue
      // Inline bare `npm run <cmd>` without args is a prose/table symbol mention (Level 1 only).
      if (inv.kind === 'npm' && !snippet.inFence && inv.rawArgTokens.length === 0) continue

      const mismatch = validateInvocationVariants(inv, contract, { skipEmptyBaseWithOptional: !snippet.inFence })
      if (mismatch) {
        errors.push(`${file}:${snippet.lineNo}：本仓命令参数无效（${mismatch.shown}）——${mismatch.err}`)
      }
    }
  }
  return errors
}

const SCRIPT_SUBCOMMANDS = new Map([
  ['scripts/workspace.mjs', Object.keys(WORKSPACE_CLI_SPECS)],
  ['scripts/worktree.mjs', Object.keys(WORKTREE_CLI_SPECS)],
  ['scripts/knowledge.mjs', Object.keys(KNOWLEDGE_CLI_SPECS)],
  ['scripts/template-sync.mjs', ['init', 'check', 'pull']],
])

const USAGE_PREFIX_RE = /^\s*(?:用法\s*[：:]|Usage\s*:)/i
const USAGE_CMD_START_RE = /^(?:npm\s+run\b|node\b|sh\b|bash\b|zsh\b|python\d*\b|\.\/|\[[A-Za-z_][A-Za-z0-9_]*=)/

export function collectCliHelpContractErrors(contract, { rootDir = defaultRoot, includeScriptValidators = true } = {}) {
  if (!contract) return []
  const probes = []
  const seen = new Set()
  const addProbe = (label, scriptRel, probeArgs) => {
    const key = `${scriptRel}\0${JSON.stringify(probeArgs)}`
    if (seen.has(key)) return
    seen.add(key)
    probes.push({ label, scriptRel, probeArgs })
  }

  for (const [scriptName, entry] of contract.npmScripts.entries()) {
    if (entry.kind !== 'node-script') continue
    addProbe(`npm run ${scriptName} -- --help`, entry.scriptRel, [...entry.presetArgs, '--help'])
  }
  if (includeScriptValidators) {
    for (const scriptRel of contract.scriptValidators.keys()) {
      addProbe(`${scriptRel} --help`, scriptRel, ['--help'])
      for (const subcmd of SCRIPT_SUBCOMMANDS.get(scriptRel) ?? []) {
        addProbe(`${scriptRel} ${subcmd} --help`, scriptRel, [subcmd, '--help'])
      }
    }
  }

  const errors = []
  for (const { label, scriptRel, probeArgs } of probes) {
    const validator = contract.scriptValidators.get(scriptRel)
    if (!validator) continue
    let res
    try {
      res = validator(probeArgs, { allowPlaceholders: true, rootDir })
    } catch (error) {
      errors.push(`${label}：执行 --help 抛错——${error?.message || String(error)}`)
      continue
    }
    if (!res || res.help !== true || typeof res.usage !== 'string' || !res.usage.trim()) {
      errors.push(`${label}：--help 未返回有效的 { help: true, usage }`)
      continue
    }

    let recognizedCount = 0
    res.usage.split(/\r?\n/).forEach((line, index) => {
      const lineNo = index + 1
      const hasUsagePrefix = USAGE_PREFIX_RE.test(line)
      const cleaned = (hasUsagePrefix ? line.replace(USAGE_PREFIX_RE, '') : line).trimStart()
      const cmdLine = cleaned.replace(/\s{2,}(?=[^\s-[<]).*$/, '').trim()
      if (!cmdLine) return
      if (!hasUsagePrefix && !USAGE_CMD_START_RE.test(cmdLine)) return

      for (const seg of splitShellCommands(cmdLine)) {
        const trimmedSeg = seg.trim()
        if (!trimmedSeg) continue
        const inv = extractCommandInvocation(trimmedSeg, contract)
        if (!inv) {
          errors.push(`${label}:${lineNo}：帮助用法包含无法识别的命令或未加括号的 | 分隔（${trimmedSeg}）`)
          continue
        }
        recognizedCount++
        const mismatch = validateInvocationVariants(inv, contract)
        if (mismatch) {
          errors.push(`${label}:${lineNo}：帮助命令参数无效（${mismatch.shown}）——${mismatch.err}`)
        }
      }
    })
    if (recognizedCount === 0) {
      errors.push(`${label}：usage 未能解析出任何本仓受管命令`)
    }
  }
  return errors
}

export function checkSkillDocsCommandArgs(entries, templateDir = defaultRoot) {
  if (!existsSync(path.join(templateDir, 'package.json'))) {
    throw new Error(`模板目录缺少 package.json：${templateDir}`)
  }
  const contract = createWorkspaceCommandContract({ rootDir: templateDir })
  return entries.flatMap(([file, raw]) => collectGuideCommandArgErrors(file, raw, contract))
}
