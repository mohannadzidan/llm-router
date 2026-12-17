import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import {
  ChartBarIcon,
  ChatCircleIcon,
  CpuIcon,
  ArrowsLeftRightIcon,
  SignOutIcon,
  MoonIcon,
  HardDrivesIcon,
  GearIcon,
  KeyIcon,
  SunIcon,
} from '@phosphor-icons/react'
import { Toaster } from 'sonner'
import { useTheme } from '@/components/theme-provider'
import { Button } from '@/components/ui/button'
import { clearKey } from '@/lib/api'

const NAV = [
  { to: '/', label: 'Insights', icon: ChartBarIcon },
  { to: '/insights/models', label: 'Models', icon: CpuIcon, sub: true },
  { to: '/insights/providers', label: 'Providers', icon: HardDrivesIcon, sub: true },
  { to: '/sessions', label: 'Sessions', icon: ChatCircleIcon },
  { to: '/requests', label: 'Requests', icon: ArrowsLeftRightIcon },
  { to: '/apps', label: 'Apps', icon: KeyIcon },
  { to: '/configuration', label: 'Configuration', icon: GearIcon },
] as const

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const { theme, setTheme } = useTheme()
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)

  return (
    <div className="min-h-svh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 z-20 flex items-center gap-1 border-b bg-card/80 p-3 backdrop-blur md:h-svh md:flex-col md:items-stretch md:border-r md:border-b-0 md:p-4">
        <div className="mr-3 flex items-center gap-2.5 md:mr-0 md:mb-6 md:px-2">
          <img src="/logo.png" alt="" className="size-10" />
          <span className="hidden font-heading text-base font-semibold sm:block">Physar</span>
        </div>
        <nav aria-label="Main" className="flex gap-1 md:flex-col">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              // The time range goes along; a page's filters stay behind.
              search={({ range, from, to, app }) => ({ range, from, to, app })}
              activeOptions={{ exact: item.to === '/', includeSearch: false }}
              aria-label={item.label}
              className={`group flex items-center gap-1.5 rounded-lg p-1 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[status=active]:font-semibold data-[status=active]:text-foreground ${
                'sub' in item ? 'md:ml-6 md:py-1.5' : ''
              }`}
            >
              {({ isActive }) => (
                <>
                  <span className="flex h-7 w-9 items-center justify-center rounded-full transition-colors group-hover:bg-muted group-data-[status=active]:bg-primary group-data-[status=active]:text-primary-foreground md:w-11">
                    <item.icon className="size-5" weight={isActive ? 'fill' : 'regular'} />
                  </span>
                  <span className="hidden md:block">{item.label}</span>
                </>
              )}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex gap-1 md:mt-auto md:ml-0 md:justify-between">
          <Button
            variant="ghost"
            size="icon"
            aria-label={dark ? 'Use light theme' : 'Use dark theme'}
            onClick={() => setTheme(dark ? 'light' : 'dark')}
          >
            {dark ? <SunIcon /> : <MoonIcon />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Sign out"
            onClick={() => {
              clearKey()
              location.reload()
            }}
          >
            <SignOutIcon />
          </Button>
        </div>
      </aside>
      <main className="min-w-0 p-4 md:p-8">
        {/* Keyed by path, so each page eases in. */}
        <div key={pathname} className="page-in mx-auto max-w-6xl">
          <Outlet />
        </div>
      </main>
      <Toaster position="top-center" theme={theme} richColors />
    </div>
  )
}
