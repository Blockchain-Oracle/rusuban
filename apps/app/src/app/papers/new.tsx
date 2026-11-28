import { router } from 'expo-router';
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { useCreateFolder } from '@/lib/papers';
import { RequirePaired } from '@/lib/session';

/** A new Papers folder: its name, then its page (where papers are added). */
export default function NewFolderScreen() {
  return (
    <RequirePaired>
      <Sheet label="New folder" width={480}>
        <NewFolder />
      </Sheet>
    </RequirePaired>
  );
}

function NewFolder() {
  const [name, setName] = useState('');
  const create = useCreateFolder();
  const submit = () => {
    const v = name.trim();
    if (!v || create.isPending) return;
    create.mutate(v, {
      onSuccess: (r) => router.replace({ pathname: '/papers/[id]', params: { id: r.folder.id } }),
    });
  };
  return (
    <View className="gap-4">
      <Text className="font-sans-medium text-[20px] leading-7 text-ink">Name the folder</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        onSubmitEditing={submit}
        autoFocus
        placeholder="Thesis chapter 2, sleep studies…"
        placeholderTextColor="#A3A3A3"
        returnKeyType="done"
        accessibilityLabel="Folder name"
        className="rounded-xl border border-line bg-surface px-3.5 py-2.5 font-sans text-[15px] text-ink"
      />
      {create.isError ? (
        <Text className="text-[13px] text-danger">Couldn’t make it. Try again.</Text>
      ) : null}
      <Action label={create.isPending ? 'Making…' : 'Make folder'} primary onPress={submit} />
    </View>
  );
}
