export type Theme = 'dark' | 'light';

// The old key also stored the automatic dark default. This key stores explicit choices.
const storageKey = 'hidrotrack-theme-preference';

export function readTheme(): Theme {
  try {
    return localStorage.getItem(storageKey) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The theme still works for the current session.
  }
}
