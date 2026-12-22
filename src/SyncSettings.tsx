import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Connected, SyncStatus } from "./core";
import { ago } from "./tabSearch";

// The part of the core this panel needs, so tests can stand in for it.
export type SyncApi = {
  status: () => Promise<SyncStatus>;
  connect: (url: string, token: string, merge: boolean) => Promise<Connected>;
  disconnect: () => Promise<SyncStatus>;
  now: () => Promise<void>;
  goOn: () => Promise<SyncStatus>;
  // Calls back when a round with the server ended. Returns the way to stop.
  onChanged: (handler: () => void) => () => void;
};

const STOPPED: Record<string, string> = {
  unauthorized:
    "The server does not know this device's token. Disconnect, then connect with a token made for this device.",
  too_old: "This copy of spektrum is too old for the server. Update it to go on syncing.",
  other_server:
    "Another server answers at this address than the one this device was connected to. Nothing was sent to it.",
  restored:
    "The server was restored from a backup, so changes it had taken may be gone. Going on puts back what this device holds.",
};

function standing(status: SyncStatus, now: number): string {
  if (status.error) return `Not synced: ${status.error}. It will be tried again.`;
  if (status.last === null) return "Not synced yet";
  const since = ago(status.last, now);
  return since === "now" ? "Synced just now" : `Synced ${since} ago`;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

// The library's sync with the owner's server: where it is, how the last
// round went, and what waits for the owner.
export function SyncSettings({ sync }: { sync: SyncApi }) {
  const [status, setStatus] = useState<SyncStatus>();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The address typed is another server than the library last synced with.
  const [different, setDifferent] = useState(false);

  const fail = useCallback((error: unknown) => setProblem(String(error)), []);

  useEffect(() => {
    const read = () => sync.status().then(setStatus, fail);
    read();
    return sync.onChanged(read);
  }, [sync, fail]);

  const connect = (merge: boolean) => {
    setBusy(true);
    setProblem(undefined);
    sync
      .connect(url, token, merge)
      .then((answer) => {
        setDifferent(answer.result === "different");
        if (answer.result === "connected") {
          setStatus(answer.status);
          setToken("");
        }
      }, fail)
      .finally(() => setBusy(false));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim() && token.trim() && !busy) connect(false);
  };

  if (!status) return problem ? <p className="settings-problem">{problem}</p> : null;

  if (status.url === null) {
    return (
      <form className="settings-section" onSubmit={submit}>
        <label className="settings-row">
          <span className="settings-label">Server</span>
          <input
            className="settings-field sync-field"
            placeholder="https://"
            spellCheck={false}
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setDifferent(false);
            }}
          />
        </label>
        <label className="settings-row">
          <span className="settings-label">Device token</span>
          <input
            className="settings-field sync-field"
            type="password"
            placeholder="spk_…"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
        </label>
        {different ? (
          <>
            <p className="settings-note">
              This is another server than the library last synced with. Connecting merges this
              library with what that server holds.
            </p>
            <div className="settings-actions">
              <button type="button" className="text-button" onClick={() => setDifferent(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => connect(true)}
              >
                Connect and Merge
              </button>
            </div>
          </>
        ) : (
          <div className="settings-actions">
            <span className="settings-note">
              The library and the tasks sync. Tabs stay on this device.
            </span>
            <button
              type="submit"
              className="text-button"
              disabled={busy || !url.trim() || !token.trim()}
            >
              {busy ? "Connecting…" : "Connect"}
            </button>
          </div>
        )}
        {problem && <p className="settings-problem">{problem}</p>}
      </form>
    );
  }

  const stopped = status.stopped;
  return (
    <div className="settings-section">
      <div className="settings-row">
        <span className="settings-label">Server</span>
        <span className="settings-value sync-value">{status.url}</span>
      </div>
      <div className="settings-row">
        <span className="settings-label">This device</span>
        <span className="settings-value sync-value">{status.device}</span>
      </div>
      {stopped ? (
        <p className="settings-problem">{STOPPED[stopped.why]}</p>
      ) : (
        <p className="settings-note" data-failing={status.error !== null || undefined}>
          {standing(status, Date.now())}
        </p>
      )}
      {status.held > 0 && (
        <p className="settings-note">
          {plural(status.held, "entry was", "entries were")} changed by a newer spektrum and{" "}
          {status.held === 1 ? "waits" : "wait"} for this copy to be updated.
        </p>
      )}
      {status.refused > 0 && (
        <p className="settings-note">
          {plural(status.refused, "entry is", "entries are")} too large for the server and{" "}
          {status.refused === 1 ? "stays" : "stay"} on this device.
        </p>
      )}
      <div className="settings-actions">
        <button
          type="button"
          className="text-button"
          onClick={() => sync.disconnect().then(setStatus, fail)}
        >
          Disconnect
        </button>
        {stopped?.why === "restored" && (
          <button
            type="button"
            className="text-button"
            onClick={() => sync.goOn().then(setStatus, fail)}
          >
            Go On
          </button>
        )}
        {!stopped && (
          <button type="button" className="text-button" onClick={() => sync.now().catch(fail)}>
            Sync Now
          </button>
        )}
      </div>
      {problem && <p className="settings-problem">{problem}</p>}
    </div>
  );
}
