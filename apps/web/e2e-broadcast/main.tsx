import { createRoot } from 'react-dom/client'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { ConvexReactClient } from 'convex/react'
import { routeTree } from '../src/routeTree.gen'

const convexClient = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL, {
  logger: false,
  unsavedChangesWarning: false,
})
const router = createRouter({ routeTree, context: { convexClient } as never })
createRoot(document).render(<RouterProvider router={router} />)
