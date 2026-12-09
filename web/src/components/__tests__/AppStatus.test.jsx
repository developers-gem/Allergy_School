import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppStatus } from '../AppStatus.jsx';

const setOnline = (value) => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
  window.dispatchEvent(new Event(value ? 'online' : 'offline'));
};
afterEach(() => setOnline(true));

describe('AppStatus', () => {
  it('shows nothing online, and an offline banner when the connection drops', () => {
    const { container } = render(<AppStatus />);
    expect(container).toBeEmptyDOMElement();
    act(() => setOnline(false));
    expect(screen.getByRole('status')).toHaveTextContent(/You are offline/);
    act(() => setOnline(true));
    expect(container).toBeEmptyDOMElement();
  });
});
