import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiFetch } from "@/local/apiFetch";
import { LAST_CATEGORY_KEY, parseShared, returnToSourceApp } from "@/local/shareIntake";

const NEW = "__new__";

const label: CSSProperties = { display: "flex", flexDirection: "column", gap: 6, fontSize: 12, color: "var(--text-secondary)" };
const field: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "10px 12px",
  fontSize: 15,
  borderRadius: 8,
  border: "1px solid var(--border-color)",
  background: "var(--bg-tertiary)",
  color: "var(--text-primary)",
};

function readLastCategory(): string {
  try {
    return localStorage.getItem(LAST_CATEGORY_KEY) ?? "";
  } catch {
    return "";
  }
}

export default function ShareLinkPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const shared = useMemo(
    () => parseShared({ text: params.get("text"), title: params.get("title"), url: params.get("url") }),
    [params],
  );
  const [url, setUrl] = useState(shared.url);
  const [title, setTitle] = useState(shared.title);
  const [categories, setCategories] = useState<string[]>([]);
  const [choice, setChoice] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setUrl(shared.url);
    setTitle(shared.title);
    setComment("");
    setSaved(false);
    setError(null);
  }, [shared]);

  useEffect(() => {
    let live = true;
    void apiFetch("/api/links")
      .then((r) => r.json())
      .then((d: { categories: string[] }) => {
        if (!live) return;
        setCategories(d.categories);
        const last = readLastCategory();
        setChoice(last && d.categories.includes(last) ? last : "");
      });
    return () => {
      live = false;
    };
  }, []);

  const category = choice === NEW ? newCategory.trim() : choice;

  const save = async () => {
    if (!url.trim()) {
      setError("Add a link to save.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch("/api/links", {
        method: "POST",
        body: JSON.stringify({ url, title, category, comment }),
      });
      if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error ?? "Could not save");
      try {
        localStorage.setItem(LAST_CATEGORY_KEY, category);
      } catch {
        /* ignore */
      }
      setSaved(true);
      await new Promise((r) => setTimeout(r, 700));
      // Android app: back to the app the link came from; Links is showing when Abundance is reopened.
      await returnToSourceApp();
      navigate("/links", { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const cancel = async () => {
    await returnToSourceApp();
    navigate("/links", { replace: true });
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg-primary)", color: "var(--text-primary)", padding: "24px 16px" }}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        style={{ maxWidth: 520, margin: "0 auto", display: "flex", flexDirection: "column", gap: 16 }}
      >
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>Save to Links</h1>

        <label style={label}>
          Link
          <input style={field} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        </label>

        <label style={label}>
          Title
          <input style={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the link" />
        </label>

        <label style={label}>
          Category
          <select style={field} value={choice} onChange={(e) => setChoice(e.target.value)} aria-label="Category">
            <option value="">No category</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value={NEW}>+ New category…</option>
          </select>
        </label>
        {choice === NEW ? (
          <input
            style={field}
            autoFocus
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            placeholder="New category name"
            aria-label="New category name"
          />
        ) : null}

        <label style={label}>
          Comment
          <textarea
            style={{ ...field, minHeight: 96, resize: "vertical", fontFamily: "inherit" }}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Why you saved it (optional)"
          />
        </label>

        {error ? <p style={{ margin: 0, color: "var(--accent-red)", fontSize: 13 }}>{error}</p> : null}

        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
          <button
            type="button"
            onClick={() => void cancel()}
            style={{ ...field, width: "auto", cursor: "pointer", background: "transparent" }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || saved}
            style={{ ...field, width: "auto", cursor: "pointer", background: "var(--accent-blue)", borderColor: "var(--accent-blue)", color: "#fff", fontWeight: 600 }}
          >
            {saved ? "Saved to Links ✓" : saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
