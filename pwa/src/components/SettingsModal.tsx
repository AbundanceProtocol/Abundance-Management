"use client";

import { apiFetch } from "@/local/apiFetch";
import { isNativeApp, saveTextFile } from "@/local/saveFile";
import { readLastAutoBackup, type AutoBackupRecord } from "@/local/autoBackup";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Upload } from "./Icons";
import SyncSettings from "./SyncSettings";
import { isDesktopApp } from "@/local/desktopBridge";

const bookmarkletHref = () =>
  `javascript:(()=>{window.open(${JSON.stringify(window.location.origin + "/share?url=")}+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title),'_blank')})()`;

const formatWhen =(iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export type SettingsTab = "backup" | "sync" | "calendar" | "account" | "sharing" | "danger";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Called after a successful import so the parent can refetch data. */
  onImportComplete?: () => void;
  initialTab?: SettingsTab;
  initialGcalNotice?: { ok: boolean; text: string } | null;
}

export default function SettingsModal({ open, onClose, onImportComplete, initialTab }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<SettingsTab>("backup");
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    sections: number;
    tasks: number;
    hasPages: boolean;
    articles: number | null;
    raw: unknown;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetting, setResetting] = useState(false);
  const [storageUsage, setStorageUsage] = useState<string | null>(null);
  const [lastAutoBackup, setLastAutoBackup] = useState<AutoBackupRecord | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab === "danger" || initialTab === "sync" ? initialTab : "backup");
    setError(null);
    setLastAutoBackup(readLastAutoBackup());
    navigator.storage
      ?.estimate?.()
      .then(({ usage, quota }) => {
        if (usage == null || quota == null) return;
        const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
        setStorageUsage(`${mb(usage)} MB used of ${mb(quota)} MB available in this browser`);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialTab only applies at open-time
  }, [open]);

  useEffect(() => {
    setError(null);
  }, [activeTab]);

  const handleExport = useCallback(async () => {
    setExporting(true);
    setError(null);
    try {
      const res = await apiFetch("/api/backup/export");
      if (!res.ok) throw new Error("Export failed");
      const data = await res.json();
      const date = new Date().toISOString().slice(0, 10);
      await saveTextFile(`project-manager-backup-${date}.json`, JSON.stringify(data, null, 2));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }, []);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setImportPreview(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(reader.result as string);
        if (typeof raw.version !== "number" || !Array.isArray(raw.sections) || !Array.isArray(raw.tasks)) {
          setError("Invalid backup file format.");
          return;
        }
        setImportPreview({ sections: raw.sections.length, tasks: raw.tasks.length, hasPages: raw.pagesEnvironment != null, articles: Array.isArray(raw.articles) ? raw.articles.length : null, raw });
      } catch {
        setError("Could not parse file as JSON.");
      }
    };
    reader.readAsText(file);
  }, []);

  const handleConfirmImport = useCallback(async () => {
    if (!importPreview) return;
    setImporting(true);
    setError(null);
    try {
      const res = await apiFetch("/api/backup/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(importPreview.raw),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(typeof data.error === "string" ? data.error : "Import failed");
      }
      setImportPreview(null);
      if (fileRef.current) fileRef.current.value = "";
      onImportComplete?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImporting(false);
    }
  }, [importPreview, onImportComplete, onClose]);

  const handleCancelImport = useCallback(() => {
    setImportPreview(null);
    if (fileRef.current) fileRef.current.value = "";
  }, []);

  const handleResetApplicationData = useCallback(async () => {
    setResetting(true);
    setError(null);
    try {
      const res = await apiFetch("/api/settings/reset-application-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: resetConfirm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Reset failed");
        return;
      }
      setResetConfirm("");
      onImportComplete?.();
      onClose();
    } catch {
      setError("Network error");
    } finally {
      setResetting(false);
    }
  }, [resetConfirm, onImportComplete, onClose]);

  if (!open) return null;

  const navItems: { key: SettingsTab; label: string }[] = [
    { key: "backup", label: "Backup" },
    { key: "sync", label: "Sync" },
    { key: "danger", label: "Danger zone" },
  ];

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0,0,0,0.5)",
        padding: 16,
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        style={{
          background: "var(--bg-primary)",
          border: "1px solid var(--border-color)",
          borderRadius: 12,
          width: "100%",
          maxWidth: 580,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          maxHeight: "90vh",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "16px 20px",
            borderBottom: "1px solid var(--border-color)",
            flexShrink: 0,
          }}
        >
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: "var(--text-primary)" }}>
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: 20,
              color: "var(--text-muted)",
              cursor: "pointer",
              padding: "2px 6px",
              lineHeight: 1,
            }}
          >
            &times;
          </button>
        </div>

        {/* Body: sidebar + content */}
        <div style={{ display: "flex", flex: 1, overflow: "hidden", minHeight: 0 }}>
          {/* Sidebar nav */}
          <div
            style={{
              width: 148,
              flexShrink: 0,
              borderRight: "1px solid var(--border-color)",
              display: "flex",
              flexDirection: "column",
              padding: "10px 0",
            }}
          >
            <div style={{ flex: 1 }}>
              {navItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 16px",
                    border: "none",
                    background: activeTab === item.key ? "var(--bg-secondary)" : "transparent",
                    color: activeTab === item.key
                      ? (item.key === "danger" ? "var(--accent-red, #ef4444)" : "var(--text-primary)")
                      : (item.key === "danger" ? "var(--accent-red, #ef4444)" : "var(--text-secondary)"),
                    fontSize: 13,
                    fontWeight: activeTab === item.key ? 600 : 400,
                    cursor: "pointer",
                    borderRadius: 0,
                    borderLeft: activeTab === item.key
                      ? "2px solid var(--accent-blue)"
                      : "2px solid transparent",
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>

          </div>

          {/* Content pane */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "20px 24px",
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            {activeTab === "sync" && <SyncSettings />}

            {activeTab === "backup" && (
              <>
                <SectionHeading>Data backup</SectionHeading>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <button
                    type="button"
                    onClick={handleExport}
                    disabled={exporting}
                    style={actionBtn(exporting)}
                  >
                    <Download size={16} />
                    {exporting ? "Downloading..." : "Download backup"}
                  </button>
                  <label
                    htmlFor="settings-backup-file-input"
                    style={{ ...actionBtn(false), display: "flex" } as React.CSSProperties}
                  >
                    <Upload size={16} />
                    Restore from backup
                    <input
                      id="settings-backup-file-input"
                      ref={fileRef}
                      type="file"
                      accept=".json,application/json,application/octet-stream,text/plain"
                      onChange={handleFileSelect}
                      style={{ display: "none" }}
                    />
                  </label>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Your data is stored only in this browser on this device. Use a backup file to move it to
                  another device or browser.
                  {storageUsage ? <><br />{storageUsage}.</> : null}
                </p>
                {lastAutoBackup ? (
                  <p
                    style={{
                      margin: 0,
                      fontSize: 12,
                      lineHeight: 1.5,
                      color: lastAutoBackup.error ? "var(--accent-red, #ef4444)" : "var(--text-secondary)",
                    }}
                  >
                    {lastAutoBackup.error
                      ? `Automatic backup before updating to ${lastAutoBackup.version} failed (${formatWhen(lastAutoBackup.at)}): ${lastAutoBackup.error}. It will be retried next time the app opens.`
                      : `Last automatic backup: ${lastAutoBackup.location}/${lastAutoBackup.file} (${formatWhen(lastAutoBackup.at)}).`}
                  </p>
                ) : null}
                {!isNativeApp && !isDesktopApp ? (
                  <p style={{ margin: 0, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                    Save links from a desktop browser: drag{" "}
                    <a
                      ref={(el) => {
                        // Set directly: React blocks javascript: URLs in href props.
                        el?.setAttribute("href", bookmarkletHref());
                      }}
                      onClick={(e) => e.preventDefault()}
                      style={{ color: "var(--accent-blue)", fontWeight: 600 }}
                    >
                      Save to Abundance
                    </a>{" "}
                    to your bookmarks bar, then click it on any page.
                  </p>
                ) : null}
                <p style={{ margin: 0, fontSize: 11, color: "var(--text-muted)" }}>
                  Version {__APP_VERSION__} · built {formatWhen(__BUILD_ID__)}
                </p>

                {importPreview && (
                  <div
                    style={{
                      padding: "12px 14px",
                      borderRadius: 8,
                      border: "1px solid var(--accent-amber, #f59e0b)",
                      background: "rgba(251, 191, 36, 0.08)",
                      fontSize: 12,
                      lineHeight: 1.5,
                    }}
                  >
                    <div style={{ fontWeight: 600, color: "var(--accent-amber, #f59e0b)", marginBottom: 6 }}>
                      Confirm restore
                    </div>
                    <p style={{ margin: "0 0 8px", color: "var(--text-secondary)" }}>
                      This will <strong>replace all existing data</strong> with the backup contents:
                    </p>
                    <ul style={{ margin: "0 0 10px", paddingLeft: 18, color: "var(--text-secondary)" }}>
                      <li>{importPreview.sections} section(s)</li>
                      <li>{importPreview.tasks} task(s)</li>
                      {importPreview.hasPages && <li>Pages data included</li>}
                      {importPreview.articles !== null && <li>{importPreview.articles} articles</li>}
                    </ul>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        onClick={handleConfirmImport}
                        disabled={importing}
                        style={{
                          padding: "8px 16px",
                          borderRadius: 6,
                          border: "none",
                          background: "var(--accent-red, #ef4444)",
                          color: "#fff",
                          fontWeight: 600,
                          fontSize: 12,
                          cursor: importing ? "wait" : "pointer",
                          opacity: importing ? 0.6 : 1,
                        }}
                      >
                        {importing ? "Restoring..." : "Replace all data"}
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelImport}
                        disabled={importing}
                        style={{
                          padding: "8px 16px",
                          borderRadius: 6,
                          border: "1px solid var(--border-color)",
                          background: "var(--bg-tertiary)",
                          color: "var(--text-secondary)",
                          fontWeight: 500,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {activeTab === "danger" && (
              <>
                <SectionHeading danger>Danger zone</SectionHeading>
                <p style={{ margin: 0, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Remove all sections, tasks, pages and mind maps stored in this browser. Download a backup first if you
                  might want them back. Type the phrase below to confirm.
                </p>
                <input
                  type="text"
                  value={resetConfirm}
                  onChange={(e) => setResetConfirm(e.target.value)}
                  placeholder="RESET_APPLICATION_DATA"
                  style={inputSm}
                  autoComplete="off"
                />
                <button
                  type="button"
                  onClick={handleResetApplicationData}
                  disabled={resetting || resetConfirm !== "RESET_APPLICATION_DATA"}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: 8,
                    border: "1px solid var(--accent-red, #ef4444)",
                    background: "transparent",
                    color: "var(--accent-red, #ef4444)",
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: resetting ? "wait" : "pointer",
                    opacity: resetting || resetConfirm !== "RESET_APPLICATION_DATA" ? 0.55 : 1,
                  }}
                >
                  {resetting ? "Resetting…" : "Reset application data"}
                </button>

              </>
            )}

            {error && (
              <p style={{ margin: 0, fontSize: 12, color: "var(--accent-red, #ef4444)", lineHeight: 1.4 }}>
                {error}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SectionHeading({ children, icon, danger }: { children: React.ReactNode; icon?: React.ReactNode; danger?: boolean }) {
  return (
    <div
      style={{
        fontSize: 11,
        fontWeight: 600,
        textTransform: "uppercase",
        letterSpacing: "0.05em",
        color: danger ? "var(--accent-red, #ef4444)" : "var(--text-muted)",
        display: "flex",
        alignItems: "center",
        gap: 5,
      }}
    >
      {icon}
      {children}
    </div>
  );
}

function actionBtn(disabled: boolean): React.CSSProperties {
  return {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid var(--border-color)",
    background: "var(--bg-secondary)",
    color: "var(--text-primary)",
    cursor: disabled ? "wait" : "pointer",
    fontSize: 13,
    fontWeight: 500,
    opacity: disabled ? 0.6 : 1,
    width: "100%",
    textAlign: "left",
    boxSizing: "border-box",
  };
}

const labelSm: React.CSSProperties = {
  display: "block",
  fontSize: 11,
  fontWeight: 600,
  color: "var(--text-secondary)",
};

const inputSm: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "8px 10px",
  borderRadius: 6,
  border: "1px solid var(--border-color)",
  background: "var(--bg-secondary)",
  color: "var(--text-primary)",
  fontSize: 13,
};
