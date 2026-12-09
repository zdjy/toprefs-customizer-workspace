import { realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DOC_PLACEHOLDER_RE = /[<>[\]{}*]|^\.\.\.|…|YYYY|天数|篇数|角色|状态|类型|主题|负责人|标签|目录|路径|地址|分支|标识/

export function isDocPlaceholderValue(value) {
  return DOC_PLACEHOLDER_RE.test(String(value ?? '').trim())
}

export function isCliEntrypoint(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false
  const resolveCanonical = target => {
    try { return realpathSync(target) }
    catch { return path.resolve(target) }
  }
  return resolveCanonical(argv1) === resolveCanonical(fileURLToPath(importMetaUrl))
}

export function parseStrictCliArgs(argv, spec = {}) {
  const {
    label = '',
    usage = '',
    boolFlags = [],
    valueFlags = [],
    repeatableFlags = [],
    shortAliases = {},
    positionals: positionalMode = 'none',
    allowDoubleDashTerms = false,
    allowHelp = true,
  } = spec

  const prefix = label ? `${label} ` : ''
  const boolSet = new Set(boolFlags)
  const valueSet = new Set(valueFlags)
  const repeatableSet = new Set(repeatableFlags)
  const bools = Object.create(null)
  const values = Object.create(null)
  const lists = Object.create(null)
  for (const name of repeatableSet) lists[name] = []
  const positionals = []

  const addPositional = token => {
    if (positionalMode === 'none') {
      throw new Error(`${prefix}不支持的参数：${token}${usage ? `（${usage}）` : ''}`)
    }
    if (positionalMode === 'optional' && positionals.length >= 1) {
      throw new Error(`${prefix}不支持的参数：${token}${usage ? `（${usage}）` : ''}`)
    }
    positionals.push(token)
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i])

    if (arg === '--') {
      const rest = argv.slice(i + 1).map(String)
      if (!rest.length && positionalMode === 'none') {
        throw new Error(`${prefix}不支持的参数：--${usage ? `（${usage}）` : ''}`)
      }
      if (!allowDoubleDashTerms && positionalMode === 'none' && rest.length) {
        throw new Error(`${prefix}不支持的参数：${rest[0]}${usage ? `（${usage}）` : ''}`)
      }
      for (const token of rest) addPositional(token)
      break
    }

    if (allowHelp && (arg === '--help' || arg === '-h')) {
      return { help: true, usage, bools, values, lists, positionals: [] }
    }

    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=')
      const rawName = (eqIdx === -1 ? arg : arg.slice(0, eqIdx)).slice(2)
      if (!rawName) throw new Error(`${prefix}不支持的参数：${arg}`)

      if (boolSet.has(rawName)) {
        if (eqIdx !== -1) throw new Error(`${prefix}布尔参数 --${rawName} 不接受等号赋值`)
        bools[rawName] = true
        continue
      }

      if (valueSet.has(rawName) || repeatableSet.has(rawName)) {
        let value
        if (eqIdx !== -1) {
          value = arg.slice(eqIdx + 1)
          if (!value.trim()) throw new Error(`${prefix}--${rawName} 需要参数值`)
        } else {
          const next = argv[i + 1]
          if (next === undefined || String(next).startsWith('-') || !String(next).trim()) {
            throw new Error(`${prefix}--${rawName} 需要参数值`)
          }
          value = String(next)
          i++
        }
        if (repeatableSet.has(rawName)) {
          lists[rawName].push(value)
        } else {
          if (Object.hasOwn(values, rawName) && values[rawName] !== value) {
            throw new Error(`${prefix}参数 --${rawName} 重复且值不一致`)
          }
          values[rawName] = value
        }
        continue
      }

      throw new Error(`${prefix}不支持的参数：--${rawName}${usage ? `（${usage}）` : ''}`)
    }

    if (arg.startsWith('-') && arg !== '-') {
      const eqIdx = arg.indexOf('=')
      const shortBody = (eqIdx === -1 ? arg : arg.slice(0, eqIdx)).slice(1)
      const mappedName = shortBody.length === 1 && Object.hasOwn(shortAliases, shortBody)
        ? shortAliases[shortBody]
        : null
      if (!mappedName) {
        throw new Error(`${prefix}不支持的参数：${arg}${usage ? `（${usage}）` : ''}`)
      }
      if (boolSet.has(mappedName)) {
        if (eqIdx !== -1) throw new Error(`${prefix}布尔参数 --${mappedName} 不接受等号赋值`)
        bools[mappedName] = true
        continue
      }
      if (valueSet.has(mappedName) || repeatableSet.has(mappedName)) {
        let value
        if (eqIdx !== -1) {
          value = arg.slice(eqIdx + 1)
          if (!value.trim()) throw new Error(`${prefix}--${mappedName} 需要参数值`)
        } else {
          const next = argv[i + 1]
          if (next === undefined || String(next).startsWith('-') || !String(next).trim()) {
            throw new Error(`${prefix}--${mappedName} 需要参数值`)
          }
          value = String(next)
          i++
        }
        if (repeatableSet.has(mappedName)) {
          lists[mappedName].push(value)
        } else {
          if (Object.hasOwn(values, mappedName) && values[mappedName] !== value) {
            throw new Error(`${prefix}参数 --${mappedName} 重复且值不一致`)
          }
          values[mappedName] = value
        }
        continue
      }
      throw new Error(`${prefix}不支持的参数：${arg}`)
    }

    addPositional(arg)
  }

  return { help: false, bools, values, lists, positionals }
}
