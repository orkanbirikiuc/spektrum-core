export type Autosave = {
  markDirty: (id: string) => void;
  // Writes everything that changed, and resolves once it is on disk or has failed.
  flush: () => Promise<void>;
};

type Options = {
  // The current text of a buffer, or undefined when it is no longer open.
  read: (id: string) => string | undefined;
  write: (id: string, content: string) => Promise<void>;
  // Called after every write, with the failure or with undefined once a write succeeds.
  onResult: (error: unknown) => void;
  delay?: number;
};

// Saves at most once per `delay` while text keeps changing, so a change is
// never older than `delay` on disk. Writes run one at a time, in order.
export function createAutosave({ read, write, onResult, delay = 250 }: Options): Autosave {
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const id of dirty) {
      const content = read(id);
      if (content === undefined) continue;
      queue = queue
        .then(() => write(id, content))
        .then(
          () => onResult(undefined),
          (error) => onResult(error),
        );
    }
    dirty.clear();
    return queue;
  };

  return {
    markDirty: (id) => {
      dirty.add(id);
      timer ??= setTimeout(flush, delay);
    },
    flush,
  };
}
