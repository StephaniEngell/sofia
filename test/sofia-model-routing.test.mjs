import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { askCodex } from '../server/codex.mjs'
import { topicForMessage, topicFromHistory } from '../server/model-routing.mjs'

test('Portuguese requests select conversation, software ideas, or engineering', () => {
  const examples = [
    ['Me dá ideias para o jantar.', 'general'],
    ['Vamos montar um plano de viagem.', 'general'],
    ['Revise o texto do convite.', 'general'],
    ['Tenho uma ideia de aplicativo para organizar minhas leituras.', 'software'],
    ['Crie um plano de desenvolvimento para uma aplicação.', 'engineering'],
    ['Quero discutir um bug que aparece quando faço login.', 'engineering'],
    ['No celular cliquei no microfone e não aconteceu nada.', 'engineering'],
    ['Vamos ter ideias para um app de planejamento financeiro.', 'software'],
    ['Vamos fazer uma revisão do projeto Aurora.', 'engineering'],
    ['Vamos rever o projeto Sofia.', 'engineering'],
  ]
  for (const [message, expected] of examples) {
    assert.equal(topicForMessage(message), expected, message)
  }
})

test('the same chat can move from software brainstorming to a plan and back to general ideas', () => {
  const idea = topicForMessage('Tenho uma ideia de app para organizar livros.')
  assert.equal(idea, 'software')
  const plan = topicForMessage('Vamos montar um plano para ele.', idea)
  assert.equal(plan, 'engineering')
  assert.equal(topicForMessage('Continua.', plan), 'engineering')
  const bug = topicForMessage('O app travou depois do login.')
  assert.equal(topicForMessage('Como podemos resolver?', bug), 'engineering')
  assert.equal(topicForMessage('Mudando de assunto, me dá ideias para o jantar.', plan), 'general')
})

test('existing histories derive the topic from that chat’s user messages', () => {
  const followUp = { role: 'user', text: 'Continua.' }
  const assistant = { role: 'sofia', text: 'Também posso ajudar com um bug.' }
  assert.equal(topicFromHistory([
    { role: 'user', text: 'Revise o código do projeto.' }, assistant, followUp,
  ]), 'engineering')
  assert.equal(topicFromHistory([
    { role: 'user', text: 'Quero ideias para o jantar.' }, assistant, followUp,
  ]), 'general')
  assert.equal(topicFromHistory([]), 'general')
})

async function captureArguments(input) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
  })
  let args
  const answer = askCodex(input, (_executable, commandArgs) => {
    args = commandArgs
    return child
  })
  child.stdout.end(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'OK' } }) + '\n')
  child.emit('close', 0)
  assert.equal(await answer, 'OK')
  return args
}

test('the CLI gets the requested model and effort independently of microphone use and project permissions', async () => {
  const cases = [
    { message: 'Tenho uma ideia de app.', model: 'gpt-6-luna', effort: 'medium' },
    { message: 'Quero discutir um bug no app.', model: 'gpt-6.2-sol', effort: 'ultra', voice: true },
    { message: 'Continua.', topic: 'engineering', model: 'gpt-6.2-sol', effort: 'ultra' },
    { message: 'Revise o código do projeto.', model: 'gpt-6.2-sol', effort: 'ultra', project: 'Aurora' },
  ]
  for (const { message, model, effort, ...options } of cases) {
    const args = await captureArguments({ history: [{ role: 'user', text: message }], ...options })
    const values = (flag) => args.flatMap((arg, index) => arg === flag ? [args[index + 1]] : [])
    assert.deepEqual(values('-m'), [model], message)
    assert.deepEqual(values('-c').filter((setting) => setting.startsWith('model_reasoning_effort=')),
      ['model_reasoning_effort="' + effort + '"'], message)
    assert.deepEqual(values('--sandbox'), [options.project ? 'workspace-write' : 'read-only'])
    assert.equal(values('--disable').includes('shell_tool'), !options.project)
    if (options.project) assert.ok(values('-c').includes('sandbox_workspace_write.network_access=false'))
  }
})
