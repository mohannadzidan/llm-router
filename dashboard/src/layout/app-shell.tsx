import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import {
  RiBarChartBoxLine,
  RiChat3Line,
  RiCpuLine,
  RiExchangeLine,
  RiLogoutBoxRLine,
  RiMoonLine,
  RiRouteLine,
  RiServerLine,
  RiSettings3Line,
  RiSunLine,
} from '@remixicon/react'
import { Toaster } from 'sonner'
import { useTheme } from '@/components/theme-provider'
import { Button } from '@/components/ui/button'
import { clearKey } from '@/lib/api'

const NAV = [
  { to: '/', label: 'Insights', icon: RiBarChartBoxLine },
  { to: '/insights/models', label: 'Models', icon: RiCpuLine, sub: true },
  { to: '/insights/providers', label: 'Providers', icon: RiServerLine, sub: true },
  { to: '/sessions', label: 'Sessions', icon: RiChat3Line },
  { to: '/requests', label: 'Requests', icon: RiExchangeLine },
  { to: '/configuration', label: 'Configuration', icon: RiSettings3Line },
] as const

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const { theme, setTheme } = useTheme()
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)

  return (
    <div className="min-h-svh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 z-20 flex items-center gap-1 border-b bg-card/80 p-3 backdrop-blur md:h-svh md:flex-col md:items-stretch md:border-r md:border-b-0 md:p-4">
        <div className="mr-3 flex items-center gap-2.5 md:mr-0 md:mb-6 md:px-2">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <RiRouteLine className="size-4.5" />
          </span>
          <span className="hidden font-heading text-base font-semibold sm:block">LLM Router</span>
        </div>
        <nav aria-label="Main" className="flex gap-1 md:flex-col">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              // The time range goes along; a page's filters stay behind.
              search={({ range, from, to }) => ({ range, from, to })}
              activeOptions={{ exact: item.to === '/', includeSearch: false }}
              aria-label={item.label}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[status=active]:bg-accent data-[status=active]:text-accent-foreground ${
                'sub' in item ? 'md:ml-6 md:py-1.5' : ''
              }`}
            >
              <item.icon className="size-4.5" />
              <span className="hidden md:block">{item.label}</span>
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
            {dark ? <RiSunLine /> : <RiMoonLine />}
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
            <RiLogoutBoxRLine />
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
