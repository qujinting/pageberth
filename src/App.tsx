import * as React from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { FullScreenLoader } from "./components/ui";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import Setup from "./pages/Setup";
import NotFound from "./pages/NotFound";

const Workspace = React.lazy(() => import("./pages/Workspace"));
const WorkspaceHome = React.lazy(() => import("./pages/WorkspaceHome"));
const PageView = React.lazy(() => import("./pages/PageView"));
const ShareView = React.lazy(() => import("./pages/ShareView"));
const AdminConsole = React.lazy(() => import("./pages/Admin"));

function RequireAuth() {
  const { loading, user, needsSetup } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader label="正在打开文档空间…" />;
  if (needsSetup) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

function RequireAdmin() {
  const { loading, user, needsSetup, features } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader label="正在打开管理后台…" />;
  if (needsSetup) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (user.role !== "admin" || !features.adminConsole) return <Navigate to="/app" replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <React.Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/setup" element={<Setup />} />
        <Route path="/app" element={<RequireAuth />}>
          <Route element={<Workspace />}>
            <Route index element={<WorkspaceHome />} />
            <Route path="pages/:pageId" element={<PageView />} />
          </Route>
        </Route>
        <Route path="/admin" element={<RequireAdmin />}>
          <Route index element={<AdminConsole />} />
        </Route>
        <Route path="/s/:token" element={<ShareView />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </React.Suspense>
  );
}
