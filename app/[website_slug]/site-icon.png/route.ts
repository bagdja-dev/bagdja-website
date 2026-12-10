import { siteIconResponse } from '../../../lib/site-icon';

interface SiteIconRouteContext {
  params: { website_slug: string };
}

/** Ikon situs persegi tenant (lihat lib/site-icon.tsx). */
export async function GET(_request: Request, { params }: SiteIconRouteContext): Promise<Response> {
  return siteIconResponse(params.website_slug);
}
