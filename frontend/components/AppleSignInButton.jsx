'use client';

import { useEffect, useRef, useState } from 'react';

const APPLE_CLIENT_ID = process.env.NEXT_PUBLIC_APPLE_CLIENT_ID || '';
const APPLE_SCRIPT_SRC = 'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js';

async function createNoncePair() {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  const rawNonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  if (window.crypto?.subtle) {
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
    const hashedNonce = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    return { rawNonce, hashedNonce };
  }
  return { rawNonce, hashedNonce: rawNonce };
}

export default function AppleSignInButton({
  onSuccess,
  onError,
  onFallbackClick,
  disabled = false,
  text = 'Continue with Apple'
}) {
  const [sdkReady, setSdkReady] = useState(false);
  const [scriptFailed, setScriptFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!APPLE_CLIENT_ID || typeof window === 'undefined') return;
    let cancelled = false;

    const markReady = () => {
      if (!cancelled && window.AppleID?.auth) {
        setSdkReady(true);
        setScriptFailed(false);
      }
    };

    const markFailed = () => {
      if (!cancelled) {
        setSdkReady(false);
        setScriptFailed(true);
      }
    };

    if (window.AppleID?.auth) {
      markReady();
      return () => {
        cancelled = true;
      };
    }

    const existing = document.querySelector(`script[src="${APPLE_SCRIPT_SRC}"]`);
    if (existing) {
      if (existing.dataset.failed === 'true') {
        existing.remove();
      } else {
        existing.addEventListener('load', markReady);
        existing.addEventListener('error', markFailed);
        return () => {
          cancelled = true;
          existing.removeEventListener('load', markReady);
          existing.removeEventListener('error', markFailed);
        };
      }
    }

    const script = document.createElement('script');
    script.src = APPLE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = markReady;
    script.onerror = () => {
      script.dataset.failed = 'true';
      markFailed();
    };
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, []);

  const handleAppleClick = async () => {
    if (busy || disabled) return;

    if (!APPLE_CLIENT_ID || scriptFailed || !sdkReady || !window.AppleID?.auth) {
      onFallbackClick?.();
      return;
    }

    setBusy(true);
    try {
      const { rawNonce, hashedNonce } = await createNoncePair();
      const stateBytes = new Uint8Array(12);
      window.crypto.getRandomValues(stateBytes);
      const state = Array.from(stateBytes, (b) => b.toString(16).padStart(2, '0')).join('');

      window.AppleID.auth.init({
        clientId: APPLE_CLIENT_ID,
        scope: 'name email',
        redirectURI: `${window.location.origin}/login`,
        state,
        nonce: hashedNonce,
        usePopup: true
      });

      const response = await window.AppleID.auth.signIn();
      const identityToken = response?.authorization?.id_token;
      const authorizationCode = response?.authorization?.code;
      if (!identityToken) {
        throw new Error('Apple did not return an identity token.');
      }

      await onSuccessRef.current?.({
        identityToken,
        authorizationCode,
        user: response?.user,
        nonce: rawNonce
      });
    } catch (err) {
      const errCode = err?.error || err?.code || '';
      if (errCode === 'popup_closed_by_user') {
        return;
      }
      onErrorRef.current?.(err?.message || 'Apple sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleAppleClick}
      disabled={disabled || busy}
      className="w-full min-h-[44px] flex items-center justify-center gap-2.5 px-5 py-2.5 rounded-full bg-black hover:bg-[#1a1a1a] text-white dark:bg-white dark:hover:bg-[#f2f2f2] dark:text-black font-semibold text-sm transition-all shadow-sm disabled:opacity-60"
    >
      <AppleLogoSvg />
      <span>{busy ? 'Connecting with Apple...' : text}</span>
    </button>
  );
}

function AppleLogoSvg() {
  return (
    <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}
