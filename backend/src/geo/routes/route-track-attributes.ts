const difficulties = ['easy', 'medium', 'hard'] as const;
const surfaces = ['asphalt', 'gravel', 'dirt', 'forest', 'sand', 'rock', 'water', 'mixed'] as const;

export type TrackDifficulty = typeof difficulties[number];
export type TrackSurface = typeof surfaces[number];

export function isTrackDifficulty(value: unknown): value is TrackDifficulty {
  return difficulties.some(code => code === value);
}

export function isTrackSurface(value: unknown): value is TrackSurface {
  return surfaces.some(code => code === value);
}

export function homogeneousSurface(value: unknown): Exclude<TrackSurface, 'mixed'> | undefined {
  return isTrackSurface(value) && value !== 'mixed' ? value : undefined;
}

export function trackAttributesPayload(difficulty: unknown, surface: unknown) {
  return {
    ...(isTrackDifficulty(difficulty) ? { difficulty } : {}),
    ...(isTrackSurface(surface) ? { surface_override: surface } : {}),
  };
}
