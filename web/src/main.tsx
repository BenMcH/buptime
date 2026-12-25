import { createRoot } from 'react-dom/client';
import { StrictMode } from 'react';
import { App, AppErrorBoundary } from './App';
import { AuthProvider, DataRevisionProvider, DeletionsProvider, ToastProvider } from './context';
import { RouterProvider } from './router';
import type { AuthStatus } from './types';
import { useState } from 'react';
import './styles.css';

function Root() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  return (
    <ToastProvider>
      <RouterProvider>
        <AuthProvider auth={auth} setAuth={setAuth}>
          <DeletionsProvider>
            <DataRevisionProvider>
              <AppErrorBoundary>
                <App />
              </AppErrorBoundary>
            </DataRevisionProvider>
          </DeletionsProvider>
        </AuthProvider>
      </RouterProvider>
    </ToastProvider>
  );
}

// Mobile viewport/soft-keyboard handling shared by forms and modal sheets.
const viewportState: { raf: number; activeInput: Element | null } = { raf: 0, activeInput: null };

function isEditableElement(el: Element | null): boolean {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable;
}

function syncViewport() {
  const vv = window.visualViewport;
  const height = vv ? vv.height : window.innerHeight;
  const top = vv ? vv.offsetTop : 0;
  const layoutHeight = window.innerHeight || document.documentElement.clientHeight || height;
  const keyboardInset = Math.max(0, layoutHeight - (height + top));
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--vv-height', Math.round(height) + 'px');
  rootStyle.setProperty('--vv-top', Math.round(top) + 'px');
  rootStyle.setProperty('--kb-inset', Math.round(keyboardInset) + 'px');
  if (keyboardInset > 80) document.documentElement.classList.add('keyboard-open');
  else document.documentElement.classList.remove('keyboard-open');
}

function scheduleViewportSync() {
  if (viewportState.raf) return;
  viewportState.raf = requestAnimationFrame(() => {
    viewportState.raf = 0;
    syncViewport();
  });
}

function revealField(el: Element) {
  if (!document.contains(el) || document.activeElement !== el) return;
  try {
    (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'nearest' });
  } catch {
    try {
      (el as HTMLElement).scrollIntoView();
    } catch {
      // Ignore scroll errors.
    }
  }
}

function scheduleReveal(el: Element) {
  viewportState.activeInput = el;
  const run = () => {
    if (viewportState.activeInput !== el) return;
    scheduleViewportSync();
    requestAnimationFrame(() => revealField(el));
  };
  window.setTimeout(run, 60);
  window.setTimeout(run, 320);
  window.setTimeout(run, 640);
}

document.addEventListener('focusin', (e) => {
  const el = e.target as Element | null;
  if (!isEditableElement(el)) return;
  syncViewport();
  if (el) scheduleReveal(el);
});
document.addEventListener('focusout', (e) => {
  if (!isEditableElement(e.target as Element | null)) return;
  viewportState.activeInput = null;
  window.setTimeout(syncViewport, 80);
});
const onViewportChange = () => {
  scheduleViewportSync();
  const active = document.activeElement;
  if (active && isEditableElement(active)) window.setTimeout(() => revealField(active), 60);
};
window.addEventListener('resize', onViewportChange);
window.addEventListener('orientationchange', onViewportChange);
window.addEventListener('buptime:viewport', scheduleViewportSync);
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', onViewportChange);
  window.visualViewport.addEventListener('scroll', scheduleViewportSync);
}
syncViewport();

try {
  if (localStorage.getItem('buptime.low-effects.v1') === '1') {
    document.documentElement.classList.add('low-effects');
  }
} catch {
  // Ignore storage errors.
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        const check = () => {
          reg.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
        window.addEventListener('online', check);
      })
      .catch(() => {});
  });
}

const container = document.getElementById('app');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}
