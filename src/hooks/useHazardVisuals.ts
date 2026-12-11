'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UnifiedHazard } from '@/types/hazard';
import type { VolcanoLiveObservation } from '@/types/magmaLive';

export interface HazardVisualSlide {
  id: string;
  kind: 'CCTV' | 'POS_PGA';
  badge: string;
  title: string;
  imageUrl: string;
  subtitle?: string;
  caption?: string;
}

const liveObservationCache = new Map<string, VolcanoLiveObservation>();
const inflightRequests = new Map<string, Promise<VolcanoLiveObservation | null>>();

function extractVolcanoCode(hazard: UnifiedHazard | null): string | null {
  if (!hazard || hazard.category !== 'GUNUNG_API') return null;
  const rawCode = String(
    hazard.technicalDetail['Kode Gunung Api'] ?? hazard.id.replace(/^magma-volcano-/i, ''),
  )
    .trim()
    .toUpperCase();
  return /^[A-Z0-9]{2,6}$/.test(rawCode) ? rawCode : null;
}

async function fetchVolcanoLiveShared(volcanoCode: string): Promise<VolcanoLiveObservation | null> {
  const cached = liveObservationCache.get(volcanoCode);
  if (cached) return cached;

  const existing = inflightRequests.get(volcanoCode);
  if (existing) return existing;

  const req = fetch(`/api/magma/volcano-live?code=${encodeURIComponent(volcanoCode)}`)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as VolcanoLiveObservation;
    })
    .then((payload) => {
      liveObservationCache.set(volcanoCode, payload);
      return payload;
    })
    .catch(() => null)
    .finally(() => {
      inflightRequests.delete(volcanoCode);
    });

  inflightRequests.set(volcanoCode, req);
  return req;
}

export function useHazardVisuals(hazard: UnifiedHazard | null) {
  const volcanoCode = extractVolcanoCode(hazard);
  const [liveData, setLiveData] = useState<VolcanoLiveObservation | null>(() =>
    volcanoCode ? (liveObservationCache.get(volcanoCode) ?? null) : null,
  );
  const [isLoadingLive, setIsLoadingLive] = useState<boolean>(() =>
    Boolean(volcanoCode && !liveObservationCache.has(volcanoCode)),
  );
  const [brokenUrls, setBrokenUrls] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    setBrokenUrls(new Set());
    if (!volcanoCode) {
      setLiveData(null);
      setIsLoadingLive(false);
      return;
    }

    const cached = liveObservationCache.get(volcanoCode);
    if (cached) {
      setLiveData(cached);
      setIsLoadingLive(false);
      return;
    }

    let cancelled = false;
    setLiveData(null);
    setIsLoadingLive(true);

    void fetchVolcanoLiveShared(volcanoCode).then((payload) => {
      if (cancelled) return;
      setLiveData(payload);
      setIsLoadingLive(false);
    });

    return () => {
      cancelled = true;
    };
  }, [volcanoCode, hazard?.id]);

  const markBrokenUrl = useCallback((url: string) => {
    setBrokenUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const slides = useMemo<HazardVisualSlide[]>(() => {
    if (!hazard) return [];
    const items: HazardVisualSlide[] = [];
    const seenUrls = new Set<string>();

    for (const vis of liveData?.visuals ?? []) {
      if (!vis.imageUrl || brokenUrls.has(vis.imageUrl) || seenUrls.has(vis.imageUrl)) continue;
      seenUrls.add(vis.imageUrl);
      const formattedTime = new Date(vis.capturedAt).toLocaleString('id-ID', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      });
      items.push({
        id: `cctv-${vis.id}`,
        kind: 'CCTV',
        badge: 'CCTV / Pos Pengamatan',
        title: vis.station,
        imageUrl: vis.imageUrl,
        subtitle: `${formattedTime} WIB`,
        caption: vis.caption,
      });
    }

    const pgaUrl = hazard.observationImageUrl?.trim();
    if (pgaUrl && /^https?:\/\//i.test(pgaUrl) && !brokenUrls.has(pgaUrl) && !seenUrls.has(pgaUrl)) {
      seenUrls.add(pgaUrl);
      items.push({
        id: `pga-${hazard.id}`,
        kind: 'POS_PGA',
        badge: 'Observasi Visual POS PGA',
        title: hazard.title,
        imageUrl: pgaUrl,
        subtitle: 'magma.vsi.esdm.go.id',
        caption: hazard.observationCaption,
      });
    }

    return items;
  }, [hazard, liveData, brokenUrls]);

  return {
    volcanoCode,
    liveData,
    isLoadingLive,
    slides,
    markBrokenUrl,
  };
}
