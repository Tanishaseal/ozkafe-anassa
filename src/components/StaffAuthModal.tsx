'use client';
import { Icon } from '@/components/Icon';

import React, { useState, useEffect } from 'react';
import Image from 'next/image';
import { StaffUser } from '@/lib/types';

interface StaffAuthModalProps {
  isOpen: boolean;
  consoleType: 'admin' | 'kitchen';
  onAuthenticated: (user: StaffUser) => void;
}

export default function StaffAuthModal({
  isOpen,
  consoleType,
  onAuthenticated,
}: StaffAuthModalProps) {
  const isKitchen = consoleType === 'kitchen';
  const subtitle = isKitchen
    ? 'Kitchen Chef & Barista Security Gate'
    : 'Floor Manager & Master Admin Console';

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    localStorage.removeItem('oz_last_id_admin');
    localStorage.removeItem('oz_last_id_kitchen');
  }, []);

  if (!isOpen) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowPassword(false);
    setError('');
    setLoading(true);
    try {
      const email = identifier.trim();
      const res = await fetch(`/api/${consoleType}/auth`, {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({email, password}),
      });
      const data = await res.json();
      if (res.ok && data.staff) {
        setIdentifier('');
        setPassword('');
        localStorage.removeItem('oz_admin_token');
        localStorage.removeItem('oz_kitchen_token');
        onAuthenticated(data.staff);
      } else {
        setError(data.error || 'Invalid credentials or access unauthorized.');
      }
    } catch {
      setError('Connection failed. Please check network.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(26, 20, 16, 0.72)',
        backdropFilter: 'blur(6px)',
        padding: '16px',
      }}
    >
      <div
        className="auth-modal-card"
        style={{
          width: '100%',
          maxWidth: '420px',
          background: 'var(--adm-surface, #FFFFFF)',
          borderRadius: 20,
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.28)',
          border: '1px solid var(--adm-border, #E5DFD7)',
          overflowY: 'auto', maxHeight: '100%',
          animation: 'fadeInScale 0.22s ease-out',
        }}
      >
        {/* BRAND HEADER */}
        <div
          style={{
            padding: '28px 24px 20px 24px',
            textAlign: 'center',
            background: 'var(--adm-surface-elevated, #FAF8F5)',
            borderBottom: '1px solid var(--adm-border, #E5DFD7)',
          }}
        >
          <div
            style={{
              width: 68,
              height: 68,
              margin: '0 auto 12px auto',
              borderRadius: '50%',
              background: '#FFF',
              border: '2px solid #E5DFD7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
            }}
          >
            <Image
              src="/images/ozkafe_logo.jpeg"
              alt="OZKAFE"
              width={54}
              height={54}
              style={{ objectFit: 'contain', borderRadius: 12 }}
              priority
            />
          </div>

          <h2 style={{ margin: '0 0 4px 0', fontSize: 21, fontWeight: 800, color: '#1A1410', letterSpacing: -0.2 }}>
            OZKAFE · Anassa
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--adm-text-muted, #73675C)', fontWeight: 600 }}>
            {subtitle}
          </p>
        </div>

        {/* BODY */}
        <div style={{ padding: '24px 26px' }}>
          {error && (
            <div
              style={{
                marginBottom: 16,
                padding: '10px 14px',
                borderRadius: 8,
                background: '#FEF2F2',
                border: '1px solid #FCA5A5',
                color: '#DC2626',
                fontSize: 12.5,
                fontWeight: 600,
                lineHeight: 1.45,
              }}
            >
              <Icon name="warning" /> {error}
            </div>
          )}

          <form onSubmit={handleLogin} autoComplete="off" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: 'var(--adm-text-muted, #73675C)', display: 'block', marginBottom: 5 }}>
                Email address
              </label>
              <input
                type="email" aria-label="Email address" autoComplete="off"
                required
                placeholder="Enter your registered email"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="admin-form-input"
                style={{
                  width: '100%',
                  height: 44,
                  padding: '0 14px',
                  borderRadius: 10,
                  border: '1px solid var(--adm-border, #E5DFD7)',
                  background: 'var(--adm-input-bg, #FAF9F6)',
                  fontSize: 13.5,
                }}
              />
            </div>

            <div>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: 'var(--adm-text-muted, #73675C)', display: 'block', marginBottom: 5 }}>
                Password
              </label>
              <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="off"
                aria-label="Password"
                required
                placeholder="••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="admin-form-input"
                style={{
                  width: '100%',
                  height: 46,
                  textAlign: 'center',
                  padding: '0 44px',
                  fontSize: showPassword ? 16 : 20,
                  letterSpacing: showPassword ? 1 : 5,
                  borderRadius: 10,
                  border: '1px solid var(--adm-border, #E5DFD7)',
                  background: 'var(--adm-input-bg, #FAF9F6)',
                }}
              />
              <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(value => !value)}
                style={{ position:'absolute', right:1, top:1, width:44, height:44, display:'grid', placeItems:'center', border:0, background:'transparent', color:'#625449', cursor:'pointer' }}>
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M2 12Q12 -3 22 12Q12 27 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                  {showPassword && <path d="M3 3L21 21" />}
                </svg>
              </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              style={{
                marginTop: 6,
                height: 48,
                borderRadius: 12,
                background: isKitchen ? '#15803D' : '#5C381E',
                color: '#FFF',
                border: 'none',
                fontWeight: 800,
                fontSize: 15,
                cursor: loading ? 'not-allowed' : 'pointer',
                boxShadow: '0 4px 14px rgba(0,0,0,0.12)',
                transition: 'opacity 0.2s',
              }}
            >
              {loading ? 'Signing in…' : `Unlock ${isKitchen ? 'Kitchen Display' : 'Floor Admin'}`}
            </button>
          </form>
        </div>

      </div>
    </div>
  );
}
