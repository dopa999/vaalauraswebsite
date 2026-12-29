import {
  DEFAULT_CHANGELOG_POSTS,
  DEFAULT_GUIDE_ARTICLES,
  slugifyTitle,
  validateChangelogInput,
  validateGuideInput,
} from './src/lib/content';
import { DEFAULT_HOME, DEFAULT_SITE_SETTINGS, validateSiteInput } from './src/lib/site';
import {
  constantTimeEqualStringWeb,
  openPayloadWeb,
  randomHex,
  sealPayloadWeb,
} from './src/lib/webTokens';
import {
  PUBLISHED_RELEASE_INDEX,
  PUBLISHED_RELEASE_REPO,
  type IndexedReleaseAsset,
} from './src/generated/releaseIndex';
import type { ChangelogPost, GuideArticle, SiteSettings } from './src/types';

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  put(key: string, value: string | ArrayBuffer, options?: { expirationTtl?: number }): Promise<void>;
}

export interface AssetsBindingLike {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  DEV_LOGIN_EMAIL?: string;
  DEV_LOGIN_PASSWORD?: string;
  SESSION_SIGNING_SECRET?: string;
  GITHUB_RELEASES_TOKEN?: string;
  GITHUB_RELEASES_REPO?: string;
  ASSETS?: AssetsBindingLike;
  CONTENT_KV?: KVNamespaceLike;
}

const SESSION_COOKIE_NAME = 'vaal_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const SITE_KV_KEY = 'content:site:v1';
const CHANGELOG_KV_KEY = 'content:changelogs:v1';
const CHANGELOG_DELETED_KV_KEY = 'content:changelogs:deleted:v1';
const GUIDE_KV_KEY = 'content:guides:v1';
const MEDIA_KV_PREFIX = 'media:v1:';
const MEDIA_BIN_KV_PREFIX = 'media:bin:v1:';
const SHOWCASE_VIDEO_KV_PREFIX = 'media:showcase:v1:';
const MAX_CONTENT_ITEMS = 100;
const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const MAX_INLINE_VIDEO_BYTES = 10 * 1024 * 1024;
const MAX_LOGIN_BODY_BYTES = 4096;
const UPSTREAM_TIMEOUT_MS = 15_000;

const DEFAULT_RELEASES_REPO = 'MayuzumiSayaka/VaalAuras';
const RELEASE_TAG_RE = /^v?\d+\.\d+\.\d+(?:-[a-zA-Z0-9._-]+)?$/;
const ALLOWED_RELEASE_ASSETS = new Set([
  'VaalAurasSetup.exe',
  'VaalAurasSetup-linux-x86_64.sh',
  'vaalauras-update-manifest.json',
  'vaalauras-code-win-x64.tar.gz',
  'vaalauras-code-linux-x64.tar.gz',
  'vaalauras-assets.pak',
]);

const RELEASE_LOOKUP_CACHE_TTL_MS = 5 * 60 * 1000;
const RELEASE_NEGATIVE_CACHE_TTL_MS = 60 * 1000;
const MAX_RELEASE_CACHE_ENTRIES = 256;
const releaseAssetLookupCache = new Map<string, { asset: IndexedReleaseAsset | null; expiresAt: number }>();

export function clearReleaseLookupCacheForTests(): void {
  releaseAssetLookupCache.clear();
}

function setBoundedReleaseCache(
  key: string,
  asset: IndexedReleaseAsset | null,
  ttlMs: number
): void {
  const now = Date.now();
  if (releaseAssetLookupCache.size >= MAX_RELEASE_CACHE_ENTRIES) {
    for (const [k, v] of releaseAssetLookupCache) {
      if (v.expiresAt <= now) releaseAssetLookupCache.delete(k);
    }
    while (releaseAssetLookupCache.size >= MAX_RELEASE_CACHE_ENTRIES) {
      const oldest = releaseAssetLookupCache.keys().next().value;
      if (oldest === undefined) break;
      releaseAssetLookupCache.delete(oldest);
    }
  }
  releaseAssetLookupCache.set(key, { asset, expiresAt: now + ttlMs });
}

async function fetchReleaseAssetFromTag(
  repo: string,
  tag: string,
  assetName: string,
  token: string
): Promise<{ asset: IndexedReleaseAsset | null; status: number }> {
  const cacheKey = `${repo}:${tag}:${assetName}`;
  const negativeTagKey = `${repo}:${tag}:__missing__`;

  let relResp: Response;
  try {
    relResp = await fetch(
      `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'VaalAuras-ReleaseRelay/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      }
    );
  } catch {
    return { asset: null, status: 502 };
  }

  if (!relResp.ok) {
    if (relResp.status === 404) {
      setBoundedReleaseCache(negativeTagKey, null, RELEASE_NEGATIVE_CACHE_TTL_MS);
      return { asset: null, status: 404 };
    }
    return { asset: null, status: 502 };
  }

  let rel: {
    draft?: boolean;
    prerelease?: boolean;
    assets?: Array<{ id?: number; name?: string; content_type?: string; size?: number }>;
  };
  try {
    rel = (await relResp.json()) as typeof rel;
  } catch {
    return { asset: null, status: 502 };
  }

  if (rel.draft || rel.prerelease) {
    setBoundedReleaseCache(negativeTagKey, null, RELEASE_NEGATIVE_CACHE_TTL_MS);
    return { asset: null, status: 404 };
  }

  let matched: IndexedReleaseAsset | null = null;
  for (const item of Array.isArray(rel.assets) ? rel.assets : []) {
    if (typeof item?.name !== 'string' || !ALLOWED_RELEASE_ASSETS.has(item.name)) continue;
    const id = Number(item.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const entry: IndexedReleaseAsset = {
      id,
      size: Number(item.size || 0),
      contentType: typeof item.content_type === 'string' && item.content_type ? item.content_type : 'application/octet-stream',
    };
    setBoundedReleaseCache(`${repo}:${tag}:${item.name}`, entry, RELEASE_LOOKUP_CACHE_TTL_MS);
    if (item.name === assetName) {
      matched = entry;
    }
  }
  if (!matched) {
    setBoundedReleaseCache(cacheKey, null, RELEASE_NEGATIVE_CACHE_TTL_MS);
  }
  return { asset: matched, status: matched ? 200 : 404 };
}

async function resolveApprovedReleaseAsset(
  repo: string,
  tag: string,
  assetName: string,
  token: string,
  indexOverride?: Readonly<Record<string, Readonly<Record<string, IndexedReleaseAsset>>>>
): Promise<{ asset: IndexedReleaseAsset | null; status: number; fromIndex: boolean }> {
  const index = indexOverride ?? (repo === PUBLISHED_RELEASE_REPO ? PUBLISHED_RELEASE_INDEX : undefined);
  const indexed = index?.[tag]?.[assetName];
  if (indexed && Number.isSafeInteger(indexed.id) && indexed.id > 0) {
    return { asset: indexed, status: 200, fromIndex: true };
  }

  const now = Date.now();
  const negativeTagKey = `${repo}:${tag}:__missing__`;
  const missingTag = releaseAssetLookupCache.get(negativeTagKey);
  if (missingTag && missingTag.expiresAt > now) {
    return { asset: null, status: 404, fromIndex: false };
  }

  const cacheKey = `${repo}:${tag}:${assetName}`;
  const cached = releaseAssetLookupCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { asset: cached.asset, status: cached.asset ? 200 : 404, fromIndex: false };
  }

  const fetched = await fetchReleaseAssetFromTag(repo, tag, assetName, token);
  return { ...fetched, fromIndex: false };
}

const ALLOWED_MEDIA_TYPES: Record<string, { ext: string; mediaType: 'video' | 'image' }> = {
  'video/mp4': { ext: 'mp4', mediaType: 'video' },
  'video/webm': { ext: 'webm', mediaType: 'video' },
  'image/png': { ext: 'png', mediaType: 'image' },
  'image/jpeg': { ext: 'jpg', mediaType: 'image' },
  'image/webp': { ext: 'webp', mediaType: 'image' },
};

const MEDIA_EXT_TO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

const KV_MISSING_ERROR =
  'Storage is not set up yet. Bind a KV namespace named CONTENT_KV in Cloudflare Worker Settings -> Bindings.';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function jsonResponse(
  body: unknown,
  status: number = 200,
  setCookies: string[] = []
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Cookie',
  });
  for (const cookie of setCookies) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function readJsonBody(
  request: Request,
  maxBytes?: number
): Promise<Record<string, unknown> | null> {
  try {
    if (maxBytes !== undefined) {
      const declared = Number(request.headers.get('content-length') || '0');
      if (declared > maxBytes) return null;
      const buf = await request.arrayBuffer();
      if (buf.byteLength > maxBytes) return null;
      const data = JSON.parse(new TextDecoder().decode(buf));
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      return data as Record<string, unknown>;
    }
    const data = await request.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const raw = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(raw);
    } catch {
      out[name] = raw;
    }
  }
  return out;
}

function isHttps(request: Request): boolean {
  const forwarded = (request.headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwarded === 'https' || new URL(request.url).protocol === 'https:';
}

function buildSessionCookie(request: Request, value: string, maxAge: number): string {
  const age = Math.max(0, Math.floor(maxAge));
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${age}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (age === 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}

/** State-changing requests must carry the custom header (cannot be sent cross-site without CORS). */
function isMutationSafe(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  return (request.headers.get('x-requested-with') || '').trim() === 'VaalAuras';
}

function getSigningSecret(env: WorkerEnv): string | null {
  const raw = (env.SESSION_SIGNING_SECRET || '').trim();
  return raw.length >= 16 ? raw : null;
}

function getDevConfig(env: WorkerEnv) {
  const email = (env.DEV_LOGIN_EMAIL || '').trim().toLowerCase();
  const password = env.DEV_LOGIN_PASSWORD || '';
  return { email, password, configured: Boolean(email && password) };
}

/* ------------------------------------------------------------------ */
/* Developer session                                                   */
/* ------------------------------------------------------------------ */

async function credentialFingerprint(dev: { email: string; password: string }): Promise<string> {
  const bytes = new TextEncoder().encode(`${dev.email}\0${dev.password}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest.subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function isDeveloper(request: Request, env: WorkerEnv): Promise<boolean> {
  const secret = getSigningSecret(env);
  const dev = getDevConfig(env);
  if (!secret || !dev.configured) return false;
  const token = (parseCookies(request.headers.get('cookie'))[SESSION_COOKIE_NAME] || '').trim();
  if (!token || token.length > 4096) return false;
  const opened = await openPayloadWeb<{ role: string; fp?: string }>(token, secret, 'session');
  if (!opened.valid || opened.data.role !== 'developer') return false;
  if (typeof opened.data.fp !== 'string' || !opened.data.fp) return false;
  const expectedFp = await credentialFingerprint(dev);
  return constantTimeEqualStringWeb(opened.data.fp, expectedFp);
}

async function requireDeveloper(
  request: Request,
  env: WorkerEnv
): Promise<Response | null> {
  if (!isMutationSafe(request)) {
    return jsonResponse({ error: 'Blocked request.' }, 403);
  }
  if (!(await isDeveloper(request, env))) {
    return jsonResponse({ error: 'Developer sign-in required.' }, 401);
  }
  return null;
}

// Isolate-local brute-force throttle for the login endpoint.
const loginFailures = new Map<string, { count: number; resetAt: number }>();
const MAX_LOGIN_FAILURES = 6;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_LOGIN_TRACKED_KEYS = 512;

export function clearLoginFailuresForTests(): void {
  loginFailures.clear();
}

function clientKey(request: Request): string {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}

function isThrottled(key: string): boolean {
  const entry = loginFailures.get(key);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    loginFailures.delete(key);
    return false;
  }
  return entry.count >= MAX_LOGIN_FAILURES;
}

function recordFailure(key: string): void {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || entry.resetAt <= now) {
    if (loginFailures.size >= MAX_LOGIN_TRACKED_KEYS) {
      for (const [k, v] of loginFailures) {
        if (v.resetAt <= now) loginFailures.delete(k);
      }
      while (loginFailures.size >= MAX_LOGIN_TRACKED_KEYS) {
        const oldest = loginFailures.keys().next().value;
        if (oldest === undefined) break;
        loginFailures.delete(oldest);
      }
    }
    loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

/* ------------------------------------------------------------------ */
/* KV-backed content                                                   */
/* ------------------------------------------------------------------ */

async function loadJson<T>(env: WorkerEnv, key: string, fallback: T): Promise<T> {
  const kv = env.CONTENT_KV;
  if (!kv) return fallback;
  try {
    const raw = await kv.get(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function loadSite(env: WorkerEnv): Promise<SiteSettings> {
  const stored = await loadJson<Partial<SiteSettings> | null>(env, SITE_KV_KEY, null);
  if (!stored || typeof stored !== 'object') return DEFAULT_SITE_SETTINGS;
  const storedHome = stored.home || ({} as Partial<SiteSettings['home']>);
  const heroImages = Array.isArray(storedHome.heroImages)
    ? storedHome.heroImages
    : storedHome.heroImageUrl
      ? [storedHome.heroImageUrl]
      : DEFAULT_HOME.heroImages;
  const featureSectionImages = Array.isArray(storedHome.featureSectionImages)
    ? storedHome.featureSectionImages
    : storedHome.featureSectionImageUrl
      ? [storedHome.featureSectionImageUrl]
      : DEFAULT_HOME.featureSectionImages;
  return {
    ...DEFAULT_SITE_SETTINGS,
    ...stored,
    socials: { ...DEFAULT_SITE_SETTINGS.socials, ...(stored.socials || {}) },
    home: {
      ...DEFAULT_HOME,
      ...storedHome,
      heroImages,
      featureSectionImages,
      features: Array.isArray(storedHome.features) ? storedHome.features : DEFAULT_HOME.features,
    },
    buttons: Array.isArray(stored.buttons) ? stored.buttons : DEFAULT_SITE_SETTINGS.buttons,
    tags: Array.isArray(stored.tags) ? stored.tags : DEFAULT_SITE_SETTINGS.tags,
  };
}

const CHANGELOG_SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)(?:[.-]?(\d+))?)?$/i;
const CHANGELOG_PRERELEASE_RANK: Record<string, number> = { alpha: 0, beta: 1, rc: 2 };

function normalizeChangelogVersion(version: string): string {
  return String(version || '').trim().toLowerCase().replace(/^v/, '');
}

function parseChangelogSemver(version: string): number[] | null {
  const m = String(version || '').trim().match(CHANGELOG_SEMVER_RE);
  if (!m) return null;
  const stage = m[4] ? (CHANGELOG_PRERELEASE_RANK[m[4].toLowerCase()] ?? 0) : 3;
  const stageNum = m[5] ? Number(m[5]) : 0;
  return [Number(m[1]), Number(m[2]), Number(m[3]), stage, stageNum];
}

function compareChangelogOrder(a: ChangelogPost, b: ChangelogPost): number {
  const va = parseChangelogSemver(a.version);
  const vb = parseChangelogSemver(b.version);
  if (va && vb) {
    for (let i = 0; i < va.length; i += 1) {
      if (va[i] !== vb[i]) return vb[i] - va[i];
    }
  }
  return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
}

async function loadStoredChangelogs(env: WorkerEnv): Promise<ChangelogPost[]> {
  const data = await loadJson<unknown>(env, CHANGELOG_KV_KEY, []);
  return Array.isArray(data) ? (data as ChangelogPost[]) : [];
}

async function loadDeletedChangelogIds(env: WorkerEnv): Promise<Set<string>> {
  const data = await loadJson<unknown>(env, CHANGELOG_DELETED_KV_KEY, []);
  return new Set(Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string') : []);
}

async function loadChangelogs(env: WorkerEnv): Promise<ChangelogPost[]> {
  const [kvPosts, deleted] = await Promise.all([
    loadStoredChangelogs(env),
    loadDeletedChangelogIds(env),
  ]);
  const merged = [...kvPosts];
  for (const seed of DEFAULT_CHANGELOG_POSTS) {
    if (deleted.has(seed.id)) continue;
    const normVer = normalizeChangelogVersion(seed.version);
    let idx = merged.findIndex((post) => post.id === seed.id);
    if (idx === -1 && normVer) {
      idx = merged.findIndex((post) => normalizeChangelogVersion(post.version) === normVer);
    }
    if (idx === -1) {
      merged.push(seed);
      continue;
    }
    // A saved copy with the same id hides the repo note. Use the repo note when it is newer.
    const current = merged[idx];
    if (String(seed.updatedAt || '') > String(current.updatedAt || '')) {
      merged[idx] = seed;
    }
  }
  merged.sort(compareChangelogOrder);
  return merged;
}

async function loadGuides(env: WorkerEnv): Promise<GuideArticle[]> {
  const data = await loadJson<unknown>(env, GUIDE_KV_KEY, DEFAULT_GUIDE_ARTICLES);
  return Array.isArray(data) ? (data as GuideArticle[]) : DEFAULT_GUIDE_ARTICLES;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out.buffer;
}

function matchesMediaSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === 'video/mp4') {
    return (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    );
  }
  if (mime === 'video/webm') {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    );
  }
  if (mime === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mime === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

function parseByteRange(
  rangeHeader: string | null,
  totalBytes: number
): { start: number; end: number } | 'invalid' | null {
  if (!rangeHeader) return null;
  const trimmed = rangeHeader.trim();
  if (!/^bytes=/i.test(trimmed) || trimmed.includes(',')) return null;
  if (totalBytes <= 0) return 'invalid';
  const match = trimmed.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return 'invalid';
  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart && !rawEnd) return 'invalid';

  if (!rawStart) {
    const suffixLen = Number(rawEnd);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return 'invalid';
    const start = Math.max(0, totalBytes - suffixLen);
    return { start, end: totalBytes - 1 };
  }

  const start = Number(rawStart);
  const end = rawEnd ? Math.min(totalBytes - 1, Number(rawEnd)) : totalBytes - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalBytes || start > end) {
    return 'invalid';
  }
  return { start, end };
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

export async function handleApiRequest(
  request: Request,
  env: WorkerEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (!pathname.startsWith('/api/')) return null;

  /* ---- Private GitHub Releases Relay (stateless, zero KV usage) ---- */

  if (method === 'GET' && pathname === '/api/releases/latest') {
    const token = (env.GITHUB_RELEASES_TOKEN || '').trim();
    if (!token) {
      return jsonResponse({ ok: false, error: 'Release update relay is not configured yet.' }, 503);
    }
    const repo = (env.GITHUB_RELEASES_REPO || DEFAULT_RELEASES_REPO).trim();
    let ghResp: Response;
    try {
      ghResp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'VaalAuras-ReleaseRelay/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      return jsonResponse({ ok: false, error: 'Upstream release lookup failed.' }, 502);
    }
    if (!ghResp.ok) {
      return jsonResponse(
        { ok: false, error: `Upstream release lookup failed (${ghResp.status}).` },
        ghResp.status === 404 ? 404 : 502
      );
    }
    let rel: {
      tag_name?: string;
      name?: string;
      body?: string;
      published_at?: string;
      assets?: Array<{ name?: string; size?: number; digest?: string }>;
    };
    try {
      rel = (await ghResp.json()) as typeof rel;
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid upstream release payload.' }, 502);
    }
    const tag = String(rel.tag_name || '').trim();
    if (!tag || !RELEASE_TAG_RE.test(tag)) {
      return jsonResponse({ ok: false, error: 'Invalid release tag.' }, 502);
    }
    const origin = url.origin;
    const assets = (Array.isArray(rel.assets) ? rel.assets : [])
      .filter((a) => typeof a?.name === 'string' && ALLOWED_RELEASE_ASSETS.has(a.name))
      .map((a) => ({
        name: a.name!,
        size: Number(a.size || 0),
        digest: typeof a.digest === 'string' ? a.digest : '',
        downloadUrl: `${origin}/api/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(a.name!)}`,
      }));

    return new Response(
      JSON.stringify({
        ok: true,
        version: tag.replace(/^v/i, ''),
        tag,
        name: String(rel.name || `VaalAuras ${tag}`),
        publishedAt: String(rel.published_at || ''),
        notes: String(rel.body || ''),
        assets,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=120',
          'X-Content-Type-Options': 'nosniff',
        },
      }
    );
  }

  const releaseDlMatch = pathname.match(/^\/api\/releases\/download\/([^/]+)\/([^/]+)$/);
  if (releaseDlMatch && (method === 'GET' || method === 'HEAD')) {
    const token = (env.GITHUB_RELEASES_TOKEN || '').trim();
    if (!token) {
      return jsonResponse({ ok: false, error: 'Release download relay is not configured yet.' }, 503);
    }
    let tag: string;
    let assetName: string;
    try {
      tag = decodeURIComponent(releaseDlMatch[1]);
      assetName = decodeURIComponent(releaseDlMatch[2]);
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid release download path.' }, 400);
    }
    if (!RELEASE_TAG_RE.test(tag) || !ALLOWED_RELEASE_ASSETS.has(assetName)) {
      return jsonResponse({ ok: false, error: 'Asset not allowed.' }, 404);
    }

    const repo = (env.GITHUB_RELEASES_REPO || DEFAULT_RELEASES_REPO).trim();
    let { asset, status: lookupStatus, fromIndex } = await resolveApprovedReleaseAsset(repo, tag, assetName, token);
    if (!asset) {
      return jsonResponse(
        { ok: false, error: lookupStatus === 404 ? 'Release asset not found.' : 'Release lookup failed.' },
        lookupStatus
      );
    }

    const fetchAssetEndpoint = (assetId: number) =>
      fetch(`https://api.github.com/repos/${repo}/releases/assets/${assetId}`, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/octet-stream',
          'User-Agent': 'VaalAuras-ReleaseRelay/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

    // Authorize with GitHub using the server-side asset ID; pass GitHub's temporary 302 redirect
    // directly to the client so large binaries bypass Cloudflare bandwidth, keeping the token in the Worker.
    let assetApiResp: Response;
    try {
      assetApiResp = await fetchAssetEndpoint(asset.id);
    } catch {
      return jsonResponse({ ok: false, error: 'Upstream asset request failed.' }, 502);
    }

    // If an indexed/cached asset ID became stale (re-uploaded asset), refresh once from tag lookup.
    if (assetApiResp.status === 404 && fromIndex) {
      await assetApiResp.body?.cancel().catch(() => {});
      const refreshed = await fetchReleaseAssetFromTag(repo, tag, assetName, token);
      if (!refreshed.asset) {
        return jsonResponse(
          { ok: false, error: refreshed.status === 404 ? 'Release asset not found.' : 'Release lookup failed.' },
          refreshed.status
        );
      }
      asset = refreshed.asset;
      try {
        assetApiResp = await fetchAssetEndpoint(asset.id);
      } catch {
        return jsonResponse({ ok: false, error: 'Upstream asset request failed.' }, 502);
      }
    }

    const redirectLocation = assetApiResp.headers.get('location');
    if (assetApiResp.status >= 300 && assetApiResp.status < 400 && redirectLocation) {
      await assetApiResp.body?.cancel().catch(() => {});
      let parsedRedirect: URL;
      try {
        parsedRedirect = new URL(redirectLocation);
      } catch {
        return jsonResponse({ ok: false, error: 'Upstream returned invalid redirect URL.' }, 502);
      }
      if (parsedRedirect.protocol !== 'https:') {
        return jsonResponse({ ok: false, error: 'Upstream returned insecure redirect URL.' }, 502);
      }
      // Keep the temporary signed download URL out of public caches and referrers.
      return new Response(null, {
        status: 302,
        headers: {
          Location: parsedRedirect.toString(),
          'Cache-Control': 'private, no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (!assetApiResp.ok) {
      await assetApiResp.body?.cancel().catch(() => {});
      return jsonResponse({ ok: false, error: `Asset download failed (${assetApiResp.status}).` }, 502);
    }

    // Streaming fallback when GitHub returns the asset body directly with 200.
    const outHeaders = new Headers({
      'Content-Type': asset.contentType || assetApiResp.headers.get('content-type') || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${assetName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const contentLength = assetApiResp.headers.get('content-length') || (asset.size ? String(asset.size) : '');
    if (contentLength) {
      outHeaders.set('Content-Length', contentLength);
    }
    if (method === 'HEAD') {
      await assetApiResp.body?.cancel().catch(() => {});
      return new Response(null, { status: 200, headers: outHeaders });
    }
    return new Response(assetApiResp.body, {
      status: 200,
      headers: outHeaders,
    });
  }

  /* ---- Auth: developer login only ---- */

  if (method === 'GET' && pathname === '/api/session') {
    const dev = getDevConfig(env);
    return jsonResponse({
      developer: await isDeveloper(request, env),
      loginConfigured: dev.configured && Boolean(getSigningSecret(env)),
      storageReady: Boolean(env.CONTENT_KV),
    });
  }

  if (method === 'POST' && pathname === '/api/login') {
    if (!isMutationSafe(request)) return jsonResponse({ error: 'Blocked request.' }, 403);

    const secret = getSigningSecret(env);
    const dev = getDevConfig(env);
    if (!secret || !dev.configured) {
      return jsonResponse(
        {
          error:
            'Login is not configured. Set SESSION_SIGNING_SECRET, DEV_LOGIN_EMAIL and DEV_LOGIN_PASSWORD as Worker secrets.',
        },
        503
      );
    }

    const key = clientKey(request);
    if (isThrottled(key)) {
      return jsonResponse({ error: 'Too many failed attempts. Try again in a few minutes.' }, 429);
    }

    const body = await readJsonBody(request, MAX_LOGIN_BODY_BYTES);
    const email = (typeof body?.email === 'string' ? body.email : '').trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!email || !password || email.length > 256 || password.length > 256) {
      return jsonResponse({ error: 'Enter your email and password.' }, 400);
    }

    const [emailOk, passwordOk] = await Promise.all([
      constantTimeEqualStringWeb(email, dev.email),
      constantTimeEqualStringWeb(password, dev.password),
    ]);
    if (!emailOk || !passwordOk) {
      recordFailure(key);
      return jsonResponse({ error: 'Invalid email or password.' }, 401);
    }

    loginFailures.delete(key);
    const fp = await credentialFingerprint(dev);
    const token = await sealPayloadWeb({ role: 'developer', fp }, secret, 'session', SESSION_TTL_SECONDS);
    return jsonResponse({ ok: true, developer: true }, 200, [
      buildSessionCookie(request, token, SESSION_TTL_SECONDS),
    ]);
  }

  if (method === 'POST' && pathname === '/api/logout') {
    if (!isMutationSafe(request)) return jsonResponse({ error: 'Blocked request.' }, 403);
    return jsonResponse({ ok: true }, 200, [buildSessionCookie(request, '', 0)]);
  }

  /* ---- Home page settings ---- */

  if (method === 'GET' && pathname === '/api/site') {
    return jsonResponse({ site: await loadSite(env), storageReady: Boolean(env.CONTENT_KV) });
  }

  if (method === 'PUT' && pathname === '/api/site') {
    const denied = await requireDeveloper(request, env);
    if (denied) return denied;
    if (!env.CONTENT_KV) return jsonResponse({ error: KV_MISSING_ERROR }, 503);

    const validated = validateSiteInput(await readJsonBody(request), () => `btn-${randomHex(4)}`);
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);

    const site: SiteSettings = { ...validated.data, updatedAt: new Date().toISOString() };
    await env.CONTENT_KV.put(SITE_KV_KEY, JSON.stringify(site));
    return jsonResponse({ site });
  }

  /* ---- Changelog ---- */

  if (method === 'GET' && pathname === '/api/content/changelogs') {
    return jsonResponse({
      posts: await loadChangelogs(env),
      storageReady: Boolean(env.CONTENT_KV),
    });
  }

  if (method === 'POST' && pathname === '/api/content/changelogs') {
    const denied = await requireDeveloper(request, env);
    if (denied) return denied;
    if (!env.CONTENT_KV) return jsonResponse({ error: KV_MISSING_ERROR }, 503);

    const validated = validateChangelogInput(await readJsonBody(request));
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);

    const existing = await loadChangelogs(env);
    if (existing.length >= MAX_CONTENT_ITEMS) {
      return jsonResponse({ error: 'Maximum number of changelog posts reached.' }, 400);
    }

    const now = new Date().toISOString();
    const post: ChangelogPost = {
      id: `rel-${randomHex(8)}`,
      ...validated.data,
      createdAt: now,
      updatedAt: now,
    };
    const stored = await loadStoredChangelogs(env);
    await env.CONTENT_KV.put(CHANGELOG_KV_KEY, JSON.stringify([post, ...stored]));
    const posts = await loadChangelogs(env);
    return jsonResponse({ post, posts }, 201);
  }

  const changelogMatch = pathname.match(/^\/api\/content\/changelogs\/([a-zA-Z0-9_-]{1,64})$/);
  if (changelogMatch && (method === 'PUT' || method === 'DELETE')) {
    const denied = await requireDeveloper(request, env);
    if (denied) return denied;
    if (!env.CONTENT_KV) return jsonResponse({ error: KV_MISSING_ERROR }, 503);

    const id = changelogMatch[1];
    const existing = await loadChangelogs(env);
    const current = existing.find((p) => p.id === id);
    if (!current) return jsonResponse({ error: 'Changelog post not found.' }, 404);

    const stored = await loadStoredChangelogs(env);
    if (method === 'DELETE') {
      const nextStored = stored.filter((p) => p.id !== id);
      await env.CONTENT_KV.put(CHANGELOG_KV_KEY, JSON.stringify(nextStored));
      if (DEFAULT_CHANGELOG_POSTS.some((p) => p.id === id)) {
        const deleted = await loadDeletedChangelogIds(env);
        deleted.add(id);
        await env.CONTENT_KV.put(CHANGELOG_DELETED_KV_KEY, JSON.stringify([...deleted]));
      }
      const posts = await loadChangelogs(env);
      return jsonResponse({ ok: true, posts });
    }

    const validated = validateChangelogInput(await readJsonBody(request));
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);

    const post: ChangelogPost = {
      ...current,
      ...validated.data,
      updatedAt: new Date().toISOString(),
    };
    const storedIdx = stored.findIndex((p) => p.id === id);
    const nextStored = storedIdx === -1 ? [post, ...stored] : stored.map((p, i) => (i === storedIdx ? post : p));
    await env.CONTENT_KV.put(CHANGELOG_KV_KEY, JSON.stringify(nextStored));
    const posts = await loadChangelogs(env);
    return jsonResponse({ post, posts });
  }

  /* ---- Guide ---- */

  if (method === 'GET' && pathname === '/api/content/guides') {
    return jsonResponse({
      articles: await loadGuides(env),
      storageReady: Boolean(env.CONTENT_KV),
    });
  }

  if (method === 'POST' && pathname === '/api/content/guides') {
    const denied = await requireDeveloper(request, env);
    if (denied) return denied;
    if (!env.CONTENT_KV) return jsonResponse({ error: KV_MISSING_ERROR }, 503);

    const validated = validateGuideInput(await readJsonBody(request));
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);

    const existing = await loadGuides(env);
    if (existing.length >= MAX_CONTENT_ITEMS) {
      return jsonResponse({ error: 'Maximum number of guide articles reached.' }, 400);
    }

    const now = new Date().toISOString();
    const article: GuideArticle = {
      id: `guide-${randomHex(8)}`,
      slug: `${slugifyTitle(validated.data.title)}-${randomHex(3)}`,
      ...validated.data,
      createdAt: now,
      updatedAt: now,
    };
    const articles = [...existing, article];
    await env.CONTENT_KV.put(GUIDE_KV_KEY, JSON.stringify(articles));
    return jsonResponse({ article, articles }, 201);
  }

  const guideMatch = pathname.match(/^\/api\/content\/guides\/([a-zA-Z0-9_-]{1,64})$/);
  if (guideMatch && (method === 'PUT' || method === 'DELETE')) {
    const denied = await requireDeveloper(request, env);
    if (denied) return denied;
    if (!env.CONTENT_KV) return jsonResponse({ error: KV_MISSING_ERROR }, 503);

    const id = guideMatch[1];
    const existing = await loadGuides(env);
    const idx = existing.findIndex((a) => a.id === id);
    if (idx === -1) return jsonResponse({ error: 'Guide article not found.' }, 404);

    if (method === 'DELETE') {
      const articles = existing.filter((a) => a.id !== id);
      await env.CONTENT_KV.put(GUIDE_KV_KEY, JSON.stringify(articles));
      return jsonResponse({ ok: true, articles });
    }

    const validated = validateGuideInput(await readJsonBody(request));
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);

    const article: GuideArticle = {
      ...existing[idx],
      ...validated.data,
      updatedAt: new Date().toISOString(),
    };
    const articles = existing.map((a, i) => (i === idx ? article : a));
    await env.CONTENT_KV.put(GUIDE_KV_KEY, JSON.stringify(articles));
    return jsonResponse({ article, articles });
  }

  /* ---- Uploaded media ---- */

  const showcaseUpload = pathname === '/api/site/media';
  const guideUpload = pathname === '/api/content/guide-media';
  if (method === 'POST' && (pathname === '/api/media' || showcaseUpload || guideUpload)) {
    const denied = await requireDeveloper(request, env);
    if (denied) return denied;
    if (!env.CONTENT_KV) return jsonResponse({ error: KV_MISSING_ERROR }, 503);

    const rawMime = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const spec = Object.hasOwn(ALLOWED_MEDIA_TYPES, rawMime) ? ALLOWED_MEDIA_TYPES[rawMime] : undefined;
    const videoOnly = showcaseUpload || guideUpload;
    if (videoOnly && spec?.mediaType !== 'video') {
      return jsonResponse({ error: 'Upload an MP4 or WebM video.' }, 400);
    }
    if (!spec) {
      return jsonResponse(
        { error: 'Unsupported format. Upload an MP4 or WebM video, or a PNG, JPG, or WebP image.' },
        400
      );
    }

    const limit = videoOnly ? MAX_INLINE_VIDEO_BYTES : MAX_MEDIA_BYTES;
    const sizeError = guideUpload ? 'Guide videos can be up to 10 MB each.'
      : showcaseUpload ? 'Showcase videos can be up to 10 MB each.'
      : 'File too large. Keep uploaded videos and images under 15 MB.';
    const declaredLength = Number(request.headers.get('content-length') || '0');
    if (declaredLength > limit) {
      return jsonResponse({ error: sizeError }, 413);
    }

    let data: ArrayBuffer;
    let received = 0;
    try {
      const body = request.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > limit) controller.error(new Error(sizeError));
          else controller.enqueue(chunk);
        },
      }));
      data = await new Response(body).arrayBuffer();
    } catch {
      return received > limit
        ? jsonResponse({ error: sizeError }, 413)
        : jsonResponse({ error: 'Could not read uploaded file.' }, 400);
    }

    if (data.byteLength === 0) {
      return jsonResponse({ error: 'Uploaded file is empty.' }, 400);
    }
    const bytes = new Uint8Array(data);
    if (!matchesMediaSignature(bytes, rawMime)) {
      return jsonResponse(
        { error: 'File contents do not match the selected format. Try re-exporting as MP4 (H.264) or WebM.' },
        400
      );
    }

    const id = `med-${randomHex(10)}.${spec.ext}`;
    // Store all new media as raw binary ArrayBuffers in KV to avoid 128 MB isolate OOM from base64 JSON decode.
    await env.CONTENT_KV.put(`${showcaseUpload ? SHOWCASE_VIDEO_KV_PREFIX : MEDIA_BIN_KV_PREFIX}${id}`, data);
    return jsonResponse(
      {
        ok: true,
        url: `${showcaseUpload ? '/api/site/media' : '/api/media'}/${id}`,
        mediaType: spec.mediaType,
        contentType: rawMime,
        size: bytes.byteLength,
      },
      201
    );
  }

  const mediaMatch = pathname.match(/^\/api\/(site\/)?media\/(med-[a-f0-9]{16,32}\.(mp4|webm|png|jpg|webp))$/);
  if (mediaMatch && (method === 'GET' || method === 'HEAD')) {
    if (!env.CONTENT_KV) return new Response('Not Found', { status: 404 });

    const [, showcase, id, extension] = mediaMatch;
    let bytes: ArrayBuffer;
    let contentType: string;
    if (showcase) {
      if (extension !== 'mp4' && extension !== 'webm') return new Response('Not Found', { status: 404 });
      const raw = await env.CONTENT_KV.get(`${SHOWCASE_VIDEO_KV_PREFIX}${id}`, 'arrayBuffer');
      if (!raw) return new Response('Not Found', { status: 404 });
      bytes = raw;
      contentType = `video/${extension}`;
    } else {
      const binRaw = await env.CONTENT_KV.get(`${MEDIA_BIN_KV_PREFIX}${id}`, 'arrayBuffer');
      if (binRaw) {
        bytes = binRaw;
        contentType = MEDIA_EXT_TO_MIME[extension] || 'application/octet-stream';
      } else {
        // Legacy fallback for previously stored JSON+base64 media entries.
        const raw = await env.CONTENT_KV.get(`${MEDIA_KV_PREFIX}${id}`);
        if (!raw) return new Response('Not Found', { status: 404 });
        let stored: { contentType?: string; data?: string } | null;
        try {
          stored = JSON.parse(raw);
        } catch {
          return new Response('Not Found', { status: 404 });
        }
        if (!stored || typeof stored.data !== 'string' || typeof stored.contentType !== 'string' || !Object.hasOwn(ALLOWED_MEDIA_TYPES, stored.contentType)) {
          return new Response('Not Found', { status: 404 });
        }
        try {
          bytes = base64ToArrayBuffer(stored.data);
        } catch {
          return new Response('Not Found', { status: 404 });
        }
        contentType = stored.contentType;
      }
    }

    const total = bytes.byteLength;
    const range = parseByteRange(request.headers.get('range'), total);
    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${total}` },
      });
    }

    if (range) {
      return new Response(method === 'HEAD' ? null : bytes.slice(range.start, range.end + 1), {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(range.end - range.start + 1),
          'Content-Range': `bytes ${range.start}-${range.end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    return new Response(method === 'HEAD' ? null : bytes, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  return jsonResponse({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const handled = await handleApiRequest(request, env);
    if (handled) return handled;
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not Found', { status: 404 });
  },
};
