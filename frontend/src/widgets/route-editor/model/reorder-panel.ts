import { hasInvalidText } from '@fsd/shared/ui/form';
import type {
  EditorBuildMode,
  EditorTransportMode,
} from '../types';

export type ReorderPanelConnection = {
  id: string;
  label: string;
  buildMode?: EditorBuildMode;
  transportMode?: EditorTransportMode;
  sourceIds: readonly string[];
  name?: string;
  description?: string;
  mediaIds?: readonly string[];
};

export type ReorderPanelSource = {
  id: string;
  label: string;
  name?: string;
  description?: string;
  photos: readonly { id: string; href: string }[];
  targetId?: string;
};

export type ReorderPanelPatch = Pick<Partial<ReorderPanelConnection>, 'buildMode' | 'transportMode' | 'name' | 'description' | 'mediaIds'>;

export type EditorPointReorderModel = {
  points: readonly { id: string; label: string }[];
  connections: readonly ReorderPanelConnection[];
  sources: readonly ReorderPanelSource[];
  gathering?: { before: string; after: string };
  mediaPending: boolean;
  dirty: boolean;
  mediaIssue?: string;
  issue?: string;
  pending: boolean;
  saving: boolean;
  canPreview: boolean;
  canSave: boolean;
  failedConnection?: string;
};

export const reorderPhotoLimit = 20;

export function isReorderTrackTextValid(value: string, maxLength: number) {
  return !hasInvalidText(value) && [...value.trim()].length <= maxLength;
}
