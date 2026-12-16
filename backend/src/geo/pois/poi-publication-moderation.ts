import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import {
  advanceHead,
  isPublicPoi,
  storePosition,
} from './poi-data.js';
import type { PoiRow } from './poi-data.js';
import {
  readWorkflow,
  writeWorkflow,
} from './poi-publications.store.js';
import { nextRevision } from './poi.service.js';

export async function revokePoiPublication(client: PoolClient, before: PoiRow, retirePosition: boolean) {
  if (!isPublicPoi(before)) {
    return before;
  }
  const positionId = retirePosition ? randomUUID() : before.position_revision_id;
  if (retirePosition) {
    await storePosition(client, before.poi_id, positionId, before.position);
  }
  const head = nextRevision(before, {
    position_revision_id: positionId,
    approved_position_revision_id: null,
    visibility: 'private',
    moderation_status: 'pending',
  });
  await advanceHead(client, head);
  return head;
}

export async function withdrawReportedPoi(client: PoolClient, row: PoiRow) {
  await revokePoiPublication(client, row, false);
  const workflow = await readWorkflow(client, row.poi_id);
  if (workflow) {
    await writeWorkflow(client, {
      ...workflow,
      revision_id: randomUUID(),
      state: 'draft',
      reason: null,
      duplicate_reason: null,
    });
  }
}

export async function hideReportedPoiPhoto(client: PoolClient, row: PoiRow, mediaId: string) {
  const { rowCount } = await client.query(
    `UPDATE geo.poi_media SET moderation_status = 'rejected'
     WHERE poi_id = $1 AND id = $2 AND deleted_at IS NULL AND moderation_status = 'approved'`,
    [row.poi_id, mediaId],
  );
  if (rowCount !== 1) {
    throw new BffProblem('POI_REPORT_CASE_CONFLICT');
  }
  const workflow = await readWorkflow(client, row.poi_id);
  if (workflow?.media_ids.includes(mediaId)) {
    await writeWorkflow(client, {
      ...workflow,
      revision_id: randomUUID(),
      media_ids: workflow.media_ids.filter(id => id !== mediaId),
      ...(workflow.state === 'pending' ? { state: 'draft', reason: null, duplicate_reason: null } : {}),
    });
  }
  if (row.primary_media_id === mediaId) {
    const cover = row.media.find(item => item.media_id !== mediaId)?.media_id ?? null;
    await advanceHead(client, nextRevision(row, { primary_media_id: cover }));
  }
}
