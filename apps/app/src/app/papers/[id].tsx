import { randomUUID } from 'expo-crypto';
import { openURL } from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowUpRight, ChevronRight, FileText, Upload } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, TextInput, View } from 'react-native';
import { DeleteJobButton } from '@/components/delete-job';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { openDownload } from '@/lib/download';
import { ATTACH_ERROR, AttachError, pickPdf } from '@/lib/files';
import {
  addError,
  type Paper,
  useAddPaper,
  useExportFolder,
  useFolder,
  useKeepInBox,
  useUploadPaper,
} from '@/lib/papers';
import { RequirePaired } from '@/lib/session';
import { useIcon } from '@/lib/theme';

/**
 * A Papers folder: add papers (by DOI, arXiv id, link or title, or a PDF), open each in the
 * reader, ask about them (answers cite the page), make a methods-and-results table, export it
 * all as one PDF, keep it in Box.
 */
export default function FolderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequirePaired>
      <Sheet label="Papers" width={760} action={<DeleteJobButton kind="folder" id={id} />}>
        <FolderBody id={id} />
      </Sheet>
    </RequirePaired>
  );
}

const openLink = (url: string) =>
  Platform.OS === 'web' ? window.open(url, '_blank', 'noopener') : void openURL(url);

/** A new thread about this folder (its chip in the box), sending a starter when given. */
const ask = (folder: string, starter?: string) =>
  router.push({
    pathname: '/chat/[id]',
    params: { id: randomUUID(), folder, ...(starter ? { starter } : {}) },
  });

function FolderBody({ id }: { id: string }) {
  const q = useFolder(id);
  const icon = useIcon();
  const add = useAddPaper(id);
  const upload = useUploadPaper(id);
  const box = useKeepInBox(id);
  const exportPdf = useExportFolder(id);
  const [input, setInput] = useState('');
  const [pickError, setPickError] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Text className="text-[15px] text-danger">Couldn't load this folder.</Text>;
  const { folder, papers } = q.data;
  const waiting = papers.filter((p) => p.status !== 'ready').length;
  const ready = papers.length - waiting;
  const submit = () => {
    const v = input.trim();
    if (v.length < 3 || add.isPending) return;
    add.mutate(v, { onSuccess: () => setInput('') });
  };
  const choose = async (paperId?: string) => {
    setPickError(null);
    try {
      const file = await pickPdf();
      if (file) upload.mutate({ file, paperId });
    } catch (err) {
      setPickError(ATTACH_ERROR[err instanceof AttachError ? err.code : 'failed'] ?? null);
    }
  };
  const boxRefused =
    box.error instanceof ApiError && box.error.code === 'app'
      ? 'Box isn’t connected. Connect it under You → Apps.'
      : box.isError
        ? 'Couldn’t copy it to Box. Try again.'
        : null;
  const uploadError = upload.isError
    ? upload.error instanceof ApiError
      ? (upload.error.detail ?? 'Couldn’t add that PDF.')
      : 'Couldn’t add that PDF.'
    : pickError;

  return (
    <View className="gap-5">
      <View className="gap-1">
        <Text className="font-sans-medium text-[22px] leading-7 text-ink">{folder.name}</Text>
        <Text className="text-[13px] text-muted">
          {papers.length} paper{papers.length === 1 ? '' : 's'}
          {waiting ? ` · ${waiting} need${waiting === 1 ? 's' : ''} its PDF` : ''}
          {folder.provider === 'box' ? ' · kept in Box' : ''}
        </Text>
      </View>

      {ready ? (
        <View className="flex-row flex-wrap gap-2">
          <Action label="Ask about these papers" primary onPress={() => ask(id)} />
          <Action label="Methods & results" onPress={() => ask(id, 'paper_methods')} />
          <Action label="Summarise" onPress={() => ask(id, 'paper_summary')} />
          <Action
            label="Find more"
            onPress={() => router.push({ pathname: '/papers/more', params: { id } })}
          />
          <Action
            label={exportPdf.isPending ? 'Preparing…' : 'Export PDF'}
            onPress={() =>
              exportPdf.mutate(undefined, { onSuccess: (url) => void openDownload(url) })
            }
          />
          {folder.provider === 'box' && folder.remoteFolderId ? (
            <Pressable
              onPress={() => openLink(`https://app.box.com/folder/${folder.remoteFolderId}`)}
              accessibilityRole="link"
              className="flex-row items-center gap-1.5 rounded-xl bg-tab-card px-4 py-2.5 active:opacity-80"
            >
              <Text className="font-sans-medium text-[14px] text-ink">Open in Box</Text>
              <ArrowUpRight size={14} color={icon.muted} />
            </Pressable>
          ) : (
            <Action
              label={box.isPending ? 'Copying…' : 'Keep in Box'}
              onPress={() => box.mutate()}
            />
          )}
        </View>
      ) : null}
      {boxRefused ? <Text className="text-[13px] text-danger">{boxRefused}</Text> : null}

      <View className="gap-2">
        <View className="flex-row items-center gap-2">
          <TextInput
            value={input}
            onChangeText={setInput}
            onSubmitEditing={submit}
            placeholder="DOI, arXiv id, link or title"
            placeholderTextColor="#A3A3A3"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            accessibilityLabel="Add a paper by its DOI, arXiv id, link or title"
            className="flex-1 rounded-xl border border-line bg-surface px-3.5 py-2.5 font-sans text-[15px] text-ink"
          />
          <Action label={add.isPending ? 'Adding…' : 'Add'} primary onPress={submit} />
        </View>
        <Pressable
          onPress={() => void choose()}
          accessibilityRole="button"
          className="flex-row items-center gap-1.5 self-start rounded-lg px-1 py-1 active:opacity-70"
        >
          <Upload size={14} color={icon.primary} />
          <Text className="text-[14px] text-primary">
            {upload.isPending ? 'Reading the PDF…' : 'Upload a PDF'}
          </Text>
        </Pressable>
        {add.isError ? (
          <Text className="text-[13px] text-danger">{addError(add.error)}</Text>
        ) : add.data?.existed ? (
          <Text className="text-[13px] text-muted">That paper is already here.</Text>
        ) : null}
        {uploadError ? <Text className="text-[13px] text-danger">{uploadError}</Text> : null}
      </View>

      <View className="gap-1 rounded-card border border-line bg-surface p-2">
        {papers.map((p) => (
          <PaperRow
            key={p.id}
            p={p}
            uploading={upload.isPending && upload.variables?.paperId === p.id}
            onUpload={() => void choose(p.id)}
          />
        ))}
        {!papers.length ? (
          <Text className="px-3 py-3 text-[14px] text-muted">
            Add a paper by its DOI, arXiv id or title.
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** "2017 · 15 pages · Vaswani, Shazeer…": the short facts first, so a long author list can't hide them. */
function paperFacts(p: Paper): string {
  return [
    p.year ? String(p.year) : null,
    p.totalPages ? `${p.totalPages} pages` : null,
    p.authors,
    p.addedBy === 'agent' ? 'added by your agent' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function PaperRow({
  p,
  uploading,
  onUpload,
}: {
  p: Paper;
  uploading: boolean;
  onUpload: () => void;
}) {
  const icon = useIcon();
  const ready = p.status === 'ready';
  const body = (
    <>
      <View
        className={cn(
          'h-10 w-10 items-center justify-center rounded-tile',
          ready ? 'bg-primary/10' : 'bg-tab-card',
        )}
      >
        <FileText size={17} color={ready ? icon.primary : icon.muted} />
      </View>
      <View className="flex-1 gap-0.5">
        <Text className="font-sans-medium text-[15px] leading-5 text-ink" numberOfLines={2}>
          {p.title}
        </Text>
        <Text className="text-[13px] text-muted" numberOfLines={1}>
          {paperFacts(p) || '—'}
        </Text>
      </View>
    </>
  );
  // A paper with its PDF opens in the reader; one without asks for it (its own button, not a
  // row that can't be pressed).
  if (ready)
    return (
      <Pressable
        onPress={() => router.push({ pathname: '/paper/[id]', params: { id: p.id } })}
        accessibilityRole="link"
        className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70 web:hover:bg-tab-card"
      >
        {body}
        <ChevronRight size={16} color={icon.muted} />
      </Pressable>
    );
  return (
    <View className="flex-row items-center gap-3 rounded-tile px-3 py-3">
      {body}
      <Pressable
        onPress={onUpload}
        accessibilityRole="button"
        accessibilityLabel={`Upload the PDF of ${p.title}`}
        className="rounded-xl bg-tab-card px-3 py-2 active:opacity-80"
      >
        <Text className="font-sans-medium text-[13px] text-ink">
          {uploading ? 'Reading…' : 'Upload the PDF'}
        </Text>
      </Pressable>
    </View>
  );
}
