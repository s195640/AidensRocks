import { lazy, Suspense, useEffect, useState } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import styles from "./App.module.css";
import Footer from "./components/footer/Footer.jsx";
import NavBar from "./components/navbar/Navbar.jsx";
import QRRedirect from "./components/qrredirect/QRRedirect.jsx";
import NotFoundRedirect from "./components/notfoundredirect/NotFoundRedirect.jsx";
import Home from "./pages/home/Home.jsx";
import Photos from "./pages/photos/Photos.jsx";
import Birthdays from "./pages/birthdays/Birthdays.jsx";
import HonoringAiden from "./pages/honoring-aiden/HonoringAiden.jsx";
import ShareYourRock from "./pages/share-your-rock/ShareYourRock.jsx";
import Map from "./pages/map/Map.jsx";

import PrivateRoute from "./admin/components/PrivateRoute.jsx";
import { AuthProvider, useAuth } from "./admin/context/AuthContext.jsx";
import { LEVELS } from "./admin/utils/accessLevels.js";
import SignIn from "./pages/account/SignIn.jsx";
import SignUp from "./pages/account/SignUp.jsx";
import SignOut from "./pages/account/SignOut.jsx";
import VerifyEmail from "./pages/account/VerifyEmail.jsx";
import ForgotPassword from "./pages/account/ForgotPassword.jsx";
import ResetPassword from "./pages/account/ResetPassword.jsx";
import FollowRocks from "./pages/follow-rocks/FollowRocks.jsx";
import Sudc from "./pages/sudc/Sudc.jsx";
import TrackTheRocks from "./pages/track-the-rocks/TrackTheRocks.jsx";
import AllRocks from "./pages/all-rocks/AllRocks.jsx";
import PAGE_PATHS from "./adminContent/pagePaths.js";
import { PreviewProvider } from "./adminContent/PreviewContext.jsx";
import { UnsavedChangesProvider } from "./context/UnsavedChangesContext.jsx";
import { pageChanged } from "./utils/activity.js";
import { getWithRetry } from "./utils/getWithRetry.js";
import ErrorBoundary from "./components/error-boundary/ErrorBoundary.jsx";

// The admin pages load on demand, so visitors to the public site never
// download admin code (or Recharts, used only by the dashboard).
const Admin = lazy(() => import("./admin/pages/admin/Admin.jsx"));
const ActivityAdmin = lazy(() => import("./admin/pages/activity/ActivityAdmin.jsx"));
const Albums = lazy(() => import("./admin/pages/albums/Albums.jsx"));
const Jobs = lazy(() => import("./admin/pages/jobs/Jobs.jsx"));
const AccountsAdmin = lazy(() => import("./admin/pages/accounts/AccountsAdmin.jsx"));
const Rocks = lazy(() => import("./admin/pages/rocks/Rocks.jsx"));
const Users = lazy(() => import("./admin/pages/users/Users.jsx"));
const JourneyAdmin = lazy(() => import("./admin/pages/journey/JourneyAdmin.jsx"));
const RockRequestsAdmin = lazy(() => import("./admin/pages/rock-requests/RockRequestsAdmin.jsx"));
const MusicAdmin = lazy(() => import("./admin/pages/music/MusicAdmin.jsx"));
const HonoringAidenAdmin = lazy(() => import("./admin/pages/honoring-aiden/HonoringAidenAdmin.jsx"));
const PagesAdmin = lazy(() => import("./admin/pages/pages/PagesAdmin.jsx"));
const SettingsAdmin = lazy(() => import("./admin/pages/settings/SettingsAdmin.jsx"));
const EmailPreview = lazy(() => import("./admin/pages/pages/email-preview/EmailPreview.jsx"));

const adminNavItems = [
  { path: "/admin", label: "Dashboard" },
  { path: "/admin/activity", label: "Activity" },
  { path: "/admin/jobs", label: "Jobs" },
  { path: "/admin/users", label: "Artists" },
  { path: "/admin/accounts", label: "Accounts" },
  { path: "/admin/rocks", label: "Rocks" },
  { path: "/admin/rock-requests", label: "Rock Requests" },
  { path: "/admin/albums", label: "Albums" },
  { path: "/admin/journey", label: "Journey" },
  { path: "/admin/music", label: "Music" },
  { path: "/admin/pages", label: "Page Details" },
  { path: "/admin/honoring-aiden", label: "Honoring Aiden" },
  { path: "/admin/settings", label: "Settings" },
  { path: "/", label: "Exit Admin" },
];

function AppContent() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith("/admin");
  const [publicNavItems, setPublicNavItems] = useState([]);
  const { account, isAuthenticated, isUser, isAdmin } = useAuth();

  // Site activity: one page view per route. Here in AppContent (the parent)
  // so it runs after the route's own effects -- the /qr and not-found
  // redirects mark their path as "not a page view" first.
  useEffect(() => {
    pageChanged(location.pathname);
  }, [location.pathname]);

  useEffect(() => {
    getWithRetry("/api/pages")
      .then((res) => {
        setPublicNavItems(
          res.data.map((p) => ({
            slug: p.slug,
            path: PAGE_PATHS[p.slug] || `/${p.slug}`,
            label: p.nav_label,
          }))
        );
      })
      .catch((err) => console.error("Failed to load nav pages:", err));
  }, []);

  // Signed-in-only pages (My Rocks) are hidden from everyone else, and
  // Admin (admins only) is the last menu item. Sign In / "Welcome <name>" +
  // Sign out is not a menu item — the navbar shows it in its own spot at
  // the far right (see Navbar.jsx's account block).
  const visiblePublicNavItems = [
    ...publicNavItems.filter((item) => item.slug !== "follow-rocks" || isUser),
    ...(isAdmin ? [{ path: "/admin", label: "Admin" }] : []),
  ];

  return (
    <div className={styles.appContainer}>
      <NavBar
        navItems={isAdminRoute ? adminNavItems : visiblePublicNavItems}
        account={isAuthenticated ? account : null}
      />
      {/* A crash shows a gentle "Something went wrong" instead of a blank
          page; it clears when the visitor goes to another page. */}
      <ErrorBoundary where="page" resetKey={location.pathname}>
      <Suspense fallback={<div className={styles.loading}>Loading...</div>}>
      <Routes>
        {/* Public Routes */}
        <Route path="/" element={<Home />} />
        <Route path="/qr" element={<QRRedirect />} />
        <Route path="/share-your-rock" element={<ShareYourRock />} />
        <Route path="/photos" element={<Photos />} />
        <Route path="/birthdays" element={<Birthdays />} />
        <Route path="/honoring-aiden/*" element={<HonoringAiden />} />
        <Route path="/track-the-rocks" element={<TrackTheRocks />} />
        <Route path="/all-rocks" element={<AllRocks />} />
        <Route path="/map" element={<Map />} />
        <Route path="/sudc" element={<Sudc />} />
        <Route path="/login" element={<SignIn />} />
        <Route path="/sign-up" element={<SignUp />} />
        <Route path="/sign-out" element={<SignOut />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route
          path="/follow-rocks"
          element={
            <PrivateRoute minLevel={LEVELS.USER}>
              <FollowRocks />
            </PrivateRoute>
          }
        />

        {/* Admin Routes */}
        <Route
          path="/admin"
          element={
            <PrivateRoute>
              <Admin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/activity"
          element={
            <PrivateRoute>
              <ActivityAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/jobs"
          element={
            <PrivateRoute>
              <Jobs />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/users"
          element={
            <PrivateRoute>
              <Users />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/accounts"
          element={
            <PrivateRoute>
              <AccountsAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/rocks"
          element={
            <PrivateRoute>
              <Rocks />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/albums"
          element={
            <PrivateRoute>
              <Albums />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/journey"
          element={
            <PrivateRoute>
              <JourneyAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/rock-requests"
          element={
            <PrivateRoute>
              <RockRequestsAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/music"
          element={
            <PrivateRoute>
              <MusicAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/pages"
          element={
            <PrivateRoute>
              <PagesAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/settings"
          element={
            <PrivateRoute>
              <SettingsAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/honoring-aiden/*"
          element={
            <PrivateRoute>
              <HonoringAidenAdmin />
            </PrivateRoute>
          }
        />
        <Route
          path="/admin/preview-email/:slug"
          element={
            <PrivateRoute>
              <EmailPreview />
            </PrivateRoute>
          }
        />

        {/* Catch-all: any unmatched path logs a hit and redirects home */}
        <Route path="*" element={<NotFoundRedirect />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>
      <Footer />
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <PreviewProvider>
        <UnsavedChangesProvider>
          <AppContent />
        </UnsavedChangesProvider>
      </PreviewProvider>
    </AuthProvider>
  );
}

export default App;
