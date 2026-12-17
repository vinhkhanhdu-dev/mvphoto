// What the viewer last measured, and how the charts are set up.
import { create } from 'zustand';
import type { Frame } from './engine/renderer';
import { measure, type ScopeData } from './engine/scopes';

export type ScopeKind = 'histogram' | 'waveform' | 'parade' | 'vector';

interface ScopeState {
  edited: ScopeData | null;
  original: ScopeData | null;
  kind: ScopeKind;
  /** Draw the untouched photo's histogram behind the edited one. */
  ghost: boolean;
  docked: boolean;
}

export const useScopes = create<ScopeState>(() => ({
  edited: null,
  original: null,
  kind: 'histogram',
  ghost: true,
  docked: true,
}));

export const setScopes = (patch: Partial<ScopeState>) => useScopes.setState(patch);

export function publishFrame(which: 'edited' | 'original', frame: Frame | null) {
  if (frame) useScopes.setState({ [which]: measure(frame) });
}
