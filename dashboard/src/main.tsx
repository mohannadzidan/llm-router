import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from '@tanstack/react-router'
import { ThemeProvider } from '@/components/theme-provider'
import { KeyGate } from '@/key-gate'
import { router } from '@/router'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <KeyGate>
        <RouterProvider router={router} />
      </KeyGate>
    </ThemeProvider>
  </StrictMode>,
)
