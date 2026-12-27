'use client';

import { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { useTheme } from '../context/ThemeContext';
import { AlertCircle } from 'lucide-react';

const RECAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY || '';

const Captcha = forwardRef(function Captcha(
  { onVerify, onExpired, onError, className = '' },
  ref
) {
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const renderedThemeRef = useRef(null);
  const [loadError, setLoadError] = useState(false);
  const [rendered, setRendered] = useState(false);
  const { isDark } = useTheme();
  const targetTheme = isDark ? 'dark' : 'light';

  const onVerifyRef = useRef(onVerify);
  const onExpiredRef = useRef(onExpired);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onVerifyRef.current = onVerify;
  }, [onVerify]);

  useEffect(() => {
    onExpiredRef.current = onExpired;
  }, [onExpired]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useImperativeHandle(ref, () => ({
    reset: () => {
      if (typeof window !== 'undefined' && window.grecaptcha && widgetIdRef.current !== null) {
        try {
          window.grecaptcha.reset(widgetIdRef.current);
        } catch (e) {
          console.warn('reCAPTCHA reset notice:', e);
        }
      }
      onExpiredRef.current?.();
    }
  }));

  useEffect(() => {
    if (!RECAPTCHA_SITE_KEY || typeof window === 'undefined') return;

    let cancelled = false;

    const tryRender = () => {
      if (cancelled || !containerRef.current) return;
      if (renderedThemeRef.current === targetTheme && containerRef.current.hasChildNodes()) return;
      if (!window.grecaptcha || typeof window.grecaptcha.render !== 'function') return;

      // Clear previous widget cleanly when switching light/dark theme
      if (renderedThemeRef.current && renderedThemeRef.current !== targetTheme) {
        containerRef.current.innerHTML = '';
        widgetIdRef.current = null;
        renderedThemeRef.current = null;
        onExpiredRef.current?.();
      }

      try {
        widgetIdRef.current = window.grecaptcha.render(containerRef.current, {
          sitekey: RECAPTCHA_SITE_KEY,
          theme: targetTheme,
          callback: (token) => {
            if (!cancelled) onVerifyRef.current?.(token);
          },
          'expired-callback': () => {
            if (!cancelled) onExpiredRef.current?.();
          },
          'error-callback': () => {
            if (!cancelled) onErrorRef.current?.('CAPTCHA error, please try again.');
          }
        });
        renderedThemeRef.current = targetTheme;
        if (!cancelled) {
          setRendered(true);
          setLoadError(false);
        }
      } catch (err) {
        const msg = String(err?.message || '');
        if (msg.includes('already been rendered') || msg.includes('has already')) {
          renderedThemeRef.current = targetTheme;
          if (!cancelled) setRendered(true);
        } else {
          console.warn('reCAPTCHA render notice:', err);
        }
      }
    };

    const scriptId = 'google-recaptcha-v2-script';
    let script = document.getElementById(scriptId);
    if (script && script.dataset.failed === 'true') {
      script.remove();
      script = null;
    }

    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://www.google.com/recaptcha/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.onerror = () => {
        script.dataset.failed = 'true';
        script.remove();
        if (!cancelled) setLoadError(true);
      };
      document.head.appendChild(script);
    }

    if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
      tryRender();
    } else if (window.grecaptcha && typeof window.grecaptcha.ready === 'function') {
      window.grecaptcha.ready(tryRender);
    }

    let attempts = 0;
    const interval = setInterval(() => {
      if (cancelled) {
        clearInterval(interval);
        return;
      }
      attempts += 1;
      if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
        tryRender();
      }
      if (renderedThemeRef.current === targetTheme) {
        clearInterval(interval);
      } else if (attempts >= 50) {
        clearInterval(interval);
        if (renderedThemeRef.current !== targetTheme && !containerRef.current?.hasChildNodes()) {
          setLoadError(true);
        }
      }
    }, 100);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [targetTheme]);

  if (!RECAPTCHA_SITE_KEY) {
    return null;
  }

  return (
    <div className={`my-3.5 flex flex-col items-center sm:items-start w-full ${className}`}>
      <div
        ref={containerRef}
        className="min-h-[78px] min-w-[304px] max-w-full origin-top-left scale-[0.92] sm:scale-100 transition-transform"
      />
      {loadError && !rendered && (
        <div role="alert" className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-start gap-2 w-full">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div className="space-y-1">
            <p className="font-medium">reCAPTCHA could not be loaded.</p>
            <p className="text-[11px] text-amber-700 leading-relaxed">
              If you are using Brave Shields, Opera Private mode, or an ad blocker, please pause protection for this page to verify.
            </p>
          </div>
        </div>
      )}
    </div>
  );
});

export default Captcha;
