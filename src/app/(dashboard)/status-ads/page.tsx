'use client';

import { OwnerOnlyGate } from '@/components/auth/owner-only-gate';
import { StatusAdsStudio } from '@/components/agents/status-ads-studio';

export default function StatusAdsPage() {
  return (
    <OwnerOnlyGate>
      <StatusAdsStudio />
    </OwnerOnlyGate>
  );
}
