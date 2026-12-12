'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

import type { ApiWebsiteAiAssistant } from '../lib/api-client';

/** Dibaca widget.js di `:host` (knowledge-service public/widget.js). */
const OFFSET_VAR = '--bagdja-knowledge-offset-bottom';
/** Tinggi navigasi bawah template (shell D8, components/template-runtime-ssr-frame.tsx). */
const TEMPLATE_NAV_VAR = '--template-bottom-nav-height';
/** Bilah yang menempel di bawah & selebar layar (sticky CTA, bilah langkah gathering), bukan tombol kecil. */
const MIN_BAR_WIDTH_RATIO = 0.6;
const MAX_BAR_HEIGHT_RATIO = 0.4;
const WIDGET_HOST_SELECTOR = '[data-bagdja-knowledge]';

/** Halaman yang tidak boleh memuat widget: pratinjau Studio (iframe) dan halaman sistem. */
function isExcludedPath(pathname: string | null): boolean {
  return Boolean(pathname && /(^|\/)__preview(\/|$)/.test(pathname));
}

function numericVar(name: string): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
}

/**
 * Tinggi yang tertutup bilah tetap di bawah layar. Hanya elemen kandidat (`.fixed` Tailwind atau style inline fixed)
 * yang diperiksa, supaya tidak menghitung gaya seluruh DOM tiap scroll.
 */
function coveredBottom(): number {
  const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
  const viewportWidth = window.innerWidth;
  let covered = numericVar(TEMPLATE_NAV_VAR);
  const candidates = document.querySelectorAll<HTMLElement>('body .fixed, body [style*="position: fixed"], body [style*="position:fixed"]');
  for (const element of candidates) {
    if (element.closest(WIDGET_HOST_SELECTOR)) continue;
    const style = getComputedStyle(element);
    if (style.position !== 'fixed' || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < viewportWidth * MIN_BAR_WIDTH_RATIO) continue;
    if (rect.height <= 0 || rect.height > viewportHeight * MAX_BAR_HEIGHT_RATIO) continue;
    // Menempel di bawah layar dan sedang terlihat (sticky CTA yang disembunyikan dengan translate keluar layar dilewati).
    if (rect.bottom < viewportHeight - 2 || rect.top >= viewportHeight) continue;
    covered = Math.max(covered, viewportHeight - rect.top);
  }
  return Math.round(covered);
}

/**
 * Widget Asisten AI website (knowledge-service Fase 2.5, execution-plan §2.5.4). Dipasang sekali di layout tenant;
 * layout App Router tidak dipasang ulang antar-halaman, jadi script hanya dimuat sekali (widget.js juga menolak
 * terpasang dua kali). Posisi dinaikkan di atas navigasi bawah template / sticky CTA mobile lewat CSS var.
 * Sengaja tidak memanggil `BagdjaKnowledge.destroy()` saat unmount: next/script tidak memuat ulang src yang sama, jadi
 * widget tidak akan kembali. Pindah website di production selalu muat ulang halaman (subdomain/domain berbeda).
 */
export function KnowledgeWidget({ assistant }: { assistant: ApiWebsiteAiAssistant }) {
  const pathname = usePathname();
  const excluded = isExcludedPath(pathname);

  useEffect(() => {
    if (excluded) return undefined;
    const root = document.documentElement;
    let frame = 0;
    let last = -1;

    const update = (): void => {
      frame = 0;
      const offset = coveredBottom();
      if (offset === last) return;
      last = offset;
      root.style.setProperty(OFFSET_VAR, `${offset}px`);
    };
    const schedule = (): void => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    // Sticky CTA muncul/hilang lewat class/style; halaman berganti lewat childList.
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
    // Transisi translate sticky CTA (±200ms) tidak memicu mutasi di akhir animasi.
    const settle = window.setInterval(schedule, 1000);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      observer.disconnect();
      window.clearInterval(settle);
      root.style.removeProperty(OFFSET_VAR);
    };
  }, [excluded, pathname]);

  if (excluded) return null;
  return (
    <Script
      id="bagdja-knowledge-widget"
      src={assistant.script_url}
      strategy="lazyOnload"
      data-key={assistant.widget_key}
    />
  );
}
