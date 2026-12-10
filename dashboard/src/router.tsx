import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { AppShell } from '@/layout/app-shell'
import { parsePeriod, type Period } from '@/lib/range'
import { ConfigPage } from '@/config/config-page'
import { Overview } from '@/pages/overview'
import { Requests } from '@/pages/requests'
import { SessionDetailPage } from '@/pages/session-detail'
import { Sessions } from '@/pages/sessions'

const rootRoute = createRootRoute({
  component: AppShell,
  // The range lives in the URL, so it survives reloads and moving between pages.
  validateSearch: (search: Record<string, unknown>): Partial<Period> =>
    search.range === undefined ? {} : parsePeriod(search),
})

const page = <const P extends string>(path: P, component: () => React.ReactNode) =>
  createRoute({ getParentRoute: () => rootRoute, path, component })

const routeTree = rootRoute.addChildren([
  page('/', Overview),
  page('/sessions', Sessions),
  page('/sessions/$sessionId', SessionDetailPage),
  page('/requests', Requests),
  page('/configuration', ConfigPage),
])

export const router = createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
