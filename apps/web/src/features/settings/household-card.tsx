'use client';

import type { MembershipRole, SessionUser } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@open-wallet/ui/components/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { UserMinus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { activeRole, errorMessage, ROLE_LABEL, useLeaveHousehold } from '../households/queries';
import {
  useAddMember,
  useMembers,
  useRemoveMember,
  useTenantInfo,
  useUpdateMemberRole,
  useUpdateTenant,
} from './queries';

const ROLES: MembershipRole[] = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'];

/**
 * The identity of the household.
 *
 * The name and time zone can be changed, the currency and the identifier cannot:
 * amounts already written assume the former, the OIDC provider's groups the latter.
 * They remain displayed — knowing what cannot be changed is part of the information.
 */
export function HouseholdCard({ user }: { user: SessionUser }) {
  const tenant = useTenantInfo();
  const update = useUpdateTenant();
  const canEdit = activeRole(user) === 'OWNER' || activeRole(user) === 'ADMIN';

  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Fields follow the loaded data, then only obey what is typed.
  useEffect(() => {
    if (tenant.data) {
      setName(tenant.data.name);
      setTimezone(tenant.data.timezone);
    }
  }, [tenant.data]);

  const dirty =
    tenant.data !== undefined &&
    (name.trim() !== tenant.data.name || timezone.trim() !== tenant.data.timezone);

  const submit = async () => {
    setError(null);

    try {
      await update.mutateAsync({ name: name.trim(), timezone: timezone.trim() });
      toast.success('Household updated');
    } catch (cause) {
      setError(errorMessage(cause, 'Could not update'));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Household</CardTitle>
        <CardDescription>
          The whole ledger rests on the time zone and currency: the currency is set on creation, and
          changing the time zone never rewrites past entries.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {tenant.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : canEdit ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <FieldGroup>
              <Field data-invalid={error !== null || undefined}>
                <FieldLabel htmlFor="tenant-name">Name</FieldLabel>
                <Input
                  id="tenant-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  aria-invalid={error !== null || undefined}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="tenant-timezone">Time zone</FieldLabel>
                <Input
                  id="tenant-timezone"
                  value={timezone}
                  onChange={(event) => setTimezone(event.target.value)}
                  placeholder="Europe/Paris"
                />
                <FieldDescription>
                  IANA identifier — <code>Europe/Paris</code>, <code>America/Montreal</code>.
                </FieldDescription>
              </Field>

              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt className="text-muted-foreground">Identifier</dt>
                <dd className="font-mono text-xs">{tenant.data?.slug}</dd>
                <dt className="text-muted-foreground">Devise</dt>
                <dd>{tenant.data?.currency}</dd>
              </dl>

              {error && <FieldError>{error}</FieldError>}

              <div className="flex justify-end">
                <Button type="submit" disabled={!dirty || update.isPending}>
                  {update.isPending && <Spinner data-icon="inline-start" />}
                  Save
                </Button>
              </div>
            </FieldGroup>
          </form>
        ) : (
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-muted-foreground">Name</dt>
            <dd>{tenant.data?.name}</dd>
            <dt className="text-muted-foreground">Identifier</dt>
            <dd className="font-mono text-xs">{tenant.data?.slug}</dd>
            <dt className="text-muted-foreground">Time zone</dt>
            <dd>{tenant.data?.timezone}</dd>
            <dt className="text-muted-foreground">Devise</dt>
            <dd>{tenant.data?.currency}</dd>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Who has access to the household.
 *
 * The owner attaches an *existing* account and hands out roles; the others can only
 * read. Creating the account itself is up to the OIDC provider or `user:set` — this
 * screen makes nobody up.
 */
export function MembersCard({ user }: { user: SessionUser }) {
  const members = useMembers();
  const add = useAddMember();
  const updateRole = useUpdateMemberRole();
  const remove = useRemoveMember();
  const canManage = activeRole(user) === 'OWNER';

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MembershipRole>('MEMBER');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);

    try {
      await add.mutateAsync({ email: email.trim(), role });
      toast.success(`${email.trim()} joined the household`);
      setEmail('');
      setRole('MEMBER');
    } catch (cause) {
      setError(errorMessage(cause, 'Could not add'));
    }
  };

  const changeRole = async (id: string, next: MembershipRole) => {
    try {
      await updateRole.mutateAsync({ id, role: next });
      toast.success('Role updated');
    } catch (cause) {
      toast.error(errorMessage(cause, 'Could not change the role'));
    }
  };

  const removeMember = async (id: string, label: string) => {
    try {
      await remove.mutateAsync(id);
      toast.success(`${label} no longer has access to the household`);
    } catch (cause) {
      toast.error(errorMessage(cause, 'Could not remove'));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Members</CardTitle>
        <CardDescription>
          {canManage
            ? 'Removal takes effect right away: the session of the removed person closes on their next request.'
            : 'Only the owner of the household can add or remove members, or change a role.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {members.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <ul className="divide-y divide-border">
            {members.data?.map((member) => {
              const label = member.displayName ?? member.email;
              const isSelf = member.userId === user.id;

              return (
                <li
                  key={member.id}
                  className="flex items-center justify-between gap-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate">
                      {label}
                      {isSelf && <span className="text-muted-foreground"> — you</span>}
                    </p>
                    <p className="truncate text-muted-foreground text-xs">{member.email}</p>
                  </div>

                  {canManage ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <NativeSelect
                        className="w-36"
                        aria-label={`Role of ${member.email}`}
                        value={member.role}
                        disabled={updateRole.isPending}
                        onChange={(event) =>
                          void changeRole(member.id, event.target.value as MembershipRole)
                        }
                      >
                        {ROLES.map((value) => (
                          <NativeSelectOption key={value} value={value}>
                            {ROLE_LABEL[value]}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>

                      {/* One does not remove oneself: "Leave this household" first
                          checks where one ends up. */}
                      {!isSelf && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${label} from the household`}
                          disabled={remove.isPending}
                          onClick={() => void removeMember(member.id, label)}
                        >
                          <UserMinus />
                        </Button>
                      )}
                    </div>
                  ) : (
                    <Badge variant="secondary">{ROLE_LABEL[member.role]}</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {canManage && (
          <form
            className="mt-4 border-border border-t pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <FieldGroup>
              <div className="flex flex-wrap items-end gap-3">
                <Field className="min-w-52 flex-1" data-invalid={error !== null || undefined}>
                  <FieldLabel htmlFor="member-email">Add an account</FieldLabel>
                  <Input
                    id="member-email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="partner@example.com"
                    aria-invalid={error !== null || undefined}
                  />
                </Field>

                <Field className="w-36">
                  <FieldLabel htmlFor="member-role">Role</FieldLabel>
                  <NativeSelect
                    id="member-role"
                    value={role}
                    onChange={(event) => setRole(event.target.value as MembershipRole)}
                  >
                    {ROLES.map((value) => (
                      <NativeSelectOption key={value} value={value}>
                        {ROLE_LABEL[value]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>

                <Button type="submit" disabled={add.isPending || email.trim().length === 0}>
                  {add.isPending && <Spinner data-icon="inline-start" />}
                  Add
                </Button>
              </div>

              <FieldDescription>
                The account must already exist — through SSO, or through{' '}
                <code>user:set --email … --password …</code>.
              </FieldDescription>

              {error && <FieldError>{error}</FieldError>}
            </FieldGroup>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** Leaving a household — one's own included, as long as there is another one. */
export function LeaveHouseholdCard({ user }: { user: SessionUser }) {
  const [confirming, setConfirming] = useState(false);
  const leave = useLeaveHousehold();

  const active = user.tenants.find((tenant) => tenant.id === user.activeTenantId);
  const alone = user.tenants.length <= 1;

  const confirm = async () => {
    try {
      const next = await leave.mutateAsync(user.activeTenantId);
      const landed = next.tenants.find((tenant) => tenant.id === next.activeTenantId);
      toast.success(`Household left — you are now in “${landed?.name ?? 'another household'}”`);
      setConfirming(false);
    } catch (cause) {
      toast.error(errorMessage(cause, 'Could not leave this household'));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave this household</CardTitle>
        <CardDescription>
          Your entries stay: they belong to the household, not to you. You only lose access, and an
          owner will have to add you back.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-2">
        <Button
          variant="outline"
          disabled={alone}
          onClick={() => setConfirming(true)}
          className="text-destructive"
        >
          Leave “{active?.name ?? 'this household'}”
        </Button>
        {alone && (
          <p className="text-muted-foreground text-xs">
            This is your only household: create another one first, otherwise signing back in would
            have nowhere to take you.
          </p>
        )}
      </CardContent>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Leave “{active?.name}”?</DialogTitle>
            <DialogDescription>
              You will switch to another of your households right away. Nothing is deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={leave.isPending} onClick={() => void confirm()}>
              {leave.isPending && <Spinner data-icon="inline-start" />}
              Leave household
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
