import { siteIconResponse } from '../../../lib/site-icon';

interface FaviconRouteContext {
  params: { website_slug: string };
}

/**
 * `/favicon.ico` di subdomain/custom domain tenant (di-rewrite middleware ke `/{slug}/favicon.ico`).
 * Googlebot & browser memeriksa alamat ini; isinya sama dengan `/site-icon.png` (browser modern
 * membaca PNG walau ekstensinya .ico).
 */
export async function GET(_request: Request, { params }: FaviconRouteContext): Promise<Response> {
  return siteIconResponse(params.website_slug);
}
