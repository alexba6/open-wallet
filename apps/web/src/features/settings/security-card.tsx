'use client';

import { PASSWORD_MIN_LENGTH } from '@open-wallet/contracts';
import { Button } from '@open-wallet/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@open-wallet/ui/components/empty';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { ShieldCheck } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { toast } from 'sonner';
import { authErrorMessage, useAuthProviders, useChangePassword } from '@/features/auth/queries';
import { useSession } from '@/features/auth/use-session';

/**
 * Management of the account password.
 *
 * The screen adapts to what the account already has: a user who came through SSO has no
 * old password to type, and is therefore offered to *set* one — which lets them in even
 * if the identity provider is unavailable.
 */
export function SecurityCard() {
  const { user } = useSession();
  const providers = useAuthProviders();
  const change = useChangePassword();

  const currentId = useId();
  const nextId = useId();
  const confirmId = useId();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  // Local passwords can be turned off at deployment level: offering to change one that
  // would serve no purpose would be misleading. The section has its own page, so it can
  // no longer simply disappear.
  if (providers.data && !providers.data.password) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Security</CardTitle>
        </CardHeader>
        <CardContent>
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Sign in with {providers.data.oidcLabel}</EmptyTitle>
              <EmptyDescription>
                This deployment does not accept local passwords: identity and password are managed
                at the identity provider.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  const hasPassword = user?.hasPassword ?? false;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);

    if (next !== confirm) {
      setLocalError('The two entries differ.');
      return;
    }

    change.mutate(
      { newPassword: next, ...(hasPassword ? { currentPassword: current } : {}) },
      {
        onSuccess: () => {
          setCurrent('');
          setNext('');
          setConfirm('');
          toast.success(
            hasPassword ? 'Password changed — other sessions have been closed.' : 'Password set.',
          );
        },
      },
    );
  };

  const error = localError ?? (change.isError ? authErrorMessage(change.error, 'Failed.') : null);
  const tooShort = next.length > 0 && next.length < PASSWORD_MIN_LENGTH;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Security</CardTitle>
        <CardDescription>
          {hasPassword
            ? 'Changing the password closes all your other open sessions.'
            : 'This account signs in through SSO. Setting a password gives it a second way in, useful if the identity provider is unavailable.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="max-w-sm">
          <FieldGroup>
            {hasPassword && (
              <Field>
                <FieldLabel htmlFor={currentId}>Current password</FieldLabel>
                <Input
                  id={currentId}
                  type="password"
                  autoComplete="current-password"
                  required
                  value={current}
                  onChange={(event) => setCurrent(event.target.value)}
                />
              </Field>
            )}

            <Field data-invalid={tooShort || undefined}>
              <FieldLabel htmlFor={nextId}>New password</FieldLabel>
              <Input
                id={nextId}
                type="password"
                autoComplete="new-password"
                required
                minLength={PASSWORD_MIN_LENGTH}
                value={next}
                onChange={(event) => setNext(event.target.value)}
                aria-invalid={tooShort || undefined}
              />
              <FieldDescription>
                At least {PASSWORD_MIN_LENGTH} characters. A passphrase beats a complicated word.
              </FieldDescription>
            </Field>

            <Field data-invalid={(confirm.length > 0 && confirm !== next) || undefined}>
              <FieldLabel htmlFor={confirmId}>Confirmation</FieldLabel>
              <Input
                id={confirmId}
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                aria-invalid={confirm.length > 0 && confirm !== next ? true : undefined}
              />
            </Field>

            {error && <FieldError>{error}</FieldError>}

            <Button
              type="submit"
              size="sm"
              className="self-start"
              disabled={
                change.isPending || next.length < PASSWORD_MIN_LENGTH || confirm.length === 0
              }
            >
              {change.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <ShieldCheck data-icon="inline-start" />
              )}
              {hasPassword ? 'Change password' : 'Set a password'}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
