import { Check, ExternalLink, ShieldCheck, TriangleAlert, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { REFUSED, signInOpener, useAppAction, useAppStatus, useConnectApp } from '@/lib/apps';
import { cn } from '@/lib/cn';
import { queryClient } from '@/lib/query';

export interface ConnectTarget {
  /** The app's Composio slug (gmail, notion, box…). */
  slug: string;
  name: string;
  logo?: string | null;
  /** How it signs in; an app that needs no sign-in connects straight away. */
  auth?: 'oauth' | 'none' | 'api_key' | 'own_app';
  /** Sign in again: its sign-in stopped working (it may still say connected). */
  reconnect?: boolean;
}

type Step = 'intro' | 'starting' | 'waiting' | 'connected' | 'failed';

/** Who runs the sign-in page, in words people know (Google, Microsoft, Notion…). */
function whoseSignIn(slug: string, name: string): string {
  if (/^(gmail|google)/.test(slug)) return 'Google';
  if (/outlook|microsoft|onedrive|teams|excel|word/.test(slug)) return 'Microsoft';
  return name;
}

/**
 * Connecting an app, explained: what happens before the sign-in page opens, a clear wait while
 * it's open in another tab (the agent notices the moment it's done), then what the agent can do
 * now. Used by You → Apps and by Connections. Closing it never cancels a sign-in that's under
 * way (the app keeps "Signing in…" under Your apps); only Cancel does.
 */
export function ConnectSheet({
  target,
  onClose,
}: {
  target: ConnectTarget | null;
  onClose: () => void;
}) {
  const connect = useConnectApp();
  const act = useAppAction();
  const [step, setStep] = useState<Step>('intro');
  const [problem, setProblem] = useState<string | null>(null);
  const [redirect, setRedirect] = useState<string | null>(null);
  const status = useAppStatus(step === 'waiting' ? (target?.slug ?? null) : null);
  const { width } = useWindowDimensions();
  const phone = width < 640;
  const last = useRef<string | null>(null);
  // Each start is numbered: an answer that arrives after the sheet moved on (closed, another app,
  // another try) is ignored.
  const attempt = useRef(0);

  // A new app opens on its first step.
  useEffect(() => {
    if (target && target.slug !== last.current) {
      last.current = target.slug;
      attempt.current++;
      setStep('intro');
      setProblem(null);
      setRedirect(null);
    }
    if (!target) {
      last.current = null;
      attempt.current++;
    }
  }, [target]);

  // The agent reports the account live (or failed) while the sign-in tab is open.
  useEffect(() => {
    if (step !== 'waiting') return;
    // Removed from another device while this one waited.
    if (status.error instanceof ApiError && status.error.status === 404) {
      setProblem('The sign-in was cancelled.');
      setStep('failed');
      return;
    }
    const s = status.data?.status;
    if (!s) return;
    if (s === 'active') setStep('connected');
    if (s === 'failed' || s === 'expired') {
      setProblem(status.data?.statusReason ?? 'The sign-in didn’t finish.');
      setStep('failed');
    }
  }, [status.data, status.error, step]);

  if (!target) return null;
  const who = whoseSignIn(target.slug, target.name);
  const open = target.auth === 'none';

  const begin = () => {
    const mine = ++attempt.current;
    const current = () => mine === attempt.current;
    setProblem(null);
    setStep('starting');
    // A failed try's last status must not decide this one.
    queryClient.removeQueries({ queryKey: ['apps', 'status', target.slug] });
    // On the web the tab must open during the tap; an app with no sign-in needs none.
    const opener = open ? { go: () => {}, close: () => {} } : signInOpener();
    connect.mutate(target.reconnect ? { slug: target.slug, reconnect: true } : target.slug, {
      onSuccess: (r) => {
        if (!current()) return opener.close();
        queryClient.setQueryData(['apps', 'status', target.slug], r.app);
        if (r.app.status === 'active') {
          opener.close();
          setStep('connected');
        } else if (r.app.redirectUrl) {
          setRedirect(r.app.redirectUrl);
          opener.go(r.app.redirectUrl);
          setStep('waiting');
        } else {
          opener.close();
          setProblem('The sign-in page didn’t come back. Try again.');
          setStep('failed');
        }
      },
      onError: (e) => {
        opener.close();
        if (!current()) return;
        const code = e instanceof ApiError ? e.code : 'error';
        setProblem(REFUSED[code] ?? 'Couldn’t start connecting. Try again in a moment.');
        setStep('failed');
      },
    });
  };

  const cancel = () => {
    act.mutate({ slug: target.slug, action: 'cancel' });
    onClose();
  };

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        accessibilityLabel="Close"
        className={cn(
          'flex-1 bg-black/50',
          phone ? 'justify-end' : 'items-center justify-center p-6',
        )}
      >
        <Pressable
          // Taps inside the card stay inside it.
          onPress={() => {}}
          className={cn(
            'w-full gap-5 border border-line bg-surface p-6',
            phone ? 'rounded-t-[28px] pb-10' : 'max-w-[440px] rounded-[24px]',
          )}
        >
          <View className="flex-row items-start justify-between">
            <LogoTile slug={target.slug} name={target.name} uri={target.logo} size={52} />
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={10}
              className="h-9 w-9 items-center justify-center rounded-full bg-tab-card active:opacity-70"
            >
              <X size={16} color="#A3A3A3" />
            </Pressable>
          </View>

          {step === 'intro' || step === 'starting' ? (
            <>
              <View className="gap-2">
                <Text className="font-sans-semibold text-[22px] leading-7 text-ink">
                  {target.reconnect ? 'Reconnect' : 'Connect'} {target.name}
                </Text>
                <Text className="text-[15px] leading-6 text-muted">
                  {open
                    ? `${target.name} needs no sign-in: your agent can read it as soon as you connect.`
                    : `${who}’s own sign-in page opens in a new tab. Sign in and allow access there, then come back: this updates by itself.`}
                </Text>
              </View>
              <View className="gap-2.5 rounded-tile bg-tab-card p-4">
                {open ? null : <Row icon={ShieldCheck} text="Rusuban never sees your password." />}
                <Row
                  icon={Check}
                  text={`Your agent can read ${target.name} and tell you what’s new.`}
                />
                <Row icon={Check} text="Anything it would change or send waits for your OK." />
              </View>
              <View className="gap-2">
                <Button size="lg" onPress={begin} disabled={step === 'starting'}>
                  {step === 'starting' ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
                  <Text>
                    {step === 'starting'
                      ? open
                        ? 'Connecting…'
                        : 'Opening the sign-in…'
                      : open
                        ? `Connect ${target.name}`
                        : `Continue to ${who}`}
                  </Text>
                </Button>
                <Button size="lg" variant="ghost" onPress={onClose}>
                  <Text>Not now</Text>
                </Button>
              </View>
            </>
          ) : null}

          {step === 'waiting' ? (
            <>
              <View className="gap-2">
                <View className="flex-row items-center gap-2.5">
                  <ActivityIndicator size="small" color="#097BFF" />
                  <Text className="font-sans-semibold text-[20px] leading-7 text-ink">
                    Waiting for you to sign in
                  </Text>
                </View>
                <Text className="text-[15px] leading-6 text-muted">
                  Finish on {who}’s page in the other tab. When you allow access, {target.name}{' '}
                  connects here on its own.
                </Text>
              </View>
              <View className="gap-2">
                {redirect ? (
                  <Button size="lg" variant="outline" onPress={() => signInOpener().go(redirect)}>
                    <ExternalLink size={16} color="#097BFF" />
                    <Text>Open the sign-in again</Text>
                  </Button>
                ) : null}
                <Button size="lg" variant="ghost" onPress={cancel}>
                  <Text>Cancel</Text>
                </Button>
              </View>
            </>
          ) : null}

          {step === 'connected' ? (
            <>
              <View className="gap-2">
                <View className="flex-row items-center gap-2.5">
                  <View className="h-7 w-7 items-center justify-center rounded-full bg-success">
                    <Check size={16} color="#FFFFFF" strokeWidth={2.8} />
                  </View>
                  <Text className="font-sans-semibold text-[22px] leading-7 text-ink">
                    {target.name} is connected
                  </Text>
                </View>
                <Text className="text-[15px] leading-6 text-muted">
                  Ask your agent about it in chat, or ask it to do something there (it waits for
                  your OK).{' '}
                  {/^(gmail|googlecalendar|googledrive)$/.test(target.slug)
                    ? `What’s new in ${target.name} shows up in your Inbox.`
                    : `If ${target.name} has something to watch, what’s new shows up in your Inbox.`}
                </Text>
              </View>
              <Button size="lg" onPress={onClose}>
                <Text>Done</Text>
              </Button>
            </>
          ) : null}

          {step === 'failed' ? (
            <>
              <View className="gap-2">
                <View className="flex-row items-center gap-2.5">
                  <TriangleAlert size={20} color="#FC9C06" />
                  <Text className="font-sans-semibold text-[20px] leading-7 text-ink">
                    {target.name} didn’t connect
                  </Text>
                </View>
                <Text className="text-[15px] leading-6 text-muted">{problem}</Text>
              </View>
              <View className="gap-2">
                <Button size="lg" onPress={begin}>
                  <Text>Try again</Text>
                </Button>
                <Button size="lg" variant="ghost" onPress={onClose}>
                  <Text>Close</Text>
                </Button>
              </View>
            </>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Row({ icon: Icon, text }: { icon: typeof Check; text: string }) {
  return (
    <View className="flex-row items-start gap-2.5">
      <Icon size={16} color="#097BFF" />
      <Text className="flex-1 text-[14px] leading-5 text-ink">{text}</Text>
    </View>
  );
}
