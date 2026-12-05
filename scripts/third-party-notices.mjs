import { mkdir, readFile, writeFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')
const { dependencies } = JSON.parse(await read('package.json'))
const notices = await Promise.all(Object.keys(dependencies).map(async (name) => {
  const { version, license } = JSON.parse(await read(`node_modules/${name}/package.json`))
  if (!version || typeof license !== 'string') throw new Error(`Missing version or license for ${name}`)
  return { name, version, license }
}))

const whisper = /\*\*Version:\*\* (\S+)/.exec(await read('resources/whisper/README.md'))
if (!whisper) throw new Error('Missing bundled whisper.cpp version')
notices.push({ name: 'whisper.cpp', version: whisper[1], license: 'MIT' })
notices.sort((a, b) => a.name.localeCompare(b.name, 'en'))

const out = new URL('out/', root)
await mkdir(out, { recursive: true })
await writeFile(new URL('third-party-notices.json', out), JSON.stringify(notices, null, 2) + '\n')
