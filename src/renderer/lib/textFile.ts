export async function readTextFile(file: File): Promise<string> {
  const source = window.api.getPathForFile(file) || file.name
  if (!file.type.startsWith('text/') && !/\.(txt|md|markdown|json|csv|tsv|log|tex|ya?ml|xml|html|css|[cm]?js|tsx?|py|toml|ini)$/i.test(source)) {
    if (file.type && file.type !== 'application/octet-stream') throw new Error('Choose a plain text file.')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
    bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8'
  const text = new TextDecoder(encoding).decode(bytes)
  if (text.includes('\0')) throw new Error('Choose a plain text file.')
  return text
}

export function insertText(value: string, addition: string, start = value.length, end = start): string {
  return value.slice(0, start) + addition + value.slice(end)
}
