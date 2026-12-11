import { useSyncExternalStore } from 'react'

export type ThemePreference = 'system' | 'light' | 'dark'
const storageKey = 'try-playwright:theme'
const changed = 'try-playwright:theme-change'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function storedPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(storageKey)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

let preference = storedPreference()
const isDark = () => preference === 'dark' || (preference === 'system' && media.matches)
function applyTheme() {
  const theme = isDark() ? 'dark' : 'light'
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
}
applyTheme()

function subscribe(notify: () => void) {
  const update = () => { applyTheme(); notify() }
  const storage = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return
    preference = storedPreference()
    update()
  }
  window.addEventListener(changed, update)
  window.addEventListener('storage', storage)
  media.addEventListener('change', update)
  return () => {
    window.removeEventListener(changed, update)
    window.removeEventListener('storage', storage)
    media.removeEventListener('change', update)
  }
}

function setPreference(value: ThemePreference) {
  preference = value
  try { localStorage.setItem(storageKey, value) } catch { /* A theme can still apply for this visit. */ }
  applyTheme()
  window.dispatchEvent(new Event(changed))
}

export function useThemePreference() {
  const value = useSyncExternalStore(subscribe, () => `${preference}:${isDark()}`, () => 'system:false')
  return {
    preference: value.split(':')[0] as ThemePreference,
    darkMode: value.endsWith(':true'),
    setPreference,
  }
}

export default function useDarkMode(): [boolean] {
  return [useThemePreference().darkMode]
}
