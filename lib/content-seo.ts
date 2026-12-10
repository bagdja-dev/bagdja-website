import type { Metadata } from 'next';

const DEFAULT_PLATFORM_URL = 'https://sites.bagdja.com';

export interface ContentSeoFields {
  seo_title?: string | null;
  seo_description?: string | null;
  seo_image?: string | null;
  seo_no_index?: boolean;
}

export function tenantCanonicalUrl(
  slug: string,
  path: string,
  website?: { domain?: string | null; domain_verified_at?: string | null } | null,
): string {
  const platformUrl = process.env.NEXT_PUBLIC_PLATFORM_URL || DEFAULT_PLATFORM_URL;
  let origin: URL;
  try {
    origin = new URL(platformUrl);
  } catch {
    origin = new URL(DEFAULT_PLATFORM_URL);
  }

  const verifiedDomain = website?.domain_verified_at && website.domain
    ? website.domain.trim().toLowerCase()
    : null;
  let tenantOrigin: URL;
  try {
    tenantOrigin = verifiedDomain
      ? new URL(`https://${verifiedDomain}`)
      : new URL(`${origin.protocol}//${slug}.${origin.host}`);
  } catch {
    tenantOrigin = new URL(`${origin.protocol}//${slug}.${origin.host}`);
  }
  return new URL(path.startsWith('/') ? path : `/${path}`, tenantOrigin).toString();
}

/**
 * Deskripsi identitas website untuk mesin pencari: deskripsi usaha, lalu tagline.
 * Dipakai bila halaman tidak punya deskripsi SEO sendiri.
 */
export function websiteSeoDescription(website: { description?: string | null; tagline?: string | null }): string | undefined {
  return website.description?.trim() || website.tagline?.trim() || undefined;
}

export function contentMetadata({
  slug,
  path,
  title,
  description,
  image,
  noIndex,
  website,
}: {
  slug: string;
  path: string;
  title: string;
  description?: string | null;
  image?: string | null;
  noIndex?: boolean;
  website?: { domain?: string | null; domain_verified_at?: string | null } | null;
}): Metadata {
  const canonical = tenantCanonicalUrl(slug, path, website);
  let imageUrl: string | undefined;
  if (image?.trim()) {
    try {
      const parsed = new URL(image, canonical);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') imageUrl = parsed.toString();
    } catch {
      imageUrl = undefined;
    }
  }
  const metadata: Metadata = {
    title: { absolute: title },
    alternates: { canonical },
    robots: noIndex ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: {
      type: 'website',
      title,
      ...(description ? { description } : {}),
      url: canonical,
      ...(imageUrl ? { images: [{ url: imageUrl }] } : {}),
    },
    twitter: {
      card: imageUrl ? 'summary_large_image' : 'summary',
      title,
      ...(description ? { description } : {}),
      ...(imageUrl ? { images: [imageUrl] } : {}),
    },
  };
  if (description) metadata.description = description;
  return metadata;
}

const SOCIAL_PROFILE_BASE: Record<string, string> = {
  instagram: 'https://www.instagram.com/',
  facebook: 'https://www.facebook.com/',
  tiktok: 'https://www.tiktok.com/@',
};

/** Tautan profil media sosial (URL penuh, atau username yang diubah ke URL profil). */
function socialProfileUrls(socialLinks: Record<string, unknown> | null | undefined): string[] {
  const urls: string[] = [];
  for (const [key, raw] of Object.entries(socialLinks ?? {})) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const value = raw.trim();
    if (/^https:\/\//i.test(value)) {
      urls.push(value);
      continue;
    }
    const base = SOCIAL_PROFILE_BASE[key];
    const handle = value.replace(/^@/, '');
    if (base && /^[A-Za-z0-9._-]{1,64}$/.test(handle)) urls.push(`${base}${handle}`);
  }
  return Array.from(new Set(urls));
}

/**
 * Data terstruktur `Organization` untuk beranda tenant: nama, URL, logo, deskripsi, dan profil
 * media sosial. Dipakai Google untuk logo & info merek (bukan ikon hasil pencarian — itu favicon).
 */
export function organizationJsonLd(
  slug: string,
  website: {
    name: string;
    description?: string | null;
    tagline?: string | null;
    logo_url?: string | null;
    email?: string | null;
    phone?: string | null;
    social_links?: Record<string, unknown> | null;
    domain?: string | null;
    domain_verified_at?: string | null;
  },
): Record<string, unknown> {
  const url = tenantCanonicalUrl(slug, '/', website);
  const description = websiteSeoDescription(website);
  const sameAs = socialProfileUrls(website.social_links);
  const logo = website.logo_url?.trim();
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: website.name,
    url,
    ...(logo && /^https:\/\//i.test(logo) ? { logo } : {}),
    ...(description ? { description } : {}),
    ...(website.email?.trim() ? { email: website.email.trim() } : {}),
    ...(website.phone?.trim() ? { telephone: website.phone.trim() } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}

export function jsonLd(value: Record<string, unknown>): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
