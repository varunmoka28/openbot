import type { AgentTask, ConversationMessage } from "@openbot/contracts/ipc";
import { withChannelStoppedWork } from "@openbot/contracts/team-protocol/channel-stopped-work-v1";
import { CHANNEL_ROUTES } from "@openbot/contracts/team-protocol/channels-v1";
import { sideThreadItem, threadWorkLabel } from "@openbot/ui/features/conversation/threads/thread-items";
import { describe, expect, it, vi } from "vitest";
import { channelWorkLabel, threadItem, threadStatus } from "../channels/channel-threads";
import { frontPageBrief, openTurn } from "./front-page-brief";
import { pacedRead } from "./front-page-reads";

const row = (value: Partial<ConversationMessage>): ConversationMessage => ({
  id: "m",
  turnId: "t2",
  author: "assistant",
  text: "",
  createdAt: "2026-12-31T01:00:00Z",
  status: "completed",
  ...value,
});
const reply = row({ turnId: "t1", text: "**Unused code** is out. May we merge it?" });
const note = row({ itemType: "commentary", text: "Checking the build" });
const plan = (status: "inProgress" | "pending") =>
  row({
    itemType: "plan",
    status: "streaming",
    plan: { explanation: null, steps: [{ id: "1", text: "Run tests", status }] },
  });

describe("frontPageBrief", () => {
  it("shows the plan step from servers without currentTaskLine, then the note", () => {
    expect(frontPageBrief([reply, note, plan("inProgress")], "t2").now).toBe("Run tests");
    expect(frontPageBrief([reply, note, plan("pending")], "t2").now).toBe("Checking the build");
  });
  it("does not show a step that the host withdrew", () => {
    const withdrawn = plan("inProgress");
    if (withdrawn.plan) withdrawn.plan.currentTaskLine = "";
    expect(frontPageBrief([reply, note, withdrawn], "t2").now).toBe("Checking the build");
  });
  it("shows the last reply and its question when idle", () => {
    expect(frontPageBrief([reply, note])).toMatchObject({
      now: undefined,
      waiting: false,
      ask: "May we merge it?",
      summary: "Unused code is out. May we merge it?",
    });
  });
  it("shows an open question, but not a secret or an answered one", () => {
    const ask = (isSecret: boolean, resolution: null | { status: "expired" }) =>
      row({
        itemType: "question_prompt",
        questionPrompt: {
          requestId: "r",
          resolution,
          questions: [{ id: "q", header: "", question: "Which one?", isSecret, options: null }],
        },
      });
    expect(frontPageBrief([ask(false, null)], "t2")).toMatchObject({ ask: "Which one?", waiting: true });
    expect(frontPageBrief([ask(true, null)], "t2")).toMatchObject({ ask: undefined, waiting: true });
    expect(frontPageBrief([ask(false, { status: "expired" })], "t2")).toMatchObject({ ask: undefined, waiting: false });
  });
});

describe("threadWorkLabel", () => {
  const base: AgentTask = {
    id: "a",
    agentId: "x",
    threadId: "h",
    origin: "user",
    title: "A",
    state: "idle",
    outcome: "completed",
    hold: null,
    activeTurnId: null,
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: "",
    updatedAt: "",
    closedAt: null,
  };
  const label = (task: Partial<AgentTask>, waits?: "question") =>
    threadWorkLabel(sideThreadItem({ ...base, ...task }, waits, 0));
  it("names each work state", () => {
    expect(label({ state: "running" })).toBe("conversation.tasks.section.working");
    expect(label({ state: "running" }, "question")).toBe("conversation.tasks.section.needsYou");
    expect(label({ outcome: "failed" })).toBe("remoteDesktop.setup.state.blocked");
    expect(label({ outcome: "interrupted" })).toBe("conversation.tasks.state.interrupted");
    expect(label({ state: "queued" })).toBe("conversation.tasks.section.waiting");
    expect(label({})).toBe("common.done");
  });
});

describe("channel thread status", () => {
  const thread = {
    id: "c",
    parentChannelId: "p",
    title: "C",
    archived: false,
    createdAt: "",
    updatedAt: "",
    unreadCount: 0,
    activeTasks: 0,
    openTasks: 0,
    lastMessage: null,
    threads: [],
  };
  const waits = { approvals: [], prompts: [], takeovers: [] };
  const failedWork = [{ agentId: "x", at: "2026-12-31T01:00:00Z" }];
  it("shows failed work, unless other work still runs", () => {
    expect(threadStatus(thread, waits).kind).toBe("idle");
    expect(threadStatus({ ...thread, failedWork }, waits).kind).toBe("failed");
    expect(threadStatus({ ...thread, failedWork, activeTasks: 1 }, waits).kind).toBe("working");
  });
  it("shows paused work as stopped", () => {
    expect(threadWorkLabel(threadItem(thread, waits))).toBe("common.done");
    expect(threadWorkLabel(threadItem({ ...thread, pausedTasks: 1 }, waits))).toBe(
      "conversation.tasks.state.interrupted",
    );
  });
  it("shows failed and paused main work on the channel title", () => {
    const channel = { activeTasks: 0, openTasks: 0 };
    expect(channelWorkLabel(channel)).toBe("conversation.frontPage.idle");
    expect(channelWorkLabel({ ...channel, failedWork })).toBe("remoteDesktop.setup.state.blocked");
    expect(channelWorkLabel({ ...channel, pausedTasks: 1 })).toBe("conversation.tasks.state.interrupted");
    expect(channelWorkLabel({ ...channel, failedWork, activeTasks: 1 })).toBe("conversation.tasks.section.working");
  });
});

describe("openTurn", () => {
  it("gets the running turn from remote servers", () => {
    const sent = (activeTurnId?: string | null) =>
      withChannelStoppedWork(CHANNEL_ROUTES.read, { tasks: [{ id: "a" }] }, { tasks: [{ id: "a", activeTurnId }] });
    expect(sent("t2")).toEqual({ tasks: [{ id: "a", activeTurnId: "t2" }] });
    expect(sent(null)).toEqual({ tasks: [{ id: "a", activeTurnId: null }] });
    expect(sent()).toEqual({ tasks: [{ id: "a" }] });
  });
  it("names the turn of a remote task only while that turn runs", () => {
    expect(openTurn(note)).toBe("t2");
    expect(openTurn(row({ status: "streaming", text: "Hi" }))).toBe("t2");
    expect(openTurn(reply)).toBeNull();
    expect(openTurn({ ...note, status: "interrupted" })).toBeNull();
    expect(openTurn({ ...note, status: "failed" })).toBeNull();
  });
});

describe("pacedRead", () => {
  it("joins many calls into one more read and stops", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => {});
    const reads = pacedRead(read);
    for (let count = 0; count < 20; count++) reads.run();
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(read).toHaveBeenCalledTimes(2);
    reads.run();
    reads.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
