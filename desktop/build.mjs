import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as bundle } from 'esbuild'
import { build, Platform } from 'electron-builder'
import { prepareSpeech } from './prepareSpeech.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const staging = join(root, '.desktop-build')
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const { version: electronVersion } = JSON.parse(await readFile(join(root, 'node_modules', 'electron', 'package.json'), 'utf8'))
await mkdir(staging, { recursive: true })
const speech = await prepareSpeech(staging)
await bundle({
  entryPoints: {
    main: join(root, 'desktop', 'main.mjs'),
    worker: join(root, 'server', 'voice', 'worker.mjs'),
  },
  outdir: staging,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['electron', 'onnxruntime-node', 'bufferutil', 'utf-8-validate'],
  banner: { js: "import {createRequire as makeRequire} from 'node:module'; const require = makeRequire(import.meta.url);" },
})
await cp(join(root, 'dist'), join(staging, 'dist'), {
  recursive: true, filter: (source) => !['mediapipe', 'audio'].includes(basename(source)),
})
await writeFile(join(staging, 'package.json'), JSON.stringify({
  name: 'sofia', version, description: 'Sofia, sua assistente pessoal',
  author: 'Sofia', license: 'MIT', main: 'main.mjs', type: 'module',
}))
await build({
  projectDir: staging,
  targets: Platform.WINDOWS.createTarget(['nsis']),
  publish: 'never',
  config: {
    appId: 'local.sofia.assistant',
    productName: 'Sofia',
    electronVersion,
    directories: { app: staging, output: join(root, 'release', 'sofia-windows') },
    files: ['main.mjs', 'worker.mjs', 'dist/**/*', 'package.json'],
    extraResources: [
      { from: speech, to: 'speech' },
      { from: join(root, 'node_modules/onnxruntime-node'), to: 'node_modules/onnxruntime-node',
        filter: ['dist/**/*.js', 'bin/napi-v6/win32/x64/*', 'package.json', 'LICENSE'] },
      { from: join(root, 'node_modules/onnxruntime-common'), to: 'node_modules/onnxruntime-common',
        filter: ['dist/**/*.js', 'dist/**/package.json', 'package.json', 'LICENSE'] },
    ],
    asar: false,
    npmRebuild: false,
    win: { target: 'nsis', icon: join(root, 'public', 'sofia.ico'), signAndEditExecutable: false },
    nsis: { oneClick: true, perMachine: false, createDesktopShortcut: true, artifactName: 'Sofia-Instalador.exe' },
  },
})
