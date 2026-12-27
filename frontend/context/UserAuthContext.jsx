'use client';

import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import {
  getCurrentUserProfile,
  googleAuthLogin,
  appleAuthLogin,
  logoutUserAccount,
  sendEmailVerificationOtp,
  verifyEmailVerificationOtp,
  loginUserAccount,
  registerUserAccount,
  saveUserOnboarding
} from '../lib/api';

const UserAuthContext = createContext(null);

export function UserAuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [activeSubscription, setActiveSubscription] = useState(null);
  const [activeSubscriptions, setActiveSubscriptions] = useState([]);
  const [remainingCredits, setRemainingCredits] = useState(0);
  const [totalCredits, setTotalCredits] = useState(0);
  const [sessionCount, setSessionCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const clearAuthState = useCallback(() => {
    setUser(null);
    setActiveSubscription(null);
    setActiveSubscriptions([]);
    setRemainingCredits(0);
    setTotalCredits(0);
    setSessionCount(0);
  }, []);

  const applyAuthPayload = useCallback((res) => {
    if (res?.user) {
      setUser(res.user);
    }
    setActiveSubscription(res?.activeSubscription || null);
    setActiveSubscriptions(res?.activeSubscriptions || []);
    setRemainingCredits(Number(res?.remainingCredits || 0));
    setTotalCredits(Number(res?.totalCredits || 0));
    setSessionCount(Number(res?.sessionCount || 0));
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await getCurrentUserProfile();
      if (!res?.user) {
        clearAuthState();
        return null;
      }
      applyAuthPayload(res);
      return res.user;
    } catch {
      clearAuthState();
      return null;
    } finally {
      setLoading(false);
    }
  }, [applyAuthPayload, clearAuthState]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const loginWithGoogle = useCallback(
    async ({ credential, accessToken }) => {
      const res = await googleAuthLogin({ credential, accessToken });
      applyAuthPayload(res);
      return res;
    },
    [applyAuthPayload]
  );

  const loginWithApple = useCallback(
    async ({ identityToken, authorizationCode, user: appleUser, nonce }) => {
      const res = await appleAuthLogin({ identityToken, authorizationCode, user: appleUser, nonce });
      applyAuthPayload(res);
      return res;
    },
    [applyAuthPayload]
  );

  const requestEmailOtp = useCallback(async ({ email, name, captchaToken, _hp_website }) => {
    return sendEmailVerificationOtp({ email, name, captchaToken, _hp_website });
  }, []);

  const verifyEmailOtpAndLogin = useCallback(
    async ({ email, otp, name }) => {
      const res = await verifyEmailVerificationOtp({ email, otp, name });
      applyAuthPayload(res);
      return res;
    },
    [applyAuthPayload]
  );

  const loginWithEmail = useCallback(
    async (credentials) => {
      const res = await loginUserAccount(credentials);
      if ((res.authenticated || res.token) && res.user) {
        applyAuthPayload(res);
      }
      return res;
    },
    [applyAuthPayload]
  );

  const registerWithEmail = useCallback(
    async (userData) => {
      const res = await registerUserAccount(userData);
      if ((res.authenticated || res.token) && res.user) {
        applyAuthPayload(res);
      }
      return res;
    },
    [applyAuthPayload]
  );

  const completeOnboarding = useCallback(
    async (onboardingData) => {
      const res = await saveUserOnboarding(onboardingData);
      applyAuthPayload(res);
      return res;
    },
    [applyAuthPayload]
  );

  const logout = useCallback(
    async ({ revoke = true } = {}) => {
      if (revoke && user) {
        try {
          await logoutUserAccount();
        } catch {
          // Always clear local user state even if session token already expired or network failed
        }
      }
      clearAuthState();
      return true;
    },
    [user, clearAuthState]
  );

  const value = useMemo(
    () => ({
      user,
      activeSubscription,
      activeSubscriptions,
      remainingCredits,
      totalCredits,
      sessionCount,
      loading,
      isAuthenticated: Boolean(user),
      isOnboarded: Boolean(user?.onboardingCompleted),
      loginWithGoogle,
      loginWithApple,
      requestEmailOtp,
      verifyEmailOtpAndLogin,
      loginWithEmail,
      registerWithEmail,
      completeOnboarding,
      refreshUser,
      logout
    }),
    [
      user,
      activeSubscription,
      activeSubscriptions,
      remainingCredits,
      totalCredits,
      sessionCount,
      loading,
      loginWithGoogle,
      loginWithApple,
      requestEmailOtp,
      verifyEmailOtpAndLogin,
      loginWithEmail,
      registerWithEmail,
      completeOnboarding,
      refreshUser,
      logout
    ]
  );

  return <UserAuthContext.Provider value={value}>{children}</UserAuthContext.Provider>;
}

export function useUserAuth() {
  const ctx = useContext(UserAuthContext);
  if (!ctx) {
    throw new Error('useUserAuth must be used inside UserAuthProvider');
  }
  return ctx;
}
