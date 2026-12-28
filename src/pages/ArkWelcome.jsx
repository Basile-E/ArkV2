import { useState } from "react";
import { FolderOpen, ArrowRight } from "lucide-react";
import { useAppIcon } from "@/hooks/useAppIcon";
import { useSettings } from "@/context/SettingsContext";

// First run is intentionally local-only. A catalog, account or native helper
// can be configured later. Existing settings and library paths are preserved.
export default function ArkWelcome({ onComplete }) {
  const { settings, setSettingsLocal } = useSettings();
  const icon = useAppIcon();
  const [directory, setDirectory] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = directory ?? settings?.downloadDirectory ?? "";

  const chooseFolder = async () => {
    setError("");
    try {
      const folder = await window.electron.openDirectoryDialog();
      if (!folder) return;
      if (!(await window.electron.canCreateFiles(folder)))
        throw new Error("This folder is not writable.");
      setDirectory(folder);
    } catch (err) {
      setError(err.message || "Could not open the folder picker.");
    }
  };

  const finish = async () => {
    setBusy(true);
    setError("");
    try {
      // Do not write an empty directory or override a previous user's settings.
      const changes = directory ? { downloadDirectory: directory } : {};
      if (directory) {
        if (!(await window.electron.saveSettings(changes, directory)))
          throw new Error("Could not save your folder.");
        setSettingsLocal(changes);
      }
      await window.electron.createTimestamp();
      onComplete(false);
    } catch (err) {
      setError(err.message || "Could not save your setup.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main
      data-arkv2-screen="welcome"
      className="flex min-h-screen items-center justify-center bg-background px-6 py-24 text-foreground"
    >
      <section className="w-full max-w-lg space-y-6 rounded-2xl border border-border bg-card p-8 shadow-xl">
        <header className="space-y-2">
          <img src={icon} alt="ArkV2" className="mb-3 h-16 w-16" data-arkv2-brand />
          <h1 className="text-3xl font-semibold tracking-tight">Welcome to ArkV2</h1>
          <p className="text-sm text-muted-foreground">
            Your local library works without an account or a server. Optional services and
            download tools can be configured later in Settings.
          </p>
        </header>
        <div className="space-y-2">
          <p className="text-sm font-medium">Library folder (optional)</p>
          <button
            type="button"
            disabled={busy}
            onClick={chooseFolder}
            className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted"
          >
            <FolderOpen className="h-5 w-5 shrink-0" />
            <span className="min-w-0 break-all text-sm">
              {selected || "Choose a folder"}
            </span>
          </button>
          <p className="text-xs text-muted-foreground">
            You can also add local games from the Library later.
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-500">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={busy}
          data-arkv2-welcome-complete
          onClick={finish}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-3 font-medium text-secondary disabled:opacity-50"
        >
          {busy ? "Saving…" : "Open my library"}
          <ArrowRight className="h-4 w-4" />
        </button>
      </section>
    </main>
  );
}
