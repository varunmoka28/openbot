import type { ChannelPage, ConversationSnapshot } from "@openbot/contracts/ipc";
import { createSignal, onSettled } from "solid-js";
import { useTurns } from "../../turns";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentThreads } from "../agent-threads/agent-threads-context";
import { useAgents } from "../agents/agents-context";
import { useChannels } from "../channels/channels-context";
import { useServerScope } from "../servers/server-scope";
import { useServers } from "../servers/servers-context";
import { conversationPort } from "./conversation-port";

export interface FrontPageLine {
  author: string;
  ownerId: string;
  text: string;
}

export function createFrontPageSource(account: () => string) {
  const { activeServer } = useServers();
  const scope = useServerScope();
  const { agentList } = useAgents();
  const { canChat } = useAgentThreads();
  const { activeTurns } = useTurns();
  const tasks = useAgentTasks();
  const channels = useChannels();
  const [revision, setRevision] = createSignal(0);
  const changed = () => setRevision((value) => value + 1);
  onSettled(() => {
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  });
  const ready = () => scope.loaded() && activeServer()?.state === "online";
  const key = () => JSON.stringify(["front-page-v1", account(), activeServer()?.id]);
  const context = () => JSON.stringify([key(), activeServer()?.connectionSequence, ready()]);
  const configured = () => {
    revision();
    try { return localStorage.getItem(key()); } catch { return null; }
  };
  const agent = (id: string) => ready() && canChat(id) ? agentList().find((item) => item.id === id) : undefined;
  const serverId = () => activeServer()?.id;
  const channel = (id: string) => ready() ? channels.state.channels.find((item) => item.id === id) : undefined;
  const task = (agentId: string, id: string) => agent(agentId) && tasks.snapshot(agentId)?.tasks.find(
    (entry) => entry.id === id && entry.agentId === agentId && entry.state !== "closed",
  );
  function watchMain(id: string, update: (line?: FrontPageLine) => void) {
    const server = activeServer()?.id;
    const bound = context();
    const owner = agent(id);
    const thread = owner?.threadId;
    const turn = activeTurns()[id];
    if (!server || !owner || !turn || !thread) return;
    let live = true;
    let revision = -1;
    let generation = 0;
    const allowed = () => live && context() === bound && agent(id)?.threadId === thread && activeTurns()[id] === turn;
    const accept = (snapshot: ConversationSnapshot) => {
      if (!allowed() || snapshot.agentId !== id || snapshot.threadId !== thread || snapshot.revision < revision) return;
      revision = snapshot.revision;
      const row = snapshot.activeTurnId === turn && snapshot.messages.find((item) =>
        item.id === `${turn}:plan` && item.turnId === turn && item.itemType === "plan" &&
        item.author === "assistant" && !item.senderAgentId && item.status === "streaming"
      );
      const text = row && row.plan?.currentTaskLine;
      update(text ? { author: owner.name, ownerId: id, text } : undefined);
    };
    const port = conversationPort().agent;
    const read = () => {
      const request = ++generation;
      update();
      void port.readConversationPage({ agentId: id, anchor: { type: "latest" } }, server).then((page) => {
        if (request === generation) accept(page);
      }, () => {});
    };
    const stop = port.onScopedEvent(({ serverId, event }) => {
      if (serverId !== server || !allowed()) return;
      if (event.type === "conversation") accept(event.snapshot);
      if (event.type === "conversation-invalidated" && event.agentId === id && event.revision > revision) {
        revision = event.revision;
        read();
      }
      if (event.type === "conversation-page" && event.page.agentId === id) accept(event.page);
    });
    read();
    return () => { live = false; stop(); };
  }
  function taskLine(agentId: string, id: string) {
    const entry = task(agentId, id);
    const snapshot = tasks.conversation(id);
    if (!entry?.activeTurnId || entry.state !== "running" || snapshot?.agentId !== agentId ||
        snapshot.threadId !== entry.threadId || snapshot.activeTurnId !== entry.activeTurnId) return undefined;
    const turn = entry.activeTurnId;
    return snapshot.messages.find((row) => row.id === `${turn}:plan` && row.turnId === turn &&
      row.author === "assistant" && row.itemType === "plan" && row.status === "streaming")?.plan?.currentTaskLine;
  }
  function channelLine(page: ChannelPage, parent: string, id: string): FrontPageLine | undefined {
    if (!channel(parent) || page.channel.id !== id || page.channel.archived ||
        (page.channel.parentChannelId ?? id) !== parent) return;
    const active = page.tasks.filter((item) => item.state === "running");
    const entry = active.length === 1 ? active[0] : undefined;
    if (!entry?.activeTurnId || entry.channelId !== id || !entry.ownerAgentId ||
        !page.channel.members.some((item) => item.agentId === entry.ownerAgentId)) return;
    const turn = entry.activeTurnId;
    const row = page.messages.findLast((item) => item.channelId === id && !item.superseded &&
      item.taskId === entry.id && item.author.kind === "agent" && item.author.id === entry.ownerAgentId &&
      item.message.id === `${turn}:plan` && item.message.turnId === turn && item.message.author === "assistant" &&
      item.message.status === "streaming" && item.message.itemType === "plan");
    const text = row?.message.plan?.currentTaskLine;
    return row && text ? { author: row.author.name, ownerId: row.author.id, text } : undefined;
  }
  return {
    ready, serverId, context, configured, agent, channel, watchMain, taskLine,
    channelThread: (parent: string, id: string) =>
      channels.state.threads.find((thread) => thread.parentChannelId === parent && thread.id === id),
    mainTurn: (id: string) => agent(id) && activeTurns()[id],
    task,
    loadTask: (agentId: string, id: string) => {
      if (task(agentId, id)?.activeTurnId) tasks.openTask(agentId, id, false);
    },
    configure: (id: string | null) => {
      if (id && !agent(id)) return;
      if (id) localStorage.setItem(key(), id);
      else localStorage.removeItem(key());
      changed();
    },
    watchChannel(parent: string, id: string, update: (line?: FrontPageLine) => void) {
      const bound = context();
      const server = activeServer()?.id;
      let generation = 0;
      const allowed = () => server && bound === context() && channel(parent) &&
        (id === parent || channels.parentOf(id) === parent);
      const read = () => {
        const request = ++generation;
        update();
        if (!server || !allowed()) return;
        void channels.port().agent.readChannel({ channelId: id }, server).then((page) => {
          if (request === generation && allowed()) update(channelLine(page, parent, id));
        }, () => {});
      };
      const stop = channels.onChange((target) => {
        if (target === null || target === id || target === parent) read();
      });
      const stopAccess = conversationPort().agent.onScopedEvent((scoped) => {
        if (scoped.serverId === server && (scoped.event.type === "agent-access-changed" ||
            scoped.event.type === "hidden-agents-changed")) read();
      });
      read();
      return () => { generation++; stopAccess(); stop(); };
    },
  };
}

export type FrontPageSource = ReturnType<typeof createFrontPageSource>;
