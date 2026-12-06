import { writeVaultAction } from '../memory/index.mjs'
import { actionScope, requestedNickname, requestedProgram } from './intent.mjs'
import { installProgram } from './install.mjs'
import { projectCatalog } from './projects.mjs'

const PLAN_PREFIX = 'SOFIA_ACTION\n'

export function createActions(dataDirectory) {
  const runningProjects = new Set()
  let installing = false
  let noteWrites = Promise.resolve()

  function writeNote(action, signal, trace) {
    const queued = trace?.start('note_write_queue_ms')
    const result = noteWrites.then(async () => {
      queued?.()
      const wrote = trace?.start('tool_execution_ms')
      try { return await writeVaultAction(dataDirectory, action, signal) } finally { wrote?.() }
    })
    noteWrites = result.then(() => {}, () => {})
    return result
  }

  return async function respond({ request, chat, ask, projectAsk, input, getMemory = async () => input.memory }) {
    const nickname = requestedNickname(request)
    if (nickname) {
      await writeNote({ kind: 'nickname', nickname }, input.signal, input.trace)
      return `Vou te chamar de ${nickname}. Salvei essa preferência na sua nota de perfil do Obsidian.`
    }

    const program = requestedProgram(request)
    if (program) {
      if (installing) return 'Já há uma instalação em andamento no PC.'
      installing = true
      const installed = input.trace?.start('tool_execution_ms')
      try { return await installProgram(program, input.signal) } finally {
        installed?.()
        installing = false
      }
    }

    const scope = actionScope(request, Boolean(chat.project))
    const catalogued = scope === 'project' ? input.trace?.start('project_catalog_ms') : undefined
    const [memory, projects] = await Promise.all([
      getMemory(),
      scope === 'project' ? projectCatalog(dataDirectory).finally(() => catalogued?.()) : [],
    ])
    const modelInput = { ...input, memory }
    if (!scope) return ask(modelInput)
    const actionContext = {
      scope, currentProject: chat.project ?? null,
      projects: projects.map(({ id, title }) => ({ id, title })),
    }
    const planned = await ask({ ...modelInput, actionContext })
    if (!planned.startsWith(PLAN_PREFIX)) return planned
    let plan
    try { plan = JSON.parse(planned.slice(PLAN_PREFIX.length)) } catch {
      throw new Error('A Sofia não conseguiu montar a ação. Reformule o pedido.')
    }
    input.signal?.throwIfAborted()

    if (scope === 'notes' && ['append_note', 'edit_note'].includes(plan?.kind)) {
      const note = await writeNote(plan, input.signal, input.trace)
      return note.created ? `Criei e salvei ${note.path} no Obsidian.` :
        note.changed ? `Atualizei ${note.path} no Obsidian.` : `${note.path} já contém a alteração pedida.`
    }

    const project = scope === 'project' && plan?.kind === 'project' && projects.find(({ id }) => id === plan.project)
    if (!project) throw new Error(scope === 'project' ?
      'Indique o nome de um repositório de projeto que existe no PC.' : 'A ação sugerida não corresponde ao pedido atual.')
    if (runningProjects.has(project.path)) return `Já há uma tarefa em andamento no projeto ${project.title} em outro chat.`

    runningProjects.add(project.path)
    chat.project = project.id
    chat.modelTopic = 'engineering'
    const worked = input.trace?.start('tool_execution_ms')
    try {
      return await projectAsk({ ...modelInput, cwd: project.path, project: project.title })
    } finally {
      worked?.()
      runningProjects.delete(project.path)
    }
  }
}
