import { router } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDatasets, useNewMiniApp } from '@/lib/code';
import { RequirePaired } from '@/lib/session';

/** A new mini-app (PLAN C10): what it should show and which of your data it may see. */
export default function NewMiniAppScreen() {
  return (
    <RequirePaired>
      <Sheet label="New mini-app">
        <NewApp />
      </Sheet>
    </RequirePaired>
  );
}

function NewApp() {
  const sets = useDatasets();
  const create = useNewMiniApp();
  const [title, setTitle] = useState('');
  const [want, setWant] = useState('');
  const [scopes, setScopes] = useState<string[]>([]);
  const field =
    'rounded-xl border border-line bg-surface px-3.5 py-3 font-sans text-[15px] text-ink';
  const toggle = (name: string) =>
    setScopes((s) => (s.includes(name) ? s.filter((x) => x !== name) : [...s, name]));

  return (
    <View className="gap-5">
      <Text className="font-sans-medium text-[26px] leading-8 text-muted">
        A small app,{' '}
        <Text className="font-sans-medium text-[26px] leading-8 text-ink">from your own data</Text>
      </Text>
      <View className="gap-2">
        <Text className="text-[13px] text-muted">Name</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Money recovered"
          placeholderTextColor="#A3A3A3"
          className={field}
        />
      </View>
      <View className="gap-2">
        <Text className="text-[13px] text-muted">What it should show</Text>
        <TextInput
          value={want}
          onChangeText={setWant}
          multiline
          textAlignVertical="top"
          placeholder="A dashboard of money recovered this month: the total, each merchant as a bar, and what's still open."
          placeholderTextColor="#A3A3A3"
          className={cn(field, 'min-h-[110px]')}
        />
      </View>
      <View className="gap-2">
        <Text className="text-[13px] text-muted">It may see</Text>
        {(sets.data?.items ?? []).map((d) => {
          const on = scopes.includes(d.name);
          return (
            <Pressable
              key={d.name}
              onPress={() => toggle(d.name)}
              className={cn(
                'flex-row items-center gap-3 rounded-tile border bg-surface px-4 py-3',
                on ? 'border-primary' : 'border-line',
              )}
            >
              <View
                className={cn(
                  'h-5 w-5 items-center justify-center rounded-[6px] border',
                  on ? 'border-primary bg-primary' : 'border-line',
                )}
              >
                {on ? <Check size={12} color="#FFFFFF" strokeWidth={3} /> : null}
              </View>
              <Text className="flex-1 text-[14px] leading-5 text-ink">{d.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {create.isError ? (
        <Text className="text-[13px] text-danger">
          {create.error instanceof ApiError && create.error.code.length > 12
            ? create.error.code
            : 'Couldn’t start the build. Try again.'}
        </Text>
      ) : null}
      <View className="flex-row">
        <Action
          label={create.isPending ? 'Starting…' : 'Build it'}
          primary
          disabled={
            title.trim().length < 2 || want.trim().length < 5 || !scopes.length || create.isPending
          }
          onPress={() =>
            create.mutate(
              { title: title.trim(), want: want.trim(), scopes },
              {
                onSuccess: (a) =>
                  router.replace({ pathname: '/mini-app/[id]', params: { id: a.id } }),
              },
            )
          }
        />
      </View>
      <Text className="text-[12px] leading-5 text-muted">
        It’s built in your sandboxed workshop from the shape of the data only, never the data
        itself. It goes live after you approve it, runs with no network, and only reads.
      </Text>
    </View>
  );
}
