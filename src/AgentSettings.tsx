import { useEffect, useState } from "react";

type Props = {
  // Where this copy of the app is, which is the program an agent starts.
  program: () => Promise<string>;
  onCopy: (text: string) => Promise<void>;
};

// How an agent on this machine is given the tasks.
export function AgentSettings({ program, onCopy }: Props) {
  const [path, setPath] = useState<string>();
  const [said, setSaid] = useState<string>();

  useEffect(() => {
    program().then(setPath, (error: unknown) => setSaid(String(error)));
  }, [program]);

  const command = path && `claude mcp add --scope user spektrum -- "${path}" mcp --as claude`;
  return (
    <>
      <p className="settings-note">
        An agent on this machine can share your tasks: read them, add one, change what a task's line
        says, and comment. This way it cannot remove a task, rewrite a note, or see your tabs and
        library. A task with @claude is the agent's to do.
      </p>
      <p className="settings-note">To give them to Claude Code, run this once in a terminal:</p>
      {command && <code className="settings-code">{command}</code>}
      <div className="settings-actions">
        {said && <span className="settings-note">{said}</span>}
        <button
          type="button"
          tabIndex={-1}
          className="text-button"
          disabled={!command}
          onClick={() =>
            command &&
            onCopy(command).then(
              () => setSaid("Copied"),
              (error: unknown) => setSaid(`Not copied: ${error}`),
            )
          }
        >
          Copy
        </button>
      </div>
    </>
  );
}
