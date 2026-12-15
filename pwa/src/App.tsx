import { Suspense, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { parseTasksViewParam, tasksViewHref } from "@/lib/tasksViewFilter";
import ShareLinkPage from "@/components/ShareLinkPage";
import { startShareIntake } from "@/local/shareIntake";
import { onReminderOpened } from "@/local/reminders";
import GTDBoard from "@/components/GTDBoard";
import CalendarStandaloneView from "@/components/CalendarStandaloneView";
import MindMapsView from "@/components/MindMapsView";
import PagesView from "@/components/PagesView";
import ArticlesView from "@/components/ArticlesView";
import TaskZoomView from "@/components/TaskZoomView";
import TaskWorkspaceView from "@/components/TaskWorkspaceView";
import { QuickAccessFAB } from "@/components/QuickAccessFAB";

function Loading() {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "40vh",
        color: "var(--text-muted)",
        fontSize: 14,
      }}
    >
      Loading…
    </div>
  );
}

const page = (el: ReactNode) => <Suspense fallback={<Loading />}>{el}</Suspense>;

function TaskZoomRoute() {
  const { taskId = "" } = useParams();
  return <TaskZoomView key={taskId} taskId={taskId} />;
}

function TaskWorkspaceRoute() {
  const { taskId = "" } = useParams();
  return <TaskWorkspaceView key={taskId} taskId={taskId} />;
}

/** Main board. Old `/?view=x` links now redirect to that scope's own page. */
function HomeRoute() {
  const [params] = useSearchParams();
  const view = params.get("view");
  if (view) {
    const scope = parseTasksViewParam(view);
    if (scope !== "all") {
      const restParams = new URLSearchParams(params); // copy: never mutate the router's object
      restParams.delete("view");
      const rest = restParams.toString();
      return <Navigate to={tasksViewHref(scope) + (rest ? `?${rest}` : "")} replace />;
    }
  }
  return page(<GTDBoard key="all" scope="all" />);
}

/** Android app: opens the share form when another app shares a link to Abundance. */
function ShareIntake() {
  const navigate = useNavigate();
  useEffect(() => startShareIntake((to) => navigate(to)), [navigate]);
  return null;
}

/** Android and Windows apps: open the task when its reminder notification is tapped. */
function ReminderTaps() {
  const navigate = useNavigate();
  useEffect(() => onReminderOpened((taskId) => navigate(`/task/${taskId}`)), [navigate]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/projects" element={page(<GTDBoard key="project" scope="project" />)} />
        <Route path="/recurring" element={page(<GTDBoard key="recurring" scope="recurring" />)} />
        <Route path="/todo" element={page(<GTDBoard key="todo" scope="todo" />)} />
        <Route path="/links" element={page(<GTDBoard key="links" scope="links" />)} />
        <Route path="/calendar" element={page(<CalendarStandaloneView />)} />
        <Route path="/pages" element={page(<PagesView />)} />
        <Route path="/articles" element={page(<ArticlesView />)} />
        <Route path="/articles/:articleId" element={page(<ArticlesView />)} />
        <Route path="/mind-maps" element={page(<MindMapsView />)} />
        <Route path="/task/:taskId" element={page(<TaskZoomRoute />)} />
        <Route path="/task/:taskId/workspace" element={page(<TaskWorkspaceRoute />)} />
        <Route path="/share" element={<ShareLinkPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ShareIntake />
      <ReminderTaps />
      <Suspense fallback={null}>
        <QuickAccessFAB />
      </Suspense>
    </BrowserRouter>
  );
}
