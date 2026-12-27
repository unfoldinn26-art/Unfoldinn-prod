'use client';

import { useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import InteractiveAuthCards from '../../components/InteractiveAuthCards';
import { useUserAuth } from '../../context/UserAuthContext';
import { safeNextPath } from '../../lib/safeUrl';

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = safeNextPath(searchParams.get('next'), '/dashboard', ['/login']);
  const defaultMode = searchParams.get('mode') === 'register' ? 'register' : 'login';

  const { user, loading, isAuthenticated } = useUserAuth();
  const redirectingRef = useRef(false);

  useEffect(() => {
    if (!loading && isAuthenticated && user && !redirectingRef.current) {
      redirectingRef.current = true;
      if (!user.onboardingCompleted) {
        router.replace(`/onboarding?next=${encodeURIComponent(nextPath)}`);
      } else {
        router.replace(nextPath);
      }
    }
  }, [loading, isAuthenticated, user, router, nextPath]);

  const handleAuthenticated = (res) => {
    if (redirectingRef.current) return;
    redirectingRef.current = true;
    if (!res?.user?.onboardingCompleted) {
      router.replace(`/onboarding?next=${encodeURIComponent(nextPath)}`);
    } else {
      router.replace(nextPath);
    }
  };

  return (
    <div className="min-h-screen bg-paper pt-24 sm:pt-28 pb-16 px-4 flex items-center justify-center">
      <InteractiveAuthCards defaultMode={defaultMode} onAuthenticated={handleAuthenticated} />
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-paper flex items-center justify-center">
          <div className="w-7 h-7 border-2 border-ink border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <LoginPageContent />
    </Suspense>
  );
}
