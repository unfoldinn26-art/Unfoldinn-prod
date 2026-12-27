/**
 * Cashfree Client-Side Checkout Helper (v3 SDK)
 * Dynamically loads the official Cashfree JS SDK for checkout.
 */

let cashfreeSdkPromise = null;

export function loadCashfreeSDK() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.Cashfree) return Promise.resolve(window.Cashfree);

  if (!cashfreeSdkPromise) {
    cashfreeSdkPromise = new Promise((resolve, reject) => {
      const existingScript = document.querySelector('script[src="https://sdk.cashfree.com/js/v3/cashfree.js"]');
      if (existingScript) {
        if (existingScript.dataset.failed === 'true') {
          existingScript.remove();
        } else if (existingScript.dataset.loaded === 'true' && window.Cashfree) {
          resolve(window.Cashfree);
          return;
        } else {
          existingScript.addEventListener('load', () => {
            if (window.Cashfree) resolve(window.Cashfree);
            else {
              cashfreeSdkPromise = null;
              reject(new Error('Cashfree SDK loaded but window.Cashfree is undefined'));
            }
          });
          existingScript.addEventListener('error', () => {
            cashfreeSdkPromise = null;
            reject(new Error('Failed to load Cashfree checkout SDK. Please check your internet connection.'));
          });
          return;
        }
      }

      const script = document.createElement('script');
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
      script.async = true;
      script.onload = () => {
        script.dataset.loaded = 'true';
        if (window.Cashfree) {
          resolve(window.Cashfree);
        } else {
          cashfreeSdkPromise = null;
          reject(new Error('Cashfree SDK loaded but window.Cashfree is undefined'));
        }
      };
      script.onerror = () => {
        script.dataset.failed = 'true';
        cashfreeSdkPromise = null;
        reject(new Error('Failed to load Cashfree checkout SDK. Please check your internet connection.'));
      };
      document.head.appendChild(script);
    });
  }

  return cashfreeSdkPromise;
}

/**
 * Launch Cashfree Payment Checkout. Rejects on SDK/launch errors so callers always reset loading state.
 */
export async function launchCashfreeCheckout({
  paymentSessionId,
  mode = 'production',
  redirectTarget = '_self',
  returnUrl
}) {
  if (!paymentSessionId) {
    throw new Error('Missing payment session ID.');
  }

  const Cashfree = await loadCashfreeSDK();
  if (!Cashfree) {
    throw new Error('Cashfree SDK is not available');
  }

  const normalizedMode = String(mode || 'production').toLowerCase() === 'sandbox' ? 'sandbox' : 'production';
  const cashfreeInstance = Cashfree({ mode: normalizedMode });

  const checkoutOptions = {
    paymentSessionId,
    redirectTarget: redirectTarget || '_self',
    ...(returnUrl ? { returnUrl } : {})
  };

  const result = await cashfreeInstance.checkout(checkoutOptions);
  if (result?.error) {
    const err = new Error(result.error.message || 'Payment checkout could not be completed. Please try again.');
    err.code = result.error.code || 'CHECKOUT_ERROR';
    throw err;
  }
  return result;
}

/**
 * Convenience wrapper used by booking & subscription pages.
 * Supports both (paymentSessionId, environment) and ({ paymentSessionId, environment, mode, returnUrl, redirectTarget }).
 */
export async function openCashfreeCheckout(input, environment = 'PRODUCTION') {
  if (typeof input === 'object' && input !== null) {
    const envVal = input.mode || input.environment || environment || 'PRODUCTION';
    return launchCashfreeCheckout({
      paymentSessionId: input.paymentSessionId,
      mode: String(envVal).toLowerCase() === 'sandbox' ? 'sandbox' : 'production',
      redirectTarget: input.redirectTarget || '_self',
      returnUrl: input.returnUrl
    });
  }
  return launchCashfreeCheckout({
    paymentSessionId: input,
    mode: String(environment || 'PRODUCTION').toLowerCase() === 'sandbox' ? 'sandbox' : 'production',
    redirectTarget: '_self'
  });
}
