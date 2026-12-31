import { type ConversationMessage, isAgentAnswer } from "@openbot/contracts/ipc";
import { markdownPreviewSource, markdownPreviewText } from "@openbot/contracts/markdown-preview-text";

export interface FrontPageBrief {
  /** What the agent does at this moment, or why it stopped. */
  now?: string | undefined;
  /** The question that the agent asks the user. */
  ask?: string | undefined;
  /** The agent cannot continue before the user answers. */
  waiting?: boolean | undefined;
  /** The start of the last finished reply. */
  summary?: string | undefined;
  at?: string | undefined;
}

const LIMIT = 600;
const plain = (text: string) => markdownPreviewText(markdownPreviewSource(text));

export function frontPageBrief(messages: readonly ConversationMessage[], turn?: string | null): FrontPageBrief {
  const own = messages.filter((item) => item.author === "assistant" && !item.senderAgentId);
  const rows = turn ? own.filter((item) => item.turnId === turn) : [];
  const plan = rows.findLast((item) => item.itemType === "plan")?.plan;
  const step = plan?.steps.find((item) => item.status === "inProgress");
  const note = rows.findLast((item) => item.itemType === "commentary" && item.text.trim());
  // Servers without currentTaskLine still send the steps.
  const line = plan?.currentTaskLine ?? (step?.activeText || step?.text);
  const now = line || (note && plain(note.text).slice(0, LIMIT));
  const open = rows.findLast((item) => item.questionPrompt?.resolution === null)?.questionPrompt?.questions[0];
  const answer = own.findLast((item) => item.status === "completed" && isAgentAnswer(item));
  const reply = answer ? plain(answer.text) : "";
  // A reply that ends with a question also asks the user, but only while no later turn runs.
  const asked = turn ? undefined : reply.match(/[^.!?。！？]+[?？]$/u)?.[0].trim();
  const ask = open && !open.isSecret ? open.question : asked;
  return {
    now: now || undefined,
    ask: ask === reply ? undefined : ask,
    waiting: open !== undefined,
    summary: reply.slice(0, LIMIT) || undefined,
    at: answer?.createdAt,
  };
}
