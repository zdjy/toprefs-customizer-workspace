import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { workspaceConfigServer } from './scripts/workspace-server.mjs'

const contentDirectory = fileURLToPath(new URL('./src/content/', import.meta.url))
const contentModule = fileURLToPath(new URL('./src/lib/content.ts', import.meta.url))
export default defineConfig({
  plugins: [vue(), tailwindcss(), workspaceConfigServer(), {
    name: 'workspace-content-hmr',
    // Route document create/update/delete events through the accepting library
    // module; a removed raw import must not cause a full-page reload mid-edit.
    // Run before Tailwind: deleting an otherwise unknown child (e.g. a hidden
    // file) must not trigger its full-page fallback and discard authorization.
    hotUpdate: { order: 'pre', handler({ file }) {
      if (!file.startsWith(contentDirectory)) return
      const modules = [...(this.environment.moduleGraph.getModulesByFile(contentModule) || [])]
      for (const module of modules) this.environment.moduleGraph.invalidateModule(module)
      return modules
    } },
  }],
  base: './',
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
})
