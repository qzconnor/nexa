/**
 * Which language a paragraph is in, as a weight for the suggestions of each dictionary: prompts are
 * short and mix German with English words (commit, branch, deploy), where language detectors such as
 * franc or cld3 guess poorly. Their little words tell more: „der“, „und“, „nicht“ against „the“, „and“,
 * „is“. Only words that belong to one of the two count („in“, „was“, „an“ belong to both).
 */

const LITTLE_WORDS: Record<string, ReadonlySet<string>> = {
  de: new Set(
    'der die das den dem des und ist sind nicht ich du er sie wir ihr ein eine einen einem einer mit auf für von zu zum zur im ins es auch noch wie aber oder wenn dass bitte kannst kann mal schon hat haben wird werden sein mir mich dir dich uns euch jetzt hier da doch nur sich bei nach über unter aus wo warum weil'.split(
      ' ',
    ),
  ),
  en: new Set(
    'the and is are not to of it you we they he she with on for that this these those be can please should would could what how if or but do does did have has had at by from my your our their there here just only why because which who when where'.split(
      ' ',
    ),
  ),
}

/** The weight of a dictionary whose language the paragraph is not in. */
export const OTHER_LANGUAGE = 0.9

/**
 * The weight of each language for the suggestions of a word in `text`: 1 for the language its little
 * words are in, `OTHER_LANGUAGE` for the others. With none to go by (or as many of each) the first
 * language counts, the system's unless chosen otherwise.
 */
export function languagePriors(text: string, languages: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    for (const [base, words] of Object.entries(LITTLE_WORDS)) {
      if (words.has(token)) counts.set(base, (counts.get(base) ?? 0) + 1)
    }
  }
  const baseOf = (language: string) => language.split('-')[0]!.toLowerCase()
  let leading = languages[0]
  let most = 0
  for (const language of languages) {
    const count = counts.get(baseOf(language)) ?? 0
    if (count > most) {
      most = count
      leading = language
    }
  }
  const leadingBase = leading ? baseOf(leading) : ''
  return new Map(languages.map((language) => [language, baseOf(language) === leadingBase ? 1 : OTHER_LANGUAGE]))
}
