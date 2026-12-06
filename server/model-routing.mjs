import { folded } from './actions/intent.mjs'

const conversation = Object.freeze({ model: 'gpt-6-luna', effort: 'medium' })
const engineering = Object.freeze({ model: 'gpt-6.2-sol', effort: 'ultra' })

const software = /\b(?:apps?|aplicativ[oa]s?|aplicac(?:ao|oes)|software|sistemas?|sites?|plataformas?|apis?|codigo|codebase|repos?(?:itorio)?s?|frontend|backend|banco de dados|deploy|login|build|pipelines?|testes? automatizados?|pull requests?|modulos?|componentes?|arquitetura|implementacao|desenvolvimento)\b/
const project = /\b(?:projetos?|prs?)\b/
const planning = /\b(?:planos?|planej\w*|planea\w*|roadmap|passo a passo|etapas|requisitos|especificacao|escopo)\b/
const review = /\b(?:rever|reveja|revis(?:ar|a|e|ao|oes|emos|ando)|review|audit(?:e|ar|a|oria)|avali(?:e|ar|a|acao)|analis(?:e|ar|a)|inspecion\w*)\b/
const debugging = /\b(?:bugs?|debug\w*|depur\w*|regress(?:ao|oes)|stack\s?trace|traceback|(?:type|reference|syntax|range)error|exceptions?|excecao|segfault|crash\w*|(?:erro|http|status)\s*[45]\d\d)\b/
const symptom = /\b(?:erros?|problemas?|falh\w*|trav(?:a|ou|ando)|quebr(?:a|ou|ado)|fech(?:a|ou) sozinho|nao (?:funcion\w*|respond\w*|abr[ei]|carreg\w*|consigo (?:entrar|conectar))|parou de funcionar|tela (?:branca|preta))\b/
const interfacePart = /\b(?:botao|microfone|painel|chat|audio|celular|navegador|electron|interface)\b/
const interfaceFailure = /\b(?:sumiu|desapareceu|sem (?:som|audio)|nada acontec\w*|nao aconteceu nada|nao (?:toca|sai som|consigo (?:falar|ouvir)))\b/
const brainstorming = /\b(?:ideias?|brainstorm\w*|sugestoes|sugira nomes|nomes pra|nomes para)\b/
const continuation = /^(?:e (?:se|agora|depois|quanto|como|qual|por que|o que|a |o |as |os )|(?:sim|ok|certo|perfeito|continua|continue|continuar|prossiga|detalh\w*|aprofunde|por que|como assim|me explique melhor|qual (?:seria )?(?:o |a )?proxim[oa] pass\w*|o que (?:vem|faco|fazemos) (?:agora|depois)|tenta (?:de novo|novamente)|ainda (?:assim|acontece|persiste))\b)/
const reference = /\b(?:isso|disso|nisso|(?:pra|para|n[oa]|d[oa]) el[ae]|nel[ae]|del[ae]|ess[ea]s?|ness[ea]s?|dess[ea]s?|a causa|a correcao|a segunda (?:opcao|etapa))\b/
const newSubject = /\b(?:mudando de assunto|(?:vamos )?(?:mudar|trocar) de assunto|outro assunto|sobre outra coisa)\b/g

export function topicForMessage(text, previous = 'general') {
  const parts = folded(text).split(newSubject)
  if (parts.length > 1) previous = 'general'
  const request = parts.at(-1).trim().replace(/^(?:(?:oi|ei|sofia|por favor)[,!.:\s]+)+/, '').trim()
  const aboutSoftware = software.test(request)
  const aboutProject = project.test(request)
  const inSoftwareChat = previous === 'software' || previous === 'engineering'
  const refersBack = reference.test(request)
  const followsUp = continuation.test(request) || /^como (?:podemos |vamos )?(?:resolver|corrigir|reproduzir)\b/.test(request)

  if (debugging.test(request) || /\b(?:deu|retornou|lancou) (?:um |uma )?(?:erro|excecao)\b/.test(request)) return 'engineering'
  if (symptom.test(request) || interfaceFailure.test(request)) {
    if (aboutSoftware || aboutProject || interfacePart.test(request) || (inSoftwareChat && (refersBack || followsUp))) return 'engineering'
  }
  const idea = brainstorming.test(request)
  const implicitPlan = /\b(?:plano|planejamento|roadmap|etapas|requisitos|escopo)\s*[.!?]*$/.test(request)
  const wantsPlan = !idea || /\b(?:monte?|montar|monta|crie|criar|cria|elabor\w*|trac\w*|fazer|faca)\s+(?:(?:o|um)\s+)?(?:plano|roadmap)\b/.test(request)
  if (wantsPlan && planning.test(request) && (aboutSoftware || aboutProject || (inSoftwareChat && (refersBack || implicitPlan)))) return 'engineering'
  if (review.test(request) && (aboutSoftware || aboutProject || (inSoftwareChat && refersBack))) return 'engineering'
  if (/\b(?:implement\w*|refator\w*|corrig\w*)\b/.test(request) && (aboutSoftware || aboutProject)) return 'engineering'
  if (idea) return aboutSoftware || (inSoftwareChat && refersBack) ? 'software' : 'general'
  if (inSoftwareChat && (followsUp || refersBack || (previous === 'engineering' && aboutSoftware))) return previous
  return aboutSoftware || aboutProject ? 'software' : 'general'
}

export function topicFromHistory(history) {
  let topic = 'general'
  for (const turn of history) {
    if (turn.role === 'user') topic = topicForMessage(turn.text, topic)
  }
  return topic
}

export function modelForTopic(topic) {
  return topic === 'engineering' ? engineering : conversation
}
