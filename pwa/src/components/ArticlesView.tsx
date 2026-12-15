"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { DndContext, closestCenter, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AppNavTasksPages } from "./AppNavTasksPages";
import { Article as ArticleIcon, ChevronLeft, MoreVertical, Plus } from "./Icons";
import ArticlePlanner from "./ArticlePlanner";
import { useBoardDndSensors } from "@/lib/boardDndSensors";
import { useViewportNarrow } from "@/lib/useViewportNarrow";
import { STAGE_LABELS, articleStage, articleSummary, type Article, type ArticleStage } from "@/lib/articlesTypes";
import { DATA_CHANGED_EVENT } from "@/local/db";
import { createArticle, deleteArticle, listArticles, reorderArticles, saveArticle } from "@/local/store";

/** Articles: a list styled like the Pages list; each article opens the backward-chain planner. */
export default function ArticlesView() {
  const { articleId } = useParams();
  const navigate = useNavigate();
  const narrow = useViewportNarrow();
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const sensors = useBoardDndSensors();

  const reload = useCallback(async () => setArticles(await listArticles()), []);

  useEffect(() => {
    void reload();
    const onSynced = () => void reload();
    window.addEventListener(DATA_CHANGED_EVENT, onSynced);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onSynced);
  }, [reload]);

  const open = (id: string) => navigate(`/articles/${id}`);

  const addArticle = async () => {
    const a = await createArticle();
    await reload();
    navigate(`/articles/${a.id}`, { state: { focusTitle: true } });
  };

  const remove = async (a: Article) => {
    if (!window.confirm(`Delete "${a.title.trim() || "Untitled article"}"? This can't be undone.`)) return;
    await deleteArticle(a.id);
    if (articleId === a.id) navigate("/articles", { replace: true });
    await reload();
  };

  const rename = async (a: Article, title: string) => {
    await saveArticle({ ...a, title });
    await reload();
  };

  const onDragStart = (e: DragStartEvent) => setActiveDragId(String(e.active.id));
  const onDragEnd = async (e: DragEndEvent) => {
    setActiveDragId(null);
    if (!articles || !e.over || e.active.id === e.over.id) return;
    const from = articles.findIndex((a) => a.id === e.active.id);
    const to = articles.findIndex((a) => a.id === e.over!.id);
    if (from < 0 || to < 0) return;
    const next = arrayMove(articles, from, to);
    setArticles(next.map((a, i) => ({ ...a, order: i })));
    await reorderArticles(next.map((a) => a.id));
  };

  /** Keeps the list row in step while the planner edits the open article. */
  const onPlannerSaved = useCallback((a: Article) => {
    setArticles((prev) => (prev ? prev.map((x) => (x.id === a.id ? a : x)) : prev));
  }, []);

  if (!articles) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span style={{ color: "var(--text-muted)" }}>Loading...</span>
      </div>
    );
  }

  const showList = !narrow || !articleId;
  const showPlanner = !narrow || !!articleId;

  const list = (
    <aside
      data-testid="articles-list"
      style={{
        width: narrow ? "100%" : 320,
        minWidth: narrow ? 0 : 320,
        flexShrink: 0,
        borderRight: narrow ? "none" : "1px solid var(--border-color)",
        background: "var(--bg-secondary)",
        overflow: "auto",
      }}
    >
      <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--border-subtle)" }}>
        <div style={{ marginBottom: 8 }}>
          <AppNavTasksPages active="articles" compact={narrow} />
        </div>
        <button type="button" onClick={() => void addArticle()} style={{ fontSize: 12 }}>
          New article
        </button>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd}>
        <SortableContext items={articles.map((a) => a.id)} strategy={verticalListSortingStrategy}>
          <div style={{ padding: "8px 0" }}>
            {articles.map((a, i) => (
              <ArticleRow
                key={a.id}
                index={i}
                article={a}
                selected={a.id === articleId}
                isDragging={activeDragId === a.id}
                onOpen={() => open(a.id)}
                onRename={(t) => void rename(a, t)}
                onDelete={() => void remove(a)}
              />
            ))}
            {articles.length === 0 && (
              <div style={{ padding: "8px 16px", color: "var(--text-muted)", fontStyle: "italic" }}>
                No articles yet.
              </div>
            )}
          </div>
        </SortableContext>
      </DndContext>
    </aside>
  );

  return (
    <div style={{ display: "flex", height: "100vh", maxHeight: "100vh", overflow: "hidden" }}>
      {showList && list}
      {showPlanner && (
        <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {narrow && (
            <div
              style={{
                flexShrink: 0,
                padding: "6px 10px",
                borderBottom: "1px solid var(--border-color)",
                background: "var(--bg-secondary)",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <button
                type="button"
                onClick={() => navigate("/articles")}
                aria-label="Articles list"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  height: 40,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border-color)",
                  background: "var(--bg-tertiary)",
                  color: "var(--text-primary)",
                  fontSize: 13,
                }}
              >
                <ChevronLeft size={16} /> Articles
              </button>
            </div>
          )}
          {articleId ? (
            <ArticlePlanner key={articleId} articleId={articleId} onSaved={onPlannerSaved} onMissing={() => navigate("/articles", { replace: true })} />
          ) : (
            <EmptyState hasArticles={articles.length > 0} onNew={() => void addArticle()} />
          )}
        </main>
      )}
    </div>
  );
}

function EmptyState({ hasArticles, onNew }: { hasArticles: boolean; onNew: () => void }) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        padding: 24,
        color: "var(--text-muted)",
        textAlign: "center",
      }}
    >
      <ArticleIcon size={32} />
      <div style={{ maxWidth: 420, fontSize: 14, lineHeight: 1.5 }}>
        {hasArticles
          ? "Pick an article to keep planning it."
          : "Plan an article backward: start from where the reader should end up, name the belief in the way, then build the chain of steps back to the opening."}
      </div>
      <button type="button" onClick={onNew} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, border: "1px solid var(--border-color)", background: "var(--bg-tertiary)", color: "var(--text-primary)", fontSize: 13, fontWeight: 600 }}>
        <Plus size={14} /> New article
      </button>
    </div>
  );
}

const STAGE_COLORS: Record<ArticleStage, string> = {
  not_started: "var(--text-muted)",
  conclusion: "var(--accent-green)",
  belief: "var(--accent-purple)",
  chain: "var(--accent-blue)",
};

function StagePill({ stage }: { stage: ArticleStage }) {
  const color = STAGE_COLORS[stage];
  return (
    <span
      data-testid="article-row-stage"
      data-stage={stage}
      style={{
        flexShrink: 0,
        fontSize: 10,
        fontWeight: 600,
        lineHeight: "16px",
        padding: "0 7px",
        borderRadius: 999,
        whiteSpace: "nowrap",
        color,
        border: `1px solid color-mix(in srgb, ${color} 55%, transparent)`,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
      }}
    >
      {STAGE_LABELS[stage]}
    </span>
  );
}

function ArticleRow({
  index,
  article,
  selected,
  isDragging,
  onOpen,
  onRename,
  onDelete,
}: {
  index: number;
  article: Article;
  selected: boolean;
  isDragging: boolean;
  onOpen: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: article.id });
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(article.title);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuOpen]);

  const commit = () => {
    setRenaming(false);
    if (draft !== article.title) onRename(draft);
  };

  const stop = (e: React.PointerEvent) => e.stopPropagation();

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      data-testid="article-row"
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1, cursor: "grab" }}
    >
      <div
        style={{
          padding: "4px 10px",
          minHeight: 28,
          display: "flex",
          alignItems: "center",
          gap: 4,
          background: selected ? "rgba(59,130,246,0.12)" : "transparent",
          position: "relative",
        }}
      >
        <span
          data-testid="article-row-number"
          style={{ minWidth: 22, flexShrink: 0, textAlign: "right", paddingRight: 4, fontSize: 12, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}
        >
          {index + 1}.
        </span>
        {renaming ? (
          <input
            autoFocus
            value={draft}
            aria-label="Article title"
            onPointerDown={stop}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setDraft(article.title);
                setRenaming(false);
              }
            }}
            style={{ flex: 1, minWidth: 0 }}
          />
        ) : (
          <button
            type="button"
            onClick={onOpen}
            onPointerDown={stop}
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              background: "transparent",
              textAlign: "left",
              fontSize: 13,
              color: "var(--text-secondary)",
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "2px 0",
            }}
          >
            <span data-testid="article-row-title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
              {article.title.trim() || "Untitled article"}
            </span>
            <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <StagePill stage={articleStage(article)} />
              {articleSummary(article) && (
                <span data-testid="article-row-summary" style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                  {articleSummary(article)}
                </span>
              )}
            </span>
          </button>
        )}
        <div ref={menuRef} style={{ position: "relative" }}>
          <button
            type="button"
            aria-label="Article options"
            onPointerDown={stop}
            onClick={() => setMenuOpen((v) => !v)}
            style={{ border: "none", background: "transparent", color: "var(--text-muted)", display: "inline-flex", padding: 2 }}
          >
            <MoreVertical size={14} />
          </button>
          {menuOpen && (
            <div
              role="menu"
              onPointerDown={stop}
              style={{
                position: "absolute",
                right: 0,
                top: "100%",
                zIndex: 20,
                minWidth: 120,
                background: "var(--bg-tertiary)",
                border: "1px solid var(--border-color)",
                borderRadius: 8,
                padding: 4,
                boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
              }}
            >
              {[
                ["Rename", () => { setDraft(article.title); setRenaming(true); }],
                ["Delete", onDelete],
              ].map(([label, fn]) => (
                <button
                  key={label as string}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    (fn as () => void)();
                  }}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    border: "none",
                    background: "transparent",
                    color: label === "Delete" ? "var(--accent-red)" : "var(--text-primary)",
                    fontSize: 13,
                    padding: "6px 10px",
                    borderRadius: 6,
                  }}
                >
                  {label as string}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
