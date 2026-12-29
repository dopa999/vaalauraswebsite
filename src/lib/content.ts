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
    id: 'release-v1-1-9',
    version: 'v1.1.9',
    category: 'Core',
    publishedAt: '29 December 2026',
    summary: 'Added Weapon Set Dependency for buffs (on by default for Blood Harvest), added live Life, Energy Shield, Ward, and debuff icons directly onto Death Recap replays with interactive timeline hover details, polished themes across disabled controls and Edit Mode, and significantly reduced startup memory usage and combat overhead.',
    body: [
      '## Weapon Set Buff Tracking',
      '- Added a Weapon Set Dependency switch for buffs (enabled by default for Blood Harvest) so buffs that leave the game buff bar during a weapon swap stay on your overlay and in Death Recap until their timer runs out.',
      '## Death Recap & Replays',
      '- Added live Life, Energy Shield, and Ward bars and active debuff icons directly onto the replay video (automatically hiding a 1/1 Chaos Inoculation Life bar).',
      '- Added hover details on the Timeline graph so you can inspect individual hits and debuffs right on the timeline.',
      '- Added skill, buff, and debuff icons beside names throughout Death Recap, made the window taller by default (while still fitting smaller screens), and added scrolling for long defense lists.',
      '- Improved death summary labels so DoT / Bleedout only appears when a real damage-over-time effect was active instead of a fast burst of hits.',
      '- Removed cluttering helper hints in Death Recap for a cleaner layout.',
      '## Theme & Layout Polish',
      '- Turned-off settings boxes, dropdowns, and every text field now stay matched to your chosen app theme.',
      '- Removed the extra resource strip and helper captions in Edit Mode for a cleaner view when arranging your overlay.',
      '## Performance & Reliability',
      '- Significantly reduced startup memory usage and sped up launching VaalAuras.',
      '- Lowered background CPU work while recording Death Recap replays and tracking buffs and debuffs in heavy combat.',
      '- Improved shutdown cleanup so VaalAuras closes cleanly every time.',
    ].join('\n'),
    createdAt: '2026-12-29T17:57:00.000Z',
    updatedAt: '2026-12-29T17:57:00.000Z',
  },
  {
    id: 'release-v1-1-8',
    version: 'v1.1.8',
    category: 'Core',
    publishedAt: '29 December 2026',
    summary: 'Fixed a fresh-install startup crash, an overlay hotkey notification crash, Windows taskbar identity, updating while VaalAuras is open, and Corrupted Blood Life tracking. Edit Mode no longer shows resource numbers under the layout, so the layout fills that space. Extra helper captions are gone. Text boxes stay on your theme, including when they are turned off. Death Recap defense notes now show icons beside skill, buff, and debuff names. The attacker hover tip is gone, and long dashes are now normal hyphens. The hit list and defense notes scroll. Hovering the resource timeline shows the hit size or the debuff name. DoT / Bleedout is only used when a damage-over-time effect was on you and the death was not a series of hits. The Death Recap window opens taller, and debuff icons show on the replay while they are on you. The replay shows Life just above the debuff icons, plus Energy Shield and Ward when you have them. A Life bar that stays at 1/1 for the whole replay is hidden. The resource graph is titled Timeline. Buff rules have a Weapon Set Dependency switch. Blood Harvest uses it by default. When it is on, a buff that leaves the bar before its timer ends stays on the overlay for the rest of that duration.',
    body: [
      '## Stability & Fresh Installs',
      '- Fixed a startup crash on brand-new installs and when loading starter layouts.',
      '- Fixed an overlay crash that could happen when showing a hotkey notification on screen.',
      '- Fixed Windows taskbar pinning and right-click menus so VaalAuras appears under its own name and icon instead of Python.',
      '- The Windows installer now asks to close VaalAuras automatically if it is still running when updating or uninstalling.',
      '## Resource & Corrupted Blood Tracking',
      '- Fixed Life numbers getting stuck or cut off when gaining or losing Corrupted Blood, including on Life-only builds without Energy Shield.',
      '- Prevented brief cut-off resource reads (such as clipped maximum values) from showing up on your bars.',
      '- Fixed skill calibration messages so they only count skills that were actually recognized.',
      '## Edit Mode',
      '- Removed the Life, Shield, Mana, and other resource numbers under the layout preview. The layout area now fills that space.',
      '- Removed extra helper captions, including the watched boss debuff note and the tips on sounds, keybinds, exerted counters, and layout sharing.',
      '## Settings',
      '- Text boxes stay on your theme, including number boxes that are turned off such as a sound cooldown, a buff threshold, and stack bar size.',
      '- Buff rules have a Weapon Set Dependency switch. Turn it on when a buff drops off the bar because you swapped weapons. Blood Harvest has this on by default. If that buff was on you and then disappears before its timer ends, it stays on the overlay until the full duration runs out.',
      '## Death Recap',
      '- Defense notes now show the icon beside each skill, buff, and debuff name.',
      '- The defense note heading now reads Buffs, Debuffs, Flasks, Charms, Skills.',
      '- Removed the tip about hovering an attacker slice to record a monster name.',
      '- The resource timeline title no longer includes the click or drag hint.',
      '- Long dashes in the app are now normal hyphens.',
      '- The hit list and the defense notes scroll when they are longer than the panel.',
      '- Hovering a hit on the resource timeline shows how big it was. Hovering a debuff shows which one it is.',
      '- A death is labeled DoT / Bleedout only when a bleed, poison, or other damage-over-time effect was on you and the life loss was not a series of separate hits.',
      '- The Death Recap window opens taller.',
      '- Debuff icons show along the bottom of the replay while those debuffs are on you.',
      '- The replay shows Life just above the debuff icons, plus Energy Shield and Ward when you have them. A Life bar that stays at 1/1 for the whole replay is hidden.',
      '- The resource graph is titled Timeline.',
    ].join('\n'),
    createdAt: '2026-12-29T08:25:00.000Z',
    updatedAt: '2026-12-29T15:17:00.000Z',
  },
  {
    id: 'release-v1-1-7',
    version: 'v1.1.7',
    category: 'Core',
    publishedAt: '27 December 2026',
    summary: 'Added the Blood Tithe buff and its icon so Leech stored by Feasting Blade can now be tracked as a count.',
    body: [
      '## Buffs',
      '- Added the Blood Tithe buff and its icon so Leech stored by Feasting Blade can now be tracked as a count.',
    ].join('\n'),
    createdAt: '2026-12-27T12:12:00.000Z',
    updatedAt: '2026-12-27T12:12:00.000Z',
  },
  {
    id: 'release-v1-1-6',
    version: 'v1.1.6',
    category: 'Core',
    publishedAt: '27 December 2026',
    summary: 'Renamed Setup to Settings, moved Keybinds directly into the Settings tab (removing the top Hotkeys button next to Death Recap), added Minimize to taskbar / tray and Auto-save logs on exit with a folder picker, and added the Headhunter buff icon.',
    body: [
      '## Settings & Keybinds',
      '- Renamed the Setup tab and button to Settings so all options live in one clear place.',
      '- Moved Keybinds directly into the Settings tab and removed the separate Hotkeys button from the top bar next to Death Recap.',
      '## App Behavior & Auto-Save Logs',
      '- Added clear Minimize to taskbar and Minimize to tray choices under Settings -> App Behavior.',
      '- Added Auto-save logs on exit (skip pop-up) along with a folder picker so closing VaalAuras saves your session log automatically without asking every time.',
      '## Buffs',
      '- Added the Headhunter buff and its icon so stolen rare-monster modifiers can be tracked for their 60-second duration.',
    ].join('\n'),
    createdAt: '2026-12-27T10:40:00.000Z',
    updatedAt: '2026-12-27T10:40:00.000Z',
  },
  {
    id: 'release-v1-1-5',
    version: 'v1.1.5',
    category: 'Core',
    publishedAt: '25 December 2026',
    summary: 'Fixed false Near-Death recaps caused by split-second Life or Energy Shield misreads, lowered the Near-Death drop setting down to 10% (default 25%), upgraded Death Recap replays up to 60 FPS (default 30 FPS) and up to 10 seconds with smoother full-speed playback, and Headhunter can now be tracked when you take a rare monster\'s modifiers.',
    body: [
      '## Near-Death Detection',
      '- Fixed false Near-Death recaps triggered by brief split-second Life or Energy Shield misreads that corrected themselves before even appearing on the overlay.',
      '- Brief upward number glitches, temporary Energy Shield resets, and losing overflow Life back down to 100% no longer save false Near-Death bookmarks.',
      '- Lowered the minimum Near-Death drop threshold to 10% and set the default to 25% so you can tune it more closely to your build.',
      '## Smoother & Longer Replays',
      '- Raised Death Recap replay frame rates up to 60 FPS with a smoother 30 FPS default.',
      '- Replay length can be set up to 10 seconds in Setup -> Death Recap & Replay.',
      '- Improved replay playback pacing so 30 FPS and 60 FPS clips play back smoothly at full speed.',
      '## Buffs',
      '- Headhunter can now be tracked, including its icon, when you take a rare monster\'s modifiers.',
    ].join('\n'),
    createdAt: '2026-12-25T23:00:00.000Z',
    updatedAt: '2026-12-26T18:10:00.000Z',
  },
  {
    id: 'release-v1-1-4',
    version: 'v1.1.4',
    category: 'Core',
    publishedAt: '25 December 2026',
    summary: 'Fixed the Windows system tray icon, prevented opening multiple copies of VaalAuras (restoring the running window from the tray instead), enabled Dynamic Combat Fade by default, and themed Death Recap menus and dialogs.',
    body: [
      '## System Tray & Single Window',
      '- VaalAuras now shows its proper themed logo in the Windows system tray instead of the generic blank window icon.',
      '- Only one copy of VaalAuras can run at a time: launching VaalAuras while it is already open or minimized to the system tray restores and focuses your existing window instead of opening a second copy.',
      '## Dynamic Combat Fade',
      '- Dynamic Combat Fade (dimming to 45% opacity out of combat after 3 seconds) is now turned on by default for new installs.',
      '## Death Recap Polish',
      '- Menus, dropdown lists, scrollbars, Clear Death Recaps, and export prompts in Death Recap now match your chosen app theme.',
      '- Shortened the damage chart title in Build Analytics.',
    ].join('\n'),
    createdAt: '2026-12-25T22:00:00.000Z',
    updatedAt: '2026-12-25T22:00:00.000Z',
  },
  {
    id: 'release-v1-1-3',
    version: 'v1.1.3',
    category: 'Core',
    publishedAt: '25 December 2026',
    summary: 'Empty skill slots now auto-hide on the live overlay and pop back in when assigned, Dynamic Combat Fade no longer gets stuck at 100% from static buffs, permanent map curses, or reserved resources, dual-monitor startup detection is much more reliable, and Death Recap menus and prompts match your theme.',
    body: [
      '## Death Recap',
      '- Menus, dropdown lists, and scrollbars in Death Recap now follow the theme you chose.',
      '- Clear Death Recaps and the export messages now use the same themed window as the rest of the app.',
      '- The damage chart title in Build Analytics is shorter.',
      '## Skills & Overlay',
      '- Skill slots with no ability assigned now automatically hide on the live overlay instead of showing an empty placeholder box, and automatically reappear as soon as you bind an ability in-game or pick one in VaalAuras.',
      '- Empty slots stay visible in Sample preview, Test Overlay, and Unlock Layout so you can still position them.',
      '- When Show overlay in hideouts & towns is turned on, binding a skill to an empty slot in your hideout is now picked up right away.',
      '## Dynamic Combat Fade',
      '- Static buffs, permanent map curses or zone debuffs, and steady reserved Life or Mana no longer hold the overlay at 100% opacity while you are idle out of combat.',
      '- Taking damage (including on overflowed Life), spending Mana, active cooldowns, or low resources still snap the overlay right back to full brightness.',
      '## Multi-Monitor & Startup Fixes',
      '- Fixed dual same-resolution monitor setups attaching to the wrong screen during startup, and added a clear notice in Setup when Path of Exile 2 is open on a different monitor than the one currently selected.',
      '- Added an automatic startup capture fallback so gameplay detection still starts cleanly if Windows returns a blank frame.',
    ].join('\n'),
    createdAt: '2026-12-25T19:00:00.000Z',
    updatedAt: '2026-12-25T21:15:00.000Z',
  },
  {
    id: 'release-v1-1-2',
    version: 'v1.1.2',
    category: 'Core',
    publishedAt: '25 December 2026',
    summary: 'Fixed an overlay freeze triggered when a Death Recap saves, added a quick hideout button in towns and safe areas, and overlay timers now stop when that buff or debuff stops in game.',
    body: [
      '## Death Recap & Overlay Stability',
      '- Fixed an issue where saving a Death Recap or Near-Death Recap froze the live overlay and kept Recalibrate or Start Overlay stuck until VaalAuras was restarted.',
      '- Improved overlay stability so unexpected background errors can no longer stop the live overlay from updating.',
      '## Hideout Button',
      '- A round hideout button now appears in towns, the Well of Souls, the Trial of Sekhemas, the Trial of Chaos, and Ziggurat Refuge (automatically hidden while the Death Recap window is open).',
      '- Click it to go to your hideout.',
      '## Buff and Debuff Timers',
      '- If a buff or debuff timer stops moving in game, the matching number and swipe on the overlay stop too.',
      '- Other buffs and debuffs keep counting.',
    ].join('\n'),
    createdAt: '2026-12-25T18:30:00.000Z',
    updatedAt: '2026-12-25T18:30:00.000Z',
  },
  {
    id: 'release-v1-1-1',
    version: 'v1.1.1',
    category: 'Core',
    publishedAt: '25 December 2026',
    summary: 'Automatically hides the in-game overlay when you die or while the Death Recap & Replay window is open so bars and skills never cover your death screen or replay.',
    body: [
      '## Overlay & Death Recap Polish',
      '- Automatically hides the in-game overlay (resource bars, skills, buffs, debuffs, flasks, and charms) when you die so it never covers Path of Exile 2\'s death screen or Death Summary, then brings it right back once you resurrect.',
      '- Keeps the overlay hidden while the VaalAuras Death Recap & Replay window is open so it never sits on top of your replay or timeline.',
    ].join('\n'),
    createdAt: '2026-12-25T10:50:00.000Z',
    updatedAt: '2026-12-25T10:50:00.000Z',
  },
  {
    id: 'release-v1-1-0',
    version: 'v1.1.0',
    category: 'Major',
    publishedAt: '25 December 2026',
    summary: 'Added Death Recap with visual replay, Boss Culling Strike & debuff drop-off tracking, missing-buff and expiring-soon alerts, segmented charge/stack bars, progress-bar effect mode, Dynamic Combat Fade, auto-switching character layouts, starter rule packs, single-bar sharing with import preview, system tray mode, PoE2 auto-start, and a 3-step Setup Wizard.',
    body: [
      '## Death Recap & Replay',
      '- Automatically saves a short visual replay clip and timeline of your Life, Energy Shield, Mana, flasks, buffs, and debuffs right before a death or near-death (press Shift+5 or open Death Recap from Setup).',
      '- Automatically attaches Path of Exile 2\'s in-game Death Summary breakdown (damage types, mitigation, and hits taken) whenever you open it after dying.',
      '## Boss Culling Strike & Debuff Drop-Off Alerts',
      '- Added optional Top-Center Boss Tracking in Utility -> Boss Tracking with a configurable Culling Strike threshold (default 10%, adjustable 5-50%), pulsing CULL badge, and alert sound.',
      '- Tracks watched curses, exposures, armour breaks, shock, wither, and ailments on the boss, and plays a reminder sound by default whenever a debuff drops off while the boss is still alive.',
      '## Missing Buffs, Expiring Flash, Thresholds & Alert Parity',
      '- Added Warn when missing for buffs (dimmed pulsing icon and optional sound in combat areas, quiet in hideouts), a faster flashing glow when timed buffs are about to expire, and Buff lost / Expiring soon / Missing sound alerts.',
      '- Added stack and percentage threshold rules (for example, glow or alert only at 5+ stacks or 30%+ Shock), plus Low Energy Shield, Low Ward, Full Valour, Low/Empty Flask, and Empty Charm glows and sounds, along with per-alert sound cooldowns.',
      '## Visual & Overlay Upgrades',
      '- Any stackable buff or debuff (such as Frenzy/Power/Endurance Charges, Infusions, Minions, Corrupted Blood, or Wither) can now render as a draggable segmented charge/stack bar.',
      '- Custom buff and debuff bars can now display as horizontal draining progress bars (Icon + Name + Timer) in addition to icon grids, with custom bar width and color.',
      '- Added Dynamic Combat Fade in Setup to dim the overlay out of combat (45% opacity by default) and snap back to 100% the instant you take damage, spend mana, cast a cooldown, or get a debuff.',
      '## Character Switching, Starter Packs & Sharing',
      '- Saved layouts now remember your skill bar and can switch automatically when you swap characters (Skills -> Auto-switch matching layout).',
      '- Added 1-click Starter Packs for buffs and debuffs (Trials, Lethal DoTs & Ailments, Curses & Exposure, Boss Effects, Charges & Infusions, Combat Uptime, Shrines, and Heralds & Auras).',
      '- Share or import individual buff/debuff bars directly from the Buffs and Debuffs tabs, and see a live preview of what is inside any layout or bar code before importing.',
      '## Desktop Polish & Setup Wizard',
      '- Added Minimize to system tray (right-click the tray icon to toggle tracking, switch saved layouts, or open settings) and Auto-start tracking when PoE2 launches under Setup -> Desktop & Startup.',
      '- Added a 3-step Setup Wizard for new installs (also available anytime in Setup): pick Bars vs. Globes and a theme, pick a build starter (Life, CI/ES, Minion, or Warcry), and confirm live green checkmarks for Resources, Skills, Buffs, and Flasks.',
      '## Fixes',
      '- Improved skill detection stability during cooldown swipes and improved buff detection below minion icons.',
      '- Prevented skill-change popups from getting stuck behind other dialogs, and fixed an issue that could stop the overlay from starting on the first buff/debuff scan.',
    ].join('\n'),
    createdAt: '2026-12-25T10:25:00.000Z',
    updatedAt: '2026-12-25T10:25:00.000Z',
  },
  {
    id: 'release-v1-0-20',
    version: 'v1.0.20',
    category: 'Core',
    publishedAt: '24 December 2026',
    summary: 'Added AMD ROCm support to the Windows installer with Recommended and Warning badges, added in-app CUDA and ROCm installation prompts, fixed Disciple of Varashta Djinn skill icons, and made buff and debuff number boxes transparent by default.',
    body: [
      '## AMD ROCm Support & In-App Engine Switching',
      '- Added AMD ROCm to the Windows installer between NVIDIA CUDA and DirectML, with Recommended and Warning badges (hover over any warning to see why a mode is not supported on your PC).',
      '- Switching to NVIDIA CUDA or AMD ROCm inside VaalAuras on a supported graphics card now offers to download and install that engine right inside the app while keeping all of your settings and layouts.',
      '- Selecting AMD ROCm on Windows 10 or an unsupported AMD card (such as RX 6000 or older) now explains which AMD cards are supported (Windows 11 + Adrenalin 26.2.2+: Radeon RX 9000 / RX 7000 / PRO W7000 / PRO R9700 / Radeon 880M / 890M / 8040S-8060S) and automatically switches you to DirectML.',
      '## Disciple of Varashta Skill Detection',
      '- Updated the skill icons for Kelari\'s Deception, Kelari\'s Judgement, Ruzhan\'s Fury, Ruzhan\'s Gambit, Ruzhan\'s Reckoning, Navira\'s Fracturing, Navira\'s Oasis, and Navira\'s Well so VaalAuras recognizes and displays them properly on your skill bar.',
      '## Buffs & Debuffs',
      '- Buff and debuff number boxes now default to a transparent background for a cleaner overlay look.',
    ].join('\n'),
    createdAt: '2026-12-24T18:30:00.000Z',
    updatedAt: '2026-12-24T18:30:00.000Z',
  },
  {
    id: 'release-v1-0-19',
    version: 'v1.0.19',
    category: 'Core',
    publishedAt: '24 December 2026',
    summary: 'Fixed minion buff icons and stack counts, repaired shifted skill bar calibration, stopped background scanning on hidden resource bars, and cleared Dynamic CD on switched skills.',
    body: [
      '## Minion Buffs & Stack Counts',
      '- Fixed minion buff tracking so all active minion icons (such as Skeletal Warriors, Skeletal Snipers, and other minions) are detected reliably instead of only showing the first one.',
      '- Added reading for the count badge beneath each minion icon so your live minion counts show up on the overlay.',
      '## Skill Detection & Cooldowns',
      '- Fixed skill bar calibration occasionally locking onto the border just above your keyboard skills (especially when starting in a town or hideout), which could cause skills to be missed or misidentified. Previously shifted skill positions now fix themselves automatically.',
      '- Switching to a different skill or clearing an empty slot now also resets Dynamic CD on that slot, preventing leftover cooldown swipes on skills without a cooldown.',
      '## Lighter Background Tracking',
      '- Hidden resource bars (such as Spirit when turned off) are no longer scanned every frame during gameplay, cutting unnecessary background work.',
    ].join('\n'),
    createdAt: '2026-12-24T17:05:00.000Z',
    updatedAt: '2026-12-24T17:05:00.000Z',
  },
  {
    id: 'release-v1-0-18',
    version: 'v1.0.18',
    category: 'Core',
    publishedAt: '24 December 2026',
    summary: 'Skills now auto-update without popups when skill change alerts are off, live Recalibration refreshes skills cleanly, and gameplay uses even less processor and graphics power.',
    body: [
      '## Automatic Skill Switching',
      '- When Auto-identify skills is turned on and Show skill change alerts is turned off, VaalAuras now automatically updates your skills (and clears empty slots) without popping up a prompt or needing extra clicks.',
      '- Old saved cooldown timers are automatically cleared only on the slots that changed, while unchanged skills keep their timers.',
      '- Running Recalibration while the overlay is active now refreshes your detected skills properly instead of staying stuck on a previously dismissed skill alert.',
      '## Lighter Performance & Settings Polish',
      '- Reduced graphics card and processor work further during gameplay by skipping repeat Life checks when nothing changed and reusing animated bar frames.',
      '- Cleaned up the Updates section in settings by removing an outdated note.',
    ].join('\n'),
    createdAt: '2026-12-24T15:25:00.000Z',
    updatedAt: '2026-12-24T15:25:00.000Z',
  },
  {
    id: 'release-v1-0-17',
    version: 'v1.0.17',
    category: 'Core',
    publishedAt: '23 December 2026',
    summary: 'Lowered CPU and graphics usage during gameplay and while alt-tabbed, stopped repeated memory spikes after closing menus or hiding bars, and kept 0.01 s tracking responsive.',
    body: [
      '## Lower CPU & Graphics Usage',
      '- Cut processor usage noticeably during gameplay and while standing idle in maps, towns, and hideouts - without slowing down 0.01 s tracking.',
      '- Fixed an issue where opening and closing your inventory, map, or pause menu (or hiding unused resource bars like Mana) could trigger repeated background re-scans and temporary graphics memory spikes.',
      '- Fixed an issue where buff and debuff tracking could stay stuck on a slower fallback capture mode after returning to the game.',
      '## Lighter When Alt-Tabbed',
      '- Greatly reduced background processor usage while you are tabbed out of Path of Exile 2 into another app like Discord or your browser.',
      '- Smoothed out live overlay redraws so animations and glowing effects stay fluid while doing less work in the background.',
    ].join('\n'),
    createdAt: '2026-12-23T16:45:00.000Z',
    updatedAt: '2026-12-23T16:45:00.000Z',
  },
  {
    id: 'release-v1-0-16',
    version: 'v1.0.16',
    category: 'Core',
    publishedAt: '23 December 2026',
    summary: 'Lowered the default reading interval to 0.01 s, sped up buff, debuff, flask, and charm tracking, kept tracking smooth on all PCs, and limited keyboard shortcuts to Path of Exile 2 and VaalAuras.',
    body: [
      '## Faster Tracking (0.01 s Default)',
      '- Lowered the default reading interval from 0.02 s to 0.01 s so resource bars, globes, skill cooldowns, buffs, and debuffs react faster during combat while staying light on your PC.',
      '- Players using the previous 0.02 s default are automatically updated to 0.01 s; custom intervals you chose yourself are kept untouched.',
      '- Flasks and charms also update more frequently so charge and fill changes show up sooner.',
      '## Buffs & Debuffs',
      '- Buffs and debuffs now appear, update their timers and stacks, and clear noticeably faster while using less CPU.',
      '## Smoother Performance on All PCs',
      '- Improved smoothness on Windows PCs using fallback screen capture, and VaalAuras now automatically recovers faster screen capture after temporary display hiccups.',
      '- PCs running on processor-only tracking stay responsive even when heavy screen effects make a number temporarily harder to read.',
      '## Keyboard Shortcuts',
      '- Keyboard shortcuts now only work while Path of Exile 2 or VaalAuras is focused. When you switch to Discord, your browser, or another app, VaalAuras stops holding those keys so typing symbols like !, @, #, $, or Y works normally everywhere else.',
    ].join('\n'),
    createdAt: '2026-12-23T14:35:00.000Z',
    updatedAt: '2026-12-23T14:35:00.000Z',
  },
  {
    id: 'release-v1-0-15',
    version: 'v1.0.15',
    category: 'Core',
    publishedAt: '23 December 2026',
    summary: 'Added Cradle of Blood flask tracking, fixed number reading on bright snow and white Ritual lines, added Glory tracking for four more skills, and improved Life, Warcry, and buff tracking.',
    body: [
      '## Flasks',
      '- Added support for the Cradle of Blood unique flask so the overlay recognizes it and tracks its remaining fill accurately.',
      '## Life and Corrupted Blood',
      '- Fixed Life and other resource numbers failing to read or going blank when standing on bright snow or white Ritual lines.',
      '- The Life bar now reads each digit on both sides of the slash separately. This helps prevent Life from showing 1% or jumping to a huge percentage during combat.',
      '- If the overlay repeatedly fails to read Life, it clears the old number until it can read Life again.',
      '- Fixed a problem where the Life bar could get stuck after a big hit while Life was above 100% and quickly started recovering.',
      '- The overlay checks low Life readings again and leaves more room for extra digits when Life rises above its maximum.',
      '- You can now turn on a Corrupted Blood bar in resource settings. It appears when you have Corrupted Blood and disappears when it clears.',
      '- Life, Shield and Ward now follow the numbers when Corrupted Blood moves them on screen, even if you leave its bar off.',
      '## Layouts and colors',
      '- Importing a layout keeps your monitor, reading interval and the update version you chose to skip.',
      '- Fixed confusing names in the icon size menu and filters for custom buff and debuff bars.',
      '- Color pickers now use the same names you see in settings.',
      '- Deleting a custom bar now clears its snap connections and keeps other items in their fallback positions when available.',
      '## Updates',
      '- If an update fails while replacing files, VaalAuras restores the previous files.',
      '- If VaalAuras cannot check for updates, it tells you and lets you try again right away.',
      '- Importing a layout no longer makes you miss an update notification.',
      '## Buffs',
      '- Added Sandblast to the list of buffs you can track.',
      '- Fixed the category filters for 14 buffs. You can now find Bone Offering under Bone, Ice-Tipped Arrows under Fragment and Raging Spirits under Undead.',
      '- Improved how the overlay reads numbers on buffs such as Umbral Soul, Stone Ward and Scrap Collector.',
      '- Fixed a problem where the stack count could hide part of the Slicing Winds icon and stop the overlay from recognizing it.',
      '## Skills',
      '- Glory now checks the skill border again if the counter gets stuck partway through a charge. It also recalibrates when you visit a town or hideout.',
      '- Fixed Glory getting stuck at 21% on Q and other skill slots when bright artwork made the yellow border hard to see. Nearby skills are also less likely to throw off the reading as Glory starts to fill.',
      '- Nightmare and Rain of Steel are easier to detect at 0% Glory.',
      "- Removed duplicate names, two support gems and an unused skill from the skill picker. Look for Ruzhan's Gambit and Spirit of Ngamahu under their current names.",
      '- Intimidate now appears in the Warcry counter so you can track your remaining empowered attacks.',
      "- Sandblast, Rain of Steel, Liberator's Chariot and Nightmare now show Glory progress and support the ready glow and sound alert.",
      '- Fixed a problem where the Glory percentage could stop at 62% as the yellow border moved up the left side of the icon.',
      '- If you choose a glow for a Glory skill, it stays on at 100% until you spend Glory. This also works when the percentage is hidden.',
    ].join('\n'),
    createdAt: '2026-12-15T16:21:19.501Z',
    updatedAt: '2026-12-23T09:00:00.000Z',
  },
  {
    id: 'release-v1-0-14',
    version: 'v1.0.14',
    category: 'Core',
    publishedAt: '15 December 2026',
    summary: 'Added Eclipse Glory tracking with a clockwise Glory bar on skill slots, fixed older layout imports, cut CPU usage on animated fills, and halved the asset download size.',
    body: [
      '## Skills & Glory',
      '- Added Eclipse to Glory skill tracking, including dimming, Full Glory ready glow, and Full Glory sound alerts.',
      '- Glory skills now show a golden progress bar moving clockwise around the skill icon on your overlay as Glory fills from 0% to 100%, even if cooldown text is turned off.',
      '## Resources & Layouts',
      '- Fixed older layout share codes (from v1.0.10 and v1.0.11) failing to import.',
      '- Valour can now be toggled and shown in Globe mode instead of being hidden when a right-globe slot is available.',
      '- Improved the default Bars starter layout so Darkness starts enabled and lined up with the rest of your right-side bars.',
      '- Fixed a rare issue where an unreadable settings file could trigger the first-launch wizard and reset your saved settings.',
      '## Performance & Download Size',
      '- Fixed animated bar and globe fills recomputing every frame, noticeably lowering CPU usage while resource fills animate.',
      '- Removed unused duplicate buff icon files, cutting the asset download size by more than half.',
    ].join('\n'),
    createdAt: '2026-12-15T14:55:00.000Z',
    updatedAt: '2026-12-15T14:55:00.000Z',
  },
  {
    id: 'release-v1-0-13',
    version: 'v1.0.13',
    category: 'Core',
    publishedAt: '15 December 2026',
    summary: 'Fixed Darkness tracking and stopped unwanted skill change pop-ups in town or while holding Ctrl.',
    body: [
      '## Resources',
      '- Fixed Darkness not showing up after a loading screen or disappearing when Rage is turned off.',
      '- Fixed Mana and Spirit misreading (such as showing 0 / 6) when Darkness appears after you use a Darkness skill.',
      '- Widened the default right-side resource scan area so wider resource names like Darkness and Valour are no longer cut off.',
      '## Skills',
      '- Stopped the "Different skills detected" pop-up from appearing while you are in town or a hideout.',
      '- Stopped the "Different skills detected" pop-up from appearing when you hold Ctrl to use your secondary skill bar or Ctrl-click items.',
    ].join('\n'),
    createdAt: '2026-12-15T14:12:00.000Z',
    updatedAt: '2026-12-15T14:12:00.000Z',
  },
  {
    id: 'release-v1-0-12',
    version: 'v1.0.12',
    category: 'Core',
    publishedAt: '15 December 2026',
    summary: 'Choose which skill slots appear on your overlay. Resource text and globe borders now look smoother.',
    body: [
      '## Resource text',
      '- Numbers and labels on resource bars and globes have smoother edges and a thin dark outline to make them easier to read.',
      '- Valour can now appear as a resource bar or be assigned to a globe.',
      '## Overlay',
      '- Checking resources, skills, buffs, debuffs, charms, flasks and menus now uses less CPU.',
      '- Cooldown animations redraw only the parts that change to help reduce stutters during combat.',
      '- On Windows, the overlay gives back unused RAM after it finishes starting up.',
      '- If RAM use stays at 250 MB or more, the Windows overlay waits for a break in gameplay before asking Windows to free memory. This can happen at most once every two minutes.',
      '- The overlay no longer checks for NPC conversations, which reduces CPU use during gameplay.',
      '- The overlay also hides while the Gemcutting window is open.',
      '## Resource globes',
      '- Modern globes have a slightly thicker black border. On Windows, the outer edge blends smoothly into the game.',
      '## Skills',
      '- Under Skills, open Assignments and turn off Show skill change alerts to hide popups for changed skills and empty slots.',
      '- Under Skills, uncheck Show beside any skill you want to hide. Its settings stay saved.',
      '- Check Show to bring a skill back, or use Show all slots to bring them all back at once.',
      '- Shock and Awe now shows its Glory progress and supports a sound alert when Glory is full.',
      '- Fixed Shock and Awe sometimes showing 0% Glory while charging or ready to use.',
      '## Buffs',
      '- Added 91 entries and their icons to the Buffs list, and restored the missing Grim Bargain icon.',
    ].join('\n'),
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
  },
  {
    id: 'release-v1-0-11',
    version: 'v1.0.11',
    category: 'Core',
    publishedAt: '11 December 2026',
    summary: 'Customize resource globes and track more skills on your overlay.',
    body: [
      '## Resources',
      '- Choose whether a globe shows one resource or several, and customize the animated fills.',
      '## Skills',
      '- Added Assassin and Infiltrator skills and updated weapon skill icons.',
      '- Improved detection of Glory skills when Glory is empty.',
      '- Cooldown sounds now play when the cooldown swipe finishes.',
    ].join('\n'),
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
  },
  {
    id: 'release-v1-0-10',
    version: 'v1.0.10',
    category: 'Core',
    publishedAt: '4 December 2026',
    summary: 'Customizable resource globes, more Path of Exile 2 skills, and new sword and dagger icons.',
    body: [
      '## Resource globes',
      '- Added resizable globes that can show one resource or several.',
      '- Life and Mana have new animated fills and overflow effects.',
      '## Resources',
      '- Ward, Shield, Rage, Spirit, and Darkness have new animated fills. Health is now called Life.',
      '- Ward now uses glowing Kalguuran runes.',
      '## Skills',
      '- Added 17 skills granted by unique items, including Fangs of Agnar and Frostflame.',
      '- Added matching icons for 16 of those skills. Radiance can be selected by name while its icon is pending.',
      '- Updated the icons for Bloodied Blade, Sand Scour, Haemorrhage, Perforate, and Cyclone.',
      '- Updated the Knight of the Sun skill icons, including Honourbound Blade, Liberator’s Chariot, Summon Squire, and all five Standards.',
      '- Added six Assassin and Infiltrator skills with matching icons, and updated the Dart Traps icon.',
      '- Added 21 skills from the Path of Exile 2 skill list, including Cobra Lash and Weaver\'s Trap.',
      '- Updated four skill names to match the game, including Galvanic Rounds and Projected Mirage.',
      '- Updated the spelling of Kelari\'s Judgement.',
      '- Updated sword, dagger, and trap icons with artwork from PoE2DB, including the five sword skills that had temporary icons.',
      '- Newly detected skills now appear while another skill change is awaiting confirmation.',
      '- Cooldown sounds now wait for the cooldown swipe to finish.',
      '- Fixed War Banner and other Glory skills sometimes missing from the overlay at 0% Glory.',
      '## Hotkeys',
      '- Default VaalAuras hotkeys now use Shift instead of Ctrl.',
      '## Update notes',
      '- Added a Read More button that opens the full notes on the website when they are too long to fit in the app.',
      '## Website',
      '- Added a black-and-white GitHub button next to Download.',
      '- Removed the extra Guide and Changelog banner from the homepage.',
    ].join('\n'),
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-11T09:45:04.726Z',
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
