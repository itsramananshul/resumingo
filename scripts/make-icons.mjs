import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const source = new URL('../docs/branding/round4/logos/01-resumingo-courier.svg', import.meta.url)
const build = new URL('../build/', import.meta.url)
const icoSizes = [16, 24, 32, 48, 64, 128, 256]

function encodeIco(images) {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2) // Icon type
  header.writeUInt16LE(images.length, 4)

  let offset = header.length
  for (const [index, { size, png }] of images.entries()) {
    const entry = 6 + index * 16
    header[entry] = header[entry + 1] = size % 256 // Zero represents 256 pixels.
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  }
  return Buffer.concat([header, ...images.map(({ png }) => png)])
}

const svg = await readFile(source, 'base64')
const temporary = await mkdtemp(join(tmpdir(), 'resumingo-icons-'))
try {
  const wrapper = join(temporary, 'render.html')
  await writeFile(wrapper, `<!doctype html><meta charset="utf-8"><pre id="result"></pre>
<script>
  async function render() {
    const bytes = Uint8Array.from(atob('${svg}'), byte => byte.charCodeAt(0));
    const svg = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'image/svg+xml').documentElement;
    const images = [];
    for (const size of ${JSON.stringify([...icoSizes, 512, 1024])}) {
      svg.setAttribute('width', size);
      svg.setAttribute('height', size);
      const image = new Image();
      image.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await image.decode();

      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      canvas.getContext('2d').drawImage(image, 0, 0);
      images.push({ size, png: canvas.toDataURL('image/png').split(',')[1] });
    }
    document.getElementById('result').textContent = JSON.stringify(images);
  }
  render().catch(error => { document.getElementById('result').textContent = error.message; });
</script>`)

  const { stdout } = await promisify(execFile)(edge, [
    '--headless=new', '--no-first-run', '--disable-background-networking',
    '--disable-extensions', '--virtual-time-budget=5000', '--dump-dom',
    '--user-data-dir=' + join(temporary, 'edge'), pathToFileURL(wrapper).href
  ], { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 })
  const result = stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1]
  if (!result?.startsWith('[')) throw new Error('Edge did not render the courier SVG. ' + (result || ''))
  const images = JSON.parse(result).map(({ size, png }) => ({ size, png: Buffer.from(png, 'base64') }))
  const [icon, doubleSizeIcon] = images.slice(icoSizes.length)

  await mkdir(build, { recursive: true })
  await Promise.all([
    writeFile(new URL('icon.ico', build), encodeIco(images.slice(0, icoSizes.length))),
    writeFile(new URL('icon.png', build), icon.png),
    writeFile(new URL('icon@2x.png', build), doubleSizeIcon.png)
  ])
  console.log('Wrote Resumingo icons to ' + fileURLToPath(build))
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
