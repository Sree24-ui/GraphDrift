import { LazyMotion, MotionConfig } from 'motion/react'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'

import { AuthProvider } from './auth/AuthContext'
import { useAuth } from './auth/useAuth'
import ErrorBoundary from './components/ErrorBoundary'
import Layout from './components/Layout'
import LoadingSpinner from './components/LoadingSpinner'
import ToastProvider from './components/ToastProvider'
import Login from './pages/Login'

// Every authenticated page is split out so the first load only ships the
// shell and the login form. Charts (recharts) and the force graph load with
// the page that needs them.
const LiveMonitor = lazy(() => import('./pages/LiveMonitor'))
const AlertQueue = lazy(() => import('./pages/AlertQueue'))
const AccountDetail = lazy(() => import('./pages/AccountDetail'))
const AttackLab = lazy(() => import('./pages/AttackLab'))
const Reports = lazy(() => import('./pages/Reports'))
const Settings = lazy(() => import('./pages/Settings'))

function ProtectedLayout() {
  const { user, checking } = useAuth()
  const location = useLocation()
  if (checking) {
    return <LoadingSpinner label="Validating secure session…" className="min-h-screen" />
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  return <Layout />
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          {/* reducedMotion="user" makes every motion component below fall back
              to an instant state change when the OS asks for less motion. */}
          <MotionConfig reducedMotion="user">
          <LazyMotion features={() => import('./motion-features').then((m) => m.default)} strict>
          <ToastProvider>
          <Suspense fallback={<LoadingSpinner label="Loading workspace…" className="min-h-screen" />}>
            <Routes>
              <Route path="login" element={<Login />} />
              <Route element={<ProtectedLayout />}>
                <Route index element={<LiveMonitor />} />
                <Route path="alerts" element={<AlertQueue />} />
                <Route path="accounts/:accountId" element={<AccountDetail />} />
                <Route path="lab" element={<AttackLab />} />
                <Route path="reports" element={<Reports />} />
                <Route path="settings" element={<Settings />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
          </ToastProvider>
          </LazyMotion>
          </MotionConfig>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
