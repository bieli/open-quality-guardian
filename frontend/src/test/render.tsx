import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReactElement } from "react";
import { RoutesApp } from "../routes";
import { PID } from "./fixtures";

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location">{loc.pathname}</output>;
}

export function testQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
}

/**
 * Render the real app (routes, project shell, config context) at `path` against the fake backend.
 * `mode` presets the 150% / 100% switch the way ConfigProvider persists it.
 */
export function renderApp(path: string, opts: { mode?: "150" | "100"; configId?: string | null } = {}) {
  if (opts.mode) {
    sessionStorage.setItem(`oqg-config:${PID}`, JSON.stringify({ mode: opts.mode, configId: opts.configId ?? null }));
  }
  const client = testQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <RoutesApp />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

/** Render a single element with query + router context. */
export function renderWithProviders(ui: ReactElement, path = "/") {
  const client = testQueryClient();
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          {ui}
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

export const location = () => screen.getByTestId("location").textContent;
