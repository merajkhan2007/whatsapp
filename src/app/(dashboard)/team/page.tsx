'use client';

import { OwnerOnlyGate } from '@/components/auth/owner-only-gate';
import { MembersTab } from '@/components/settings/members-tab';

export default function TeamManagementPage() {
  return (
    <OwnerOnlyGate>
      <div className="space-y-6">
        <MembersTab />
      </div>
    </OwnerOnlyGate>
  );
}
