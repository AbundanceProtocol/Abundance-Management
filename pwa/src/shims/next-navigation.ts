// Minimal stand-in for `next/navigation` backed by react-router, so components copied from the Next app run unchanged.
import { useMemo } from "react";
import { useLocation, useNavigate, useParams as useRouterParams, useSearchParams as useRouterSearchParams } from "react-router-dom";

type NavigateOptions = { scroll?: boolean };

export function useRouter() {
  const navigate = useNavigate();
  return useMemo(
    () => ({
      push: (href: string, _opts?: NavigateOptions) => navigate(href),
      replace: (href: string, _opts?: NavigateOptions) => navigate(href, { replace: true }),
      back: () => navigate(-1),
      forward: () => navigate(1),
      // Data is read from IndexedDB by the hooks themselves; there is no server render to refresh.
      refresh: () => {},
      prefetch: (_href: string) => {},
    }),
    [navigate]
  );
}

export function useSearchParams(): URLSearchParams {
  return useRouterSearchParams()[0];
}

export function usePathname(): string {
  return useLocation().pathname;
}

export function useParams<T extends Record<string, string>>(): T {
  return useRouterParams() as T;
}

export function redirect(href: string): never {
  window.location.replace(href);
  throw new Error(`Redirecting to ${href}`);
}
