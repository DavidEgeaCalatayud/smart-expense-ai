import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useRevealTarget } from './useRevealTarget';

function Editor() {
  const { ref, reveal } = useRevealTarget();
  return (
    <>
      <button onClick={reveal}>Editar</button>
      <div ref={ref}>
        <input aria-label="Comercio" />
        <input aria-label="Importe" />
      </div>
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  render(<Editor />);
  const button = screen.getByRole('button', { name: 'Editar' });
  button.focus();
  screen.getByLabelText('Comercio').parentElement!.scrollIntoView = vi.fn();
  fireEvent.click(button);
  act(() => vi.advanceTimersByTime(60));
});

afterEach(() => { vi.useRealTimers(); });

it('focuses the first field when the user has not picked a field yet', () => {
  act(() => vi.advanceTimersByTime(300));
  expect(screen.getByLabelText('Comercio')).toHaveFocus();
});

it('keeps focus on the amount if the user started editing during the scroll', () => {
  const amount = screen.getByLabelText('Importe');
  amount.focus();
  act(() => vi.advanceTimersByTime(300));
  expect(amount).toHaveFocus();
});
