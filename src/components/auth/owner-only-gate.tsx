'use client';

import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * Client-side defense-in-depth wrapper for OWNER-only pages.
 * Server-side middleware and API route handlers already enforce HTTP 403;
 * this guarantees direct client transitions never render restricted UI.
 */
export function OwnerOnlyGate({ children }: { children: React.ReactNode }) {
  const { profileLoading, accountRole } = useAuth();

  if (profileLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (accountRole !== 'owner') {
    const homeHref = accountRole === 'viewer' ? '/dashboard' : '/inbox';
    return (
      <div className="mx-auto max-w-lg py-12">
        <Card className="border-destructive/30 bg-card">
          <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-foreground">
                403 — Access Denied
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                This section is restricted to the workspace Owner. Your current role does not have permission to view or modify these settings.
              </p>
            </div>
            <Link href={homeHref}>
              <Button variant="outline">Return to Workspace</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
