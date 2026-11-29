type PollOptions = {
  interval: number;
  leading?: boolean;
  maxBackoff?: number;
  onError?: (error: unknown) => void;
};


export function startPolling(task: (signal: AbortSignal) => Promise<void>, options: PollOptions) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let running = false;
  let stopped = false;
  let queued = false;
  let failures = 0;
  const visible = () => document.visibilityState !== "hidden";
  const clear = () => { clearTimeout(timer); timer = undefined; };
  const schedule = (delay: number) => {
    clear();
    if (!stopped && visible()) timer = setTimeout(() => { void run(); }, delay);
  };

  async function run() {
    if (stopped || !visible()) return;
    if (running) { queued = true; return; }
    clear(); running = true;
    const request = new AbortController(); controller = request;
    const started = performance.now();
    try {
      await task(request.signal);
      if (!request.signal.aborted) failures = 0;
    } catch (error) {
      if (!request.signal.aborted && !stopped) {
        failures++;
        options.onError?.(error);
      }
    } finally {
      running = false;
      if (stopped || !visible()) return;
      if (queued) { queued = false; void run(); }
      else schedule(failures
        ? Math.min(options.maxBackoff ?? 30000, options.interval * 2 ** Math.min(failures, 8))
        : Math.max(100, options.interval - (performance.now() - started)));
    }
  }

  function refresh() { failures = 0; clear(); void run(); }
  function visibilityChanged() {
    if (visible()) refresh();
    else { queued = false; clear(); controller?.abort(); }
  }
  function stop() {
    stopped = true; queued = false; clear(); controller?.abort();
    document.removeEventListener("visibilitychange", visibilityChanged);
    window.removeEventListener("online", refresh);
  }

  document.addEventListener("visibilitychange", visibilityChanged);
  window.addEventListener("online", refresh);
  if (options.leading === false) schedule(options.interval); else void run();
  return { refresh, stop };
}
