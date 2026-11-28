import { router, useLocalSearchParams } from 'expo-router';
import { GitBranch, Settings2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { OwnAgentOnly } from '@/components/conditions';
import { LogoTile } from '@/components/logo-tile';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { ENGINE_LABEL, useCodeSetup, useNewCodeTask } from '@/lib/code';
import { RequirePaired } from '@/lib/session';

/** A new code task: pick one of your repos, say what to change. */
export default function NewCodeTaskScreen() {
  return (
    <RequirePaired>
      <Sheet label="New code task">
        <OwnAgentOnly where="code">
          <NewTask />
        </OwnAgentOnly>
      </Sheet>
    </RequirePaired>
  );
}

function NewTask() {
  const params = useLocalSearchParams<{ repo?: string }>();
  const setup = useCodeSetup();
  const create = useNewCodeTask();
  const repos = setup.data?.repos ?? [];
  const [repo, setRepo] = useState<string | null>(params.repo ?? null);
  const [task, setTask] = useState('');
  const [branch, setBranch] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const chosen = repo ?? repos[0] ?? null;
  const choice = setup.data?.choice;
  const field =
    'rounded-xl border border-line bg-surface px-3.5 py-3 font-sans text-[15px] text-ink';

  return (
    <View className="gap-5">
      <Text className="font-sans-medium text-[26px] leading-8 text-muted">
        What should change,{' '}
        <Text className="font-sans-medium text-[26px] leading-8 text-ink">and where?</Text>
      </Text>

      {setup.data && !repos.length ? (
        <View className="gap-3 rounded-tile bg-orange/15 p-4">
          <Text className="text-[14px] leading-5 text-ink">
            Pick the repos Rusuban may work on first. Code tasks only ever touch those.
          </Text>
          <View className="flex-row">
            <Action label="Pick repos" primary onPress={() => router.replace('/code/setup')} />
          </View>
        </View>
      ) : null}

      {repos.length ? (
        <View className="gap-2">
          <Text className="text-[13px] text-muted">Repo</Text>
          <View className="flex-row flex-wrap gap-2">
            {repos.map((r) => (
              <Pressable
                key={r}
                onPress={() => setRepo(r)}
                className={cn(
                  'flex-row items-center gap-2 rounded-full border px-3 py-1.5',
                  chosen === r ? 'border-primary bg-primary/10' : 'border-line bg-surface',
                )}
              >
                <LogoTile slug="github" name="GitHub" size={20} className="border-0" />
                <Text className={cn('text-[14px]', chosen === r ? 'text-primary' : 'text-ink')}>
                  {r}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <View className="gap-2">
        <Text className="text-[13px] text-muted">Task</Text>
        <TextInput
          value={task}
          onChangeText={setTask}
          multiline
          placeholder="e.g. Add rate limiting to /api/login: 5 tries a minute per IP, with a test."
          placeholderTextColor="#A3A3A3"
          className={cn(field, 'min-h-[120px]')}
          textAlignVertical="top"
        />
      </View>

      {advanced ? (
        <View className="gap-2">
          <Text className="text-[13px] text-muted">Base branch (default branch if empty)</Text>
          <View className="flex-row items-center gap-2">
            <GitBranch size={16} color="#A3A3A3" />
            <TextInput
              value={branch}
              onChangeText={setBranch}
              placeholder="main"
              placeholderTextColor="#A3A3A3"
              autoCapitalize="none"
              className={cn(field, 'flex-1')}
            />
          </View>
        </View>
      ) : (
        <Pressable
          onPress={() => setAdvanced(true)}
          className="flex-row items-center gap-1.5 self-start"
        >
          <GitBranch size={14} color="#A3A3A3" />
          <Text className="text-[13px] text-muted">Use another base branch</Text>
        </Pressable>
      )}

      {choice ? (
        <Pressable
          onPress={() => router.push('/code/setup')}
          className="flex-row items-center gap-2 self-start rounded-full bg-tab-card px-3 py-1.5"
        >
          <Settings2 size={13} color="#A3A3A3" />
          <Text className="text-[13px] text-muted">
            Runs with {ENGINE_LABEL[choice.engine]} ·{' '}
            {choice.auth === 'chatgpt' ? 'your ChatGPT plan' : 'API key'}
          </Text>
        </Pressable>
      ) : null}

      {create.isError ? (
        <Text className="text-[13px] leading-5 text-danger">
          {create.error instanceof ApiError && create.error.code.length > 12
            ? create.error.code
            : 'Couldn’t start it. Check the repo and try again.'}
        </Text>
      ) : null}

      <View className="flex-row">
        <Action
          label={create.isPending ? 'Starting…' : 'Start'}
          primary
          disabled={!chosen || task.trim().length < 5 || create.isPending}
          onPress={() =>
            chosen &&
            create.mutate(
              {
                repo: chosen,
                task: task.trim(),
                ...(branch.trim() ? { branch: branch.trim() } : {}),
              },
              {
                onSuccess: (t) => router.replace({ pathname: '/code/[id]', params: { id: t.id } }),
              },
            )
          }
        />
      </View>
      <Text className="text-[12px] leading-5 text-muted">
        The coding agent works on a copy in your sandboxed workshop. Nothing reaches GitHub until
        you approve the pull request.
      </Text>
    </View>
  );
}
