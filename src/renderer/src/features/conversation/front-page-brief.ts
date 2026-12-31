import { type ConversationMessage, isAgentAnswer } from "@openbot/contracts/ipc";
import { markdownPreviewSource, markdownPreviewText } from "@openbot/contracts/markdown-preview-text";
import { cleanAgentMessageText } from "@openbot/team-client/agent-message-text";

export interface FrontPageBrief {
  /** What the agent does at this moment: the plan step and the live step, else its latest words. Or why it stopped. */
  now?: string | undefined;
  /** The question that the agent asks the user. */
  ask?: string | undefined;
  /** The agent cannot continue before the user answers. */
  waiting?: boolean | undefined;
  /** The agent writes the words in `summary` at this moment, so they are its newest words, not the start. */
  writing?: boolean | undefined;
  /** The latest words of the running turn. Before the first words, and when idle, the start of the last finished reply. */
  summary?: string | undefined;
  /** When the words in `summary` were written. */
  at?: string | undefined;
}

const LIMIT = 600;
/** Enough source for LIMIT shown characters, also when each word is coloured. */
const NEWEST_SOURCE = 4_000;
/**
 * Older remote servers do not send activeTurnId, so the newest message names the turn unless that turn ended.
 * A finished note cannot show that its turn was stopped, so a retry there can show the old note until the next one.
 */
export function openTurn(newest: ConversationMessage): string | null | undefined {
  const { status, turnId } = newest;
  const ended = status === "interrupted" || status === "failed" || (status === "completed" && isAgentAnswer(newest));
  return ended ? null : turnId;
}

const plain = (text: string) => markdownPreviewText(markdownPreviewSource(cleanAgentMessageText(text)));

/** Coloured text and formulas have no closing sign while the agent writes them. The words show, the open code does not. */
const OPEN_COLOUR = /\$\\textcolor\{[^{}$]*\}\{\\textsf\{((?:\\[^A-Za-z]|[^$}\\])*)\\?\}{0,2}$/u;
const WHOLE_FORMULA = /(?<![\\$])(\$\$?)(?=[^\s$])(?:\\.|[^$\\])*(?<!\s)\1/gu;
const OPEN_FORMULA = /(?<![\\$])\$\$?(?![\s\d$])(?=[^$\\]*\\)(?:\\.|[^$\\])*\\?$/u;
const WHOLE_BLOCK = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/gu;
const OPEN_BLOCK = /(?:^|\n) {0,3}(?:\$\$|\\\[)(?:(?!\n\n)[\s\S])*$/u;
const blank = (code: string) => " ".repeat(code.length);
function withoutOpenCode(text: string): string {
  const block = text.replace(WHOLE_BLOCK, blank).search(OPEN_BLOCK);
  if (block >= 0) return text.slice(0, block);
  const shown = text.replace(OPEN_COLOUR, (_, words: string) => words.replace(/\\([$%&#_{}])/gu, "$1"));
  const start = shown.lastIndexOf("\n") + 1;
  // The closing sign of a whole formula must not look like the start of an open one.
  const line = shown.slice(start).replace(WHOLE_FORMULA, blank);
  const open = line.search(OPEN_FORMULA);
  return open < 0 ? shown : shown.slice(0, start + open);
}

/** The newest words of a text that the agent still writes. */
function newestWords(text: string): string {
  const shown = withoutOpenCode(text);
  const cut = Math.max(0, shown.length - NEWEST_SOURCE);
  // A cut at a line start leaves each formula whole. Only a very long line is cut in the middle.
  const line = cut && shown.lastIndexOf("\n", cut) + 1;
  const words = plain(shown.slice(cut - line > NEWEST_SOURCE ? cut : line));
  return words.length > LIMIT ? `…${words.slice(-LIMIT).replace(/^\S{0,30}\s+/u, "")}` : words;
}

function spokenWords(item: ConversationMessage): string {
  if (!isAgentAnswer(item) && item.itemType !== "commentary") return "";
  return item.status === "streaming" ? newestWords(item.text) : plain(item.text).slice(0, LIMIT);
}

/** `progress` is the live step of the turn, already in the language of the user. */
export function frontPageBrief(
  messages: readonly ConversationMessage[],
  turn?: string | null,
  progress?: string,
): FrontPageBrief {
  const own = messages.filter((item) => item.author === "assistant" && !item.senderAgentId);
  const rows = turn ? own.filter((item) => item.turnId === turn) : [];
  const plan = rows.findLast((item) => item.itemType === "plan")?.plan;
  const step = plan?.steps.find((item) => item.status === "inProgress");
  // An answer that has no readable word yet does not replace the note before it.
  const words = rows.findLast((item) => spokenWords(item) !== "");
  const writing = words?.status === "streaming";
  const said = words ? spokenWords(words) : "";
  // Servers without currentTaskLine still send the steps.
  const line = plan?.currentTaskLine ?? (step?.activeText || step?.text);
  // While the agent writes, its last step is over.
  const action = turn && !writing ? progress : undefined;
  const steps = [...new Set([line && plain(line), action])].filter(Boolean).join(" · ");
  const open = rows.findLast((item) => item.questionPrompt?.resolution === null)?.questionPrompt?.questions[0];
  const answer = own.findLast((item) => item.status === "completed" && isAgentAnswer(item));
  const reply = answer ? plain(answer.text) : "";
  // A reply that ends with a question also asks the user, but only while no later turn runs.
  const asked = turn ? undefined : reply.match(/[^.!?。！？]+[?？]$/u)?.[0].trim();
  const ask = open && !open.isSecret ? plain(open.question) : asked;
  // An old reply below the words of the running turn looks like news, so it goes away.
  const body = said ? { summary: steps || writing ? said : undefined, at: words?.createdAt } : undefined;
  return {
    now: steps || (writing ? undefined : said) || undefined,
    ask: ask === reply ? undefined : ask,
    waiting: open !== undefined,
    writing,
    ...(body ?? { summary: reply.slice(0, LIMIT) || undefined, at: answer?.createdAt }),
  };
}
