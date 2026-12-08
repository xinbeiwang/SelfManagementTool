import React, { createContext, useContext, useLayoutEffect, useState } from 'react';
import { formatDay, sections } from './model.js';

export const diaryModuleIds = sections.slice(0, 6).map(section => section.id);
const defaults = {
  moduleOrder: diaryModuleIds, hiddenModules: [], quickNote: true, thumbnails: true, startPage: 'today',
  theme: 'light', fontSize: 'normal', weekStart: 1, dateFormat: 'localized',
  idleMinutes: 0, lockOnReturn: false, rememberUnlock: true, lastBackup: null,
};
const preferenceKey = 'diarily-preferences';
const Context = createContext(null);

function readPreferences() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(preferenceKey)); } catch {}
  if (!saved) return defaults;
  return {
    ...defaults, ...saved,
    moduleOrder: [...new Set([...(Array.isArray(saved.moduleOrder) ? saved.moduleOrder : []), ...diaryModuleIds])]
      .filter(id => diaryModuleIds.includes(id)),
    hiddenModules: Array.isArray(saved.hiddenModules) ? saved.hiddenModules.filter(id => diaryModuleIds.includes(id)) : [],
  };
}

export function PreferencesProvider({ children }) {
  const [values, setValues] = useState(readPreferences);
  const update = patch => setValues(old => ({ ...old, ...patch }));
  useLayoutEffect(() => {
    try { localStorage.setItem(preferenceKey, JSON.stringify(values)); } catch {}
    document.documentElement.dataset.fontSize = values.fontSize;
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      document.documentElement.dataset.theme = values.theme === 'system' ? (system.matches ? 'dark' : 'light') : values.theme;
    };
    applyTheme();
    if (values.theme !== 'system') return;
    system.addEventListener('change', applyTheme);
    return () => system.removeEventListener('change', applyTheme);
  }, [values]);
  return <Context.Provider value={{ ...values, update }}>{children}</Context.Provider>;
}

export const usePreferences = () => useContext(Context);
export function useDisplayDate() {
  const { dateFormat } = usePreferences();
  return (date, options) => formatDay(date, options, dateFormat);
}

export const brandIcon = '/icon-192.png';
