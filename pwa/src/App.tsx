import { Suspense, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import ShareLinkPage from "@/components/ShareLinkPage";
import { startShareIntake } from "@/local/shareIntake";
import GTDBoard from "@/components/GTDBoard";
import CalendarStandaloneView from "@/components/CalendarStandaloneView";
import MindMapsView from "@/components/MindMapsView";
import PagesView from "@/components/PagesView";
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

/** Android app: opens the share form when another app shares a link to Abundance. */
function ShareIntake() {
  const navigate = useNavigate();
  useEffect(() => startShareIntake((to) => navigate(to)), [navigate]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={page(<GTDBoard />)} />
        <Route path="/calendar" element={page(<CalendarStandaloneView />)} />
        <Route path="/pages" element={page(<PagesView />)} />
        <Route path="/mind-maps" element={page(<MindMapsView />)} />
        <Route path="/task/:taskId" element={page(<TaskZoomRoute />)} />
        <Route path="/task/:taskId/workspace" element={page(<TaskWorkspaceRoute />)} />
        <Route path="/share" element={<ShareLinkPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ShareIntake />
      <Suspense fallback={null}>
        <QuickAccessFAB />
      </Suspense>
    </BrowserRouter>
  );
}
