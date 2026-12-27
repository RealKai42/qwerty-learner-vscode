#!/usr/bin/env node
/**
 * Syncs dictionary catalog metadata (`assets/dictionaries.json`) and bundled default
 * dictionary (`assets/dicts/CET4_T.json`) from RealKai42/qwerty-learner.
 *
 * Security: Parses both `dictionary.ts` and `dictionaryAliases.ts` purely via static
 * TypeScript AST traversal — never transpiles or executes remote code.
 *
 * Usage:
 *   node scripts/sync-dicts.mjs              # Uses sibling ../qwerty-learner if present, else remote
 *   node scripts/sync-dicts.mjs --remote     # Forces fetching from GitHub master
 *   node scripts/sync-dicts.mjs --source /path/to/qwerty-learner
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const defaultLocalSource = path.resolve(repoRoot, '..', 'qwerty-learner')
const RAW_BASE = 'https://raw.githubusercontent.com/RealKai42/qwerty-learner/master'

const BUNDLED_DICT_FILE = 'CET4_T.json'

function parseArgs() {
  const args = process.argv.slice(2)
  let forceRemote = false
  let sourceDir = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--remote') forceRemote = true
    if (args[i] === '--source' && args[i + 1]) sourceDir = path.resolve(args[++i])
  }
  return { forceRemote, sourceDir }
}

async function readTextSource(relativePath, localRoot) {
  if (localRoot) {
    const fullPath = path.join(localRoot, relativePath)
    if (fs.existsSync(fullPath)) {
      return fs.readFileSync(fullPath, 'utf8')
    }
  }
  const url = `${RAW_BASE}/${relativePath}`
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`)
  }
  return res.text()
}

function getPropertyName(prop, sourceFile) {
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
    return prop.name.text
  }
  return prop.name.getText(sourceFile)
}

function extractStringArray(expr) {
  if (!ts.isArrayLiteralExpression(expr)) return []
  return expr.elements
    .filter((el) => ts.isStringLiteral(el) || ts.isNoSubstitutionTemplateLiteral(el))
    .map((el) => el.text)
}

function extractRegexLiteral(expr) {
  if (!ts.isRegularExpressionLiteral(expr)) return null
  const raw = expr.text
  const lastSlash = raw.lastIndexOf('/')
  if (lastSlash <= 0) return null
  const pattern = raw.slice(1, lastSlash)
  // Strip stateful flags (g/y) so repeated .test() calls across dictionaries never drift on lastIndex
  const flags = raw.slice(lastSlash + 1).replace(/[gy]/g, '')
  try {
    return new RegExp(pattern, flags)
  } catch {
    return null
  }
}

function extractDictionaries(sourceCode) {
  const sourceFile = ts.createSourceFile('dictionary.ts', sourceCode, ts.ScriptTarget.Latest, true)
  const entries = []
  const seenIds = new Set()

  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const entry = {}
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue
        const key = getPropertyName(prop, sourceFile)
        const init = prop.initializer

        if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
          entry[key] = init.text
        } else if (ts.isNumericLiteral(init)) {
          entry[key] = Number(init.text)
        } else if (key === 'tags') {
          entry.tags = extractStringArray(init)
        }
      }

      if (entry.id && entry.url && entry.name && !seenIds.has(entry.id)) {
        seenIds.add(entry.id)
        const normalizedUrl = String(entry.url).replace(/^\/?dicts\//, '').replace(/^\//, '')
        entries.push({
          id: String(entry.id),
          name: String(entry.name),
          description: String(entry.description ?? ''),
          category: String(entry.category ?? '其他'),
          tags: Array.isArray(entry.tags) ? entry.tags : [],
          url: normalizedUrl,
          length: Number(entry.length) || 0,
          language: String(entry.language ?? 'en'),
          languageCategory: String(entry.languageCategory ?? 'en'),
          ...(entry.defaultPronIndex !== undefined ? { defaultPronIndex: Number(entry.defaultPronIndex) } : {}),
        })
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return entries
}

/**
 * Pure static AST parser for `dictionaryAliases.ts` — executes zero remote code.
 */
function parseAliasesStatically(sourceCode) {
  const sourceFile = ts.createSourceFile('dictionaryAliases.ts', sourceCode, ts.ScriptTarget.Latest, true)
  const primaryRules = []
  const legacyRules = []

  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const rule = {}
      let isLegacy = false
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue
        const key = getPropertyName(prop, sourceFile)
        const init = prop.initializer

        if (key === 'words' || key === 'ids' || key === 'tags' || key === 'categories') {
          const arr = extractStringArray(init)
          if (arr.length > 0) rule[key] = arr
        } else if (key === 'text') {
          const regex = extractRegexLiteral(init)
          if (regex) rule.text = regex
        } else if ((key === 'wasName' || key === 'wasDescription') && init.kind === ts.SyntaxKind.TrueKeyword) {
          isLegacy = true
        }
      }

      if (Array.isArray(rule.words) && rule.words.length > 0 && (rule.ids || rule.tags || rule.categories || rule.text)) {
        if (isLegacy) legacyRules.push(rule)
        else primaryRules.push(rule)
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)

  // Statically generated textbook grade & JLPT level rules placed BEFORE legacy wasName/wasDescription rules
  const syntheticRules = []
  for (const grade of '一二三四五六七八九') {
    syntheticRules.push({ words: [`${grade}上`], text: new RegExp(`${grade}年级(上|全册)`) })
    syntheticRules.push({ words: [`${grade}下`], text: new RegExp(`${grade}年级(下|全册)`) })
  }
  const jpLevels = ['一', '二', '三', '四', '五']
  jpLevels.forEach((level, idx) => {
    syntheticRules.push({ words: [`日语${level}级`, `日语 N${idx + 1}`], text: new RegExp(`N${idx + 1}`) })
  })

  return [...primaryRules, ...syntheticRules, ...legacyRules]
}

function attachAliases(entries, aliases) {
  if (!aliases.length) return entries

  return entries.map((entry) => {
    const matched = new Set()
    const haystack = `${entry.name} ${entry.description} ${entry.tags.join(' ')}`
    for (const rule of aliases) {
      if (!Array.isArray(rule.words) || rule.words.length === 0) continue
      const hitById = Array.isArray(rule.ids) && rule.ids.includes(entry.id)
      const hitByTag = Array.isArray(rule.tags) && rule.tags.some((t) => entry.tags.includes(t))
      const hitByCat = Array.isArray(rule.categories) && rule.categories.includes(entry.category)
      const hitByText = rule.text instanceof RegExp && rule.text.test(haystack)
      if (hitById || hitByTag || hitByCat || hitByText) {
        for (const w of rule.words) {
          if (typeof w === 'string' && w.trim() && !haystack.toLowerCase().includes(w.toLowerCase())) {
            matched.add(w.trim())
          }
        }
      }
    }
    if (matched.size > 0) {
      return { ...entry, aliases: Array.from(matched).slice(0, 8) }
    }
    return entry
  })
}

async function main() {
  const { forceRemote, sourceDir } = parseArgs()
  let localRoot = null
  if (!forceRemote) {
    const candidate = sourceDir ?? defaultLocalSource
    if (fs.existsSync(path.join(candidate, 'src', 'resources', 'dictionary.ts'))) {
      localRoot = candidate
    }
  }

  console.log(`[sync-dicts] Source: ${localRoot ?? RAW_BASE}`)

  const dictTs = await readTextSource('src/resources/dictionary.ts', localRoot)
  let aliases = []
  try {
    const aliasTs = await readTextSource('src/resources/dictionaryAliases.ts', localRoot)
    aliases = parseAliasesStatically(aliasTs)
  } catch {
    // Optional aliases file
  }

  const rawEntries = extractDictionaries(dictTs)
  if (rawEntries.length === 0) {
    throw new Error('Parsed 0 dictionaries from dictionary.ts — aborting sync')
  }

  const entries = attachAliases(rawEntries, aliases)
  const outCatalogPath = path.join(repoRoot, 'assets', 'dictionaries.json')
  fs.mkdirSync(path.dirname(outCatalogPath), { recursive: true })
  fs.writeFileSync(outCatalogPath, JSON.stringify(entries, null, 2) + '\n', 'utf8')

  const cet4Text = await readTextSource(`public/dicts/${BUNDLED_DICT_FILE}`, localRoot)
  const parsedCet4 = JSON.parse(cet4Text.replace(/^\uFEFF/, ''))
  if (!Array.isArray(parsedCet4) || parsedCet4.length === 0) {
    throw new Error(`Invalid bundled default dictionary ${BUNDLED_DICT_FILE}`)
  }
  const outDefaultDictPath = path.join(repoRoot, 'assets', 'dicts', BUNDLED_DICT_FILE)
  fs.mkdirSync(path.dirname(outDefaultDictPath), { recursive: true })
  fs.writeFileSync(outDefaultDictPath, JSON.stringify(parsedCet4), 'utf8')

  console.log(
    `[sync-dicts] Wrote ${entries.length} dictionaries (${aliases.length} alias rules) to assets/dictionaries.json and bundled ${BUNDLED_DICT_FILE} (${parsedCet4.length} words).`,
  )
}

main().catch((err) => {
  console.error('[sync-dicts] Error:', err)
  process.exit(1)
})
