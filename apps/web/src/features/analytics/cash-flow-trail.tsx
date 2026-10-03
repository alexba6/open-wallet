'use client';

import type { CashFlowCrumb } from '@open-wallet/contracts';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@open-wallet/ui/components/breadcrumb';
import { Fragment } from 'react';

/**
 * Breadcrumb of the flow diagram.
 *
 * The last link is not a button: we are already there. The previous ones climb one or
 * several levels in a single click — the browser's back button undoes the descents one
 * by one, since each pushed a history entry.
 */
export function CashFlowTrail({
  trail,
  onOpen,
  onReset,
}: {
  trail: CashFlowCrumb[];
  onOpen: (id: string) => void;
  onReset: () => void;
}) {
  if (trail.length === 0) {
    return null;
  }

  return (
    <Breadcrumb aria-label="Diagram breadcrumb" className="mb-3">
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink render={<button type="button" onClick={onReset} />}>
            Overview
          </BreadcrumbLink>
        </BreadcrumbItem>

        {trail.map((crumb, index) => (
          <Fragment key={crumb.id}>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              {index === trail.length - 1 ? (
                <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink render={<button type="button" onClick={() => onOpen(crumb.id)} />}>
                  {crumb.label}
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
