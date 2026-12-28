/**
 * NibssByPhoenix API client.
 * The ONLY file in the app that talks to NIBSS over HTTP.
 * - Caches the NIBSS JWT and refreshes it shortly before it expires (tokens last 1 hour)
 * - Retries once with a fresh token if NIBSS answers 401
 * - Converts every failure into a NibssError so services can decide what it means
 */
const axios = require('axios');
const jwt = require('jsonwebtoken');

const config = require('../config');
const AppError = require('../utils/AppError');

class NibssError extends AppError {
  constructor(message, { status = null, data = null, code = 'NIBSS_ERROR' } = {}) {
    super(message, 502, code);
    this.name = 'NibssError';
    this.nibssStatus = status; // HTTP status NIBSS returned, or null if we never got an answer
    this.nibssData = data;     // NIBSS response body, for logs and audit
  }
}

const http = axios.create({
  baseURL: config.nibss.baseUrl,
  timeout: config.nibss.timeoutMs,
  headers: { 'Content-Type': 'application/json' },
});

// ---------- Token cache ----------
let cachedToken = null;
let tokenExpiresAt = 0;
let tokenPromise = null; // shared while a refresh is in flight, so 10 parallel requests make 1 login call

async function fetchToken() {
  const data = await request('post', '/api/auth/token', {
    auth: false,
    data: { apiKey: config.nibss.apiKey, apiSecret: config.nibss.apiSecret },
  });
  if (!data?.token) throw new NibssError('NIBSS did not return a token', { data });

  const { exp } = jwt.decode(data.token) || {};
  cachedToken = data.token;
  // Refresh one minute early so a token never expires mid-request
  tokenExpiresAt = exp ? exp * 1000 - 60 * 1000 : Date.now() + 50 * 60 * 1000;
  return cachedToken;
}

async function getToken({ forceRefresh = false } = {}) {
  if (!forceRefresh && cachedToken && Date.now() < tokenExpiresAt) return cachedToken;
  if (!tokenPromise) tokenPromise = fetchToken().finally(() => { tokenPromise = null; });
  return tokenPromise;
}

function clearToken() {
  cachedToken = null;
  tokenExpiresAt = 0;
}

// ---------- Error translation ----------
function toNibssError(err) {
  if (err.response) {
    const { status, data } = err.response;
    const message = (data && (data.message || data.error)) || `NIBSS responded with HTTP ${status}`;
    return new NibssError(message, { status, data });
  }
  // No response at all. For a transfer this does NOT mean it failed: the money may have moved.
  if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
    return new NibssError('NIBSS did not respond in time', { code: 'NIBSS_TIMEOUT' });
  }
  return new NibssError('NIBSS is unreachable', { code: 'NIBSS_UNAVAILABLE' });
}

function logCall(method, url, outcome, started) {
  if (config.env === 'test') return;
  // Never log request bodies: they contain BVNs, NINs and secrets
  console.log(`[nibss] ${method.toUpperCase()} ${url} -> ${outcome} (${Date.now() - started}ms)`);
}

/**
 * The live NIBSS API does not match the PDF docs, and is not consistent with itself:
 *   validateBvn -> { success, message, data: {...} }
 *   validateNin -> { message, response: {...} }
 *   createAccount -> { message, account: {...} }
 *   others      -> unwrapped (see scripts/nibss-probe.js for the recorded shapes)
 * Return the inner payload when one of these envelopes is present, otherwise the body as-is.
 */
const ENVELOPE_KEYS = ['data', 'response', 'account'];

function unwrap(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  for (const key of ENVELOPE_KEYS) {
    if (body[key] !== undefined && body[key] !== null && typeof body[key] === 'object') return body[key];
  }
  return body;
}

// ---------- Core request ----------
async function request(method, url, { data, auth = true } = {}, isRetry = false) {
  const started = Date.now();
  try {
    const headers = auth ? { Authorization: `Bearer ${await getToken()}` } : {};
    const res = await http.request({ method, url, data, headers });
    logCall(method, url, res.status, started);
    return unwrap(res.data);
  } catch (err) {
    if (err instanceof NibssError) throw err; // already translated (e.g. token fetch failed)
    const status = err.response?.status;
    logCall(method, url, status || err.code, started);

    if (status === 401 && auth && !isRetry) {
      clearToken();
      return request(method, url, { data, auth }, true);
    }
    throw toNibssError(err);
  }
}

const enc = encodeURIComponent;

// ---------- Endpoints (see NIBSS docs section 5) ----------
module.exports = {
  NibssError,
  getToken,
  clearToken,

  // Identity (BVN / NIN)
  insertBvn: ({ bvn, firstName, lastName, dob, phone }) =>
    request('post', '/api/insertBvn', { data: { bvn, firstName, lastName, dob, phone } }),
  validateBvn: (bvn) => request('post', '/api/validateBvn', { data: { bvn } }),
  insertNin: ({ nin, firstName, lastName, dob }) =>
    request('post', '/api/insertNin', { data: { nin, firstName, lastName, dob } }),
  validateNin: (nin) => request('post', '/api/validateNin', { data: { nin } }),

  // Accounts
    // Live API only accepts lowercase kycType ("bvn" / "nin"); uppercase returns a misleading 500
  createAccount: ({ kycType, kycID, dob }) =>
    request('post', '/api/account/create', { data: { kycType: String(kycType).toLowerCase(), kycID, dob } }),
  nameEnquiry: (accountNumber) => request('get', `/api/account/name-enquiry/${enc(accountNumber)}`),
  getBalance: (accountNumber) => request('get', `/api/account/balance/${enc(accountNumber)}`),
  listAccounts: () => request('get', '/api/accounts'),

  // Transfers. amount is in NAIRA as a string, e.g. "1500" or "1.50" (kobo accepted).
  // Live response: { reference, senderAccount, receiverAccount, amount, status }
  transfer: ({ from, to, amount }) =>
    request('post', '/api/transfer', { data: { from, to, amount: String(amount) } }),
  getTransaction: (transactionId) => request('get', `/api/transaction/${enc(transactionId)}`),

  // Inward credit notifications
  registerWebhook: (url) => request('post', '/api/fintech/webhook', { data: { url } }),
};