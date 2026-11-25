import { Redirect } from 'expo-router';
import { TabList, TabSlot, Tabs, TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui';
import { Briefcase, CheckCircle2, Home, MessageSquare, UserRound } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { AgentPill } from '@/components/agent-pill';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { Text } from '@/components/ui/text';
import { usePendingApprovals } from '@/lib/approvals';
import { cn } from '@/lib/cn';
import { today } from '@/lib/format';
import { useMoney } from '@/lib/money';
import { useSession } from '@/lib/session';

/**
 * The web app is the ChronoTask platform layout (PLAN §6): left sidebar with the mark and GENERAL
 * nav with counts, a top bar with the date and the agent pill, content on the dotted canvas.
 */
export default function WebTabsLayout() {
  const { status } = useSession();
  if (status === 'loading') return <View className="flex-1 bg-canvas" />;
  if (status === 'unpaired') return <Redirect href="/welcome" />;
  return <Shell />;
}

function Shell() {
  const pending = usePendingApprovals().data?.items.length ?? 0;
  const openCases = useMoney().data?.openCount ?? 0;
  return (
    // expo-router/ui components are not NativeWind-registered: layout goes through style.
    <Tabs style={{ flex: 1, flexDirection: 'row' }}>
      <View className="w-[248px] gap-6 border-r border-line bg-surface px-4 py-6">
        <View className="flex-row items-center gap-3 px-2">
          <Mark size={32} />
          <Text className="font-sans-semibold text-[18px] text-ink">Rusuban</Text>
        </View>
        <Text className="px-3 text-[11px] uppercase tracking-[1.5px] text-muted">General</Text>
        <TabList className="gap-1" style={{ flexDirection: 'column' }}>
          <TabTrigger name="index" href="/" asChild>
            <NavItem icon={Home} label="Home" />
          </TabTrigger>
          <TabTrigger name="chat" href="/chat" asChild>
            <NavItem icon={MessageSquare} label="Chat" />
          </TabTrigger>
          <TabTrigger name="approvals" href="/approvals" asChild>
            <NavItem icon={CheckCircle2} label="Approvals" count={pending} />
          </TabTrigger>
          <TabTrigger name="jobs" href="/jobs" asChild>
            <NavItem icon={Briefcase} label="Jobs" count={openCases} />
          </TabTrigger>
          <TabTrigger name="you" href="/you" asChild>
            <NavItem icon={UserRound} label="You" />
          </TabTrigger>
        </TabList>
      </View>
      <View className="flex-1 bg-canvas">
        <View className="h-16 flex-row items-center justify-between border-b border-line bg-surface px-8">
          <Text className="text-[14px] text-muted">{today()}</Text>
          <AgentPill state="awake" />
        </View>
        <DottedCanvas>
          <TabSlot style={{ flex: 1 }} />
        </DottedCanvas>
      </View>
    </Tabs>
  );
}

type NavItemProps = TabTriggerSlotProps & { icon: typeof Home; label: string; count?: number };

/** React 19: the ref TabTrigger passes (asChild) arrives as an ordinary prop and is spread on. */
function NavItem({ icon: Icon, label, count, isFocused, ref, ...props }: NavItemProps) {
  return (
    // expo-router types the slot ref against the older View type; the element is the same.
    <Pressable
      ref={ref as never}
      {...props}
      className={cn(
        'flex-row items-center gap-3 rounded-xl px-3 py-2.5',
        isFocused && 'bg-tab-card',
      )}
    >
      <Icon size={18} color={isFocused ? '#097BFF' : '#A3A3A3'} />
      <Text
        className={cn('flex-1 text-[15px]', isFocused ? 'font-sans-medium text-ink' : 'text-muted')}
      >
        {label}
      </Text>
      {count ? (
        <View className="min-w-[22px] items-center rounded-md bg-primary px-1.5 py-0.5">
          <Text className="font-sans-medium text-[12px] text-primary-ink">{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
