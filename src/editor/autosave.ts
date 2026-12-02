export type Autosave = {
  markDirty: () => void;
  flush: () => void;
};

type Options = {
  read: () => string;
  write: (content: string) => Promise<void>;
  // Called after every write, with the failure or with undefined once a write succeeds.
  onResult: (error: unknown) => void;
  delay?: number;
};

// Saves at most once per `delay` while the text keeps changing, so a change is
// never older than `delay` on disk. Writes run one at a time, in order.
export function createAutosave({ read, write, onResult, delay = 250 }: Options): Autosave {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();

  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const content = read();
    queue = queue
      .then(() => write(content))
      .then(
        () => onResult(undefined),
        (error) => onResult(error),
      );
  };

  return {
    markDirty: () => {
      timer ??= setTimeout(flush, delay);
    },
    flush,
  };
}
