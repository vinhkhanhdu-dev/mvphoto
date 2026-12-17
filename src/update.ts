// Finds out from GitHub Releases whether a newer version than this one has been published.
import { isNative } from './media';

export const APP_VERSION = __APP_VERSION__;
/** "owner/name" of the GitHub repository, taken from `repository` in package.json. */
export const UPDATE_REPO = __UPDATE_REPO__;
const SKIPPED_KEY = 'editphoto.skippedVersion';

export interface Release {
  version: string;
  notes: string;
  /** The release page. */
  page: string;
  /** Direct link to the .apk attached to the release, if there is one. */
  apk: string | null;
}

/** Compares dotted versions; a leading "v" and anything after the numbers are ignored. */
export function isNewer(candidate: string, current: string): boolean {
  const parts = (v: string) => (v.match(/\d+/g) ?? []).slice(0, 3).map(Number);
  const [a, b] = [parts(candidate), parts(current)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/** Release notes are written in Markdown, but shown as they are. */
const plain = (text: string) =>
  text
    .replace(/\r/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/^[-*]\s+/gm, '• ')
    .replace(/\*\*|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();

/** The newest published release if it is newer than this app, otherwise null. */
export async function findUpdate(): Promise<Release | null> {
  if (!UPDATE_REPO) return null;
  const response = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (response.status === 404) return null; // nothing released yet
  if (!response.ok) throw new Error(`GitHub trả về ${response.status}`);
  const data = (await response.json()) as {
    tag_name: string;
    body: string | null;
    html_url: string;
    assets: { name: string; browser_download_url: string }[];
  };
  if (!isNewer(data.tag_name, APP_VERSION)) return null;
  return {
    version: data.tag_name.replace(/^v/i, ''),
    notes: plain((data.body ?? '').trim()),
    page: data.html_url,
    apk: data.assets.find((a) => /\.apk$/i.test(a.name))?.browser_download_url ?? null,
  };
}

export const wasSkipped = (version: string) => localStorage.getItem(SKIPPED_KEY) === version;
export const skip = (version: string) => localStorage.setItem(SKIPPED_KEY, version);

/** In the Android app: hands the .apk to the phone's browser to download. On the web: the release page. */
export function openUpdate(release: Release) {
  const url = (isNative && release.apk) || release.page;
  if (isNative) window.location.href = url; // an outside address leaves the app for the browser
  else window.open(url, '_blank', 'noopener');
}
