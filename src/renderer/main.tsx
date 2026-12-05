import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles.css'
import { App } from './App'
import { installWebApi } from './lib/web-api'

installWebApi()
createRoot(document.getElementById('root')!).render(<App />)
