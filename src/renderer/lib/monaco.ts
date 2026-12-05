import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api'
import 'monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution'
import 'monaco-editor/esm/vs/language/json/monaco.contribution'
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker&inline'
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker&inline'

self.MonacoEnvironment = {
  getWorker: (_module, label) => label === 'json' ? new JsonWorker() : new EditorWorker()
}
loader.config({ monaco })

monaco.languages.register({ id: 'latex', extensions: ['.tex'], aliases: ['LaTeX'] })
monaco.languages.setMonarchTokensProvider('latex', {
  tokenizer: {
    root: [
      [/%.*$/, 'comment'],
      [/\\[A-Za-z@]+\*?/, 'keyword'],
      [/\\./, 'string.escape'],
      [/[{}[\]]/, 'delimiter.bracket'],
      [/\$/, 'delimiter']
    ]
  }
})

export { loader, monaco }
