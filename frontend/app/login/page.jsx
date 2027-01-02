'use client';

import { useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import InteractiveAuthCards from '../../components/InteractiveAuthCards';
import { useUserAuth } from '../../context/UserAuthContext';
import { safeNextPath } from '../../lib/safeUrl';
import { AuthCardSkeleton } from '../../components/ui/Skeleton';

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
    <div className="min-h-screen bg-paper pt-28 sm:pt-32 pb-20 px-4 flex flex-col items-center">
      <div className="my-auto w-full flex justify-center">
        <InteractiveAuthCards defaultMode={defaultMode} onAuthenticated={handleAuthenticated} />
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<AuthCardSkeleton />}>
      <LoginPageContent />
    </Suspense>
  );
}
