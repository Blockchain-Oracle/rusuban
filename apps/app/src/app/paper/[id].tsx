import { useLocalSearchParams } from 'expo-router';
import { ArrowUpRight } from 'lucide-react-native';
import { Pressable, useColorScheme, View } from 'react-native';
import { DeleteJobButton } from '@/components/delete-job';
import { PdfFrame } from '@/components/pdf-frame';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { openDownload } from '@/lib/download';
import { usePaper, usePaperLink } from '@/lib/papers';
import { RequirePaired } from '@/lib/session';
import { useIcon } from '@/lib/theme';

/**
 * One paper in the reader: its PDF opened at `?page=N` (where a citation pointed), with its
 * title and record above, Open PDF, and Delete. A paper without a free copy asks for its PDF on
 * its folder's page.
 */
export default function PaperScreen() {
  const { id } = useLocalSearchParams<{ id: string; page?: string }>();
  return (
    <RequirePaired>
      <Sheet
        label="Paper"
        width={980}
        scroll={false}
        action={<DeleteJobButton kind="paper" id={id} />}
      >
        <PaperBody id={id} />
      </Sheet>
    </RequirePaired>
  );
}

function PaperBody({ id }: { id: string }) {
  const { page } = useLocalSearchParams<{ page?: string }>();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const icon = useIcon();
  const q = usePaper(id);
  const ready = q.data?.paper.status === 'ready';
  const link = usePaperLink(id, ready);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Text className="text-[15px] text-danger">Couldn't load this paper.</Text>;
  const { paper } = q.data;
  const at = Math.max(1, Number(page) || 1);
  return (
    <View className="flex-1 gap-3">
      <View className="gap-1">
        <Text className="font-sans-medium text-[20px] leading-7 text-ink" numberOfLines={2}>
          {paper.title}
        </Text>
        <Text className="text-[13px] text-muted" numberOfLines={1}>
          {[paper.year, paper.totalPages ? `${paper.totalPages} pages` : null, paper.authors]
            .filter(Boolean)
            .join(' · ') || '—'}
        </Text>
      </View>
      {ready ? (
        <>
          <View className="flex-row flex-wrap items-center gap-2">
            {link.data ? (
              <Pressable
                onPress={() => link.data && void openDownload(link.data.pdf)}
                accessibilityRole="link"
                className="flex-row items-center gap-1.5 rounded-xl bg-tab-card px-3.5 py-2 active:opacity-80"
              >
                <Text className="font-sans-medium text-[13px] text-ink">Open PDF</Text>
                <ArrowUpRight size={13} color={icon.muted} />
              </Pressable>
            ) : null}
            {paper.url ? (
              <Pressable
                onPress={() => paper.url && void openDownload(paper.url)}
                accessibilityRole="link"
                className="flex-row items-center gap-1.5 rounded-xl bg-tab-card px-3.5 py-2 active:opacity-80"
              >
                <Text className="font-sans-medium text-[13px] text-ink">Publisher’s page</Text>
                <ArrowUpRight size={13} color={icon.muted} />
              </Pressable>
            ) : null}
          </View>
          <View className="min-h-[420px] flex-1">
            {link.data ? (
              <PdfFrame
                url={`${link.data.viewer}?page=${at}&theme=${scheme}`}
                title={paper.title}
              />
            ) : link.isError ? (
              <View className="gap-3">
                <Text className="text-[14px] text-danger">Couldn’t open the PDF.</Text>
                <Action label="Try again" onPress={() => void link.refetch()} />
              </View>
            ) : (
              <Loading />
            )}
          </View>
        </>
      ) : (
        <Text className="text-[14px] text-muted">
          No free copy was found. Upload its PDF on the folder’s page.
        </Text>
      )}
    </View>
  );
}
