import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../../../lib/auth.jsx';
import { setSession } from '../../../lib/api.js';
import { LoginPage } from '../LoginPage.jsx';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderLogin() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<p>Home page</p>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('LoginPage', () => {
  let fetchMock;
  beforeEach(() => {
    setSession(null);
    fetchMock = vi.fn((url) =>
      String(url).endsWith('/auth/refresh')
        ? Promise.resolve(json(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }))
        : undefined,
    );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('signs in and navigates home', async () => {
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        String(url).endsWith('/auth/login')
          ? json(200, { data: { accessToken: 't', user: { id: 'u1', firstName: 'Ada' } } })
          : json(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }),
      ),
    );
    renderLogin();
    await userEvent.type(screen.getByLabelText(/email/i), 'ada@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Home page')).toBeInTheDocument();
    const loginCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/auth/login'));
    expect(JSON.parse(loginCall[1].body)).toEqual({
      email: 'ada@example.test',
      password: 'correct horse battery',
    });
  });

  it('shows the server message and offers a new confirmation link for unverified email', async () => {
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        String(url).endsWith('/auth/login')
          ? json(403, { error: { code: 'EMAIL_NOT_VERIFIED', message: 'Confirm your email address first.' } })
          : String(url).endsWith('/auth/resend-verification')
            ? json(202, { data: { ok: true } })
            : json(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }),
      ),
    );
    renderLogin();
    await userEvent.type(screen.getByLabelText(/email/i), 'new@example.test');
    await userEvent.type(screen.getByLabelText(/^password/i), 'whatever-password');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Confirm your email address first.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /send a new confirmation link/i }));
    expect(await screen.findByText(/a new link has been sent/i)).toBeInTheDocument();
  });
});
