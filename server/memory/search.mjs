const MAX_EXCERPT_LENGTH = 1000
const MAX_EXCERPTS = 7
const MAX_EXCERPTS_PER_NOTE = 2
const MAX_CATALOG_LENGTH = 5000
const MAX_PROFILE_LENGTH = 6000

const STOP_WORDS = new Set([
  'agora', 'ainda', 'aqui', 'aquele', 'assim', 'bem', 'como', 'com', 'consegue', 'conte',
  'das', 'depois', 'dos', 'ela', 'elas', 'ele', 'eles', 'essa', 'esse', 'esta', 'este',
  'faz', 'fale', 'foi', 'hoje', 'isso', 'isto', 'mais', 'meu', 'meus', 'mim', 'minha', 'minhas',
  'muito', 'nas', 'nao', 'nos', 'onde', 'para', 'pela', 'pelo', 'pode', 'por', 'porque',
  'qual', 'quais', 'quando', 'quanto', 'que', 'quem', 'quero', 'relacao', 'sabe', 'sobre',
  'sofia', 'sou', 'sua', 'suas', 'tem', 'tenho', 'tudo', 'uma', 'voce', 'voces',
])

function terms(text) {
  const words = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g) ?? []
  return new Set(words.map((word) => word.length > 4 ? word.replace(/s$/, '') : word)
    .filter((word) => (word.length >= 3 || word === 'ia') && !STOP_WORDS.has(word)))
}

function overlap(query, candidate) {
  return [...query].filter((word) => candidate.has(word)).length
}

function excerpts(text) {
  const output = []
  for (const section of text.split(/\r?\n(?=#{1,6}\s)/)) {
    const titleLine = /^#{1,6} +([^\r\n]+)(?:\r?\n|$)/.exec(section)
    const heading = titleLine?.[1] ?? ''
    let body = section.slice(titleLine?.[0].length ?? 0).trim()
    while (body.length > MAX_EXCERPT_LENGTH) {
      const split = body.lastIndexOf(' ', MAX_EXCERPT_LENGTH)
      const end = split > MAX_EXCERPT_LENGTH / 2 ? split : MAX_EXCERPT_LENGTH
      output.push({ heading, text: body.slice(0, end).trim() })
      body = body.slice(end).trimStart()
    }
    if (body) output.push({ heading, text: body })
  }
  return output
}

export function selectMemory(notes, profilePath, question) {
  const profile = notes.find((note) => note.path === profilePath)
  const query = terms(question)
  const ranked = []
  for (const note of notes) {
    if (note === profile || !query.size) continue
    const titleMatches = overlap(query, terms(note.path.replace(/\.md$/i, '')))
    for (const excerpt of excerpts(note.text)) {
      const matches = overlap(query, terms(excerpt.text))
      const headingMatches = overlap(query, terms(excerpt.heading))
      const score = titleMatches * 7 + headingMatches * 3 + matches * 2
      if (score) ranked.push({ source: note.path, ...excerpt, score })
    }
  }
  ranked.sort((left, right) => right.score - left.score || left.source.localeCompare(right.source, 'pt-BR'))

  const selected = []
  const perNote = new Map()
  for (const { source, heading, text } of ranked) {
    const count = perNote.get(source) ?? 0
    if (count >= MAX_EXCERPTS_PER_NOTE) continue
    selected.push({ source, heading, text })
    perNote.set(source, count + 1)
    if (selected.length === MAX_EXCERPTS) break
  }

  let length = 0
  const catalog = notes.map((note) => note.path).filter((path) => {
    if (length + path.length > MAX_CATALOG_LENGTH) return false
    length += path.length + 1
    return true
  })
  return {
    status: 'available',
    profile: profile ? { source: profile.path, text: profile.text.slice(0, MAX_PROFILE_LENGTH) } : null,
    noteCount: notes.length,
    catalog,
    excerpts: selected,
  }
}
