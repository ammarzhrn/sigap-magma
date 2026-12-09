'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function LaporanRedirect({ hazardId }: { hazardId?: string }) {
  const router = useRouter();

  useEffect(() => {
    const target = hazardId ? `/?hazard=${encodeURIComponent(hazardId)}` : '/';
    router.replace(target);
  }, [hazardId, router]);

  return null;
}
