"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { AdminDocumentDTO } from "@/lib/documents";

interface CodeInfo {
  id: string;
  code: string;
  durationSec: number;
  gracePeriodSec: number;
  windowStartMs: number;
  windowEndMs: number;
}

const PASSWORD_PRESETS = [30, 60, 120, 300, 600];
const SESSION_PRESETS = [300, 900, 1800, 3600, 14400, 86400];

export function fmtDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return sec % 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec / 60}m`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export default function AdminDashboard({
  adminEmail,
  initialDocuments,
  maxUploadMb,
}: {
  adminEmail: string;
  initialDocuments: AdminDocumentDTO[];
  maxUploadMb: number;
}) {
  const router = useRouter();
  const [docs, setDocs] = useState(initialDocuments);
  const [codes, setCodes] = useState<Record<string, CodeInfo>>({});
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [toast, setToast] = useState<string | null>(null);
  const fetchingRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);

  const fetchCodes = useCallback(async () => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    try {
      const t0 = Date.now();
      const res = await fetch("/api/admin/codes", { cache: "no-store" });
      const t1 = Date.now();
      if (res.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const data: { serverNow: number; codes: CodeInfo[] } = await res.json();
      setOffset(data.serverNow - (t0 + t1) / 2);
      setCodes(Object.fromEntries(data.codes.map((c) => [c.id, c])));
    } catch {
      /* transient network error; next tick retries */
    } finally {
      fetchingRef.current = false;
    }
  }, [router]);

  const refreshDocs = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/documents", { cache: "no-store" });
      if (res.status === 401) return router.replace("/admin/login");
      const data = await res.json();
      setDocs(data.documents);
      fetchCodes();
    } catch {
      /* ignore transient fetch failure */
    }
  }, [fetchCodes, router]);

  useEffect(() => {
    fetchCodes();
    const tick = setInterval(() => setNow(Date.now()), 200);
    const resyncCodes = setInterval(fetchCodes, 30_000);
    const resyncSessions = setInterval(refreshDocs, 10_000);
    return () => {
      clearInterval(tick);
      clearInterval(resyncCodes);
      clearInterval(resyncSessions);
    };
  }, [fetchCodes, refreshDocs]);

  const serverNow = now + offset;

  // Fetch the new code as soon as any window rolls over.
  useEffect(() => {
    const list = Object.values(codes);
    if (list.some((c) => c.windowEndMs <= serverNow) || docs.some((d) => !codes[d.id])) fetchCodes();
  }, [serverNow, codes, docs, fetchCodes]);

  async function logout() {
    await fetch("/api/admin/logout", { method: "POST" });
    router.replace("/admin/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">🔒</span>
            <span className="font-semibold">Time-Locked PDF</span>
            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">Admin</span>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-slate-500 sm:inline">{adminEmail}</span>
            <button onClick={logout} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50">
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[360px_1fr]">
        <UploadCard maxUploadMb={maxUploadMb} onUploaded={refreshDocs} notify={notify} />

        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Documents</h2>
            <span className="text-sm text-slate-500">{docs.length} total</span>
          </div>
          {docs.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
              No documents yet. Upload a PDF to get a shareable, time-locked link.
            </div>
          )}
          {docs.map((doc) => (
            <DocumentCard
              key={doc.id}
              doc={doc}
              code={codes[doc.id]}
              serverNow={serverNow}
              notify={notify}
              onUpdated={(d) => {
                setDocs((prev) => prev.map((x) => (x.id === d.id ? d : x)));
                fetchCodes();
              }}
              onDeleted={(id) => setDocs((prev) => prev.filter((x) => x.id !== id))}
            />
          ))}
        </section>
      </main>

      {toast && (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

function UploadCard({
  maxUploadMb,
  onUploaded,
  notify,
}: {
  maxUploadMb: number;
  onUploaded: () => void;
  notify: (m: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [passwordDurationSec, setPasswordDurationSec] = useState(60);
  const [sessionDurationSec, setSessionDurationSec] = useState(1800);
  const [gracePeriodSec, setGracePeriodSec] = useState(10);
  const [allowMobileWeb, setAllowMobileWeb] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function pick(f: File | undefined | null) {
    setError(null);
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".pdf") || (f.type && f.type !== "application/pdf")) {
      setError("Please choose a .pdf file.");
      return;
    }
    if (f.size > maxUploadMb * 1024 * 1024) {
      setError(`File exceeds ${maxUploadMb} MB.`);
      return;
    }
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.pdf$/i, ""));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose a PDF first.");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("title", title);
    fd.append("description", description);
    fd.append("passwordDurationSec", String(passwordDurationSec));
    fd.append("sessionDurationSec", String(sessionDurationSec));
    fd.append("gracePeriodSec", String(gracePeriodSec));
    fd.append("allowMobileWeb", String(allowMobileWeb));

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/documents");
    xhr.upload.onprogress = (ev) => ev.lengthComputable && setProgress(Math.round((ev.loaded / ev.total) * 100));
    xhr.onload = () => {
      setProgress(null);
      let data: { error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 201) {
        setFile(null);
        setTitle("");
        setDescription("");
        if (inputRef.current) inputRef.current.value = "";
        notify("Document uploaded");
        onUploaded();
      } else {
        setError(data.error ?? `Upload failed (${xhr.status}).`);
      }
    };
    xhr.onerror = () => {
      setProgress(null);
      setError("Network error during upload.");
    };
    setError(null);
    setProgress(0);
    xhr.send(fd);
  }

  return (
    <section className="h-fit rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-20">
      <h2 className="mb-4 text-lg font-semibold">Upload PDF</h2>
      <form onSubmit={submit} className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            pick(e.dataTransfer.files?.[0]);
          }}
          onClick={() => inputRef.current?.click()}
          className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition ${
            dragOver ? "border-indigo-500 bg-indigo-50" : "border-slate-300 hover:border-indigo-400"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => pick(e.target.files?.[0])}
          />
          {file ? (
            <div>
              <p className="truncate font-medium">{file.name}</p>
              <p className="text-xs text-slate-500">{fmtBytes(file.size)}</p>
            </div>
          ) : (
            <div className="text-sm text-slate-500">
              <p className="font-medium text-slate-700">Drop a PDF here or click to browse</p>
              <p className="mt-1 text-xs">Max {maxUploadMb} MB</p>
            </div>
          )}
        </div>

        <Field label="Title">
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className="input" required />
        </Field>
        <Field label="Description (optional)">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
            rows={2}
            className="input"
          />
        </Field>
        <DurationPicker
          label="Password rotates every"
          value={passwordDurationSec}
          onChange={setPasswordDurationSec}
          presets={PASSWORD_PRESETS}
          min={10}
          max={86400}
        />
        <DurationPicker
          label="Viewer session lasts"
          value={sessionDurationSec}
          onChange={setSessionDurationSec}
          presets={SESSION_PRESETS}
          min={60}
          max={604800}
        />
        <Field label="Grace period (seconds)">
          <input
            type="number"
            min={0}
            max={Math.min(300, passwordDurationSec - 1)}
            value={gracePeriodSec}
            onChange={(e) => setGracePeriodSec(Number(e.target.value))}
            className="input"
          />
        </Field>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={allowMobileWeb}
              onChange={(e) => setAllowMobileWeb(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>
              <span className="font-medium text-slate-800">Allow mobile web browsers (iOS / Android)</span>
              <span className="mt-0.5 block text-slate-500">
                Mobile browsers lack OS display locks (<code>FLAG_SECURE</code> / <code>sceneWillResignActive</code>)
                and may cache OS App-Switcher thumbnails. Uncheck for ultra-sensitive documents.
              </span>
            </span>
          </label>
        </div>

        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {progress !== null && (
          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
          </div>
        )}
        <button
          type="submit"
          disabled={!file || progress !== null}
          className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {progress !== null ? `Uploading… ${progress}%` : "Upload & create link"}
        </button>
      </form>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

function DurationPicker({
  label,
  value,
  onChange,
  presets,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  presets: number[];
  min: number;
  max: number;
}) {
  return (
    <div>
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {presets.map((p) => (
          <button
            type="button"
            key={p}
            onClick={() => onChange(p)}
            className={`rounded-md border px-2.5 py-1 text-xs ${
              value === p ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 hover:bg-slate-50"
            }`}
          >
            {fmtDuration(p)}
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <input
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="input w-32"
          aria-label={`${label} (seconds)`}
        />
        <span className="text-xs text-slate-500">seconds ({fmtDuration(value || 0)})</span>
      </div>
    </div>
  );
}

function DocumentCard({
  doc,
  code,
  serverNow,
  notify,
  onUpdated,
  onDeleted,
}: {
  doc: AdminDocumentDTO;
  code: CodeInfo | undefined;
  serverNow: number;
  notify: (m: string) => void;
  onUpdated: (d: AdminDocumentDTO) => void;
  onDeleted: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: doc.title,
    passwordDurationSec: doc.passwordDurationSec,
    sessionDurationSec: doc.sessionDurationSec,
    gracePeriodSec: doc.gracePeriodSec,
  });
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const shareUrl = `${origin}/view/${doc.slug}`;

  const remainingMs = code ? Math.max(0, code.windowEndMs - serverNow) : 0;
  const pct = code ? Math.min(100, (remainingMs / (code.durationSec * 1000)) * 100) : 0;
  const remainingSec = Math.ceil(remainingMs / 1000);
  const display = code ? `${code.code.slice(0, 4)}-${code.code.slice(4)}` : "····-····";
  const urgent = remainingSec <= 10;

  async function patch(body: Record<string, unknown>, successMsg: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/documents/${doc.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Update failed");
      onUpdated(data.document);
      notify(successMsg);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete "${doc.title}"? This removes the file and revokes all viewer sessions.`)) return;
    setBusy(true);
    const res = await fetch(`/api/admin/documents/${doc.id}`, { method: "DELETE" });
    setBusy(false);
    if (res.ok) {
      onDeleted(doc.id);
      notify("Document deleted");
    } else setError("Delete failed");
  }

  const sessions = doc.sessions ?? [];

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" data-testid="document-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-base font-semibold">{doc.title}</h3>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                doc.isActive ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
              }`}
            >
              {doc.isActive ? "Active" : "Paused"}
            </span>
            {!doc.allowWebViewer && (
              <span
                className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-700"
                title="Web browser access disabled; only the Phase 2 native secure viewer may open this document."
              >
                Native-only
              </span>
            )}
            {doc.allowWebViewer && !doc.allowMobileWeb && (
              <span
                className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-700"
                title="Mobile web browsers blocked to prevent iOS/Android App-Switcher thumbnail leakage."
              >
                Desktop-only web
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {doc.pageCount} page{doc.pageCount === 1 ? "" : "s"} · {fmtBytes(doc.fileSize)} · rotates every{" "}
            {fmtDuration(doc.passwordDurationSec)} · session {fmtDuration(doc.sessionDurationSec)} · grace{" "}
            {doc.gracePeriodSec}s
          </p>
          {doc.description && <p className="mt-1 text-sm text-slate-600">{doc.description}</p>}
        </div>
      </div>

      {/* Live password */}
      <div
        className={`mt-4 rounded-xl border p-4 ${
          doc.isActive ? "border-indigo-100 bg-indigo-50/60" : "border-slate-200 bg-slate-50 opacity-70"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Current access code</p>
            <p className="font-mono text-3xl font-bold tracking-[0.2em] text-slate-900" data-testid="live-code">
              {display}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <p className={`font-mono text-2xl font-semibold tabular-nums ${urgent ? "text-rose-600" : "text-slate-700"}`}>
                {code ? `${remainingSec}s` : "—"}
              </p>
              <p className="text-xs text-slate-500">until next code</p>
            </div>
            <button
              onClick={async () => code && (await copyText(code.code)) && notify("Access code copied")}
              disabled={!code}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              Copy code
            </button>
          </div>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-white">
          <div
            className={`h-full rounded-full transition-[width] duration-200 ease-linear ${
              urgent ? "bg-rose-500" : "bg-indigo-500"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {!doc.isActive && <p className="mt-2 text-xs text-amber-700">Document is paused — codes are not accepted.</p>}
      </div>

      {/* Share link */}
      <div className="mt-4 flex flex-wrap gap-2">
        <input
          readOnly
          value={shareUrl}
          className="input min-w-[180px] flex-1 font-mono text-xs"
          onFocus={(e) => e.target.select()}
        />
        <button
          onClick={async () => (await copyText(shareUrl)) && notify("Share link copied")}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50"
        >
          Copy link
        </button>
        <a
          href={`/view/${doc.slug}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50"
        >
          Open
        </a>
      </div>

      {/* Active viewer sessions (bound to IP + User-Agent) */}
      {sessions.length > 0 && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3" data-testid="active-sessions">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-600">
            <span>Active viewer sessions ({sessions.length}) — device-bound (IP + UA)</span>
            {sessions.length > 1 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => patch({ revokeSessions: true }, "All viewer sessions revoked")}
                className="text-rose-700 hover:underline disabled:opacity-50"
              >
                Revoke all
              </button>
            )}
          </div>
          <ul className="divide-y divide-slate-200">
            {sessions.map((s) => {
              const leftSec = Math.max(0, Math.ceil((Date.parse(s.expiresAt) - serverNow) / 1000));
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono font-medium text-slate-800">
                      SID {s.sid} · {s.clientType === "native" ? "native app" : "web"} · IP {s.ipAddress} · expires in{" "}
                      {fmtDuration(leftSec)}
                    </p>
                    <p className="truncate text-slate-500" title={s.userAgent}>
                      {s.userAgent}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => patch({ revokeSessionId: s.id }, `Session ${s.sid} revoked`)}
                    className="rounded-md border border-rose-200 bg-white px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    Revoke
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Actions */}
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <button
          disabled={busy}
          onClick={() => patch({ isActive: !doc.isActive }, doc.isActive ? "Document paused" : "Document activated")}
          className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-50"
        >
          {doc.isActive ? "Pause" : "Activate"}
        </button>
        <button
          disabled={busy}
          onClick={() => setEditing((v) => !v)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
        >
          {editing ? "Close settings" : "Settings"}
        </button>
        <button
          disabled={busy || !doc.allowWebViewer}
          data-testid="toggle-mobile-web"
          title="Mobile web browsers cannot block OS App-Switcher/Recents thumbnails (unlike a Phase 2 FLAG_SECURE / sceneWillResignActive native app)."
          onClick={() =>
            patch(
              { allowMobileWeb: !doc.allowMobileWeb },
              doc.allowMobileWeb ? "Mobile web browsers blocked (desktop-only)" : "Mobile web browsers allowed",
            )
          }
          className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-50"
        >
          {doc.allowMobileWeb ? "Block mobile web" : "Allow mobile web"}
        </button>
        <button
          disabled={busy}
          data-testid="toggle-web-viewer"
          title="Phase 2: restrict ultra-sensitive documents to the native secure viewer (OS-level capture blocking)."
          onClick={() => {
            if (
              doc.allowWebViewer &&
              !confirm(
                "Restrict to the native secure viewer? Web browsers will no longer be able to open this document and active web sessions stop working.",
              )
            )
              return;
            patch(
              { allowWebViewer: !doc.allowWebViewer },
              doc.allowWebViewer ? "Web viewer disabled (native-only)" : "Web viewer enabled",
            );
          }}
          className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-50"
        >
          {doc.allowWebViewer ? "Restrict to native app" : "Allow web viewer"}
        </button>
        <button
          disabled={busy || doc.activeSessions === 0}
          onClick={() => patch({ revokeSessions: true }, "Viewer sessions revoked")}
          className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-50"
        >
          Revoke sessions ({doc.activeSessions})
        </button>
        <button
          disabled={busy}
          onClick={remove}
          className="ml-auto rounded-lg border border-rose-200 px-3 py-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
        >
          Delete
        </button>
      </div>

      {editing && (
        <form
          className="mt-4 grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await patch(form, "Settings saved")) setEditing(false);
          }}
        >
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 sm:col-span-2">
            <strong>Mobile App-Switcher Security Note:</strong> iOS Safari and Android Chrome do not expose OS display
            protection (<code>FLAG_SECURE</code> / <code>sceneWillResignActive</code>), so the OS Recents switcher can
            briefly snapshot tabs despite synchronous canvas wiping. Use <strong>Block mobile web</strong> for
            high-sensitivity files until the Phase 2 native viewer is deployed.
          </div>
          <div className="sm:col-span-2">
            <Field label="Title">
              <input
                className="input"
                value={form.title}
                maxLength={200}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </Field>
          </div>
          <DurationPicker
            label="Password rotates every"
            value={form.passwordDurationSec}
            onChange={(v) => setForm({ ...form, passwordDurationSec: v })}
            presets={PASSWORD_PRESETS}
            min={10}
            max={86400}
          />
          <DurationPicker
            label="Viewer session lasts"
            value={form.sessionDurationSec}
            onChange={(v) => setForm({ ...form, sessionDurationSec: v })}
            presets={SESSION_PRESETS}
            min={60}
            max={604800}
          />
          <Field label="Grace period (seconds)">
            <input
              type="number"
              className="input"
              min={0}
              max={300}
              value={form.gracePeriodSec}
              onChange={(e) => setForm({ ...form, gracePeriodSec: Number(e.target.value) })}
            />
          </Field>
          <div className="flex items-end justify-end gap-2 sm:col-span-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (confirm("Rotate the document secret? All previously generated codes become invalid immediately."))
                  patch({ rotateSecret: true }, "Secret rotated");
              }}
              className="mr-auto rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50"
            >
              Rotate secret
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              Save settings
            </button>
          </div>
        </form>
      )}
      {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
    </article>
  );
}
