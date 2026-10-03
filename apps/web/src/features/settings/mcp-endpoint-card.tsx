'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@open-wallet/ui/components/input-group';
import { Label } from '@open-wallet/ui/components/label';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { Check, Copy, Globe, Network } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { LoadFailed } from '@/components/load-failed';
import { useMcpEndpoints } from '@/features/oauth/queries';

function CopyField({
  label,
  hint,
  value,
  icon: Icon,
}: {
  label: string;
  hint: string;
  value: string;
  icon: typeof Globe;
}) {
  const id = useId();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy: select the address and copy it by hand.');
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <InputGroup>
        <InputGroupAddon>
          <Icon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          readOnly
          value={value}
          className="font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton onClick={copy} aria-label={`Copy: ${label}`}>
            {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {copied ? 'Copied' : 'Copy'}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <p className="text-muted-foreground text-xs">{hint}</p>
    </div>
  );
}

/**
 * The address to paste into the assistant so that it connects to open-wallet.
 *
 * Two addresses because the server has two faces: the token issued is only valid for
 * the one it was requested through. Claude on the web goes through the public address,
 * Claude Code through the internal one.
 */
export function McpEndpointCard() {
  const endpoints = useMcpEndpoints();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect an assistant</CardTitle>
        <CardDescription>
          Paste the address into the assistant’s settings (“Add custom connector” in Claude). It
          will send you back here to authorize the access.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {endpoints.isPending ? (
          <>
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </>
        ) : endpoints.isError ? (
          <LoadFailed />
        ) : (
          <>
            {endpoints.data.publicUrl && (
              <CopyField
                label="Claude on web and mobile"
                hint="Public address, for use from claude.ai."
                value={endpoints.data.publicUrl}
                icon={Globe}
              />
            )}
            <CopyField
              label="Claude Code"
              hint="Internal address, reachable from the private network only."
              value={endpoints.data.internalUrl}
              icon={Network}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
