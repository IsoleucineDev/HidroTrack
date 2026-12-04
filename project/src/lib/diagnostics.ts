type Level = 'info' | 'warn' | 'error';
type Context = Record<string, string | number | boolean>;

interface LogEntry {
  time: string;
  level: Level;
  event: string;
  context?: Context;
}

const storageKey = 'hidrotrack-logs';
const maxEntries = 150;

function previousEntries(): LogEntry[] {
  try {
    const entries: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(entries) ? entries.slice(-maxEntries) : [];
  } catch {
    return [];
  }
}

const entries = previousEntries();

export function logEvent(level: Level, event: string, context?: Context) {
  const entry = { time: new Date().toISOString(), level, event, context };
  entries.push(entry);
  if (entries.length > maxEntries) entries.shift();
  console[level]('[HidroTrack] ' + event, entry);
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(entries));
  } catch {
    // The in-memory log still works when browser storage is unavailable.
  }
}

export function downloadLogs() {
  const data = JSON.stringify({ version: 1, entries }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hidrotrack-logs.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
