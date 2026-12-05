import type { ChangelogPost, GuideArticle } from '../types';

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    candidate = segments[0] || null;
  } else if (parsed.pathname === '/watch' || parsed.pathname === '/watch/') {
    candidate = parsed.searchParams.get('v');
  } else {
    const match = parsed.pathname.match(/^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})(?:\/|$)/);
    if (match) {
      candidate = match[1];
    }
  }

  if (!candidate || !YOUTUBE_ID_REGEX.test(candidate)) {
    return null;
  }
  return candidate;
}

export function normalizeYouTubeUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || !String(rawUrl).trim()) {
    return null;
  }
  const id = extractYouTubeVideoId(String(rawUrl));
  return id ? `https://www.youtube.com/watch?v=${id}` : null;
}

export function slugifyTitle(title: string): string {
  const cleaned = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'guide-article';
}

export function formatDisplayDate(date: Date = new Date()): string {
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export interface ValidatedChangelogInput {
  version: string;
  category: string;
  publishedAt: string;
  summary: string;
  body: string;
}

export function validateChangelogInput(
  raw: Record<string, unknown> | null
): { ok: true; data: ValidatedChangelogInput } | { ok: false; error: string } {
  const version = typeof raw?.version === 'string' ? raw.version.trim() : '';
  const category = typeof raw?.category === 'string' ? raw.category.trim() : '';
  const publishedAt = typeof raw?.publishedAt === 'string' ? raw.publishedAt.trim() : '';
  const summary = typeof raw?.summary === 'string' ? raw.summary.trim() : '';
  const body = typeof raw?.body === 'string' ? raw.body.trim() : '';

  if (!version || version.length > 40) {
    return { ok: false, error: 'Version is required (max 40 characters).' };
  }
  if (category.length > 40) {
    return { ok: false, error: 'Category must be 40 characters or fewer.' };
  }
  if (publishedAt.length > 60) {
    return { ok: false, error: 'Release date must be 60 characters or fewer.' };
  }
  if (summary.length > 800) {
    return { ok: false, error: 'Summary must be 800 characters or fewer.' };
  }
  if (!body || body.length > 20000) {
    return { ok: false, error: 'Release notes are required (max 20,000 characters).' };
  }

  return {
    ok: true,
    data: {
      version,
      category: category || 'Core',
      publishedAt: publishedAt || formatDisplayDate(),
      summary,
      body,
    },
  };
}

export interface ValidatedGuideInput {
  title: string;
  topic: string;
  summary: string;
  youtubeUrl: string | null;
  body: string;
}

export function validateGuideInput(
  raw: Record<string, unknown> | null
): { ok: true; data: ValidatedGuideInput } | { ok: false; error: string } {
  const title = typeof raw?.title === 'string' ? raw.title.trim() : '';
  const topic = typeof raw?.topic === 'string' ? raw.topic.trim() : '';
  const summary = typeof raw?.summary === 'string' ? raw.summary.trim() : '';
  const rawYoutubeUrl = typeof raw?.youtubeUrl === 'string' ? raw.youtubeUrl.trim() : '';
  const body = typeof raw?.body === 'string' ? raw.body.trim() : '';

  if (!title || title.length > 160) {
    return { ok: false, error: 'Article title is required (max 160 characters).' };
  }
  if (topic.length > 50) {
    return { ok: false, error: 'Topic must be 50 characters or fewer.' };
  }
  if (summary.length > 600) {
    return { ok: false, error: 'Summary must be 600 characters or fewer.' };
  }

  let youtubeUrl: string | null = null;
  if (rawYoutubeUrl) {
    youtubeUrl = normalizeYouTubeUrl(rawYoutubeUrl);
    if (!youtubeUrl) {
      return {
        ok: false,
        error: 'Enter a valid YouTube link (youtube.com/watch?v=..., youtu.be/..., or /shorts/...).',
      };
    }
  }

  if (!body && !youtubeUrl) {
    return { ok: false, error: 'Add article content or a YouTube video link.' };
  }
  if (body.length > 30000) {
    return { ok: false, error: 'Article content must be 30,000 characters or fewer.' };
  }

  return {
    ok: true,
    data: {
      title,
      topic: topic || 'Getting Started',
      summary,
      youtubeUrl,
      body,
    },
  };
}

export const DEFAULT_CHANGELOG_POSTS: ChangelogPost[] = [
  {
    id: 'release-v1-0-10',
    version: 'v1.0.10',
    category: 'Core',
    publishedAt: '4 December 2026',
    summary: 'Customizable resource globes, more skills from unique items, and sharper Duelist icons.',
    body: [
      '## Resource globes',
      '- On your first launch, compare animated previews of globes and bars side by side. Select Use globes or Use bars to choose your layout. Both starter layouts are also available from Layouts in Edit Mode.',
      '- On Windows, the layout chooser uses your app theme for its title bar and shows the VaalAuras icon.',
      '- Added two optional, resizable globes that show live values for Health, Shield, Ward, Mana, Spirit, Rage, and Darkness. To turn them on, open Settings, choose Bars, and set Resource display to Globe.',
      '- Assign resources to either globe. The halves fill from the bottom up, and the arcs fill from left to right. The right globe adds a lower arc when four resources are enabled.',
      '- Give either globe to a single resource. In Bars settings, pick a resource under Whole globe, then use Top arc to add a second resource above it.',
      '- The globes follow your overlay theme and resource textures. Modern uses thin black borders.',
      '- Click a section in the preview to edit its resource. Drag any section to move the whole globe.',
      '- Manual font sizes now apply to globe labels, including the narrow arcs.',
      '- Globe fill textures pulse when Life or Mana is low, or when Rage or Darkness is full. When rim glow is enabled, the fill and rim pulse together.',
      '- Upper arc values sit just one pixel above their bars.',
      '- Resource Flow gives each globe resource a distinct moving texture, including glossy blood for Life, frosted plates for Shield, and ink for Darkness.',
      '- Ward, Spirit, Rage, and Darkness now use the same animated fill as Shield by default, including in the layout preview.',
      '- Life overflow has a bright scarlet edge and red sparks under the surface. Mana uses the animated Inner Energy texture for its normal fill, with a softer glow when it overflows.',
      '- Updated the default colors for resource bars and globes, Life overflow and low Life glow, and the skill glow.',
      '- Resource appearance settings are grouped under Styling. Globe mode grays out settings that only apply to bars.',
      '## Skills',
      '- Added 17 skills granted by unique items, including Fangs of Agnar and Frostflame.',
      '- Added matching icons for 14 of those skills. Radiance, Burning Effigy, and Spirits of Ngamahu can be selected by name while their icons are pending.',
      '- Updated the icons for Bloodied Blade, Sand Scour, Haemorrhage, Perforate, and Cyclone.',
      '## Update notes',
      '- Added a Read More button that opens the full notes on the website when they are too long to fit in the app.',
    ].join('\n'),
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T19:17:43.000Z',
  },
  {
    id: 'release-v1-0-8',
    version: 'v1.0.8',
    category: 'Core',
    publishedAt: '2 December 2026',
    summary: 'Better debuff timer reading and smoother graphics card detection.',
    body: [
      '## General',
      '- Improved debuff timer reading when numbers sit close together.',
      '- Fixed the Linux installer sometimes picking the wrong AMD graphics option on non-AMD PCs.',
      '- Improved automatic graphics card detection so the right hardware is selected by default.',
    ].join('\n'),
    createdAt: '2026-12-02T14:41:51.000Z',
    updatedAt: '2026-12-02T14:41:51.000Z',
  },
];

export const DEFAULT_GUIDE_ARTICLES: GuideArticle[] = [
  {
    id: 'guide-getting-started',
    slug: 'getting-started-with-vaalauras',
    title: 'Getting Started',
    topic: 'Getting Started',
    summary: 'Download VaalAuras and get it running in under a minute.',
    youtubeUrl: null,
    body: [
      '## Step 1: Download',
      '- Click Download on the home page and run VaalAuras on your PC.',
      '## Step 2: Need help?',
      '- Join the Discord via the Help link in the top navigation bar.',
    ].join('\n'),
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  },
  {
    id: 'guide-overlays-setup',
    slug: 'configuring-auras-and-overlays',
    title: 'Configuring Auras & Overlays',
    topic: 'Overlays',
    summary: 'Set up display scaling, active skill groups, and hotkeys inside VaalAuras.',
    youtubeUrl: null,
    body: [
      '## Positioning Your Overlay',
      '- Use preview mode to drag aura bars to match your HUD resolution cleanly.',
      '## Troubleshooting',
      '- If something feels off or an update looks out of sync, join the Discord via the Help link.',
    ].join('\n'),
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  },
];
