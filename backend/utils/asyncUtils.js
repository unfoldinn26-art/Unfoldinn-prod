/**
 * Shared async timing helpers for external API retries and timeouts.
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  let timer;
  // Prevent unhandled rejection if the underlying promise rejects after timeout
  Promise.resolve(promise).catch(() => {});
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

module.exports = {
  sleep,
  withTimeout
};
