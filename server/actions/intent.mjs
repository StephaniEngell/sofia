export function folded(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

export function requestedNickname(text) {
  const match = /^(?:(?:oi|ei|sof[ií]a)[, ]+)*(?:(?:agora|de agora em diante|por favor)[, ]+)*(?:me cham(?:a|e)|pode me chamar|quero que me chame)\s+(?:s[oó]\s+)?de\s+["“']?([\p{L}\p{M}][\p{L}\p{M}' -]{0,39}?)["”']?(?:\s*,?\s*(?:por favor|a partir de agora|no obsidian))?[.!?]*$/iu.exec(text.trim())
  if (!match) return null
  const nickname = match[1].trim()
  return nickname.charAt(0).toLocaleUpperCase('pt-BR') + nickname.slice(1)
}

export function requestedProgram(text) {
  const match = /^(?:(?:sofia|por favor)[, ]+)*(?:instal(?:a|e)|pode instalar|quero que (?:voc[eê] )?instale)\s+(?:(?:o|a|um|uma)\s+)?(.+?)\s*[.!?]*$/iu.exec(text.trim())
  if (!match) return null
  const name = match[1].replace(/(?:\s+no (?:pc|computador|windows)|\s*,?\s*por favor)+$/iu, '').trim()
  if (!name || name.length > 90 || /\b(?:caso|se|quando|depois|sem)\b/i.test(folded(name)) ||
    !/^[\p{L}\p{N}.+][\p{L}\p{N} .+()_'&-]*$/u.test(name)) return null
  return name
}

export function actionScope(text, hasProject) {
  const request = folded(text).trim().replace(/^(?:(?:oi|ei|sofia|por favor)[, ]+)*/, '')
  if (/^(?:nao\b|como\b|qual\b|e possivel\b|se\b|quero saber\b|me explique\b)/.test(request)) return null
  if (/^(?:pode\s+|quero que (?:voce )?\s*)?(?:salv\w*|registr\w*|anot\w*|lembr\w*|guard\w*|grav\w*)\b/.test(request) ||
    (/\b(?:obsidian|nota|perfil|vault)\b/.test(request) &&
      /^(?:pode\s+|quero que (?:voce )?\s*)?(?:cri\w*|atualiz\w*|edit\w*|troqu\w*|adicion\w*|acrescent\w*|alter\w*|escrev\w*)\b/.test(request))) {
    return 'notes'
  }
  // Asking for a plan or ideas in chat doesn't select a repository for execution.
  if (/^(?:pode\s+|quero que (?:voce )?)?(?:cri\w*|mont\w*|faca|faz\w*|elabor\w*)\s+(?:(?:uma?|os?|as?|algumas?)\s+)?(?:plano|planejamento|roadmap|ideias?)\b/.test(request) &&
    !/\b(?:arquivo|repositorio|repo|readme|salv\w*)\b|\.md\b/.test(request)) return null
  if (/\b(?:projetos?|repositorios?|repos?|aplicativ[oa]s?|app|codigo)\b/.test(request) &&
    /^(?:pode\s+|quero que (?:voce )?\s*)?(?:trabalh\w*|implement\w*|corrig\w*|edit\w*|modific\w*|alter\w*|adic\w*|test\w*|rod\w*|ab[rr]\w*|cri\w*|continu\w*|atualiz\w*|faz\w*)\b/.test(request)) {
    return 'project'
  }
  if (hasProject && /^(?:pode\s+)?(?:continua|continue|implemente|corrija|adicione|rode|execute|modifique|atualize|fa[cç]a|teste)\b/.test(request)) {
    return 'project'
  }
  return null
}
