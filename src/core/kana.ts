/**
 * Japanese kana and romaji utilities ported from RealKai42/qwerty-learner.
 */

function notationToKana(notation: string | undefined): string {
  const first = (notation ?? '').split('/')[0]
  const reading = first
    .replace(/[\u4e00-\u9fff\u3400-\u4dbf々〆ヶ]+[(（]([\u3040-\u30ffー]+)[)）]/g, '$1')
    .replace(/[\s・~～〜]/g, '')
  return /^[\u3041-\u3096\u30a1-\u30faー]+$/.test(reading) ? reading : ''
}

function looseKana(kana: string): string {
  return kana
    .replace(/づ/g, 'ず')
    .replace(/ぢ/g, 'じ')
    .replace(/[なにぬねの]/g, 'ん')
    .replace(/[ゃゅょ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 1))
    .replace(/[あいうえおー]/g, '')
}

export function kanaReading(romaji: string, notation?: string): string {
  const fromRomaji = romajiToHiragana(romaji)
  const reading = notationToKana(notation)
  if (/[ァ-ヺ]/.test(reading)) return reading
  return reading && looseKana(reading) === looseKana(fromRomaji) ? reading : fromRomaji
}

export function romajiToHiragana(romaji: string): string {
  const changeStr = romaji.toLowerCase()
  const resultStr = changeStr.split('')

  for (let i = 0; i < changeStr.length - 1; i++) {
    const currentCharacter = changeStr[i]
    const nextCharacter = changeStr[i + 1]

    const isDoubleConsonant = currentCharacter === nextCharacter && currentCharacter !== 'n'
    const isExceptionalCase = currentCharacter === 't' && nextCharacter === 'c'

    if (isRomanConsonant(currentCharacter) && (isDoubleConsonant || isExceptionalCase)) {
      resultStr[i] = 'っ'
    }
  }

  let result = ''
  let currentOffset = 0
  while (currentOffset < resultStr.length) {
    const maxSubstringLength = Math.min(4, resultStr.length - currentOffset)

    for (let substringLength = maxSubstringLength; substringLength > 0; substringLength--) {
      const substring = resultStr.slice(currentOffset, currentOffset + substringLength)
      const replacementString = romajiToHiraganaJson[substring.join('')]

      if (replacementString !== undefined) {
        result += replacementString
        currentOffset += substring.length
        break
      }

      if (substringLength === 1) {
        const mark = substring[0]
        if (mark !== "'" && mark !== '\u2019' && mark !== '~' && mark !== '\uFF5E' && mark !== '\u301C') {
          result += mark
        }
        currentOffset += 1
        break
      }
    }
  }

  return result
}

function isRomanConsonant(character: string): boolean {
  return character >= 'a' && character <= 'z' && !isRomanVowel(character)
}

function isRomanVowel(character: string): boolean {
  return character === 'a' || character === 'i' || character === 'u' || character === 'e' || character === 'o'
}

const hepburnToKunreiShikiSyllables: Record<string, string> = {
  shi: 'si',
  sha: 'sya',
  shu: 'syu',
  she: 'sye',
  sho: 'syo',
  chi: 'ti',
  cha: 'tya',
  chu: 'tyu',
  che: 'tye',
  cho: 'tyo',
  tsu: 'tu',
  fu: 'hu',
  ji: 'zi',
  ja: 'zya',
  ju: 'zyu',
  je: 'zye',
  jo: 'zyo',
}

const romajiSpellingGroups: string[][] = [
  ...Object.entries(hepburnToKunreiShikiSyllables).map(([hepburn, kunrei]) => {
    const variants = [hepburn, kunrei]
    if (/^ch[aueo]$/.test(hepburn)) variants.push('cy' + hepburn.slice(-1))
    if (/^j[aueo]$/.test(hepburn)) variants.push('jy' + hepburn.slice(-1))
    return variants
  }),
  ['cyi', 'tyi'],
  ['jyi', 'zyi'],
]

const ROMAJI_EXPANDED_GROUPS: string[][] = romajiSpellingGroups.flatMap((spellings) => {
  const hepburn = spellings[0]
  const doubled = spellings.map((spelling) => spelling[0] + spelling)
  if (hepburn.startsWith('ch')) doubled.push('t' + hepburn)
  return [spellings, doubled]
})

const ROMAJI_VARIANT_ENTRIES: { variants: string[]; variant: string }[] = ROMAJI_EXPANDED_GROUPS.flatMap((variants) =>
  variants.map((variant) => ({ variants, variant })),
).sort((a, b) => b.variant.length - a.variant.length)

/**
 * Match a romaji target against user input allowing mixed Hepburn / Kunrei-shiki / `nn` nasal spellings
 * (ported from RealKai42/qwerty-learner).
 * Returns a valid complete target spelling continuing `input`, or `null` if `input` is an invalid prefix.
 */
export function matchRomajiInput(target: string, input: string, ignoreCase = true): string | null {
  const normalize = (value: string) => (ignoreCase ? value.toLowerCase() : value)
  const tokens: string[][] = []
  let offset = 0

  while (offset < target.length) {
    const rest = target.slice(offset).toLowerCase()

    // Dictionary n' represents one nasal ん (before vowels/y keep separator or nn)
    if (rest.startsWith("n'")) {
      const original = target.slice(offset, offset + 2)
      const n = original[0]
      const isUpperN = n === n.toUpperCase() && n !== n.toLowerCase()
      const nextChar = target[offset + 2]
      const nextIsUpper = Boolean(nextChar && nextChar === nextChar.toUpperCase() && nextChar !== nextChar.toLowerCase())
      const variants = [original]
      if (isUpperN) {
        if (nextIsUpper) {
          variants.push('NN')
        } else {
          variants.push('Nn', 'NN')
        }
      } else {
        variants.push('nn')
      }
      if (!/^[aeiouy]/.test(rest.slice(2))) variants.push(n)
      tokens.push(variants)
      offset += 2
      continue
    }

    const nasalLength = /^nn(?=$|[^aeiouyn'])/.test(rest) ? 2 : /^n(?=$|[^aeiouy'])/.test(rest) ? 1 : 0
    if (nasalLength) {
      const original = target.slice(offset, offset + nasalLength)
      let variants: string[]
      if (original === original.toLowerCase()) {
        variants = ['n', 'nn']
      } else if (original === original.toUpperCase()) {
        const nextChar = target[offset + nasalLength]
        const nextIsLower = Boolean(nextChar && nextChar !== nextChar.toUpperCase() && nextChar === nextChar.toLowerCase())
        variants = nasalLength === 1 && nextIsLower ? ['N', 'Nn', 'NN'] : ['N', 'NN']
      } else {
        // Title-case "Nn": preserve uppercase leading letter when ignoreCase is false
        variants = ['Nn', 'N']
      }
      tokens.push([original, ...variants.filter((variant) => variant !== original)])
      offset += nasalLength
      continue
    }

    const group = ROMAJI_VARIANT_ENTRIES.find(({ variant }) => rest.startsWith(variant))

    if (group) {
      const original = target.slice(offset, offset + group.variant.length)
      const variants = group.variants.map((variant) => {
        if (original === original.toUpperCase()) return variant.toUpperCase()
        if (original[0] === original[0].toUpperCase()) return variant[0].toUpperCase() + variant.slice(1)
        return variant
      })
      tokens.push([original, ...variants.filter((variant) => variant !== original)])
      offset += group.variant.length
    } else {
      tokens.push([target[offset++]])
    }
  }

  const failed = new Set<string>()
  const visit = (index: number, consumed: number): string | null => {
    if (index === tokens.length) return consumed === input.length ? '' : null
    const key = `${index}:${consumed}`
    if (failed.has(key)) return null
    const remaining = normalize(input.slice(consumed))
    for (const variant of tokens[index]) {
      const candidate = normalize(variant)
      if (candidate.startsWith(remaining)) {
        return (
          variant +
          tokens
            .slice(index + 1)
            .map((token) => token[0])
            .join('')
        )
      }
      if (remaining.startsWith(candidate)) {
        const suffix = visit(index + 1, consumed + variant.length)
        if (suffix !== null) return variant + suffix
      }
    }
    failed.add(key)
    return null
  }
  return visit(0, 0)
}

const romajiToHiraganaJson: Record<string, string> = {
  a: 'あ',
  i: 'い',
  u: 'う',
  e: 'え',
  o: 'お',
  '-': 'ー',
  xa: 'ぁ',
  xi: 'ぃ',
  xu: 'ぅ',
  xe: 'ぇ',
  xo: 'ぉ',
  ka: 'か',
  ki: 'き',
  ku: 'く',
  ke: 'け',
  ko: 'こ',
  ca: 'か',
  cu: 'く',
  co: 'こ',
  ga: 'が',
  gi: 'ぎ',
  gu: 'ぐ',
  ge: 'げ',
  go: 'ご',
  sa: 'さ',
  si: 'し',
  su: 'す',
  se: 'せ',
  so: 'そ',
  za: 'ざ',
  zi: 'じ',
  zu: 'ず',
  ze: 'ぜ',
  zo: 'ぞ',
  ja: 'じゃ',
  ji: 'じ',
  ju: 'じゅ',
  je: 'じぇ',
  jo: 'じょ',
  ta: 'た',
  ti: 'ち',
  tu: 'つ',
  te: 'て',
  to: 'と',
  da: 'だ',
  di: 'ぢ',
  du: 'づ',
  de: 'で',
  do: 'ど',
  na: 'な',
  ni: 'に',
  nu: 'ぬ',
  ne: 'ね',
  no: 'の',
  ha: 'は',
  hi: 'ひ',
  hu: 'ふ',
  he: 'へ',
  ho: 'ほ',
  ba: 'ば',
  bi: 'び',
  bu: 'ぶ',
  be: 'べ',
  bo: 'ぼ',
  pa: 'ぱ',
  pi: 'ぴ',
  pu: 'ぷ',
  pe: 'ぺ',
  po: 'ぽ',
  va: 'ヴぁ',
  vi: 'ヴぃ',
  vu: 'ヴ',
  ve: 'ヴぇ',
  vo: 'ヴぉ',
  fa: 'ふぁ',
  fi: 'ふぃ',
  fu: 'ふ',
  fe: 'ふぇ',
  fo: 'ふぉ',
  ma: 'ま',
  mi: 'み',
  mu: 'む',
  me: 'め',
  mo: 'も',
  ya: 'や',
  yi: 'い',
  yu: 'ゆ',
  ye: 'いぇ',
  yo: 'よ',
  ra: 'ら',
  ri: 'り',
  ru: 'る',
  re: 'れ',
  ro: 'ろ',
  la: 'ら',
  li: 'り',
  lu: 'る',
  le: 'れ',
  lo: 'ろ',
  wa: 'わ',
  wi: 'ゐ',
  wu: 'う',
  we: 'ゑ',
  wo: 'を',
  tsu: 'つ',
  xka: 'ヵ',
  xke: 'ヶ',
  xwa: 'ゎ',
  xtsu: 'っ',
  xya: 'ゃ',
  xyu: 'ゅ',
  xyo: 'ょ',
  kya: 'きゃ',
  kyi: 'きぃ',
  kyu: 'きゅ',
  kye: 'きぇ',
  kyo: 'きょ',
  gya: 'ぎゃ',
  gyi: 'ぎぃ',
  gyu: 'ぎゅ',
  gye: 'ぎぇ',
  gyo: 'ぎょ',
  sya: 'しゃ',
  syi: 'しぃ',
  syu: 'しゅ',
  sye: 'しぇ',
  syo: 'しょ',
  sha: 'しゃ',
  shi: 'し',
  shu: 'しゅ',
  she: 'しぇ',
  sho: 'しょ',
  zya: 'じゃ',
  zyi: 'じぃ',
  zyu: 'じゅ',
  zye: 'じぇ',
  zyo: 'じょ',
  jya: 'じゃ',
  jyi: 'じぃ',
  jyu: 'じゅ',
  jye: 'じぇ',
  jyo: 'じょ',
  tya: 'ちゃ',
  tyi: 'ちぃ',
  tyu: 'ちゅ',
  tye: 'ちぇ',
  tyo: 'ちょ',
  cya: 'ちゃ',
  cyi: 'ちぃ',
  cyu: 'ちゅ',
  cye: 'ちぇ',
  cyo: 'ちょ',
  cha: 'ちゃ',
  chi: 'ち',
  chu: 'ちゅ',
  che: 'ちぇ',
  cho: 'ちょ',
  tha: 'てゃ',
  thi: 'てぃ',
  thu: 'てゅ',
  the: 'てぇ',
  tho: 'てょ',
  dya: 'ぢゃ',
  dyi: 'ぢぃ',
  dyu: 'ぢゅ',
  dye: 'ぢぇ',
  dyo: 'ぢょ',
  dha: 'でゃ',
  dhi: 'でぃ',
  dhu: 'でゅ',
  dhe: 'でぇ',
  dho: 'でょ',
  nya: 'にゃ',
  nyi: 'にぃ',
  nyu: 'にゅ',
  nye: 'にぇ',
  nyo: 'にょ',
  hya: 'ひゃ',
  hyi: 'ひぃ',
  hyu: 'ひゅ',
  hye: 'ひぇ',
  hyo: 'ひょ',
  bya: 'びゃ',
  byi: 'びぃ',
  byu: 'びゅ',
  bye: 'びぇ',
  byo: 'びょ',
  pya: 'ぴゃ',
  pyi: 'ぴぃ',
  pyu: 'ぴゅ',
  pye: 'ぴぇ',
  pyo: 'ぴょ',
  mya: 'みゃ',
  myi: 'みぃ',
  myu: 'みゅ',
  mye: 'みぇ',
  myo: 'みょ',
  rya: 'りゃ',
  ryi: 'りぃ',
  ryu: 'りゅ',
  rye: 'りぇ',
  ryo: 'りょ',
  lya: 'りゃ',
  lyi: 'りぃ',
  lyu: 'りゅ',
  lye: 'りぇ',
  lyo: 'りょ',
  n: 'ん',
  m: 'ん',
  "n'": 'ん',
  dzu: 'づ',
}
