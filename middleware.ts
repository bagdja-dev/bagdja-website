/**
 * Resolusi tenant berdasarkan Host header, 3 kasus (lihat plan Phase 8a).
 * Platform host untuk web renderer publik = NEXT_PUBLIC_PLATFORM_URL (default
 * sites.bagdja.com) — SENGAJA beda dari website.bagdja.com yang dipakai admin
 * CMS, supaya subdomain tenant tidak nempel di domain admin.
 *
 *  1. Host = apex platform (`sites.bagdja.com`) + path /{slug}/...
 *     -> redirect permanen ke subdomain https://{slug}.sites.bagdja.com/...
 *  2. Host = {slug}.sites.bagdja.com (wildcard subdomain)
 *     -> rewrite ke /{slug}/... (slug diambil langsung dari hostname, tanpa panggilan API)
 *  3. Host lain (kandidat custom domain)
 *     -> tanya API GET /api/public/resolve-domain?host=..., rewrite kalau ketemu
 *
 * Semua rewrite memakai prefix generik `/{slug}${pathname}` sehingga route
 * [website_slug]/... yang sudah ada dipakai apa adanya, tanpa perubahan.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { resolvePlatformSubdomain } from './lib/tenant-host';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5003';

const PLATFORM_HOST = (() => {
  try {
    const envHost = process.env.NEXT_PUBLIC_PLATFORM_URL;
    if (envHost) {
      return new URL(envHost).hostname;
    }
  } catch {
    // ignore invalid URL and fall back below
  }

  return 'sites.bagdja.com';
})();

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const SEARCH_CONSOLE_FILE_PATTERN = /^\/(google[a-zA-Z0-9_-]+\.html)$/;

// Top-level static routes under web/app/ that are NOT tenant slugs (e.g. the
// dev template-preview route at /templates/...) — must not be redirected to
// a "tenant subdomain" as if they were a website slug.
const RESERVED_TOP_LEVEL_PATHS = new Set(['templates']);

// ─── W1 auth renderer: route protected (wajib login buyer) ─────────────
// Path dalam tenant: `/{slug}/cart`, `/{slug}/cart/order/...`, `/{slug}/checkout`, `/{slug}/order/...`, `/{slug}/orders`, `/{slug}/tagihan`, `/{slug}/calendar`, `/{slug}/chat`
const PROTECTED_PATH_PATTERN =
  /^\/([a-z0-9-]+)\/(cart|checkout|orders|tagihan|calendar|profile|chat)(\/|$)|^\/([a-z0-9-]+)\/order(\/|$)/;

function shouldProtect(pathname: string): boolean {
  return PROTECTED_PATH_PATTERN.test(pathname);
}

function redirectToLogin(request: NextRequest): NextResponse {
  const loginUrl = new URL('/auth/login', request.nextUrl.origin);
  loginUrl.searchParams.set('next', request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(loginUrl);
}

function hasSession(request: NextRequest): boolean {
  return Boolean(
    request.cookies.get('site_token')?.value &&
      request.cookies.get('site_auth_selected')?.value === '1',
  );
}

async function resolveSlugForDomain(host: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/api/public/resolve-domain?host=${encodeURIComponent(host)}`, {
      next: { revalidate: 300 },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { slug?: string };
    return data.slug ?? null;
  } catch {
    return null;
  }
}

async function serveSearchConsoleFile(slug: string, pathname: string): Promise<NextResponse | null> {
  const match = SEARCH_CONSOLE_FILE_PATTERN.exec(pathname);
  if (!match) return null;

  try {
    const filename = match[1];
    const response = await fetch(
      `${API_URL}/api/public/sites/${encodeURIComponent(slug)}/search-console-verification/${encodeURIComponent(filename)}`,
      { cache: 'no-store' },
    );
    if (!response.ok) {
      if (response.status !== 404) {
        console.error(`[search-console] verification lookup failed for ${slug}: API returned ${response.status}`);
      }
      return null;
    }
    const file = (await response.json()) as { filename?: string; content?: string };
    if (file.filename !== filename || file.content !== `google-site-verification: ${filename}`) return null;

    return new NextResponse(file.content, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    });
  } catch (error) {
    console.error(
      `[search-console] verification lookup failed for ${slug}:`,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const hostHeader = request.headers.get('host') ?? '';
  const hostname = hostHeader.split(':')[0];

  // Digital Asset Links must be served from the host root, never tenant-rewritten.
  if (request.nextUrl.pathname === '/.well-known/assetlinks.json') {
    return NextResponse.next();
  }

  // W1: route auth (/auth/*) TIDAK boleh di-rewrite jadi slug tenant —
  // dilayani di host asal (localhost / custom domain) supaya callback OAuth
  // dan login jalan di domain tempat user memulai.
  // Favicon host platform/lokal (bukan tenant) tidak di-rewrite atau di-redirect ke subdomain.
  // Di subdomain/custom domain tenant, `/favicon.ico` jatuh ke rewrite biasa → `/{slug}/favicon.ico`.
  if (
    request.nextUrl.pathname === '/favicon.ico' &&
    (!hostname || LOCAL_HOSTS.has(hostname) || hostname === PLATFORM_HOST)
  ) {
    return NextResponse.next();
  }

  if (request.nextUrl.pathname.startsWith('/auth/')) {
    return NextResponse.next();
  }

  // W1: protect route checkout — cek session SEBELUM tenant resolution,
  // karena di localhost path langsung `/{slug}/cart` dst. HANYA untuk host yang path-nya sudah berbentuk
  // `/{slug}/...` (lokal & apex). Di subdomain/custom domain path belum ber-slug: `/cart/order/x` ikut cocok
  // dengan pola `/{slug}/order` (slug = "cart") dan dulu lolos tanpa rewrite → jatuh ke route root di luar
  // layout tenant, sehingga shell template (header, dock, CSS) hilang. Host tenant dicek setelah rewrite (case 2/3).
  const pathHasTenantSlug = !hostname || LOCAL_HOSTS.has(hostname) || hostname === PLATFORM_HOST;
  if (pathHasTenantSlug && shouldProtect(request.nextUrl.pathname)) {
    if (!hasSession(request)) {
      return redirectToLogin(request);
    }
    return NextResponse.next();
  }

  if (!hostname || LOCAL_HOSTS.has(hostname)) {
    const localTenantFile = /^\/([a-z0-9-]+)(\/google[a-zA-Z0-9_-]+\.html)$/.exec(request.nextUrl.pathname);
    if (localTenantFile) {
      const fileResponse = await serveSearchConsoleFile(localTenantFile[1], localTenantFile[2]);
      if (fileResponse) return fileResponse;
    }
    return NextResponse.next();
  }

  // Case 1: apex platform host + /{slug}/... -> modernize to subdomain
  if (hostname === PLATFORM_HOST) {
    const [, slug, ...rest] = request.nextUrl.pathname.split('/');
    if (slug && !RESERVED_TOP_LEVEL_PATHS.has(slug)) {
      const redirectUrl = new URL(request.nextUrl);
      redirectUrl.protocol = 'https:';
      // `host` (bukan `hostname`) + port kosong: di belakang reverse proxy
      // nextUrl membawa port internal container (mis. :3000) yang tidak publik.
      redirectUrl.host = `${slug}.${PLATFORM_HOST}`;
      redirectUrl.port = '';
      redirectUrl.pathname = rest.length ? `/${rest.join('/')}` : '/';
      return NextResponse.redirect(redirectUrl, 308);
    }
    return NextResponse.next();
  }

  // Case 2: wildcard subdomain -> rewrite using the slug parsed straight from the hostname
  const subdomainSlug = resolvePlatformSubdomain(hostname);
  if (subdomainSlug) {
    const fileResponse = await serveSearchConsoleFile(subdomainSlug, request.nextUrl.pathname);
    if (fileResponse) return fileResponse;

    const url = request.nextUrl.clone();
    url.pathname = `/${subdomainSlug}${request.nextUrl.pathname}`;
    // W1: setelah rewrite ke `/{slug}/cart|checkout|order`, cek session
    if (shouldProtect(url.pathname)) {
      if (!hasSession(request)) {
        return redirectToLogin(request);
      }
      return NextResponse.rewrite(url);
    }
    return NextResponse.rewrite(url);
  }

  // Case 3: candidate custom domain -> ask the API
  const slug = await resolveSlugForDomain(hostname);
  if (slug) {
    const fileResponse = await serveSearchConsoleFile(slug, request.nextUrl.pathname);
    if (fileResponse) return fileResponse;

    const url = request.nextUrl.clone();
    url.pathname = `/${slug}${request.nextUrl.pathname}`;
    // W1: setelah rewrite, cek session untuk route protected
    if (shouldProtect(url.pathname)) {
      if (!hasSession(request)) {
        return redirectToLogin(request);
      }
      return NextResponse.rewrite(url);
    }
    return NextResponse.rewrite(url);
  }

  return NextResponse.next();
}

export const config = {
  // `favicon.ico` ikut diproses: di subdomain/custom domain tenant di-rewrite ke ikon situs tenant.
  matcher: ['/((?!_next|api).*)'],
};
