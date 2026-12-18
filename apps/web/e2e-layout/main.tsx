import { toast } from 'sonner'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { routeTree } from '../src/routeTree.gen'

const router = createRouter({ routeTree, context: {} as never })
createRoot(document).render(<RouterProvider router={router} />)

window.addEventListener('layout-toast', () => toast('Decklist saved'))
