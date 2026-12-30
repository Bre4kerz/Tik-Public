import { useEffect, useState } from 'react'

export type DocumentTheme = 'dark' | 'light'

const readTheme = (): DocumentTheme =>
  typeof document !== 'undefined' && (document.documentElement.dataset.theme === 'light' || document.documentElement.hasAttribute('data-boring')) ? 'light' : 'dark'

/** The theme applied on <html data-theme>, kept in sync when ThemeToggle changes it. */
export function useDocumentTheme(): DocumentTheme {
  const [theme, setTheme] = useState(readTheme)
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-boring'] })
    return () => observer.disconnect()
  }, [])
  return theme
}
