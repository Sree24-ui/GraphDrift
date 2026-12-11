import { AnimatePresence, m } from 'motion/react'

import { useMotionTransition } from '../hooks/useMotionTransition'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'

import { useAuth } from '../auth/useAuth'
import AppBackground from './AppBackground'
import MaterialIcon from './MaterialIcon'

const navItems = [
  { to: '/', label: 'Live Monitor', icon: 'monitoring', end: true },
  { to: '/alerts', label: 'Alert Queue', icon: 'warning' },
  { to: '/lab', label: 'Attack Lab', icon: 'science' },
  { to: '/reports', label: 'Reports', icon: 'assessment' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
]

export default function Layout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const transition = useMotionTransition(0.18)

  const handleLogout = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="relative flex min-h-screen overflow-hidden">
      <AppBackground />

      <aside aria-label="Sidebar" className="fixed left-0 top-0 z-50 hidden h-full w-64 flex-col rounded-r-xl border-r border-primary/10 bg-surface/60 py-6 shadow-glacier backdrop-blur-xl md:flex">
        <div className="mb-8 flex items-center gap-3 px-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/30 bg-primary/20 text-primary shadow-primary-glow">
            <MaterialIcon name="hub" size={20} />
          </div>
          <div>
            <h1 className="font-headline text-xl font-semibold tracking-tight text-primary">
              FraudGraph
            </h1>
            <p className="text-xs font-medium uppercase tracking-wider text-on-surface-variant">
              Fraud Detection
            </p>
          </div>
        </div>

        <nav aria-label="Main" className="flex flex-1 flex-col gap-1 font-body text-sm font-medium tracking-wide">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                [
                  'nav-link',
                  isActive ? 'nav-link-active' : 'nav-link-inactive',
                ].join(' ')
              }
            >
              {({ isActive }) => (
                <>
                  <MaterialIcon name={item.icon} filled={isActive} size={20} />
                  <span>{item.label}</span>
                  {isActive && (
                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-primary shadow-primary-glow" />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto px-6">
          <div className="glass-panel rounded-xl p-3 transition-colors hover:bg-primary/5">
            <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/20 bg-gradient-to-br from-primary/20 to-tertiary/10 text-primary">
              <MaterialIcon name="shield_person" size={20} />
            </div>
            <div>
              <p className="text-sm font-semibold text-on-surface">{user?.username}</p>
              <p className="text-xs capitalize text-on-surface-variant">{user?.role}</p>
            </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-primary/15 px-3 py-2 text-xs text-on-surface-variant transition hover:border-primary/30 hover:text-primary"
            >
              <MaterialIcon name="logout" size={16} />
              Log out
            </button>
          </div>
        </div>
      </aside>

      <main className="relative z-10 flex min-h-screen min-w-0 flex-1 flex-col md:ml-64">
        <header className="sticky top-0 z-40 flex items-center justify-between border-b border-primary/10 bg-surface/60 px-4 py-3 backdrop-blur-lg md:hidden">
          <div className="flex items-center gap-2">
            <MaterialIcon name="hub" className="text-primary" size={22} />
            <span className="font-headline text-lg font-bold text-primary">
              FraudGraph
            </span>
          </div>
          <div className="flex items-center gap-2 text-on-surface-variant">
            <span className="hidden text-xs capitalize sm:inline">{user?.username} · {user?.role}</span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-full p-2 transition-colors hover:bg-surface-bright/50 hover:text-on-surface"
              aria-label="Log out"
            >
              <MaterialIcon name="logout" size={20} />
            </button>
          </div>
        </header>

        <nav aria-label="Main (compact)" className="flex gap-1 overflow-x-auto border-b border-primary/10 px-3 py-2 md:hidden">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                [
                  'flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                  isActive
                    ? 'bg-primary/10 text-primary shadow-[0_0_15px_rgba(125,211,252,0.1)]'
                    : 'text-on-surface-variant hover:text-on-surface',
                ].join(' ')
              }
            >
              <MaterialIcon name={item.icon} size={16} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="min-h-0 flex-1 overflow-hidden p-4 md:p-6 lg:p-8">
          <AnimatePresence mode="wait" initial={false}>
            <m.div
              key={location.pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={transition}
              className="h-full"
            >
              <Outlet />
            </m.div>
          </AnimatePresence>
        </div>
      </main>
    </div>
  )
}
