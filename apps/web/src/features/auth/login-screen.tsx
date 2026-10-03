'use client';

import type { AuthProviders } from '@open-wallet/contracts';
import { Alert, AlertTitle } from '@open-wallet/ui/components/alert';
import { Button } from '@open-wallet/ui/components/button';
import { Field, FieldGroup, FieldLabel, FieldSeparator } from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { KeyRound, ShieldCheck, TriangleAlert, Wallet } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';
import { authErrorMessage, useLogin } from './queries';

interface LoginScreenProps {
  /** Post-sign-in destination, already filtered on the server side. */
  next: string;
  /**
   * Resolved by the server component: the form is in the HTML from the first byte,
   * without skeleton or round trip.
   */
  providers: AuthProviders;
}

export function LoginScreen({ next, providers }: LoginScreenProps) {
  const router = useRouter();
  const login = useLogin();

  const emailId = useId();
  const passwordId = useId();
  const errorId = useId();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    login.mutate(
      { email, password },
      {
        onSuccess: () => {
          // `replace` and not `push`: the sign-in screen has no place in the history
          // once passed — the "back" button would bring an already signed-in user back
          // to it.
          router.replace(next);
          // The application layout re-checks the session on the server side; without
          // this refresh it would replay its cached response, that is, the redirect to
          // /login.
          router.refresh();
        },
      },
    );
  };

  const { password: hasPassword, oidc: hasOidc } = providers;

  return (
    <main className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-6">
      <div className="w-full max-w-sm">
        <header className="mb-8 flex flex-col items-center gap-3 text-center">
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Wallet className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="font-semibold text-xl tracking-tight">open-wallet</h1>
            <p className="text-muted-foreground text-sm">Personal wealth tracking</p>
          </div>
        </header>

        <FieldGroup>
          {hasPassword && (
            <form onSubmit={submit} noValidate>
              <FieldGroup>
                <Field data-invalid={login.isError || undefined}>
                  <FieldLabel htmlFor={emailId}>Email address</FieldLabel>
                  <Input
                    id={emailId}
                    type="email"
                    name="email"
                    autoComplete="username"
                    autoFocus
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    aria-invalid={login.isError || undefined}
                    aria-describedby={login.isError ? errorId : undefined}
                  />
                </Field>

                <Field data-invalid={login.isError || undefined}>
                  <FieldLabel htmlFor={passwordId}>Password</FieldLabel>
                  <Input
                    id={passwordId}
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    aria-invalid={login.isError || undefined}
                    aria-describedby={login.isError ? errorId : undefined}
                  />
                </Field>

                {login.isError && (
                  <Alert id={errorId} variant="destructive">
                    <TriangleAlert />
                    <AlertTitle>
                      {authErrorMessage(login.error, 'Could not sign in. Try again.')}
                    </AlertTitle>
                  </Alert>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={login.isPending || email.length === 0 || password.length === 0}
                >
                  {login.isPending ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <KeyRound data-icon="inline-start" />
                  )}
                  Sign in
                </Button>
              </FieldGroup>
            </form>
          )}

          {hasPassword && hasOidc && <FieldSeparator>or</FieldSeparator>}

          {hasOidc && (
            <Button
              variant={hasPassword ? 'outline' : 'default'}
              className="w-full"
              // A link, not a call: SSO is a series of browser redirects, which `fetch`
              // could not follow.
              onClick={() => {
                window.location.href = `/api/auth/oidc/login?next=${encodeURIComponent(next)}`;
              }}
            >
              <ShieldCheck data-icon="inline-start" />
              Continue with {providers.oidcLabel}
            </Button>
          )}

          {!hasPassword && !hasOidc && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>No sign-in method is configured on this deployment.</AlertTitle>
            </Alert>
          )}
        </FieldGroup>

        <p className="mt-8 text-center text-muted-foreground text-xs">
          Accounts are created by the administrator of the instance — there is no public sign-up.
        </p>
      </div>
    </main>
  );
}
