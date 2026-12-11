import type { Section } from "@/lib/types";

/** Board scopes; each one is its own page (see `tasksViewHref`). Legacy URLs used `/?view=`. */
export type TasksViewFilter = "all" | "recurring" | "todo" | "project" | "links";

const VALID: TasksViewFilter[] = ["all", "recurring", "todo", "project", "links"];

export function parseTasksViewParam(raw: string | null): TasksViewFilter {
  if (!raw) return "all";
  const v = raw.toLowerCase().trim();
  return VALID.includes(v as TasksViewFilter) ? (v as TasksViewFilter) : "all";
}

const isLinks = (s: Section) => s.role === "links";

export function filterSectionsByTasksView(
  sections: Section[],
  view: TasksViewFilter
): Section[] {
  return sections.filter((s) => {
    if (view === "links") return isLinks(s);
    if (isLinks(s)) return false; // Links only appear on their own page.
    if (view === "recurring") return s.type === "recurring";
    if (view === "todo") return s.type === "todo";
    if (view === "project") return s.type === "project";
    return true;
  });
}

const HREF: Record<TasksViewFilter, string> = {
  all: "/",
  project: "/projects",
  recurring: "/recurring",
  todo: "/todo",
  links: "/links",
};

/** The page for a scope. */
export function tasksViewHref(view: TasksViewFilter): string {
  return HREF[view];
}

/** Scope for a pathname, or null when the path isn't a board page. */
export function tasksViewForPath(pathname: string): TasksViewFilter | null {
  const hit = (Object.entries(HREF) as [TasksViewFilter, string][]).find(([, href]) => href === pathname);
  return hit ? hit[0] : null;
}

/** Page heading. */
export function tasksViewTitle(view: TasksViewFilter): string {
  switch (view) {
    case "all":
      return "Project Manager";
    case "project":
      return "Projects";
    case "recurring":
      return "Recurring";
    case "todo":
      return "To-do list";
    case "links":
      return "Links";
  }
}

export function tasksViewShortLabel(view: TasksViewFilter): string {
  switch (view) {
    case "all":
      return "All sections";
    case "recurring":
      return "Recurring";
    case "todo":
      return "To-do";
    case "project":
      return "Projects";
    case "links":
      return "Links";
  }
}

export function tasksViewDescription(view: TasksViewFilter): string {
  switch (view) {
    case "all":
      return "All section types";
    case "recurring":
      return "Habits & scheduled repeats";
    case "todo":
      return "Simple lists";
    case "project":
      return "Critical path & timelines";
    case "links":
      return "Saved from other apps";
  }
}
