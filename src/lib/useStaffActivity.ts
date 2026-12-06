import { useEffect } from 'react';

export function useStaffActivity(role: 'admin' | 'kitchen', authenticated: boolean, setAuthenticated: (value: boolean) => void) {
  useEffect(() => {
    if (!authenticated) return;
    let lastRefresh = 0;
    const controller = new AbortController();
    async function renew() {
      if (Date.now() - lastRefresh < 60_000 || document.hidden) return;
      lastRefresh = Date.now();
      try {
        const response = await fetch('/api/' + role + '/auth', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'renew' }), signal: controller.signal,
        });
        if (response.status === 401) setAuthenticated(false);
      } catch { /* Retry on the next interaction. */ }
    }
    void renew();
    const events = ['pointerdown', 'keydown', 'scroll', 'focus'];
    for (const event of events) window.addEventListener(event, renew, { passive: true, capture: true });
    return () => {
      controller.abort();
      for (const event of events) window.removeEventListener(event, renew, true);
    };
  }, [role, authenticated, setAuthenticated]);
}
