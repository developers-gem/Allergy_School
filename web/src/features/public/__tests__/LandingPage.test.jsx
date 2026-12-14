import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../../../lib/auth.jsx';
import { setSession } from '../../../lib/api.js';
import { RootRoute } from '../../routing.jsx';
import { LandingPage } from '../LandingPage.jsx';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderRoot() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<RootRoute landing={<LandingPage />} />} />
            <Route path="/s/:schoolId" element={<p>School home</p>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Public home page', () => {
  beforeEach(() => setSession(null));
  afterEach(() => vi.unstubAllGlobals());

  it('shows the home page to signed-out visitors, with working sign-in links', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }))),
    );
    renderRoot();
    expect(await screen.findByRole('heading', { level: 1, name: /allergy-safe/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/login');
    for (const link of screen.getAllByRole('link', { name: 'Sign in' }))
      expect(link).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'How access works' })).toHaveAttribute(
      'href',
      '#how-access-works',
    );
    expect(document.getElementById('how-access-works')).not.toBeNull();
    expect(screen.getByText(/Not an emergency service/)).toBeInTheDocument();
  });

  it('sends signed-in users to their school instead', async () => {
    const user = { id: 'u1', email: 'a@example.test', firstName: 'A', lastName: 'B', platformRole: null };
    vi.stubGlobal(
      'fetch',
      vi.fn((url) => {
        const u = String(url);
        if (u.endsWith('/auth/refresh'))
          return Promise.resolve(json(200, { data: { accessToken: 't', expiresIn: 900, user } }));
        if (u.includes('/me/memberships'))
          return Promise.resolve(
            json(200, { data: [{ id: 'm1', school: { id: 'sch1', name: 'Demo' }, roles: [] }] }),
          );
        return Promise.resolve(json(404, { error: { code: 'NOT_FOUND', message: 'x' } }));
      }),
    );
    renderRoot();
    expect(await screen.findByText('School home')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /allergy-safe/ })).toBeNull();
  });
});
