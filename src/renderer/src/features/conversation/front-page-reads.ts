/** Runs one read at a time. Calls during a read or the gap after it cause one more read. */
export function pacedRead(read: () => Promise<void>, gap = 250) {
  let busy = false;
  let again = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (stopped) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    again = false;
    void read().finally(() => {
      timer = setTimeout(() => {
        busy = false;
        if (again) run();
      }, gap);
    });
  };
  return {
    run,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
