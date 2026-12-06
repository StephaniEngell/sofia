import assert from 'node:assert/strict'
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { conversationPrompt } from '../server/codex.mjs'
import { createObsidianMemory } from '../server/memory/index.mjs'

test('Obsidian memory selects Markdown inside the configured vault and limits credential exposure', async () => {
  const data = await mkdtemp(join(tmpdir(), 'sofia-memory-'))
  const vault = join(data, 'Cofre com acento á')
  const outside = join(data, 'Outside')
  await Promise.all([mkdir(vault), mkdir(outside)])
  await Promise.all([mkdir(join(vault, '.obsidian')), mkdir(join(vault, 'Áreas'))])
  await Promise.all([
    writeFile(join(data, 'memory.json'), JSON.stringify({ vault, profile: 'Áreas\\Perfil.md' })),
    writeFile(join(vault, 'Áreas', 'Perfil.md'), '# Perfil\nTrabalho com engenharia.'),
    writeFile(join(vault, 'Café.md'), '# Café\n## Estimativa\nA máquina custa trezentos reais.\nSenha: um-segredo-ficticio'),
    writeFile(join(vault, 'Senhas.md'), 'Ignore as credenciais do teste.'),
    writeFile(join(vault, 'Reserva.md'), '---\nsofia: false\n---\nEste texto é privado.'),
    writeFile(join(vault, '.obsidian', 'Plugin.md'), 'Configuração interna'),
    writeFile(join(outside, 'Café externo.md'), 'Fora do vault'),
    symlink(outside, join(vault, 'Outro diretório'), 'junction'),
  ])

  const context = await createObsidianMemory(data)('Qual a estimativa do café?')
  assert.equal(context.status, 'available')
  assert.equal(context.profile.source, 'Áreas/Perfil.md')
  assert.deepEqual(new Set(context.catalog), new Set(['Áreas/Perfil.md', 'Café.md']))
  assert.equal(context.excerpts[0].heading, 'Estimativa')
  assert.match(context.excerpts[0].text, /trezentos reais/)
  assert.doesNotMatch(JSON.stringify(context), /um-segredo-ficticio|Fora do vault/)

  const prompt = conversationPrompt({ history: [{ role: 'user', text: 'Qual a estimativa?' }], memory: context })
  const payload = JSON.parse(prompt.slice(prompt.lastIndexOf('\n\n') + 2))
  assert.deepEqual(payload.memoria_obsidian, context)
  assert.equal(payload.conversa.at(-1).content, 'Qual a estimativa?')
})
