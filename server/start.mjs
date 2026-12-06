import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startSofiaServer } from './index.mjs'

const server = await startSofiaServer({
  files: fileURLToPath(new URL('../dist/', import.meta.url)),
  dataDirectory: join(process.env.LOCALAPPDATA ?? homedir(), 'Sofia-web'),
  port: Number(process.env.SOFIA_PORT) || 5173,
})
console.log('Sofia está disponível em ' + server.origin)
console.log('Para abrir como proprietária, inicie o aplicativo Windows.')
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { void server.close().finally(() => process.exit()) })
}
