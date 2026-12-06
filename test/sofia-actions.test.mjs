import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { actionScope, requestedNickname, requestedProgram } from '../server/actions/intent.mjs'
import { writeVaultAction } from '../server/memory/index.mjs'
import { createChats } from '../server/chats.mjs'

test('PC actions require intent from the current request', () => {
  assert.equal(requestedNickname('Sofia, me chama de sté.'), 'Sté')
  assert.equal(requestedNickname('Ela perguntou se pode me chamar de Sté.'), null)
  assert.equal(requestedProgram('Instale o VS Code no PC.'), 'VS Code')
  assert.equal(requestedProgram('Não instale o VS Code.'), null)
  assert.equal(requestedProgram('Instale o VS Code quando eu pedir.'), null)
  assert.equal(requestedProgram('Como instalo o VS Code?'), null)
  assert.equal(actionScope('Como posso guardar uma nota no Obsidian?', true), null)
  assert.equal(actionScope('Crie uma nota no Obsidian com a ideia.', false), 'notes')
  assert.equal(actionScope('Trabalhe no projeto Aurora.', false), 'project')
  assert.equal(actionScope('Continue a implementação.', true), 'project')
  assert.equal(actionScope('Crie um plano de desenvolvimento para o app.', true), null)
  assert.equal(actionScope('Crie um plano no arquivo ROADMAP.md do projeto Aurora.', true), 'project')
})

test('note edits preserve unrelated text and reject paths outside the vault', async () => {
  const data = await mkdtemp(join(tmpdir(), 'sofia-write-'))
  const vault = join(data, 'vault')
  await mkdir(vault)
  await writeFile(join(data, 'memory.json'), JSON.stringify({ vault, profile: 'Perfil.md' }))
  await writeFile(join(vault, 'Perfil.md'), '# Perfil\r\n\r\n## Projetos\r\nEm andamento.\r\n')
  await writeVaultAction(data, { kind: 'nickname', nickname: 'Sté' })
  const note = await readFile(join(vault, 'Perfil.md'), 'utf8')
  assert.match(note, /Como me chamar:\*\* Sté/)
  assert.match(note, /## Projetos\r\nEm andamento\./)
  assert.equal((await writeVaultAction(data, { kind: 'nickname', nickname: 'Sté' })).changed, false)
  await assert.rejects(writeVaultAction(data, { kind: 'append_note', path: '../fora.md', text: 'Teste' }), /dentro do vault/)
  await assert.rejects(writeVaultAction(data, { kind: 'edit_note', path: 'Perfil.md', before: 'Ausente', text: 'Teste' }), /uma única vez/)
})

test('legacy chat history is migrated and remains isolated from a new chat', () => {
  const existing = { id: 'legacy', role: 'user', text: 'Conversa existente' }
  const state = { turns: [existing] }
  const chats = createChats(state, () => {})
  const initial = chats.first()
  const separate = chats.create()
  chats.addTurn(separate, { id: 'new', role: 'user', text: 'Assunto novo' })
  assert.deepEqual(initial.turns, [existing])
  assert.equal(separate.title, 'Assunto novo')
  assert.equal(state.chats.length, 2)
})
