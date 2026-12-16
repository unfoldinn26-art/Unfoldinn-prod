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
    <div className="min-h-[84vh] flex items-center justify-center px-4 py-12 bg-gradient-to-b from-[#FAF8FF] via-white to-[#FFF8F2] dark:from-[#0f0e17] dark:via-[#141221] dark:to-[#0f0e17]">
      <InteractiveAuthCards defaultMode={defaultMode} onAuthenticated={handleAuthenticated} />
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-[#2E2A45] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <LoginPageContent />
    </Suspense>
  );
}
