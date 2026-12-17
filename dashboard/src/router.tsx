import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { AppShell } from '@/layout/app-shell'
import { parsePeriod, type Period } from '@/lib/range'
import { ConfigPage } from '@/config/config-page'
import { Insights } from '@/pages/insights'
import { ModelInsights } from '@/pages/insights-models'
import { ProviderInsights } from '@/pages/insights-providers'
import { AppsPage } from '@/pages/apps'
import { Requests } from '@/pages/requests'
import { SessionDetailPage } from '@/pages/session-detail'
import { Sessions } from '@/pages/sessions'

export type Search = Partial<Period> & { provider?: string; model?: string }

const rootRoute = createRootRoute({
  component: AppShell,
  // The range and filters live in the URL, so they survive reloads and can be linked to.
  validateSearch: (search: Record<string, unknown>): Search => ({
    ...(search.range === undefined ? {} : parsePeriod(search)),
    ...(typeof search.provider === 'string' && { provider: search.provider }),
    ...(typeof search.model === 'string' && { model: search.model }),
    ...(search.app !== undefined && /^\d+$/.test(String(search.app)) && { app: String(search.app) }),
  }),
})

const page = <const P extends string>(path: P, component: () => React.ReactNode) =>
  createRoute({ getParentRoute: () => rootRoute, path, component })

const routeTree = rootRoute.addChildren([
  page('/', Insights),
  page('/insights/models', ModelInsights),
  page('/insights/providers', ProviderInsights),
  page('/sessions', Sessions),
  page('/sessions/$sessionId', SessionDetailPage),
  page('/requests', Requests),
  page('/apps', AppsPage),
  page('/configuration', ConfigPage),
])

export const router = createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
