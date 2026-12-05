import { RouterProvider } from "react-router"

import { ThemeProvider } from "./providers"
import { router } from "./router"

export const App = () => (
  <ThemeProvider>
    <RouterProvider router={router} />
  </ThemeProvider>
)
