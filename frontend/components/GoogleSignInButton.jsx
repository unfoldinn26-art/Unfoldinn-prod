'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext';

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '';

export default function GoogleSignInButton({
  onSuccess,
  onError,
  onFallbackClick,
  text = 'Continue with Google'
}) {
  const outerRef = useRef(null);
  const buttonContainerRef = useRef(null);
  const [gsiReady, setGsiReady] = useState(false);
  const [scriptFailed, setScriptFailed] = useState(false);
  const { isDark } = useTheme();

  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || typeof window === 'undefined') return;
    let cancelled = false;

    const initGsi = () => {
      if (cancelled || !window.google?.accounts?.id || !buttonContainerRef.current) return;
      try {
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: async (response) => {
            if (response?.credential) {
              try {
                await onSuccessRef.current?.({ credential: response.credential });
              } catch (err) {
                onErrorRef.current?.(err.message || 'Google login failed');
              }
            }
          }
        });

        const availableWidth = outerRef.current?.clientWidth || 320;
        const buttonWidth = Math.max(200, Math.min(400, Math.floor(availableWidth)));

        buttonContainerRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(buttonContainerRef.current, {
          theme: isDark ? 'filled_black' : 'outline',
          size: 'large',
          width: buttonWidth,
          text: 'continue_with',
          shape: 'rectangular'
        });
        setGsiReady(true);
        setScriptFailed(false);
      } catch (e) {
        console.warn('GSI initialization notice:', e);
        if (!cancelled) setScriptFailed(true);
      }
    };

    const handleScriptError = () => {
      if (!cancelled) {
        setGsiReady(false);
        setScriptFailed(true);
      }
    };

    if (window.google?.accounts?.id) {
      initGsi();
      return () => {
        cancelled = true;
      };
    }

    const existingScript = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existingScript) {
      if (existingScript.dataset.failed === 'true') {
        existingScript.remove();
      } else {
        existingScript.addEventListener('load', initGsi);
        existingScript.addEventListener('error', handleScriptError);
        return () => {
          cancelled = true;
          existingScript.removeEventListener('load', initGsi);
          existingScript.removeEventListener('error', handleScriptError);
        };
      }
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGsi;
    script.onerror = () => {
      script.dataset.failed = 'true';
      handleScriptError();
    };
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [isDark]);

  if (GOOGLE_CLIENT_ID && !scriptFailed) {
    return (
      <div ref={outerRef} className="w-full flex flex-col items-center">
        <div
          className={`w-full flex justify-center overflow-hidden rounded-full border transition-colors ${
            gsiReady
              ? isDark
                ? 'h-[40px] bg-[#131314] border-white/15'
                : 'h-[40px] bg-white border-slate-200/80'
              : 'h-0 opacity-0 pointer-events-none border-transparent'
          }`}
        >
          <div
            ref={buttonContainerRef}
            className="flex justify-center items-center w-full h-[40px] overflow-hidden [&_iframe]:!m-0 [&_iframe]:!bg-transparent"
          />
        </div>
        {!gsiReady && (
          <button
            type="button"
            onClick={onFallbackClick}
            className="w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-full border border-line bg-paper-2 hover:bg-paper-3 dark:bg-[#1E1915] dark:hover:bg-[#251F1A] dark:border-[#C8792C]/25 text-ink dark:text-[#FAF6EE] font-semibold text-sm transition-all shadow-sm"
          >
            <GoogleLogoSvg />
            <span>{text}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onFallbackClick}
      className="w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-full border border-line bg-paper-2 hover:bg-paper-3 dark:bg-[#1E1915] dark:hover:bg-[#251F1A] dark:border-[#C8792C]/25 text-ink dark:text-[#FAF6EE] font-semibold text-sm transition-all shadow-sm"
    >
      <GoogleLogoSvg />
      <span>{text}</span>
    </button>
  );
}

function GoogleLogoSvg() {
  return (
    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}
