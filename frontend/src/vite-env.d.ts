/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STATIC?: string
  /** URL of the explorer's source repository (set by the GitHub Pages workflow) */
  readonly VITE_REPO_URL?: string
}
