import { execSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import packageJSON from './package.json'
import { storyTypes } from './playwright/gallery/storyTypes'

if (!process.env.VITE_GIT_SHA) {
  try {
    const repoRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
    process.env.VITE_GIT_SHA = execSync('git rev-parse HEAD', {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim()
  } catch {
    // Leave unset for environments without git (the footer hides itself).
  }
}

// https://vitejs.dev/config/
const frontendRoot = fileURLToPath(new URL('.', import.meta.url))
const base = process.env.VITE_BASE_PATH || '/'
if (!/^\/(?:[A-Za-z0-9._-]+\/)*$/.test(base))
  throw new Error('VITE_BASE_PATH must be a root-relative directory path ending in /.')

export default defineConfig({
  base,
  plugins: [
    {
      name: 'browser-local-html',
      transformIndexHtml(html) {
        let output = process.env.VITE_LOCAL_ONLY === '1'
          ? html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,
            script => script.includes('type="module"') ? script : '')
          : html
        output = output.replace('<head>', `<head>
<script>(()=>{let p='system';try{p=localStorage.getItem('try-playwright:theme')||p}catch{}const d=p==='dark'||(p!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';document.documentElement.style.colorScheme=d?'dark':'light'})();</script>`)
        if (process.env.VITE_GITHUB_PAGES === '1') {
          // GitHub Pages has no configurable COOP/COEP response headers.
          // This pinned worker adds them and reloads the first visit.
          output = output.replace('</head>', [
            '<script>window.coi={coepCredentialless:()=>false,coepDegrade:()=>false};</script>',
            `<script src="${base}coi-serviceworker.js?v=${encodeURIComponent(process.env.VITE_GIT_SHA || 'local')}"></script>`,
            '</head>',
          ].join('\n'))
        }
        return output
      },
    },
    react(),
    storyTypes({
      prefix: packageJSON.name,
      src: path.resolve(frontendRoot, 'src'),
      outFile: path.resolve(frontendRoot, 'playwright/gallery/stories.d.ts'),
    }),
  ],
  preview: {
    host: '127.0.0.1',
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  define: {
    'process.env': {}
  },
  server: {
    host: '127.0.0.1',
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    proxy: {
      '/service/': 'https://try.playwright.tech',
      '/file-uploads/': 'https://try.playwright.tech'
    }
  }
})
