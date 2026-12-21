export function placeDateRange(
  anchor: { top: number; bottom: number },
  viewport: { top: number; height: number },
  contentHeight: number,
  gap: number,
) {
  const below = viewport.top + viewport.height - anchor.bottom - 2 * gap;
  const above = anchor.top - viewport.top - 2 * gap;

  if (contentHeight <= below) {
    return { position: 'below', top: anchor.bottom + gap, maxHeight: below };
  }
  if (contentHeight <= above) {
    return { position: 'above', top: anchor.top - gap, maxHeight: above };
  }
  return {
    position: 'center',
    top: viewport.top + viewport.height / 2,
    maxHeight: Math.max(0, viewport.height - 2 * gap),
  };
}
