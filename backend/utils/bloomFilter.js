/**
 * Legacy Bloom Filter Compatibility Module
 *
 * PostgreSQL maintains unique B-tree indexes on `users.email` and `admins.email`,
 * providing sub-millisecond O(log N) lookups without cold-start full-table scans
 * or cross-lambda Redis bitset drift. Exports are kept backwards-compatible.
 */

async function ensureBloomWarmed() {
  return true;
}

async function mightExistEmail(email) {
  return Boolean(String(email || '').trim());
}

async function addEmailToBloom(_email) {
  return;
}

module.exports = {
  ensureBloomWarmed,
  mightExistEmail,
  addEmailToBloom
};
