import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useAuth } from '../context';
import { useRouter } from '../router';
import { BrandMark, NavIcon } from './Icons';

const NAV_ITEMS = [
  ['monitors', '/monitors', 'Monitors'],
  ['incidents', '/incidents', 'Incidents'],
  ['notifications', '/notifications', 'Notifications'],
  ['status-pages', '/status-pages', 'Status pages'],
  ['settings', '/settings', 'Settings'],
] as const;

export function Shell({ active, children }: { active: string; children: ReactNode }) {
  const { logout } = useAuth();
  const { navigate } = useRouter();
  const navRef = useRef<HTMLElement>(null);
  const puddleRef = useRef<HTMLSpanElement>(null);
  const previous = useRef<{ x: number; w: number } | null>(null);

  const positionPuddle = (animate: boolean) => {
    const nav = navRef.current;
    const puddle = puddleRef.current;
    const link = nav?.querySelector<HTMLElement>('.navlink.active');
    if (!nav || !puddle || !link) return;
    if (nav.scrollWidth > nav.clientWidth + 1) {
      const target = link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2;
      nav.scrollLeft = Math.max(0, Math.min(nav.scrollWidth - nav.clientWidth, target));
    }
    const nr = nav.getBoundingClientRect();
    const lr = link.getBoundingClientRect();
    const x = lr.left - nr.left + nav.scrollLeft;
    const w = lr.width;
    const y = lr.top - nr.top + 2;
    const h = Math.max(20, lr.height - 4);
    const prev = previous.current;
    const move = () => {
      puddle.style.width = `${w}px`;
      puddle.style.height = `${h}px`;
      puddle.style.top = `${y}px`;
      puddle.style.transform = `translate3d(${x}px,0,0)`;
    };
    if (animate && prev) {
      puddle.style.transition = 'none';
      puddle.style.width = `${prev.w}px`;
      puddle.style.height = `${h}px`;
      puddle.style.top = `${y}px`;
      puddle.style.transform = `translate3d(${prev.x}px,0,0)`;
      void puddle.offsetWidth;
      puddle.style.transition = '';
      requestAnimationFrame(() => {
        move();
        puddle.classList.add('is-moving');
        window.setTimeout(() => puddle.classList.remove('is-moving'), 640);
      });
    } else {
      move();
    }
    previous.current = { x, w };
  };

  useLayoutEffect(() => {
    positionPuddle(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    const onResize = () => positionPuddle(false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <header className="topbar">
        <a className="brand" href="/monitors">
          <BrandMark />
          <span>
            bup<b>time</b>
          </span>
        </a>
        <nav className="topnav" aria-label="Main" ref={navRef}>
          <span className="nav-puddle" aria-hidden="true" ref={puddleRef} />
          {NAV_ITEMS.map(([key, href, label]) => {
            const on = active === key;
            return (
              <a
                key={key}
                className={'navlink' + (on ? ' active' : '')}
                href={href}
                data-nav={key}
                aria-current={on ? 'page' : undefined}
              >
                <span className="nav-ico" aria-hidden="true">
                  <NavIcon name={key} />
                </span>
                <span className="nav-label">{label}</span>
              </a>
            );
          })}
        </nav>
        <button
          className="btn ghost sm"
          id="logout-btn"
          type="button"
          onClick={() => {
            void logout().then(() => navigate('/monitors', { replace: true }));
          }}
        >
          Log out
        </button>
      </header>
      <main id="view-root">{children}</main>
    </>
  );
}
