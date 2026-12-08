import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const ticketLists = new Set(['duty', 'owner', 'relation', 'view', 'intervene', 'all']);
export function isFocusedRoute(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'workflow') return parts.length > 1;
  return parts[0] === 'ticket' && parts.length > 1 && !ticketLists.has(parts[1]);
}

export function useSidebarControl(pathname: string) {
  const [state, setState] = useState(() => ({ pathname, expanded: !isFocusedRoute(pathname) }));
  const expanded = state.pathname === pathname ? state.expanded : !isFocusedRoute(pathname);
  const latest = useRef({ pathname, expanded }); latest.current = { pathname, expanded };
  const manualRevision = useRef(0);
  const focus = useRef<{ pathname: string; count: number; expanded: boolean; manualRevision: number } | null>(null);
  useEffect(() => {
    setState(previous => previous.pathname === pathname ? previous : { pathname, expanded: !isFocusedRoute(pathname) });
  }, [pathname]);
  const collapse = useCallback(() => setState({ pathname, expanded: false }), [pathname]);
  const toggle = useCallback(() => {
    manualRevision.current++;
    setState(previous => ({ pathname,
      expanded: !(previous.pathname === pathname ? previous.expanded : !isFocusedRoute(pathname)) }));
  }, [pathname]);
  const beginFocus = useCallback(() => {
    if (!focus.current || focus.current.pathname !== pathname || !focus.current.count) {
      focus.current = { pathname, count: 0, expanded: latest.current.expanded, manualRevision: manualRevision.current };
    }
    const task = focus.current;
    task.count++;
    collapse();
    return () => {
      task.count--;
      if (task.count === 0 && task.manualRevision === manualRevision.current) {
        setState(previous => previous.pathname === task.pathname ? { ...previous, expanded: task.expanded } : previous);
      }
    };
  }, [pathname, collapse]);
  return { expanded, toggle, collapse, beginFocus };
}

export const SidebarContext = createContext<(() => (() => void)) | null>(null);
export function useFocusedSidebar() {
  const collapse = useContext(SidebarContext);
  useEffect(() => collapse?.(), [collapse]);
}
