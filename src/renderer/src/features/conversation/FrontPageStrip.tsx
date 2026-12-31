import { Button } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, onSettled, Show } from "solid-js";
import type { FrontPageBrief } from "./front-page-brief";
import type { FrontPageLine } from "./front-page-source";
import "./front-page.css";

export interface FrontPageDestination {
  title: string;
  author: string;
  state: string;
  brief?: (() => FrontPageBrief | undefined) | undefined;
  current: boolean;
  watchKey?: string | undefined;
  accepts?: ((line: FrontPageLine) => boolean) | undefined;
  watch?: ((update: (value?: FrontPageLine) => void) => void | (() => void)) | undefined;
  open: () => void;
}

interface Trigger {
  key: string;
  element: HTMLElement;
  scope: string;
}

export function FrontPageStrip(props: {
  scope: string;
  resolve: (key: string) => FrontPageDestination | undefined;
  open: (key: string) => void;
}) {
  const { t, format } = useText();
  let anchor!: HTMLSpanElement;
  let action: HTMLButtonElement | undefined;
  let suppressed: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const [trigger, setTrigger] = createSignal<Trigger | null>(null);
  const [received, setReceived] = createSignal<{ trigger: Trigger; line: FrontPageLine }>();
  const current = () => {
    const target = trigger();
    return target?.scope === props.scope && target.element.isConnected ? props.resolve(target.key) : undefined;
  };
  const cancel = () => clearTimeout(timer);
  function close(restore = false) {
    cancel();
    const element = trigger()?.element;
    setTrigger(null);
    if (restore && element?.isConnected) {
      suppressed = element;
      element.focus({ preventScroll: true });
    }
  }
  const watchKey = createMemo(() => {
    const target = trigger();
    const value = current();
    return target && value ? JSON.stringify([target.scope, target.key, value.watchKey]) : undefined;
  });
  createEffect(watchKey, (key) => {
    const target = trigger();
    // A new turn starts a new read. The last words stay on the card until that read ends.
    setReceived((value) => {
      if (!value || value.trigger !== target) return undefined;
      const { now, summary = now, ...kept } = value.line;
      return {
        trigger: value.trigger,
        line: { ...kept, now: undefined, ask: undefined, waiting: undefined, summary },
      };
    });
    if (!key || !target) {
      close();
      return;
    }
    target.element.setAttribute("data-front-preview", "");
    let live = true;
    const stop = current()?.watch?.((line) => {
      if (live && target === trigger()) setReceived(line ? { trigger: target, line } : undefined);
    });
    return () => {
      live = false;
      target.element.removeAttribute("data-front-preview");
      stop?.();
    };
  });
  const line = () => {
    const value = received();
    return value && value.trigger === trigger() && current()?.accepts?.(value.line) !== false ? value.line : undefined;
  };
  const brief = createMemo((): FrontPageBrief | undefined => line() ?? current()?.brief?.());
  const replied = () => {
    const at = brief()?.at;
    const date = at ? new Date(at) : undefined;
    return date && !Number.isNaN(date.getTime())
      ? format.date(date, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      : undefined;
  };
  const parts = createMemo(() => {
    const words = (current()?.title ?? "").split(/\s+/u);
    const split = words.length > 3 ? Math.ceil(words.length / 2) : words.length;
    return [words.slice(0, split).join(" "), words.slice(split).join(" ")] as const;
  });
  function activate() {
    const target = trigger();
    if (!target || !current()) return;
    close(true);
    if (target.scope === props.scope) props.open(target.key);
  }
  onSettled(() => {
    const header = anchor.closest("header");
    if (!header) return;
    const heading = header.querySelector(".conversation-heading-group");
    const removed = new MutationObserver(() => {
      const target = trigger();
      if (target && !target.element.isConnected) close();
    });
    if (heading) removed.observe(heading, { childList: true, subtree: true });
    const events = new AbortController();
    const options = { signal: events.signal };
    const capture = { ...options, capture: true };
    const identify = (node: EventTarget | null): Trigger | undefined => {
      if (!(node instanceof Element) || node.closest(".agent-threads-tab-close, [data-renaming]")) return;
      const element = node.closest<HTMLElement>(".conversation-title[data-tab], .agent-threads-tab");
      if (!element || !header.contains(element) || element.matches(":disabled")) return;
      const id = element.dataset.threadId;
      const key = id ? `tab:${id}` : "title";
      if (props.resolve(key)) return { element, key, scope: props.scope };
    };
    const show = (next: Trigger) => {
      cancel();
      if (
        next.element !== trigger()?.element &&
        next.element !== suppressed &&
        next.scope === props.scope &&
        next.element.isConnected &&
        props.resolve(next.key)
      )
        setTrigger(next);
    };
    let previousY = 0;
    let descending = false;
    header.addEventListener(
      "pointermove",
      (event) => {
        cancel();
        if (event.buttons || event.pointerType === "touch" || (action && action === document.activeElement)) return;
        const next = identify(event.target);
        if (next?.element !== suppressed) suppressed = undefined;
        if (previousY !== event.clientY) descending = event.clientY > previousY;
        previousY = event.clientY;
        if (!next || next.element === trigger()?.element) return;
        if (!current()) {
          show(next);
          return;
        }
        // Each movement cancels the candidate, including movement through gaps.
        timer = setTimeout(
          () => {
            if (next.element.matches(":hover")) show(next);
          },
          descending ? 280 : 150,
        );
      },
      options,
    );
    header.addEventListener(
      "pointerleave",
      () => {
        cancel();
        suppressed = undefined;
        if (action !== document.activeElement && !trigger()?.element.matches(":focus-visible")) close();
      },
      options,
    );
    header.addEventListener(
      "focusin",
      (event) => {
        cancel();
        const next = identify(event.target);
        if (next) show(next);
        else if (!(event.target instanceof Element && event.target.closest(".front-page-strip"))) close();
      },
      options,
    );
    header.addEventListener(
      "focusout",
      (event) => {
        if (!(event.relatedTarget instanceof Node && header.contains(event.relatedTarget))) close();
      },
      options,
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (!current()) return;
        const origin = trigger()?.element;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close(header.contains(document.activeElement));
        } else if (event.key === "Tab" && !event.shiftKey && document.activeElement === origin && action?.isConnected) {
          event.preventDefault();
          // Else the tab list's own Tab handling moves focus back to the tab.
          event.stopPropagation();
          action.focus();
        } else if (event.key === "Tab" && event.shiftKey && document.activeElement === action) {
          event.preventDefault();
          origin?.focus();
        } else if ((event.key === "Enter" || event.key === " ") && event.target === origin) {
          event.preventDefault();
          event.stopPropagation();
          activate();
        }
      },
      capture,
    );
    const dismiss = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".front-page-strip")) return;
      suppressed = identify(event.target)?.element;
      close();
    };
    document.addEventListener("pointerdown", dismiss, capture);
    document.addEventListener("click", dismiss, capture);
    window.addEventListener("blur", () => close(), options);
    return () => {
      events.abort();
      removed.disconnect();
      cancel();
    };
  });
  return (
    <>
      <span ref={anchor} class="front-page-anchor" hidden />
      <Show when={current()}>
        <section
          class="front-page-strip no-drag"
          data-front-art={trigger()?.element.dataset.frontArt ?? "0"}
          aria-label={t("conversation.frontPage.preview")}
        >
          <div class="front-page-story">
            <div class="front-page-byline">
              <strong>{line()?.author ?? current()?.author}</strong>
              <span>{brief()?.waiting ? t("conversation.tasks.section.needsYou") : current()?.state}</span>
            </div>
            <div class="front-page-spread">
              <div>
                <h2>
                  {parts()[0]} <em>{parts()[1]}</em>
                </h2>
                <div class="front-page-brief" aria-live="polite">
                  {/* The step and the words of a running turn change all the time, so a screen reader does not read each change. */}
                  <Show when={brief()?.now}>
                    {(text) => (
                      <p class="front-page-now" aria-live="off">
                        {text()}
                      </p>
                    )}
                  </Show>
                  <Show when={brief()?.ask}>{(text) => <p class="front-page-ask">{text()}</p>}</Show>
                  <Show when={brief()?.summary}>
                    {(text) => (
                      <p
                        class="front-page-summary"
                        data-writing={brief()?.writing ? "" : undefined}
                        aria-live={brief()?.writing ? "off" : undefined}
                      >
                        <span>
                          <Show when={replied()}>{(at) => <time>{at()} </time>}</Show>
                          {text()}
                        </span>
                      </p>
                    )}
                  </Show>
                </div>
              </div>
              <div class="front-page-art" aria-hidden="true">
                <i />
              </div>
            </div>
          </div>
          <footer>
            <Show when={!current()?.current} fallback={<strong>{t("conversation.frontPage.current")}</strong>}>
              <Button
                ref={(node: HTMLButtonElement) => {
                  action = node;
                }}
                variant="ghost"
                onClick={activate}
                aria-label={t("conversation.frontPage.switchTo", { title: current()?.title ?? "" })}
              >
                {t("conversation.frontPage.switch")} →
              </Button>
            </Show>
          </footer>
        </section>
      </Show>
    </>
  );
}
