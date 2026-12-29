import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest, type WorkerEnv, type KVNamespaceLike } from '../../worker';
import { DEFAULT_CHANGELOG_POSTS } from './content';

function makeKv(): KVNamespaceLike {
  const map = new Map<string, string | ArrayBuffer>();
  function get(key: string): Promise<string | null>;
  function get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  async function get(key: string, type?: 'arrayBuffer') {
    const value = map.get(key);
    if (type === 'arrayBuffer') return value instanceof ArrayBuffer ? value : null;
    return typeof value === 'string' ? value : null;
  }
  return {
    get,
    async put(k, v) {
      map.set(k, v);
    },
  };
}

const env = (): WorkerEnv => ({
  SESSION_SIGNING_SECRET: 'x'.repeat(40),
  DEV_LOGIN_EMAIL: 'Dev@Example.com',
  DEV_LOGIN_PASSWORD: 'hunter2',
  CONTENT_KV: makeKv(),
});

const req = (path: string, init: RequestInit & { cookie?: string } = {}) =>
  new Request('https://site.test' + path, {
    ...init,
    headers: {
      'X-Requested-With': 'VaalAuras',
      'Content-Type': 'application/json',
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
  });

async function login(e: WorkerEnv): Promise<string> {
  const res = (await handleApiRequest(
    req('/api/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'dev@example.com', password: 'hunter2' }),
    }),
    e
  ))!;
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie')!;
  return setCookie.split(';')[0];
}

test('wrong password is rejected, correct login sets session', async () => {
  const e = env();
  const bad = (await handleApiRequest(
    req('/api/login', { method: 'POST', body: JSON.stringify({ email: 'dev@example.com', password: 'nope' }) }),
    e
  ))!;
  assert.equal(bad.status, 401);

  const cookie = await login(e);
  const session = (await handleApiRequest(req('/api/session', { cookie }), e))!;
  assert.equal((await session.json()).developer, true);

  const anon = (await handleApiRequest(req('/api/session'), e))!;
  assert.equal((await anon.json()).developer, false);
});

test('only the developer can edit the site; public can read', async () => {
  const e = env();
  const body = JSON.stringify({
    title: 'T',
    headline: 'H',
    home: {
      windowsDownloadUrl: 'https://example.com/windows.zip',
      linuxDownloadUrl: '/api/releases/download/v1/linux.tar.gz',
    },
    buttons: [{ label: 'Download', url: 'https://example.com/a.zip', style: 'primary' }],
  });

  const denied = (await handleApiRequest(req('/api/site', { method: 'PUT', body }), e))!;
  assert.equal(denied.status, 401);

  const cookie = await login(e);
  const saved = (await handleApiRequest(req('/api/site', { method: 'PUT', body, cookie }), e))!;
  assert.equal(saved.status, 200);

  const pub = (await handleApiRequest(req('/api/site'), e))!;
  const data = await pub.json();
  assert.equal(data.site.title, 'T');
  assert.equal(data.site.buttons[0].url, 'https://example.com/a.zip');
  assert.equal(data.site.home.windowsDownloadUrl, 'https://example.com/windows.zip');
  assert.equal(data.site.home.linuxDownloadUrl, '/api/releases/download/v1/linux.tar.gz');
});

test('mutations without the custom header are blocked even with a valid cookie', async () => {
  const e = env();
  const cookie = await login(e);
  const res = (await handleApiRequest(
    new Request('https://site.test/api/site', {
      method: 'PUT',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    }),
    e
  ))!;
  assert.equal(res.status, 403);
});

test('guide and changelog CRUD requires developer', async () => {
  const e = env();
  const payload = JSON.stringify({ title: 'A', body: 'text' });
  const anon = (await handleApiRequest(req('/api/content/guides', { method: 'POST', body: payload }), e))!;
  assert.equal(anon.status, 401);

  const cookie = await login(e);
  const created = (await handleApiRequest(req('/api/content/guides', { method: 'POST', body: payload, cookie }), e))!;
  assert.equal(created.status, 201);
  const { article } = await created.json();

  const del = (await handleApiRequest(req(`/api/content/guides/${article.id}`, { method: 'DELETE', cookie }), e))!;
  assert.equal(del.status, 200);
});

test('media upload requires developer, validates format signatures, and supports Range requests', async () => {
  const e = env();
  // Minimal valid MP4 header ("ftypisom")
  const mp4Bytes = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  ]);

  const unauth = (await handleApiRequest(
    new Request('https://site.test/api/media', {
      method: 'POST',
      headers: { 'X-Requested-With': 'VaalAuras', 'Content-Type': 'video/mp4' },
      body: mp4Bytes,
    }),
    e
  ))!;
  assert.equal(unauth.status, 401);

  const cookie = await login(e);

  const spoofed = (await handleApiRequest(
    new Request('https://site.test/api/media', {
      method: 'POST',
      headers: { cookie, 'X-Requested-With': 'VaalAuras', 'Content-Type': 'video/mp4' },
      body: new TextEncoder().encode('<script>alert(1)</script>'),
    }),
    e
  ))!;
  assert.equal(spoofed.status, 400);

  const uploaded = (await handleApiRequest(
    new Request('https://site.test/api/media', {
      method: 'POST',
      headers: { cookie, 'X-Requested-With': 'VaalAuras', 'Content-Type': 'video/mp4' },
      body: mp4Bytes,
    }),
    e
  ))!;
  assert.equal(uploaded.status, 201);
  const meta = await uploaded.json();
  assert.equal(meta.mediaType, 'video');
  assert.match(meta.url, /^\/api\/media\/med-[a-f0-9]+\.mp4$/);

  const full = (await handleApiRequest(new Request('https://site.test' + meta.url), e))!;
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.deepEqual(new Uint8Array(await full.arrayBuffer()), mp4Bytes);

  const partial = (await handleApiRequest(
    new Request('https://site.test' + meta.url, { headers: { Range: 'bytes=4-7' } }),
    e
  ))!;
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), `bytes 4-7/${mp4Bytes.byteLength}`);
  assert.deepEqual(new Uint8Array(await partial.arrayBuffer()), mp4Bytes.subarray(4, 8));
});

test('homepage showcases accept four videos, with each upload capped at 10 MB', async () => {
  const e = env();
  const cookie = await login(e);
  const limit = 10 * 1024 * 1024;
  const bytes = new Uint8Array(limit + 1);
  bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  function upload(body: Uint8Array, contentType = 'video/mp4') {
    return handleApiRequest(new Request('https://site.test/api/site/media', {
      method: 'POST',
      headers: { cookie, 'X-Requested-With': 'VaalAuras', 'Content-Type': contentType },
      body,
    }), e);
  }
  assert.equal((await upload(bytes))?.status, 413);
  assert.equal((await upload(bytes.subarray(0, 24), 'image/png'))?.status, 400);

  const urls: string[] = [];
  for (const size of [limit, 24, 24, 24]) {
    const response = (await upload(bytes.subarray(0, size)))!;
    assert.equal(response.status, 201);
    urls.push((await response.json()).url);
  }
  const head = await handleApiRequest(new Request('https://site.test' + urls[0], { method: 'HEAD' }), e);
  assert.equal(head?.headers.get('content-length'), String(limit));
  const partial = await handleApiRequest(new Request('https://site.test' + urls[0], {
    headers: { Range: 'bytes=4-7' },
  }), e);
  assert.equal(partial?.status, 206);
  assert.equal(await partial.text(), 'ftyp');

  const heroImages = [...urls, '/assets/previous.png'];
  function save(images: string[]) {
    const body = JSON.stringify({ title: 'VaalAuras', home: { heroImages: images } });
    return handleApiRequest(req('/api/site', { method: 'PUT', body, cookie }), e);
  }
  assert.equal((await save([...heroImages, 'https://example.com/fifth.webm']))?.status, 400);
  assert.equal((await save(heroImages))?.status, 200);
  const loaded = (await handleApiRequest(req('/api/site'), e))!;
  const { site } = await loaded.json();
  assert.deepEqual(site.home.heroImages, heroImages);
  assert.equal(site.home.heroImageUrl, '/assets/previous.png');
});

test('guide videos are developer uploads up to 10 MB and play from the saved body', async () => {
  const e = env();
  const cookie = await login(e);
  const limit = 10 * 1024 * 1024;
  const bytes = new Uint8Array(limit + 1);
  bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  function upload(body: Uint8Array, contentType = 'video/mp4', session = cookie) {
    return handleApiRequest(new Request('https://site.test/api/content/guide-media', {
      method: 'POST',
      headers: { cookie: session, 'X-Requested-With': 'VaalAuras', 'Content-Type': contentType },
      body,
    }), e);
  }
  assert.equal((await upload(bytes.subarray(0, 24), 'video/mp4', ''))?.status, 401);
  assert.equal((await upload(bytes.subarray(0, 24), 'image/png'))?.status, 400);
  assert.equal((await upload(bytes))?.status, 413);
  const response = (await upload(bytes.subarray(0, limit)))!;
  assert.equal(response.status, 201);
  const { url } = await response.json();
  assert.match(url, /^\/api\/media\/med-[a-f0-9]+\.mp4$/);
  const body = `Before the video.\n[video]${url}[/video]\nAfter the video.`;
  const saved = await handleApiRequest(req('/api/content/guides', {
    method: 'POST',
    body: JSON.stringify({ title: 'Guide with video', body }),
    cookie,
  }), e);
  assert.equal(saved?.status, 201);
  assert.equal((await saved!.json()).article.body, body);
  const partial = await handleApiRequest(new Request('https://site.test' + url, {
    headers: { Range: 'bytes=4-7' },
  }), e);
  assert.equal(partial?.status, 206);
  assert.equal(await partial?.text(), 'ftyp');
});

test('logout requires CSRF header, password rotation invalidates sessions, and multi-range returns 200', async () => {
  const e = env();
  const cookie = await login(e);

  // Logout without X-Requested-With is blocked (CSRF protection).
  const csrfLogout = (await handleApiRequest(
    new Request('https://site.test/api/logout', { method: 'POST', headers: { cookie } }),
    e
  ))!;
  assert.equal(csrfLogout.status, 403);

  const okLogout = (await handleApiRequest(req('/api/logout', { method: 'POST', cookie }), e))!;
  assert.equal(okLogout.status, 200);

  // Password rotation invalidates previously issued session cookie.
  const rotated = { ...e, DEV_LOGIN_PASSWORD: 'new-strong-password' };
  const sessionAfterRotate = (await handleApiRequest(req('/api/session', { cookie }), rotated))!;
  assert.equal((await sessionAfterRotate.json()).developer, false);

  // Multi-range header on binary media falls back to 200 OK instead of 416.
  const mp4Bytes = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  ]);
  const up = (await handleApiRequest(
    new Request('https://site.test/api/media', {
      method: 'POST',
      headers: { cookie, 'X-Requested-With': 'VaalAuras', 'Content-Type': 'video/mp4' },
      body: mp4Bytes,
    }),
    e
  ))!;
  assert.equal(up.status, 201);
  const { url } = await up.json();
  const multi = (await handleApiRequest(
    new Request('https://site.test' + url, { headers: { Range: 'bytes=0-3, 8-11' } }),
    e
  ))!;
  assert.equal(multi.status, 200);
  assert.deepEqual(new Uint8Array(await multi.arrayBuffer()), mp4Bytes);
});

test('changelogs merge repo releases with KV posts, keep newest first, and honor edit/delete', async () => {
  const e = env();
  const cookie = await login(e);
  const seededVersions = DEFAULT_CHANGELOG_POSTS.map((p) => p.version);
  const expectedMerged = [...seededVersions.filter((v) => v !== 'v1.0.8'), 'v1.0.9', 'v1.0.8'];

  // An older saved copy of the current release does not hide a newer repo note.
  const current = DEFAULT_CHANGELOG_POSTS[0];
  await e.CONTENT_KV.put(
    'content:changelogs:v1',
    JSON.stringify([{ ...current, summary: 'Old saved copy', updatedAt: '2020-01-01T00:00:00.000Z' }])
  );
  const refreshed = await (await handleApiRequest(req('/api/content/changelogs'), e))!.json();
  assert.equal(
    refreshed.posts.find((p: { id: string }) => p.id === current.id)?.summary,
    current.summary
  );
  await e.CONTENT_KV.put('content:changelogs:v1', JSON.stringify([]));

  // Publish v1.0.9 via KV; repo releases should remain visible around it in version order.
  const created = (await handleApiRequest(
    req('/api/content/changelogs', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        version: 'v1.0.9',
        summary: 'New skills and smoother performance.',
        body: '## General\n- Added new skills.',
      }),
    }),
    e
  ))!;
  assert.equal(created.status, 201);
  const createdJson = await created.json();
  assert.deepEqual(
    createdJson.posts.map((p: { version: string }) => p.version),
    expectedMerged
  );

  // Editing the repo-seeded v1.0.8 post persists the edit in KV without duplicating it.
  const edited = (await handleApiRequest(
    req('/api/content/changelogs/release-v1-0-8', {
      method: 'PUT',
      cookie,
      body: JSON.stringify({
        version: 'v1.0.8',
        summary: 'Edited summary',
        body: '## General\n- Updated note.',
      }),
    }),
    e
  ))!;
  assert.equal(edited.status, 200);
  const editedJson = await edited.json();
  assert.equal(editedJson.posts.length, expectedMerged.length);
  assert.equal(
    editedJson.posts.find((p: { id: string }) => p.id === 'release-v1-0-8')?.summary,
    'Edited summary'
  );

  // Deleting the repo-seeded post suppresses it on subsequent reads.
  const deleted = (await handleApiRequest(
    req('/api/content/changelogs/release-v1-0-8', { method: 'DELETE', cookie }),
    e
  ))!;
  assert.equal(deleted.status, 200);
  const afterDel = await (await handleApiRequest(req('/api/content/changelogs'), e))!.json();
  assert.deepEqual(
    afterDel.posts.map((p: { version: string }) => p.version),
    expectedMerged.filter((v) => v !== 'v1.0.8')
  );
});
