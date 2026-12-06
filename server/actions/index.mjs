import { writeVaultAction } from '../memory/index.mjs'
import { actionScope, requestedNickname, requestedProgram } from './intent.mjs'
import { installProgram } from './install.mjs'
import { projectCatalog } from './projects.mjs'

const PLAN_PREFIX = 'SOFIA_ACTION\n'

export function createActions(dataDirectory) {
  const runningProjects = new Set()
  let installing = false
  let noteWrites = Promise.resolve()

  function writeNote(action, signal) {
    const result = noteWrites.then(() => writeVaultAction(dataDirectory, action, signal))
    noteWrites = result.then(() => {}, () => {})
    return result
  }

  return async function respond({ request, chat, ask, projectAsk, input }) {
    const nickname = requestedNickname(request)
    if (nickname) {
      await writeNote({ kind: 'nickname', nickname }, input.signal)
      return `Vou te chamar de ${nickname}. Salvei essa preferência na sua nota de perfil do Obsidian.`
    }

    const program = requestedProgram(request)
    if (program) {
      if (installing) return 'Já há uma instalação em andamento no PC.'
      installing = true
      try { return await installProgram(program, input.signal) } finally { installing = false }
    }

    const scope = actionScope(request, Boolean(chat.project))
    if (!scope) return ask(input)
    const projects = scope === 'project' ? await projectCatalog(dataDirectory) : []
    const actionContext = {
      scope, currentProject: chat.project ?? null,
      projects: projects.map(({ id, title }) => ({ id, title })),
    }
    const planned = await ask({ ...input, actionContext })
    if (!planned.startsWith(PLAN_PREFIX)) return planned
    let plan
    try { plan = JSON.parse(planned.slice(PLAN_PREFIX.length)) } catch {
      throw new Error('A Sofia não conseguiu montar a ação. Reformule o pedido.')
    }
    input.signal?.throwIfAborted()

    if (scope === 'notes' && ['append_note', 'edit_note'].includes(plan?.kind)) {
      const note = await writeNote(plan, input.signal)
      return note.created ? `Criei e salvei ${note.path} no Obsidian.` :
        note.changed ? `Atualizei ${note.path} no Obsidian.` : `${note.path} já contém a alteração pedida.`
    }

    const project = scope === 'project' && plan?.kind === 'project' && projects.find(({ id }) => id === plan.project)
    if (!project) throw new Error(scope === 'project' ?
      'Indique o nome de um repositório de projeto que existe no PC.' : 'A ação sugerida não corresponde ao pedido atual.')
    if (runningProjects.has(project.path)) return `Já há uma tarefa em andamento no projeto ${project.title} em outro chat.`

    runningProjects.add(project.path)
    chat.project = project.id
    try {
      return await projectAsk({ ...input, cwd: project.path, project: project.title })
    } finally {
      runningProjects.delete(project.path)
    }
  }
}
