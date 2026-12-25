import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth } from '../context';
import { useMeta } from '../hooks';
import { BrandMark } from './Icons';

export function AuthScreen({ needsSetup }: { needsSetup: boolean }) {
  const { reloadAuth } = useAuth();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useMeta(
    (needsSetup ? 'Set up' : 'Sign in') + ' — buptime',
    'Lightweight self-hosted uptime monitoring',
  );

  useEffect(() => {
    if (!window.matchMedia || window.matchMedia('(pointer: fine)').matches) {
      inputRef.current?.focus();
    }
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (needsSetup) await api('/api/auth/setup', { method: 'POST', body: { password } });
      else await api('/api/auth/login', { method: 'POST', body: { password } });
      await reloadAuth();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card glass">
        <div className="auth-brand">
          <BrandMark />
        </div>
        <h1 className="auth-title">{needsSetup ? 'Create admin password' : 'Welcome back'}</h1>
        <p className="auth-sub">
          {needsSetup ? 'Set a password to protect your buptime dashboard.' : 'Sign in to manage your monitors.'}
        </p>
        <div id="auth-error">{error ? <div className="form-error">{error}</div> : null}</div>
        <form id="auth-form" autoComplete="on" onSubmit={submit}>
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <div className="token-row">
              <input
                id="auth-password"
                ref={inputRef}
                type={show ? 'text' : 'password'}
                required
                minLength={needsSetup ? 6 : 1}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                className="grow"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="pwd-toggle" id="pwd-toggle" onClick={() => setShow((v) => !v)}>
                {show ? 'Hide' : 'Show'}
              </button>
            </div>
            {needsSetup ? (
              <span className="hint">At least 6 characters. Stored as a salted hash in the database.</span>
            ) : null}
          </div>
          <button className="btn primary" type="submit" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Please wait…' : needsSetup ? 'Set password & continue' : 'Sign in'}
          </button>
        </form>
        <p className="muted small" style={{ margin: '16px 0 0', textAlign: 'center' }}>
          Or set <span className="mono">BUPTIME_ADMIN_PASSWORD</span> in the environment.
        </p>
      </div>
    </div>
  );
}
