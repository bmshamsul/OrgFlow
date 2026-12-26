import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";

import { configureApi } from "./api";
import { App } from "./App";
import { SessionProvider } from "./session";
import "@fontsource-variable/figtree";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/extra.css";
import "./styles/leave.css";
import "./styles/hr.css";
import "./styles/attendance.css";
import "./styles/payroll.css";
import "./styles/printing.css";
import "./styles/work.css";
import "./styles/finance.css";
import "./styles/sales.css";
import "./styles/comm.css";
import "./styles/reports.css";
import "./styles/overview.css";
import "./styles/redesign.css";
import "./styles/access.css";
import "./styles/recruit.css";
import "./styles/performance.css";
import "./styles/training.css";

// Same-origin API: nginx proxies /api to the backend in production, Vite proxies it in development.
configureApi();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: (count, error) => count < 1 && !(error as { status?: number }).status },
  },
});
const container = document.getElementById("root");
if (!container) throw new Error("Root element missing");

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);
