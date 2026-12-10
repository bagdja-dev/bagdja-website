import { ImageResponse } from 'next/og';

import { getWebsiteBySlug } from './api-client';
import { parseAssetOrigins } from './custom-html-sandbox';

/**
 * Ikon situs tenant (favicon browser & ikon di hasil pencarian Google).
 *
 * Google hanya memakai ikon persegi (1:1, idealnya kelipatan 48 px), sedangkan logo tenant
 * umumnya memanjang. Urutan sumber:
 * 1. `favicon_url` — ikon persegi yang diunggah owner di Studio (divalidasi persegi saat unggah),
 *    diteruskan apa adanya.
 * 2. `logo_url` PNG/JPEG — ditaruh di tengah kanvas putih 192×192 (PNG).
 * 3. Logo format lain (WebP/SVG/…) — tidak bisa dirender `next/og`, jadi diteruskan apa adanya.
 *
 * Disajikan di `/site-icon.png` dan `/favicon.ico` domain tenant (URL stabil, bisa di-crawl).
 *
 * Anti-SSRF: server hanya mengambil gambar dari origin aset kita (`CUSTOM_HTML_ASSET_ORIGINS`,
 * default CDN storage/R2/Supabase), tanpa mengikuti redirect. URL di luar daftar itu hanya
 * diarahkan (302) — browser/Googlebot yang mengambilnya, bukan server.
 */
export const SITE_ICON_SIZE = 192;
const PADDING = 16;
const FETCH_TIMEOUT_MS = 5000;
const MAX_BYTES = 2 * 1024 * 1024;
const CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
const RENDERABLE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg']);

interface FetchedImage {
  bytes: ArrayBuffer;
  contentType: string;
}

function isHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const ASSET_ORIGINS = parseAssetOrigins(process.env.CUSTOM_HTML_ASSET_ORIGINS);

/** Origin URL cocok dengan daftar aset (mendukung `https://*.domain`). */
function isAssetUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return ASSET_ORIGINS.some((origin) => {
    const wildcard = /^https:\/\/\*\.(.+)$/.exec(origin);
    if (wildcard) return url.protocol === 'https:' && url.host.endsWith(`.${wildcard[1]}`);
    return url.origin === origin;
  });
}

async function fetchImage(url: string): Promise<FetchedImage | null> {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      next: { revalidate: 3600 },
    });
    if (!response.ok) return null;
    const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) return null;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
    return { bytes, contentType };
  } catch {
    return null;
  }
}

function passThrough(image: FetchedImage): Response {
  return new Response(image.bytes, {
    headers: {
      'Content-Type': image.contentType,
      'Cache-Control': CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function redirectTo(url: string): Response {
  return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'public, max-age=300' } });
}

function squaredLogo(image: FetchedImage): Response {
  const dataUri = `data:${image.contentType === 'image/jpg' ? 'image/jpeg' : image.contentType};base64,${Buffer.from(image.bytes).toString('base64')}`;
  const inner = SITE_ICON_SIZE - PADDING * 2;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff' }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- dirender next/og (satori), bukan DOM */}
        <img src={dataUri} alt="" width={inner} height={inner} style={{ objectFit: 'contain' }} />
      </div>
    ),
    { width: SITE_ICON_SIZE, height: SITE_ICON_SIZE, headers: { 'Cache-Control': CACHE_CONTROL } },
  );
}

export async function siteIconResponse(slug: string): Promise<Response> {
  const website = await getWebsiteBySlug(slug);
  if (!website) return new Response('Not found', { status: 404 });

  if (isHttpsUrl(website.favicon_url)) {
    if (!isAssetUrl(website.favicon_url)) return redirectTo(website.favicon_url);
    const icon = await fetchImage(website.favicon_url);
    if (icon) return passThrough(icon);
  }
  if (isHttpsUrl(website.logo_url)) {
    if (!isAssetUrl(website.logo_url)) return redirectTo(website.logo_url);
    const logo = await fetchImage(website.logo_url);
    if (logo) {
      if (RENDERABLE_TYPES.has(logo.contentType)) {
        try {
          return squaredLogo(logo);
        } catch {
          return passThrough(logo);
        }
      }
      return passThrough(logo);
    }
  }
  return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
}

/** Ada sumber ikon untuk website ini? (dipakai metadata `icons`). */
export function hasSiteIcon(website: { favicon_url?: string | null; logo_url?: string | null }): boolean {
  return isHttpsUrl(website.favicon_url) || isHttpsUrl(website.logo_url);
}
