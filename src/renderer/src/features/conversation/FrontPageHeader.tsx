import { Button } from "@openbot/ui";
import { threadStatusLabel } from "@openbot/ui/features/conversation/threads/ThreadStatusMark";
import { MAIN_THREAD_ID } from "@openbot/ui/features/conversation/threads/thread-types";
import { useText } from "@openbot/ui/text";
import { Show } from "solid-js";
import type { ConversationProps } from "./conversation-types";
import { FrontPageStrip, type FrontPageDestination } from "./FrontPageStrip";

export function createFrontPageHeader(props: ConversationProps) {
  const { t } = useText();
  const source = () => props.frontPage;
  const parent = () => props.channel?.parentId ?? props.channel?.id;
  const pin = () => {
    const data = source();
    const id = data?.configured();
    return data && id && props.server?.id === data.serverId() ? data.agent(id) : undefined;
  };
  const owner = () => props.agent?.id;
  const same = () => Boolean(pin() && !parent() && pin()?.id === owner());
  const enabled = () => {
    const data = source();
    const id = parent();
    return Boolean(pin() && props.threads && data?.ready() && props.server?.id === data.serverId() &&
      (id ? data.channel(id) : owner() && data.agent(owner() ?? "")));
  };
  const setting = () => {
    const data = source();
    if (!data?.ready() || props.server?.id !== data.serverId()) return;
    if (pin()) return { label: t("conversation.frontPage.disable"), toggle: () => data.configure(null) };
    const id = owner();
    const current = id && data.agent(id);
    return current && !parent()
      ? { label: t("conversation.frontPage.enable", { name: current.name }), toggle: () => data.configure(id ?? null) }
      : undefined;
  };
  const scope = () => JSON.stringify([source()?.context(), parent(), owner(), pin()?.id, props.threads?.header.activeId]);
  function destination(key: string): FrontPageDestination | undefined {
    const data = source();
    const header = props.threads?.header;
    if (!data || !header || !enabled()) return;
    if (key === "pin" || (key === "title" && !parent())) {
      const id = key === "pin" ? pin()?.id : owner();
      const agent = id && data.agent(id);
      if (!id || !agent) return;
      return {
        title: agent.name, author: agent.name,
        watchKey: data.mainTurn(id) ?? "",
        watch: (update) => data.watchMain(id, update),
        state: data.mainTurn(id) ? t("sidebar.state.working") : t("conversation.frontPage.idle"),
        current: !parent() && owner() === id && header.activeId === MAIN_THREAD_ID,
        open: () => {
          if (!parent() && owner() === id) header.onOpen(MAIN_THREAD_ID);
          else props.onSelectAgent(id, MAIN_THREAD_ID);
        },
      };
    }
    const group = parent();
    const id = key === "title" ? group : key.slice(4);
    if (!id || (key !== "title" && !key.startsWith("tab:"))) return;
    const item = key === "title" ? undefined : header.tabs.find((tab) => tab.id === id);
    if (key !== "title" && !item) return;
    const channel = group ? data.channel(group) : undefined;
    const agentId = owner();
    const task = !group && agentId ? data.task(agentId, id) : undefined;
    const side = group && item ? data.channelThread(group, id) : undefined;
    if (group && (!channel || (item && item.kind !== "draft" && !side))) return;
    const channelWorking = channel && (item ? side?.activeTasks : channel.activeTasks);
    if (!group && !task && item?.kind !== "draft" && item?.kind !== "archived") return;
    const tabId = key === "title" ? MAIN_THREAD_ID : id;
    return {
      title: item?.title ?? channel?.name ?? "",
      author: channel?.name ?? props.agent?.name ?? "",
      state: item ? threadStatusLabel(item.status, t) || t("conversation.frontPage.idle") : channel?.activeTasks ? t("sidebar.state.working") : t("conversation.frontPage.idle"),
      current: header.activeId === tabId,
      line: !group && agentId ? data.taskLine(agentId, id) : undefined,
      watchKey: group ? String(channelWorking ?? 0) : task?.activeTurnId ?? "",
      accepts: channel ? (line) => channel.members.some((member) => member.agentId === line.ownerId) : undefined,
      watch: group && channelWorking === 1 ? (update) => data.watchChannel(group, id, update) :
        task && agentId ? () => { data.loadTask(agentId, id); } : undefined,
      open: () => header.onOpen(tabId),
    };
  }
  const open = (key: string) => destination(key)?.open();
  return {
    enabled, setting, same, openTitle: () => open("title"),
    leading: () => (
      <Show when={enabled() && !same()}>
        <Button class="front-page-pin no-drag" data-front-pin="" variant="ghost" size="sm"
          onClick={() => open("pin")}>
          <span aria-hidden="true">✦</span> {pin()?.name}
        </Button>
      </Show>
    ),
    strip: () => (
      <Show when={enabled()}>
        <FrontPageStrip scope={scope()} resolve={destination} open={open} />
      </Show>
    ),
  };
}
