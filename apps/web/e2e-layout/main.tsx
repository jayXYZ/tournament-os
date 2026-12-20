import { toast } from 'sonner'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { routeTree } from '../src/routeTree.gen'
import { Fields } from './fields'

const router = createRouter({ routeTree, context: {} as never })
createRoot(document).render(
  location.pathname === '/fields' ? (
    <Fields />
  ) : (
    <RouterProvider router={router} />
  ),
)

window.addEventListener('layout-toast', () => toast('Decklist saved'))
