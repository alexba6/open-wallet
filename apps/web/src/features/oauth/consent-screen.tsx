'use client';

import type { AuthorizationRequestView, OAuthScope } from '@open-wallet/contracts';
import { Alert, AlertDescription, AlertTitle } from '@open-wallet/ui/components/alert';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { Card, CardContent, CardFooter } from '@open-wallet/ui/components/card';
import { Checkbox } from '@open-wallet/ui/components/checkbox';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@open-wallet/ui/components/field';
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { BadgeCheck, Clock, Laptop, TriangleAlert } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { LoadFailed } from '@/components/load-failed';
import { authErrorMessage } from '@/features/auth/queries';
import { ROLE_LABEL } from '@/features/households/queries';
import { errorCode, useApproveRequest, useAuthorizationRequest, useDenyRequest } from './queries';
import { SCOPE_LABEL } from './scopes';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** The browser goes back to the client: with no possible return to this screen. */
function leaveTo(redirectTo: string): void {
  window.location.replace(redirectTo);
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    // `m-auto` rather than `items-center`: content taller than the screen (phone) would
    // otherwise overflow at the top, out of reach of scrolling.
    <main className="flex min-h-0 flex-1 overflow-auto p-4 sm:p-6">
      <div className="m-auto w-full max-w-md">{children}</div>
    </main>
  );
}

function Closed({ title, description }: { title: string; description: string }) {
  return (
    <Frame>
      <Alert>
        <Clock />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{description}</AlertDescription>
      </Alert>
    </Frame>
  );
}

/**
 * The screen where access is granted, or not, to an MCP client.
 *
 * It is the only protection the user sees of the whole protocol: they must know who is
 * asking, where the access will go, and what they are granting. Hence, prominently, the
 * redirect host rather than only the name declared by the client, and a warning when
 * that redirect targets the computer itself.
 */
export function ConsentScreen({ requestId }: { requestId: string }) {
  const request = useAuthorizationRequest(requestId);

  if (!requestId) {
    return (
      <Closed
        title="Incomplete request"
        description="This link does not designate any authorization request. Start the connection again from the application."
      />
    );
  }

  if (request.isPending) {
    return (
      <Frame>
        <div className="flex justify-center">
          <Spinner />
        </div>
      </Frame>
    );
  }

  if (request.isError) {
    if (errorCode(request.error) === 'NOT_FOUND') {
      return (
        <Closed
          title="Request expired"
          description="It is more than ten minutes old, or has already been answered. Start the connection again from the application."
        />
      );
    }
    return (
      <Frame>
        <LoadFailed />
      </Frame>
    );
  }

  return <ConsentForm view={request.data} />;
}

function ConsentForm({ view }: { view: AuthorizationRequestView }) {
  const approve = useApproveRequest(view.id);
  const deny = useDenyRequest(view.id);
  const householdId = useId();
  const errorId = useId();

  const [tenantId, setTenantId] = useState(
    () =>
      view.households.find((h) => h.tenantId === view.activeTenantId)?.tenantId ??
      view.households[0]?.tenantId ??
      '',
  );
  // Everything requested is ticked at first. Switching households unticks nothing: the
  // scopes the role forbids there are merely greyed out, and come back as they were
  // when returning to the previous household.
  const [selected, setSelected] = useState<ReadonlySet<OAuthScope>>(
    () => new Set(view.requestedScopes),
  );

  const household = view.households.find((h) => h.tenantId === tenantId);
  const grantable = new Set(household?.grantableScopes ?? []);
  const granted = view.requestedScopes.filter(
    (scope) => selected.has(scope) && grantable.has(scope),
  );

  // Once the answer is sent, the screen stays frozen until the browser leaves.
  const busy = approve.isPending || deny.isPending || approve.isSuccess || deny.isSuccess;
  const failure = approve.error ?? deny.error;
  const expired = errorCode(failure) === 'NOT_FOUND';

  const toggle = (scope: OAuthScope, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(scope);
      } else {
        next.delete(scope);
      }
      return next;
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    approve.mutate({ tenantId, scopes: granted }, { onSuccess: (d) => leaveTo(d.redirectTo) });
  };

  const refuse = () => {
    deny.mutate(undefined, { onSuccess: (d) => leaveTo(d.redirectTo) });
  };

  if (view.households.length === 0) {
    return (
      <Closed
        title="No household"
        description="Your account does not belong to any household: there is nothing to authorize."
      />
    );
  }

  return (
    <Frame>
      <header className="mb-6 flex flex-col items-center gap-3 text-center">
        <span
          aria-hidden
          className="flex size-11 items-center justify-center rounded-xl bg-secondary font-semibold text-lg text-secondary-foreground"
        >
          {view.client.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="flex flex-col gap-1">
          <h1 className="text-balance font-semibold text-xl tracking-tight">
            {view.client.name} is requesting access to your open-wallet
          </h1>
          <div className="flex justify-center">
            {view.client.verifiedIdentity ? (
              <Badge variant="secondary">
                <BadgeCheck data-icon="inline-start" />
                Verified identity
              </Badge>
            ) : (
              <Badge variant="outline">Name declared by the application</Badge>
            )}
          </div>
        </div>
      </header>

      <form onSubmit={submit} aria-describedby={failure ? errorId : undefined}>
        <Card>
          <CardContent>
            <FieldGroup>
              <p className="text-sm">
                Access will be sent to{' '}
                <strong className="break-all font-mono font-semibold">{view.redirectHost}</strong>.
                If this name means nothing to you, deny.
              </p>

              {view.loopbackRedirect && (
                <Alert>
                  <Laptop />
                  <AlertTitle>Return to a program on this computer</AlertTitle>
                  <AlertDescription>
                    Only allow this if you have just started the connection yourself, for example
                    from Claude Code. Any local program can present itself under this name.
                  </AlertDescription>
                </Alert>
              )}

              <Field>
                <FieldLabel htmlFor={householdId}>Household</FieldLabel>
                {view.households.length > 1 ? (
                  <NativeSelect
                    id={householdId}
                    value={tenantId}
                    disabled={busy}
                    onChange={(event) => setTenantId(event.target.value)}
                  >
                    {view.households.map((h) => (
                      <NativeSelectOption key={h.tenantId} value={h.tenantId}>
                        {h.name} — {ROLE_LABEL[h.role]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                ) : (
                  <p id={householdId} className="text-sm">
                    {household?.name}{' '}
                    <span className="text-muted-foreground">
                      — {household ? ROLE_LABEL[household.role] : ''}
                    </span>
                  </p>
                )}
                <FieldDescription>
                  The application will only see this household. Opening another one will require a
                  second authorization.
                </FieldDescription>
              </Field>

              <FieldSet>
                <FieldLegend variant="label">What the application will be able to do</FieldLegend>
                <FieldGroup className="gap-3">
                  {view.requestedScopes.map((scope) => {
                    const allowed = grantable.has(scope);
                    const id = `${householdId}-${scope}`;
                    return (
                      <Field
                        key={scope}
                        orientation="horizontal"
                        data-disabled={!allowed || undefined}
                      >
                        <Checkbox
                          id={id}
                          checked={allowed && selected.has(scope)}
                          disabled={!allowed || busy}
                          onCheckedChange={(checked) => toggle(scope, checked === true)}
                        />
                        <FieldContent>
                          <FieldLabel htmlFor={id}>{SCOPE_LABEL[scope].title}</FieldLabel>
                          <FieldDescription>
                            {allowed
                              ? SCOPE_LABEL[scope].description
                              : 'Your role in this household does not allow it.'}
                          </FieldDescription>
                        </FieldContent>
                      </Field>
                    );
                  })}
                </FieldGroup>
              </FieldSet>

              <p className="text-muted-foreground text-sm">
                {view.offlineAccess
                  ? 'Access stays active until you remove it in Settings, Applications. It expires after 30 days without use.'
                  : 'Access expires after one hour.'}
              </p>

              {failure && (
                <Alert id={errorId} variant="destructive">
                  <TriangleAlert />
                  <AlertTitle>
                    {expired
                      ? 'The request expired in the meantime. Start the connection again from the application.'
                      : authErrorMessage(failure, 'The answer could not be saved. Try again.')}
                  </AlertTitle>
                </Alert>
              )}
            </FieldGroup>
          </CardContent>

          <CardFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={busy || expired}
              onClick={refuse}
            >
              {deny.isPending && <Spinner data-icon="inline-start" />}
              Deny
            </Button>
            <Button
              type="submit"
              className="w-full sm:w-auto"
              disabled={busy || expired || granted.length === 0}
            >
              {approve.isPending && <Spinner data-icon="inline-start" />}
              Allow
            </Button>
          </CardFooter>
        </Card>
      </form>

      <p className="mt-4 text-center text-muted-foreground text-xs">
        Request valid until {formatTime(view.expiresAt)}.
      </p>
    </Frame>
  );
}
