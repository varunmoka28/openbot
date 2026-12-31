import { type ChannelPage, type ConversationSnapshot, isAgentAnswer } from "@openbot/contracts/ipc";
import { shownTurnProgress } from "@openbot/team-client/turn-progress";
import { currentText } from "@openbot/ui/text";
import { createSignal, onSettled } from "solid-js";
import { useTurns } from "../../turns";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentThreads } from "../agent-threads/agent-threads-context";
import { taskWaitsFor } from "../agent-threads/conversation-threads";
import { useAgents } from "../agents/agents-context";
import { useChannels } from "../channels/channels-context";
import { useServerScope } from "../servers/server-scope";
import { useServers } from "../servers/servers-context";
import { conversationPort } from "./conversation-port";
import { type FrontPageBrief, frontPageBrief, openTurn } from "./front-page-brief";
import { pacedRead } from "./front-page-reads";
import { createLiveText, withLiveText } from "./live-text";

export interface FrontPageLine extends FrontPageBrief {
  author: string;
  ownerId: string;
}

const stepText = (text?: string | null) => (text?.trim() ? currentText().sourceText(text.trim()) : undefined);

export function createFrontPageSource(account: () => string) {
  const { activeServer } = useServers();
  const scope = useServerScope();
  const { agentList } = useAgents();
  const { canChat } = useAgentThreads();
  const { activeTurns, approvals, pendingPrompts, turnProgress } = useTurns();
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
    try {
      return localStorage.getItem(key());
    } catch {
      return null;
    }
  };
  const agent = (id: string) => (ready() && canChat(id) ? agentList().find((item) => item.id === id) : undefined);
  const serverId = () => activeServer()?.id;
  const channel = (id: string) => (ready() ? channels.state.channels.find((item) => item.id === id) : undefined);
  const task = (agentId: string, id: string) =>
    agent(agentId) &&
    tasks
      .snapshot(agentId)
      ?.tasks.find((entry) => entry.id === id && entry.agentId === agentId && entry.state !== "closed");
  function watchMain(id: string, update: (line?: FrontPageLine) => void) {
    const server = activeServer()?.id;
    const bound = context();
    const owner = agent(id);
    const thread = owner?.threadId;
    if (!server || !owner || !thread) return;
    let live = true;
    let revision = -1;
    let latest: ConversationSnapshot | undefined;
    let step: { turnId: string; detail: string } | undefined = turnProgress()[id];
    const allowed = () => live && context() === bound && agent(id)?.threadId === thread;
    const text = createLiveText();
    const show = () => {
      if (!latest || !allowed()) return;
      const page = withLiveText(latest, text.newerThan(latest), "latest");
      const turn = activeTurns()[id] ? page.activeTurnId : null;
      const brief = frontPageBrief(page.messages, turn, step?.turnId === turn ? stepText(step?.detail) : undefined);
      update({ author: owner.name, ownerId: id, ...brief });
    };
    const accept = (snapshot: ConversationSnapshot) => {
      if (!allowed() || snapshot.agentId !== id || snapshot.threadId !== thread || snapshot.revision < revision) return;
      revision = snapshot.revision;
      latest = snapshot;
      text.releaseThrough(id, snapshot.revision);
      show();
    };
    const shown = pacedRead(async () => show(), 100);
    const port = conversationPort().agent;
    const reads = pacedRead(() =>
      port.readConversationPage({ agentId: id, anchor: { type: "latest" } }, server).then(accept, () => {}),
    );
    const stop = port.onScopedEvent(({ serverId, event }) => {
      if (serverId !== server || !allowed()) return;
      if (event.type === "conversation") accept(event.snapshot);
      if (event.type === "conversation-invalidated" && event.agentId === id && event.revision > revision) {
        reads.run();
      }
      if (event.type === "conversation-page" && event.page.agentId === id) accept(event.page);
      if (event.type === "conversation-delta" && event.agentId === id && event.threadId === thread && text.keep(event))
        shown.run();
      if (event.type === "turn-progress" && event.agentId === id && event.threadId === thread) {
        step = { turnId: event.turnId, detail: shownTurnProgress(event).detail };
        shown.run();
      }
    });
    reads.run();
    return () => {
      live = false;
      reads.stop();
      shown.stop();
      stop();
    };
  }
  function taskBrief(agentId: string, id: string): FrontPageBrief | undefined {
    const entry = task(agentId, id);
    if (!entry) return;
    const turn = entry.state === "running" ? entry.activeTurnId : null;
    const progress = turn ? stepText(entry.progress) : undefined;
    const snapshot = tasks.conversation(id);
    const brief: FrontPageBrief =
      snapshot?.agentId === agentId && snapshot.threadId === entry.threadId
        ? frontPageBrief(snapshot.messages, turn, progress)
        : { now: progress };
    const error = entry.state === "idle" && entry.outcome === "failed" ? entry.error?.trim() : undefined;
    return {
      ...brief,
      now: brief.now ?? stepText(error),
    };
  }
  function channelLine(page: ChannelPage, parent: string, id: string): FrontPageLine | undefined {
    if (
      !channel(parent) ||
      page.channel.id !== id ||
      page.channel.archived ||
      (page.channel.parentChannelId ?? id) !== parent
    )
      return;
    const members = new Set(page.channel.members.map((item) => item.agentId));
    const rows = page.messages.filter(
      (item) =>
        item.channelId === id && !item.superseded && item.author.kind === "agent" && members.has(item.author.id),
    );
    const running = page.tasks.filter((item) => item.state === "running" && item.channelId === id);
    const live = rows.findLast((item) =>
      running.some((entry) => entry.id === item.taskId && entry.ownerAgentId === item.author.id),
    );
    const entry = running.find((item) => item.id === live?.taskId);
    if (live && entry) {
      const own = rows.filter((item) => item.taskId === entry.id && item.author.id === live.author.id);
      const brief = frontPageBrief(
        own.map((item) => item.message),
        entry.activeTurnId === undefined ? openTurn(live.message) : entry.activeTurnId,
      );
      if (brief.now || brief.waiting || brief.writing)
        return { author: live.author.name, ownerId: live.author.id, ...brief };
    }
    const last = rows.findLast((item) => item.message.status === "completed" && isAgentAnswer(item.message));
    return last && { author: last.author.name, ownerId: last.author.id, ...frontPageBrief([last.message]) };
  }
  return {
    ready,
    serverId,
    context,
    configured,
    agent,
    channel,
    watchMain,
    taskBrief,
    needsUser: (threads: readonly { agentId: string; threadId?: string | null | undefined }[]) => {
      const events = Object.values(pendingPrompts());
      const waits = {
        approvals: approvals(),
        prompts: events.flatMap((event) => (event?.type === "prompt" ? [event] : [])),
        takeovers: events.flatMap((event) => (event?.type === "browser-takeover-requested" ? [event.request] : [])),
      };
      return threads.some(
        ({ agentId, threadId }) => threadId && taskWaitsFor({ agentId, threadId }, waits) !== undefined,
      );
    },
    channelThread: (parent: string, id: string) =>
      channels.state.threads.find((thread) => thread.parentChannelId === parent && thread.id === id),
    mainTurn: (id: string) => agent(id) && activeTurns()[id],
    task,
    loadTask: (agentId: string, id: string) => {
      if (task(agentId, id)) tasks.openTask(agentId, id, false);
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
      const allowed = () =>
        server && bound === context() && channel(parent) && (id === parent || channels.parentOf(id) === parent);
      const reads = pacedRead(async () => {
        const request = generation;
        if (!server || !allowed()) {
          update();
          return;
        }
        await channels
          .port()
          .agent.readChannel({ channelId: id }, server)
          .then(
            (page) => {
              if (request === generation && allowed()) update(channelLine(page, parent, id));
            },
            () => {
              if (request === generation) update();
            },
          );
      });
      const stop = channels.onChange((target) => {
        if (target === null || target === id || target === parent) reads.run();
      });
      const stopAccess = conversationPort().agent.onScopedEvent((scoped) => {
        if (
          scoped.serverId === server &&
          (scoped.event.type === "agent-access-changed" || scoped.event.type === "hidden-agents-changed")
        ) {
          generation++;
          update();
          reads.run();
        }
      });
      reads.run();
      return () => {
        generation++;
        reads.stop();
        stopAccess();
        stop();
      };
    },
  };
}

export type FrontPageSource = ReturnType<typeof createFrontPageSource>;
