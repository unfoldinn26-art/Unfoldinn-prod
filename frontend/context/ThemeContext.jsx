'use client';

import { createContext, useContext, useState, useEffect } from 'react';

const ThemeContext = createContext({
  theme: 'light',
  isDark: false,
  toggleTheme: () => {},
  setTheme: () => {},
});

export function ThemeProvider({ children }) {
  // Default force is light
  const [theme, setThemeState] = useState('light');
  const [mounted, setMounted] = useState(false);

  const applyThemeToDom = (target) => {
    document.documentElement.classList.toggle('dark', target === 'dark');
    document.documentElement.style.colorScheme = target;
    let meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'color-scheme');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', target);
  };

  useEffect(() => {
    setMounted(true);
    try {
      const savedTheme = localStorage.getItem('theme');
      const target = savedTheme === 'dark' ? 'dark' : 'light';
      setThemeState(target);
      applyThemeToDom(target);
    } catch (e) {
      // In case localStorage is blocked
    }
  }, []);

  const setTheme = (newTheme, event) => {
    const target = newTheme === 'dark' ? 'dark' : 'light';
    const commit = () => {
      setThemeState(target);
      applyThemeToDom(target);
      try {
        localStorage.setItem('theme', target);
      } catch {
        // Ignore storage access errors in private/restricted browsers
      }
    };

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (
      typeof document === 'undefined' ||
      typeof document.startViewTransition !== 'function' ||
      prefersReduced
    ) {
      commit();
      return;
    }

    const x = event?.clientX ?? window.innerWidth - 48;
    const y = event?.clientY ?? 32;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = document.startViewTransition(() => {
      commit();
    });

    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`
            ]
          },
          {
            duration: 420,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)'
          }
        );
      })
      .catch(() => {});
  };

  const toggleTheme = (event) => {
    setTheme(theme === 'dark' ? 'light' : 'dark', event);
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isDark: theme === 'dark',
        toggleTheme,
        setTheme,
        mounted,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
