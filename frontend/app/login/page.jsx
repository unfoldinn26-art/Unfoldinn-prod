'use client';

import { useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import InteractiveAuthCards from '../../components/InteractiveAuthCards';
import { useUserAuth } from '../../context/UserAuthContext';

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/dashboard';
  const defaultMode = searchParams.get('mode') === 'register' ? 'register' : 'login';

  const { user, loading, isAuthenticated } = useUserAuth();

  useEffect(() => {
    if (!loading && isAuthenticated && user) {
      if (!user.onboardingCompleted) {
        router.replace(`/onboarding?next=${encodeURIComponent(nextPath)}`);
      } else {
        router.replace(nextPath);
      }
    }
  }, [loading, isAuthenticated, user, router, nextPath]);

  const handleAuthenticated = (res) => {
    if (!res?.user?.onboardingCompleted) {
      router.push(`/onboarding?next=${encodeURIComponent(nextPath)}`);
    } else {
      router.push(nextPath);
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
