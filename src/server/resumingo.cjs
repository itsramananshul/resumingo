#!/usr/bin/env node
const { spawnSync } = require('node:child_process')
const { existsSync } = require('node:fs')
const { join, resolve } = require('node:path')

async function main() {
  const appRoot = resolve(__dirname, '../..')
  const server = join(appRoot, 'out', 'main', 'web.js')
  const renderer = join(appRoot, 'out', 'renderer', 'index.html')
  if (!existsSync(server) || !existsSync(renderer)) {
    const builder = join(appRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
    if (!existsSync(builder)) throw new Error('Run npm install in the Resumingo checkout before starting the web app.')
    const build = spawnSync(process.execPath, [builder, 'build'], { cwd: appRoot, stdio: 'inherit' })
    if (build.error) throw build.error
    if (build.status !== 0) throw new Error('The Resumingo build failed.')
  }
  await require(server).runWebCli(appRoot, process.argv.slice(2))
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
