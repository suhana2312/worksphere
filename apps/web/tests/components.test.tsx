import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ConflictModal } from '../src/components/ConflictModal';
import HomePage from '../src/app/page';

describe('WorkSphere Frontend Components (Vitest + RTL)', () => {
  it('renders landing page with key platform value propositions', () => {
    render(<HomePage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('WorkSphere');
    expect(screen.getByText(/Strict Tenant Isolation/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Human-Approved AI/i })).toBeInTheDocument();
  });

  it('renders ConflictModal with accessible dialog role and fires refresh handler', () => {
    const onRefresh = vi.fn();
    const onClose = vi.fn();
    render(
      <ConflictModal
        conflict={{
          taskKey: 'CORE-102',
          submittedVersion: 2,
          currentVersion: 3,
          latestStatus: 'in_review',
          onRefresh,
          onClose,
        }}
      />
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/CORE-102/)).toBeInTheDocument();
    expect(screen.getByText(/v2/)).toBeInTheDocument();
    expect(screen.getByText(/v3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Refresh Latest Task/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Dismiss/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when conflict state is null', () => {
    const { container } = render(<ConflictModal conflict={null} />);
    expect(container.firstChild).toBeNull();
  });
});
