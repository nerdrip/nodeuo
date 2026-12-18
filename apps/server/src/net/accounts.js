// Account registry with hashed passwords.
//
// Persists to the accounts table in saves/world.sqlite. Passwords are stored as a scrypt-based
// key derivation ("scrypt:<N>:<r>:<p>:<base64Salt>:<base64Hash>") so a
// compromised save file cannot trivially reveal plaintext. node:crypto is
// built in — no extra deps.
//
// Account shape:
//   { username, created, lastLogin, hash, accessLevel, banned }
// accessLevel values, in ascending privilege order (ServUO AccessLevel):
//   'Player'    — default; no commands beyond chat / movement.
//   'Counselor' — help-queue + [page response, no world-mutating commands.
//   'Seer'      — spawn / move / read-only inspections, no destroy / ban.
//   'GM'        — full mutation, [del / [tele / [kill / [add etc.
//   'Admin'     — GM + persistence reload + account management.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { LoginWork } from './login-work.js';
import { normalizeAccountCharacters } from './account-characters.js';
import { isLabStaffLogin, isReservedLabLogin } from './lab-identities.js';
import {
  deleteAccountRowSync,
  writeAccountRowSync,
  getSchemaValueSync,
  loadAccountsSync,
  replaceAccountsSync,
  setSchemaValueSync,
  worldDatabasePath,
} from '../world/sqlite-store.js';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;
const SCRYPT = { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P };
const derive = promisify(crypto.scrypt);

function encodePassword(salt, key) {
  return `scrypt:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt.toString('base64')}:${key.toString('base64')}`;
}

export function hashPassword(plaintext) {
  const salt = crypto.randomBytes(16);
  return encodePassword(salt, crypto.scryptSync(plaintext, salt, KEY_LEN, SCRYPT));
}

function parsePassword(stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  // Accept only the hash format this server writes. Corrupt/imported values
  // must neither choose unbounded scrypt work nor authenticate with an empty
  // derived key (two zero-length buffers compare equal).
  if (N !== SCRYPT_N || r !== SCRYPT_R || p !== SCRYPT_P) return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (salt.length !== 16 || expected.length !== KEY_LEN) return false;
  return { salt, expected };
}

export function verifyPassword(plaintext, stored) {
  const record = parsePassword(stored);
  if (!record) return false;
  try {
    const actual = crypto.scryptSync(plaintext, record.salt, KEY_LEN, SCRYPT);
    return crypto.timingSafeEqual(record.expected, actual);
  } catch { return false; }
}

/**
 * @typedef {Object} Account
 * @property {string} username
 * @property {string} hash         scrypt-encoded
 * @property {string} created
 * @property {string} [lastLogin]
 * @property {'Player'|'Counselor'|'Seer'|'GM'|'Admin'} accessLevel
 * @property {boolean} banned
 * @property {number} [mobileSerial]  compatibility alias for the last selected avatar.
 * @property {number} [lastCharacterSlot] stable last-selected slot index.
 * @property {Array<null|{name?:string,mobileSerial:number,created?:string}>} [characters]
 *                                    durable roster; holes and slots hidden by
 *                                    a reduced shard limit remain preserved.
 */

export class AccountDB {
  constructor(saveDir, loginOptions = {}) {
    this.loginWork = new LoginWork(loginOptions);
    this.saveDir = saveDir;
    this.file = worldDatabasePath(saveDir);
    this.legacyFile = path.join(saveDir, 'accounts.json');
    /** @type {Map<string, Account>} */
    this.accounts = new Map();
  }

  load() {
    let list = loadAccountsSync(this.saveDir);
    const importPending = getSchemaValueSync(this.saveDir, 'legacy_accounts_imported') !== '1';
    if (list.length === 0 && importPending && fs.existsSync(this.legacyFile)) {
      const raw = fs.readFileSync(this.legacyFile, 'utf8');
      list = JSON.parse(raw);
      if (!Array.isArray(list)) throw new Error('legacy accounts.json must contain an array');
    }
    let rosterChanged = false;
    for (const a of list) {
      const rosterBefore = JSON.stringify([a.characterRosterVersion, a.characters]);
      normalizeAccountCharacters(a);
      rosterChanged ||= JSON.stringify([a.characterRosterVersion, a.characters]) !== rosterBefore;
      // Rehydrate Sets that we serialized as arrays in saveSync().
      // Existing fields (achievements/titles/recipes/cleanupRedeemed)
      // round-trip through JSON as arrays — turn them back into Sets
      // so callers get the canonical type.
      if (a.achievements?.unlocked && Array.isArray(a.achievements.unlocked)) {
        a.achievements.unlocked = new Set(a.achievements.unlocked);
      }
      if (a.titles?.unlocked && Array.isArray(a.titles.unlocked)) {
        a.titles.unlocked = new Set(a.titles.unlocked);
      }
      if (a.recipes && Array.isArray(a.recipes)) {
        a.recipes = new Set(a.recipes);
      }
      if (a.craftFavorites && Array.isArray(a.craftFavorites)) {
        a.craftFavorites = new Set(a.craftFavorites.map((id) => Number(id) | 0));
      }
      if (Array.isArray(a.craftHistory)) a.craftHistory = a.craftHistory.slice(0, 50);
      this.accounts.set(a.username.toLowerCase(), a);
    }
    if (importPending) {
      if (list.length > 0) replaceAccountsSync(this.saveDir, this.accounts.values());
      setSchemaValueSync(this.saveDir, 'legacy_accounts_imported', '1');
    }
    if (rosterChanged && !(importPending && list.length > 0)) this.saveSync();
  }

  saveAccountSync(account) {
    if (!account || this.accounts.get(account.username.toLowerCase()) !== account) {
      throw new Error('Cannot save a detached account');
    }
    writeAccountRowSync(this.saveDir, account);
  }

  deleteAccountSync(account) {
    const key = account.username.toLowerCase();
    if (this.accounts.get(key) !== account) return false;
    deleteAccountRowSync(this.saveDir, key);
    return this.accounts.delete(key);
  }

  saveSync(account = null, { insert = false } = {}) {
    if (insert) return writeAccountRowSync(this.saveDir, account, { insert });
    if (account) return this.saveAccountSync(account);
    replaceAccountsSync(this.saveDir, this.accounts.values());
  }

  /** Create the first durable shard administrator from deployment secrets.
   * No built-in password is ever generated or logged. Without an explicit
   * game-account secret the first-game-login rule remains the development
   * path. Local dev may explicitly opt into the old admin UI password
   * fallback; network-exposed shards must never use it for game login. */
  ensureBootstrapAdmin({
    username = process.env.UO_ADMIN_USER ?? 'admin',
    allowLocalAdminFallback = false,
    password = process.env.UO_BOOTSTRAP_ADMIN_PASSWORD
      ?? (allowLocalAdminFallback ? process.env.UO_ADMIN_PASS : '')
      ?? '',
  } = {}) {
    if (this.accounts.size > 0 || !password) return null;
    return this.createAccount(String(username).trim() || 'admin', String(password), 'Admin');
  }

  _loginRequest(username, opts) {
    if (!username || username.trim() !== username || username.length > 30) return { ok: false, reason: 'invalid username' };
    const key = username.toLowerCase();
    const account = this.accounts.get(key);
    if (!account && (!opts.autoCreate || isReservedLabLogin(key))) return { ok: false, reason: 'no such account' };
    if (account?.banned) return { ok: false, reason: 'banned' };
    // Delegated staff must redeem a ticket via the GM Land login handler.
    if (process.env.UO_LAB_CHILD === '1' && isLabStaffLogin(key)) return { ok: false, reason: 'bad password' };
    return { key, username, account, hash: account?.hash, opts };
  }

  _completeLogin({ key, username, account, hash, opts }, createdHash) {
    if (opts.signal?.aborted || (opts.isActive && !opts.isActive())) return { ok: false, reason: 'cancelled' };
    // Check the original identity as well as the hash. Never sign into a
    // replacement account or re-create a deleted user during a queued job.
    if (this.accounts.get(key) !== account || account?.hash !== hash) return { ok: false, reason: 'bad password' };
    if (account?.banned) return { ok: false, reason: 'banned' };
    const envAdmins = String(process.env.UO_ADMINS ?? (opts.autoCreate ? 'admin' : ''))
      .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const promote = envAdmins.includes(key);
    if (!account) {
      // Elect the first local administrator inside the synchronous commit.
      const level = this.accounts.size === 0 || promote ? 'Admin' : 'Player';
      account = this._register(username, createdHash, level);
    } else if (promote && account.accessLevel !== 'Admin' && account.accessLevel !== 'Administrator') {
      writeAccountRowSync(this.saveDir, { ...account, accessLevel: 'Admin' });
      account.accessLevel = 'Admin';
    }
    account.lastLogin = new Date().toISOString();
    return { ok: true, account };
  }

  /** Synchronous compatibility path for offline scripts and bootstrap. */
  authenticate(username, password, opts = {}) {
    const request = this._loginRequest(username, opts);
    if (request.ok === false) return request;
    if (request.account && !verifyPassword(password, request.hash)) return { ok: false, reason: 'bad password' };
    return this._completeLogin(request, request.account ? null : hashPassword(password));
  }

  /** The game and panel share a bounded queue and the same credential format. */
  async authenticateAsync(username, password, opts = {}) {
    const request = this._loginRequest(username, opts);
    if (request.ok === false) return request;
    const record = request.account && parsePassword(request.hash);
    if (request.account && !record) return { ok: false, reason: 'bad password' };
    return this.loginWork.run(async () => {
      if (opts.signal?.aborted || (opts.isActive && !opts.isActive())) return { ok: false, reason: 'cancelled' };
      const salt = record ? record.salt : crypto.randomBytes(16);
      const key = await derive(password, salt, KEY_LEN, SCRYPT);
      if (record && !crypto.timingSafeEqual(record.expected, key)) return { ok: false, reason: 'bad password' };
      return this._completeLogin(request, record ? null : encodePassword(salt, key));
    }, opts.signal);
  }

  /** Recheck the UO_ADMINS env list and re-promote `username` to Admin
   *  if listed. Idempotent — already-Admin accounts are unchanged.
   *  Returns the resulting account or null. Callable from any code
   *  path that mutates a session's account state and wants to defend
   *  against accidental demotion (e.g. command-catalogue push,
   *  command dispatch). User report 2026-05-18: after `[createworld`
   *  the Commands panel showed "Player" + empty list, suggesting
   *  state.account.accessLevel had drifted; this recheck restores it. */
  recheckPromotion(username) {
    if (!username) return null;
    const key = String(username).toLowerCase();
    const acc = this.accounts.get(key);
    if (!acc) return null;
    const envAdmins = String(process.env.UO_ADMINS ?? '')
      .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (envAdmins.includes(key)
        && acc.accessLevel !== 'Admin'
        && acc.accessLevel !== 'Administrator') {
      acc.accessLevel = 'Admin';
      try { this.saveAccountSync(acc); } catch { /* advisory */ }
    }
    return acc;
  }

  /** Create a fresh account; throws if the username already exists. */
  createAccount(username, password, accessLevel = 'Player') {
    return this._register(username, hashPassword(password), accessLevel);
  }

  _register(username, hash, accessLevel) {
    const key = username.toLowerCase();
    if (this.accounts.has(key)) throw new Error(`account exists: ${username}`);
    /** @type {Account} */
    const acc = {
      username,
      hash,
      created: new Date().toISOString(),
      accessLevel,
      banned: false,
      characters: [],
      characterRosterVersion: 1,
      characterRosterReconciled: true,
    };
    this.saveSync(acc, { insert: true });
    this.accounts.set(key, acc);
    return acc;
  }
}
