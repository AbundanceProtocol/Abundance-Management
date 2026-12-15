/**
 * Articles: a manual planner for persuasive nonfiction, built backward from the conclusion.
 * Each article is stored (and synced) as its own kv record `article:<id>`.
 */

export const ROLES = [
  ["supplies_missing_piece", "Supplies a missing piece", "Gives the reader a fact or idea they lacked."],
  ["loosens_blocking_belief", "Loosens the blocking belief", "Shows a case where the belief doesn't hold."],
  ["confronts_blocking_belief", "Confronts the blocking belief", "Names the belief and takes it on directly."],
  ["belief_fights_back", "Belief fights back", "States the strongest objection, then answers it."],
] as const;

export const ESCALATIONS = [
  ["first_crack", "First crack", "The first sign something is off."],
  ["scope", "Scope", "It's bigger or more widespread than it looked."],
  ["depth", "Depth", "It goes deeper than it looked."],
  ["stakes", "Stakes", "Why it matters to the reader."],
  ["tension_swing", "Tension swing", "A turn that raises or flips the tension."],
  ["reframe", "Reframe", "A new way of seeing what came before."],
  ["resolution", "Resolution", "Lands the reader at the destination."],
] as const;

export const BREAK_PROBLEMS = [
  ["unsupported_step", "Unsupported step", "A claim with no evidence behind it."],
  ["leap_too_big", "Leap too big", "Too far from the previous belief in one step."],
  ["objection_partly_true", "Objection partly true", "A fair objection the chain doesn't concede."],
  ["circular", "Circular", "A step assumes what it is meant to prove."],
  ["reader_too_far_away", "Reader too far away", "Starts further from the reader than they are."],
  ["identity_threat", "Identity threat", "Asks the reader to give up who they are."],
] as const;

export type ArticleRole = (typeof ROLES)[number][0];
export type ArticleEscalation = (typeof ESCALATIONS)[number][0];
export type ArticleBreakProblem = (typeof BREAK_PROBLEMS)[number][0];
export type BlockingBeliefType = "misconception" | "knowledge_gap";

export type ArticleLoop = {
  id: string;
  /** 1 = the first loop written (closest to the destination). */
  builtOrder: number;
  answersQuestion: string;
  belief: string;
  neededBecause: string;
  role: ArticleRole | "";
  escalation: ArticleEscalation | "";
  evidenceNeeded: string;
};

/** A chain node: "opening", "destination" or a loop id. */
export type ChainNodeRef = string;

export type ArticleBreak = {
  id: string;
  betweenFrom: ChainNodeRef;
  betweenTo: ChainNodeRef;
  problem: ArticleBreakProblem | "";
  detail: string;
  suggestedFix: string;
};

export type Article = {
  id: string;
  title: string;
  order: number;
  createdAt: string;
  updatedAt: string;
  destination: { statement: string; openQuestion: string };
  blockingBelief: { type: BlockingBeliefType | ""; beliefs: string[]; whyReadersHoldIt: string };
  opening: { concreteProblem: string; hookQuestion: string };
  /** Reading order: position = index + 1. */
  loops: ArticleLoop[];
  /** null = not checked yet. */
  chainConnects: boolean | null;
  breaks: ArticleBreak[];
};

export const ARTICLE_KEY_PREFIX = "article:";
export const articleKey = (id: string) => `${ARTICLE_KEY_PREFIX}${id}`;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const oneOf = <T extends string>(v: unknown, list: readonly (readonly [T, ...unknown[]])[]): T | "" =>
  list.some(([k]) => k === v) ? (v as T) : "";
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function newArticleId(): string {
  return crypto.randomUUID();
}

export function emptyArticle(id: string, order: number, at: string): Article {
  return {
    id,
    title: "",
    order,
    createdAt: at,
    updatedAt: at,
    destination: { statement: "", openQuestion: "" },
    blockingBelief: { type: "", beliefs: [""], whyReadersHoldIt: "" },
    opening: { concreteProblem: "", hookQuestion: "" },
    loops: [],
    chainConnects: null,
    breaks: [],
  };
}

export function emptyLoop(builtOrder: number): ArticleLoop {
  return {
    id: newArticleId(),
    builtOrder,
    answersQuestion: "",
    belief: "",
    neededBecause: "",
    role: "",
    escalation: "",
    evidenceNeeded: "",
  };
}

export function emptyBreak(from: ChainNodeRef, to: ChainNodeRef): ArticleBreak {
  return { id: newArticleId(), betweenFrom: from, betweenTo: to, problem: "", detail: "", suggestedFix: "" };
}

/** Fills in anything missing, so older or partial records (and future fields) are safe to render. */
export function normalizeArticle(raw: unknown, fallbackId = ""): Article {
  const r = obj(raw);
  const d = obj(r.destination);
  const b = obj(r.blockingBelief);
  const o = obj(r.opening);
  const beliefs = arr(b.beliefs).map(str);
  return {
    id: str(r.id) || fallbackId,
    title: str(r.title),
    order: typeof r.order === "number" ? r.order : 0,
    createdAt: str(r.createdAt),
    updatedAt: str(r.updatedAt),
    destination: { statement: str(d.statement), openQuestion: str(d.openQuestion) },
    blockingBelief: {
      type: b.type === "misconception" || b.type === "knowledge_gap" ? b.type : "",
      beliefs: beliefs.length ? beliefs : [""],
      whyReadersHoldIt: str(b.whyReadersHoldIt),
    },
    opening: { concreteProblem: str(o.concreteProblem), hookQuestion: str(o.hookQuestion) },
    loops: arr(r.loops).map((x, i) => {
      const l = obj(x);
      return {
        id: str(l.id) || `loop-${i}`,
        builtOrder: typeof l.builtOrder === "number" ? l.builtOrder : i + 1,
        answersQuestion: str(l.answersQuestion),
        belief: str(l.belief),
        neededBecause: str(l.neededBecause),
        role: oneOf(l.role, ROLES),
        escalation: oneOf(l.escalation, ESCALATIONS),
        evidenceNeeded: str(l.evidenceNeeded),
      };
    }),
    chainConnects: typeof r.chainConnects === "boolean" ? r.chainConnects : null,
    breaks: arr(r.breaks).map((x, i) => {
      const k = obj(x);
      return {
        id: str(k.id) || `break-${i}`,
        betweenFrom: str(k.betweenFrom) || "opening",
        betweenTo: str(k.betweenTo) || "destination",
        problem: oneOf(k.problem, BREAK_PROBLEMS),
        detail: str(k.detail),
        suggestedFix: str(k.suggestedFix),
      };
    }),
  };
}

export const labelOf = (list: readonly (readonly [string, string, string])[], key: string) =>
  list.find(([k]) => k === key)?.[1] ?? "";

/** Human name of a chain node, e.g. "Opening", "Loop 2", "Destination". */
export function nodeLabel(a: Article, ref: ChainNodeRef): string {
  if (ref === "opening") return "Opening";
  if (ref === "destination") return "Destination";
  const i = a.loops.findIndex((l) => l.id === ref);
  return i >= 0 ? `Loop ${i + 1}` : "(removed loop)";
}

export type RuleCheck = { ok: boolean; text: string };

/** The spec's rules, as a non-blocking checklist. */
export function checkArticle(a: Article): RuleCheck[] {
  const n = a.loops.length;
  const last = a.loops[n - 1];
  const sentences = a.destination.statement.trim().split(/(?<=[.!?])\s+(?=\S)/).filter(Boolean);
  return [
    { ok: a.destination.statement.trim() !== "", text: "Destination is written" },
    { ok: sentences.length <= 1, text: "Destination is one sentence" },
    { ok: a.destination.openQuestion.trim() !== "", text: "Destination leaves an open question" },
    {
      ok: a.blockingBelief.type !== "" && a.blockingBelief.beliefs.some((b) => b.trim() !== ""),
      text: "Blocking belief has a type and at least one belief",
    },
    { ok: a.opening.concreteProblem.trim() !== "" && a.opening.hookQuestion.trim() !== "", text: "Opening has a concrete problem and a hook question" },
    { ok: n >= 3 && n <= 7, text: `Chain has 3–7 loops (now ${n})` },
    { ok: a.loops.some((l) => l.role === "confronts_blocking_belief"), text: "At least one loop confronts the blocking belief" },
    { ok: !!last && last.escalation === "resolution", text: "The last loop's escalation is Resolution" },
    {
      ok: n > 0 && a.loops.every((l) => l.answersQuestion.trim() !== "" && l.belief.trim() !== ""),
      text: "Every loop has a question and a belief",
    },
    { ok: a.chainConnects !== null, text: "Chain checked (connects or breaks listed)" },
    { ok: a.chainConnects !== false || a.breaks.length > 0, text: "A chain that doesn't connect lists its breaks" },
  ];
}

export type ArticleStage = "not_started" | "conclusion" | "belief" | "chain";

export const STAGE_LABELS: Record<ArticleStage, string> = {
  not_started: "Not started",
  conclusion: "Conclusion",
  belief: "Belief",
  chain: "Chain",
};

const filled = (...vals: string[]) => vals.some((v) => v.trim() !== "");

/** The furthest step of the backward workflow that has anything in it (the title doesn't count). */
export function articleStage(a: Article): ArticleStage {
  if (a.loops.length > 0 || filled(a.opening.concreteProblem, a.opening.hookQuestion)) return "chain";
  if (a.blockingBelief.type !== "" || filled(a.blockingBelief.whyReadersHoldIt, ...a.blockingBelief.beliefs)) return "belief";
  if (filled(a.destination.statement, a.destination.openQuestion)) return "conclusion";
  return "not_started";
}

/** Extra detail for the list row once the article is in the Chain stage ("" otherwise). */
export function articleSummary(a: Article): string {
  if (articleStage(a) !== "chain") return "";
  const n = a.loops.length;
  const loops = `${n} loop${n === 1 ? "" : "s"}`;
  if (a.chainConnects === true) return `${loops} ✓`;
  const parts = [loops];
  if (a.chainConnects === false) parts.push(`${a.breaks.length} break${a.breaks.length === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

/** Markdown outline in reading order. */
export function articleToMarkdown(a: Article): string {
  const L: string[] = [];
  const line = (label: string, v: string) => {
    if (v.trim()) L.push(`- **${label}:** ${v.trim()}`);
  };
  L.push(`# ${a.title.trim() || "Untitled article"}`, "");
  L.push("## Blocking belief");
  line("Type", a.blockingBelief.type === "misconception" ? "Misconception" : a.blockingBelief.type === "knowledge_gap" ? "Knowledge gap" : "");
  for (const b of a.blockingBelief.beliefs) if (b.trim()) L.push(`- "${b.trim()}"`);
  line("Why readers hold it", a.blockingBelief.whyReadersHoldIt);
  L.push("", "## Opening");
  line("Concrete problem", a.opening.concreteProblem);
  line("Hook question", a.opening.hookQuestion);
  a.loops.forEach((l, i) => {
    L.push("", `## Loop ${i + 1} (built #${l.builtOrder})`);
    line("Question it answers", l.answersQuestion);
    line("Belief the reader ends with", l.belief);
    line("Needed because", l.neededBecause);
    line("Role", labelOf(ROLES, l.role));
    line("Escalation", labelOf(ESCALATIONS, l.escalation));
    line("Evidence needed", l.evidenceNeeded);
  });
  L.push("", "## Destination");
  line("Statement", a.destination.statement);
  line("Open question", a.destination.openQuestion);
  L.push("", "## Chain check");
  L.push(a.chainConnects === true ? "Connects." : a.chainConnects === false ? "Does not connect yet." : "Not checked.");
  for (const k of a.breaks) {
    L.push("", `### Break: ${nodeLabel(a, k.betweenFrom)} → ${nodeLabel(a, k.betweenTo)}`);
    line("Problem", labelOf(BREAK_PROBLEMS, k.problem));
    line("Detail", k.detail);
    line("Suggested fix", k.suggestedFix);
  }
  return L.join("\n") + "\n";
}
