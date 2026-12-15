"use client";

import React, { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import {
  BREAK_PROBLEMS,
  ESCALATIONS,
  ROLES,
  articleToMarkdown,
  checkArticle,
  emptyBreak,
  emptyLoop,
  nodeLabel,
  type Article,
  type ArticleBreak,
  type ArticleLoop,
  type BlockingBeliefType,
} from "@/lib/articlesTypes";
import { DATA_CHANGED_EVENT } from "@/local/db";
import { getArticle, saveArticle } from "@/local/store";
import { ChevronDown, ChevronRight, Copy, Plus, Trash } from "./Icons";

const SAVE_DELAY_MS = 500;

type Props = {
  articleId: string;
  onSaved: (a: Article) => void;
  onMissing: () => void;
};

/**
 * The backward-chain planner. Work order: destination → blocking belief → chain (built backward from
 * the destination, shown in reading order) → check. Everything is typed by the user; autosaves.
 */
export default function ArticlePlanner({ articleId, onSaved, onMissing }: Props) {
  const location = useLocation();
  const focusTitle = !!(location.state as { focusTitle?: boolean } | null)?.focusTitle;
  const [a, setA] = useState<Article | null>(null);
  const [status, setStatus] = useState<"saved" | "saving" | "idle">("idle");
  const [copied, setCopied] = useState(false);
  const pending = useRef<Article | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The parent passes new callbacks on each render; keep the effects below from re-running.
  const onSavedRef = useRef(onSaved);
  const onMissingRef = useRef(onMissing);
  onSavedRef.current = onSaved;
  onMissingRef.current = onMissing;

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    const saved = await saveArticle(next);
    onSavedRef.current(saved);
    if (!pending.current) setStatus("saved");
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (pending.current) return; // our newer edit wins; it will be pushed
      const got = await getArticle(articleId);
      if (!alive || pending.current) return;
      if (!got) onMissingRef.current();
      else setA(got);
    };
    void load();
    window.addEventListener(DATA_CHANGED_EVENT, load);
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      alive = false;
      window.removeEventListener(DATA_CHANGED_EVENT, load);
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [articleId, flush]);

  const update = useCallback(
    (fn: (prev: Article) => Article) => {
      setA((prev) => {
        if (!prev) return prev;
        const next = fn(prev);
        pending.current = next;
        return next;
      });
      setStatus("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush]
  );

  if (!a) {
    return <div style={{ padding: 24, color: "var(--text-muted)" }}>Loading...</div>;
  }

  const setDest = (patch: Partial<Article["destination"]>) => update((p) => ({ ...p, destination: { ...p.destination, ...patch } }));
  const setBB = (patch: Partial<Article["blockingBelief"]>) => update((p) => ({ ...p, blockingBelief: { ...p.blockingBelief, ...patch } }));
  const setOpening = (patch: Partial<Article["opening"]>) => update((p) => ({ ...p, opening: { ...p.opening, ...patch } }));
  const nextBuilt = (p: Article) => p.loops.reduce((m, l) => Math.max(m, l.builtOrder), 0) + 1;
  const insertLoop = (index: number) => update((p) => {
    const loops = [...p.loops];
    loops.splice(index, 0, emptyLoop(nextBuilt(p)));
    return { ...p, loops };
  });
  const setLoop = (id: string, patch: Partial<ArticleLoop>) =>
    update((p) => ({ ...p, loops: p.loops.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const moveLoop = (index: number, dir: -1 | 1) => update((p) => {
    const j = index + dir;
    if (j < 0 || j >= p.loops.length) return p;
    const loops = [...p.loops];
    [loops[index], loops[j]] = [loops[j], loops[index]];
    return { ...p, loops };
  });
  const removeLoop = (l: ArticleLoop, index: number) => {
    const hasText = [l.answersQuestion, l.belief, l.neededBecause, l.evidenceNeeded].some((v) => v.trim()) || l.role || l.escalation;
    if (hasText && !window.confirm(`Delete loop ${index + 1}?`)) return;
    update((p) => ({ ...p, loops: p.loops.filter((x) => x.id !== l.id) }));
  };
  const setBreak = (id: string, patch: Partial<ArticleBreak>) =>
    update((p) => ({ ...p, breaks: p.breaks.map((k) => (k.id === id ? { ...k, ...patch } : k)) }));
  const setConnects = (v: boolean | null) => {
    if (v === true && a.breaks.length > 0 && !window.confirm("The chain connects, so its breaks list will be cleared. Continue?")) return;
    update((p) => ({
      ...p,
      chainConnects: v,
      breaks: v === true ? [] : v === false && p.breaks.length === 0 ? [emptyBreak("opening", p.loops[0]?.id ?? "destination")] : p.breaks,
    }));
  };

  const copyOutline = async () => {
    await copyText(articleToMarkdown(a));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const checks = checkArticle(a);
  const nodes = ["opening", ...a.loops.map((l) => l.id), "destination"];
  const bbType = a.blockingBelief.type;

  return (
    <div data-testid="article-planner" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
      <div style={{ maxWidth: 760, margin: "0 auto", padding: "16px 16px 64px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
          <input
            aria-label="Article title"
            data-testid="article-title"
            autoFocus={focusTitle}
            placeholder="Untitled article"
            value={a.title}
            onChange={(e) => update((p) => ({ ...p, title: e.target.value }))}
            style={{ flex: 1, minWidth: 0, fontSize: 20, fontWeight: 600, padding: "6px 8px", background: "transparent", border: "1px solid transparent" }}
          />
          <span data-testid="save-status" style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
            {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : ""}
          </span>
        </div>
        <p style={{ margin: "0 8px 16px", fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>
          Plan backward: decide where the reader ends up, name the belief standing in the way, then build the chain one step
          back at a time until you reach the opening.
        </p>

        {/* 1 ─ Destination */}
        <Card step={1} title="Destination (conclusion)" testId="card-destination">
          <Field label="Where the reader ends up" help="One sentence: the belief the reader should hold by the end.">
            <TextArea testId="dest-statement" value={a.destination.statement} onChange={(v) => setDest({ statement: v })} placeholder="By the end, the reader believes that…" />
          </Field>
          {!checks.find((c) => c.text === "Destination is one sentence")?.ok && (
            <Hint warn>Try to keep the destination to a single sentence.</Hint>
          )}
          <Field label="The question it leaves open" help="What the reader is left wondering, or wants to do next.">
            <TextArea testId="dest-question" value={a.destination.openQuestion} onChange={(v) => setDest({ openQuestion: v })} />
          </Field>
        </Card>

        {/* 2 ─ Blocking belief */}
        <Card step={2} title="Blocking belief" testId="card-blocking">
          <Field label="Type">
            <Segmented
              testId="bb-type"
              value={bbType}
              options={[
                ["misconception", "Misconception"],
                ["knowledge_gap", "Knowledge gap"],
              ]}
              onChange={(v) => setBB({ type: v as BlockingBeliefType })}
            />
          </Field>
          <Hint>
            {bbType === "misconception"
              ? "The reader believes something that isn't so. Write what they believe, in their own words."
              : bbType === "knowledge_gap"
                ? "The reader is missing something they'd need to get there. Write what they think now, in their own words."
                : "Misconception: they believe something wrong. Knowledge gap: they lack a piece they need."}
          </Hint>
          <Field label="What the reader believes" help="In the reader's voice. Add more than one if they hold several.">
            {a.blockingBelief.beliefs.map((b, i) => (
              <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                <input
                  data-testid="bb-belief"
                  value={b}
                  placeholder={`"…" (in the reader's words)`}
                  onChange={(e) => setBB({ beliefs: a.blockingBelief.beliefs.map((x, j) => (j === i ? e.target.value : x)) })}
                  style={{ flex: 1, minWidth: 0, padding: "6px 8px" }}
                />
                {a.blockingBelief.beliefs.length > 1 && (
                  <IconButton label="Remove belief" onClick={() => setBB({ beliefs: a.blockingBelief.beliefs.filter((_, j) => j !== i) })}>
                    <Trash size={13} />
                  </IconButton>
                )}
              </div>
            ))}
            <SmallButton testId="bb-add-belief" onClick={() => setBB({ beliefs: [...a.blockingBelief.beliefs, ""] })}>
              <Plus size={12} /> Add belief
            </SmallButton>
          </Field>
          <Field label="Why readers hold it">
            <TextArea testId="bb-why" value={a.blockingBelief.whyReadersHoldIt} onChange={(v) => setBB({ whyReadersHoldIt: v })} />
          </Field>
        </Card>

        {/* 3 ─ Chain */}
        <Card step={3} title="Chain (built backward)" testId="card-chain">
          <Hint>
            Start from the destination and ask: what does the reader need to believe just before this? Add that step, then
            repeat. Steps show here in reading order. Aim for 3–7.
          </Hint>

          <Node tone="opening" title="Opening (intro)" testId="node-opening">
            <Field label="Concrete problem" help="A specific situation the reader recognises.">
              <TextArea testId="opening-problem" value={a.opening.concreteProblem} onChange={(v) => setOpening({ concreteProblem: v })} />
            </Field>
            <Field label="Hook question" help="The question that makes them read on.">
              <TextArea testId="opening-hook" value={a.opening.hookQuestion} onChange={(v) => setOpening({ hookQuestion: v })} />
            </Field>
          </Node>

          <Connector>
            <SmallButton testId="add-step-before" primary onClick={() => insertLoop(0)}>
              <Plus size={12} /> {a.loops.length === 0 ? "Add the step just before the destination" : "Add the step before"}
            </SmallButton>
          </Connector>

          {a.loops.map((l, i) => (
            <React.Fragment key={l.id}>
              <LoopCard
                loop={l}
                index={i}
                count={a.loops.length}
                onChange={(patch) => setLoop(l.id, patch)}
                onMove={(dir) => moveLoop(i, dir)}
                onDelete={() => removeLoop(l, i)}
              />
              <Connector>
                {i < a.loops.length - 1 && (
                  <SmallButton testId="insert-step" onClick={() => insertLoop(i + 1)}>
                    <Plus size={12} /> Insert step here
                  </SmallButton>
                )}
              </Connector>
            </React.Fragment>
          ))}

          <Node tone="destination" title="Destination" testId="node-destination">
            <div style={{ fontSize: 13, color: a.destination.statement.trim() ? "var(--text-primary)" : "var(--text-muted)", lineHeight: 1.5 }}>
              {a.destination.statement.trim() || "Write the destination in step 1."}
            </div>
            {a.destination.openQuestion.trim() && (
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>Leaves open: {a.destination.openQuestion.trim()}</div>
            )}
          </Node>
        </Card>

        {/* 4 ─ Check */}
        <Card step={4} title="Check the chain" testId="card-check">
          <Field label="Does the chain connect?" help="Read it from the opening to the destination. Does each step follow from the one before?">
            <Segmented
              testId="connects"
              value={a.chainConnects === null ? "unchecked" : a.chainConnects ? "yes" : "no"}
              options={[
                ["yes", "Yes"],
                ["no", "No"],
                ["unchecked", "Not checked"],
              ]}
              onChange={(v) => setConnects(v === "yes" ? true : v === "no" ? false : null)}
            />
          </Field>

          {a.chainConnects === false && (
            <div data-testid="breaks">
              {a.breaks.map((k, i) => (
                <div key={k.id} data-testid="break-card" style={{ ...SUBCARD, marginBottom: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <strong style={{ fontSize: 13 }}>Break {i + 1}</strong>
                    <span style={{ flex: 1 }} />
                    <IconButton label="Remove break" onClick={() => update((p) => ({ ...p, breaks: p.breaks.filter((x) => x.id !== k.id) }))}>
                      <Trash size={13} />
                    </IconButton>
                  </div>
                  <Field label="Between">
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      <NodeSelect testId="break-from" a={a} nodes={nodes} value={k.betweenFrom} onChange={(v) => setBreak(k.id, { betweenFrom: v })} />
                      <span style={{ color: "var(--text-muted)" }}>→</span>
                      <NodeSelect testId="break-to" a={a} nodes={nodes} value={k.betweenTo} onChange={(v) => setBreak(k.id, { betweenTo: v })} />
                    </div>
                  </Field>
                  <Field label="Problem">
                    <Select testId="break-problem" value={k.problem} options={BREAK_PROBLEMS} onChange={(v) => setBreak(k.id, { problem: v as ArticleBreak["problem"] })} />
                  </Field>
                  <Field label="Detail">
                    <TextArea testId="break-detail" value={k.detail} onChange={(v) => setBreak(k.id, { detail: v })} />
                  </Field>
                  <Field label="Suggested fix">
                    <TextArea testId="break-fix" value={k.suggestedFix} onChange={(v) => setBreak(k.id, { suggestedFix: v })} />
                  </Field>
                </div>
              ))}
              <SmallButton testId="add-break" onClick={() => update((p) => ({ ...p, breaks: [...p.breaks, emptyBreak("opening", "destination")] }))}>
                <Plus size={12} /> Add break
              </SmallButton>
            </div>
          )}

          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>Checklist</div>
            <ul data-testid="checklist" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {checks.map((c) => (
                <li key={c.text} data-ok={c.ok ? "1" : "0"} style={{ fontSize: 12, display: "flex", gap: 8, padding: "2px 0", color: c.ok ? "var(--text-secondary)" : "var(--text-muted)" }}>
                  <span style={{ width: 14, color: c.ok ? "var(--accent-green)" : "var(--text-muted)" }}>{c.ok ? "✓" : "○"}</span>
                  {c.text}
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
          <SmallButton testId="copy-outline" onClick={() => void copyOutline()}>
            <Copy size={12} /> {copied ? "Copied" : "Copy as outline"}
          </SmallButton>
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Markdown, in reading order.</span>
        </div>
      </div>
    </div>
  );
}

// ─── Loop card ───────────────────────────────────────────────────────────────

function LoopCard({
  loop: l,
  index,
  count,
  onChange,
  onMove,
  onDelete,
}: {
  loop: ArticleLoop;
  index: number;
  count: number;
  onChange: (patch: Partial<ArticleLoop>) => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  const roleHelp = ROLES.find(([k]) => k === l.role)?.[2];
  const escHelp = ESCALATIONS.find(([k]) => k === l.escalation)?.[2];
  return (
    <div data-testid="loop-card" data-built={l.builtOrder} style={{ ...SUBCARD, borderLeft: "3px solid var(--accent-blue)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <strong data-testid="loop-position" style={{ fontSize: 13 }}>Loop {index + 1}</strong>
        <span data-testid="loop-built" title="The order you wrote this step in (1 = closest to the destination)" style={BADGE}>
          built #{l.builtOrder}
        </span>
        <span style={{ flex: 1 }} />
        <IconButton label="Move up" disabled={index === 0} onClick={() => onMove(-1)}>↑</IconButton>
        <IconButton label="Move down" disabled={index === count - 1} onClick={() => onMove(1)}>↓</IconButton>
        <IconButton label="Delete loop" onClick={onDelete}>
          <Trash size={13} />
        </IconButton>
      </div>
      <Field label="Question it answers" help="The question the reader has at this point.">
        <TextArea testId="loop-question" value={l.answersQuestion} onChange={(v) => onChange({ answersQuestion: v })} />
      </Field>
      <Field label="Belief the reader ends with" help="What they believe after this step.">
        <TextArea testId="loop-belief" value={l.belief} onChange={(v) => onChange({ belief: v })} />
      </Field>
      <Field label="Needed because" help="Which later step depends on this belief, and why.">
        <TextArea testId="loop-needed" value={l.neededBecause} onChange={(v) => onChange({ neededBecause: v })} />
      </Field>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
        <Field label="Role" help={roleHelp}>
          <Select testId="loop-role" value={l.role} options={ROLES} onChange={(v) => onChange({ role: v as ArticleLoop["role"] })} />
        </Field>
        <Field label="Escalation" help={escHelp}>
          <Select testId="loop-escalation" value={l.escalation} options={ESCALATIONS} onChange={(v) => onChange({ escalation: v as ArticleLoop["escalation"] })} />
        </Field>
      </div>
      <Field label="Evidence needed" help="Facts, examples, sources or stories this step needs.">
        <TextArea testId="loop-evidence" value={l.evidenceNeeded} onChange={(v) => onChange({ evidenceNeeded: v })} />
      </Field>
    </div>
  );
}

// ─── Small building blocks ───────────────────────────────────────────────────

const SUBCARD: CSSProperties = {
  border: "1px solid var(--border-color)",
  borderRadius: 8,
  background: "var(--bg-primary)",
  padding: 12,
};

const BADGE: CSSProperties = {
  fontSize: 10,
  padding: "1px 6px",
  borderRadius: 999,
  background: "var(--tag-bg)",
  color: "var(--tag-text)",
};

function Card({ step, title, testId, children }: { step: number; title: string; testId: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section
      data-testid={testId}
      style={{ border: "1px solid var(--border-color)", borderRadius: 10, background: "var(--bg-secondary)", marginBottom: 14 }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 12px",
          border: "none",
          background: "transparent",
          color: "var(--text-primary)",
          textAlign: "left",
        }}
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span style={{ ...BADGE, fontSize: 11 }}>{step}</span>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
      </button>
      {open && <div style={{ padding: "0 12px 12px" }}>{children}</div>}
    </section>
  );
}

function Node({ tone, title, testId, children }: { tone: "opening" | "destination"; title: string; testId: string; children: ReactNode }) {
  const color = tone === "opening" ? "var(--accent-amber)" : "var(--accent-green)";
  return (
    <div data-testid={testId} style={{ ...SUBCARD, borderLeft: `3px solid ${color}` }}>
      <div style={{ fontSize: 12, fontWeight: 700, color, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>{title}</div>
      {children}
    </div>
  );
}

function Connector({ children }: { children?: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 18, padding: "4px 0 4px 18px" }}>
      <span style={{ width: 2, alignSelf: "stretch", minHeight: 18, background: "var(--border-color)", borderRadius: 1 }} />
      {children}
    </div>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 4 }}>{label}</div>
      {children}
      {help && <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 3, lineHeight: 1.4 }}>{help}</div>}
    </div>
  );
}

function Hint({ children, warn }: { children: ReactNode; warn?: boolean }) {
  return (
    <div style={{ fontSize: 12, lineHeight: 1.5, color: warn ? "var(--accent-amber)" : "var(--text-muted)", margin: "0 0 10px" }}>{children}</div>
  );
}

function TextArea({ value, onChange, placeholder, testId }: { value: string; onChange: (v: string) => void; placeholder?: string; testId?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight + 2, 38)}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      data-testid={testId}
      rows={1}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      style={{ width: "100%", boxSizing: "border-box", resize: "none", padding: "8px", lineHeight: 1.45, fontFamily: "inherit", overflow: "hidden" }}
    />
  );
}

function Select({
  value,
  options,
  onChange,
  testId,
}: {
  value: string;
  options: readonly (readonly [string, string, string])[];
  onChange: (v: string) => void;
  testId?: string;
}) {
  return (
    <select data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} style={{ width: "100%", padding: "6px 8px" }}>
      <option value="">Choose…</option>
      {options.map(([k, label]) => (
        <option key={k} value={k}>
          {label}
        </option>
      ))}
    </select>
  );
}

function NodeSelect({ a, nodes, value, onChange, testId }: { a: Article; nodes: string[]; value: string; onChange: (v: string) => void; testId?: string }) {
  const known = nodes.includes(value);
  return (
    <select data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} style={{ padding: "6px 8px" }}>
      {!known && <option value={value}>{nodeLabel(a, value)}</option>}
      {nodes.map((n) => (
        <option key={n} value={n}>
          {nodeLabel(a, n)}
        </option>
      ))}
    </select>
  );
}

function Segmented({ value, options, onChange, testId }: { value: string; options: [string, string][]; onChange: (v: string) => void; testId?: string }) {
  return (
    <div data-testid={testId} role="radiogroup" style={{ display: "inline-flex", border: "1px solid var(--border-color)", borderRadius: 8, overflow: "hidden" }}>
      {options.map(([k, label], i) => {
        const on = k === value;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(k)}
            style={{
              padding: "6px 12px",
              fontSize: 12,
              border: "none",
              borderLeft: i > 0 ? "1px solid var(--border-color)" : "none",
              background: on ? "rgba(75, 156, 245, 0.22)" : "transparent",
              color: on ? "var(--accent-blue)" : "var(--text-secondary)",
              fontWeight: on ? 600 : 500,
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function SmallButton({ children, onClick, primary, testId }: { children: ReactNode; onClick: () => void; primary?: boolean; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "5px 10px",
        borderRadius: 6,
        border: `1px solid ${primary ? "rgba(75, 156, 245, 0.45)" : "var(--border-color)"}`,
        background: primary ? "rgba(75, 156, 245, 0.15)" : "var(--bg-tertiary)",
        color: primary ? "var(--accent-blue)" : "var(--text-primary)",
        fontSize: 12,
        fontWeight: 500,
      }}
    >
      {children}
    </button>
  );
}

function IconButton({ children, onClick, label, disabled }: { children: ReactNode; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 28,
        height: 28,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        border: "1px solid var(--border-color)",
        background: "transparent",
        color: "var(--text-secondary)",
        opacity: disabled ? 0.35 : 1,
        fontSize: 14,
        padding: 0,
      }}
    >
      {children}
    </button>
  );
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fall through to the old way (some webviews refuse the async clipboard).
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}
