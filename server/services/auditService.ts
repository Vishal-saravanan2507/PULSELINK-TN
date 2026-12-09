import type { ClientSession } from 'mongoose';
import { AuditLog } from '../models/AuditLog.ts';
import { emitToAdmin } from '../socket.ts';

export interface LogAuditInput {
  actor?: string | null;
  actorName: string;
  actorRole: 'admin' | 'bank' | 'system';
  actorBank?: string | null;
  action: string;
  entity: string;
  entityId?: string;
  meta?: Record<string, unknown>;
  session?: ClientSession;
}

export async function recordAudit(input: LogAuditInput): Promise<void> {
  const docData = {
    actor: input.actor || null,
    actorName: input.actorName,
    actorRole: input.actorRole,
    actorBank: input.actorBank || null,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId,
    meta: input.meta || {},
  };

  let created;
  if (input.session) {
    const arr = await AuditLog.create([docData], { session: input.session });
    created = arr[0];
  } else {
    created = await AuditLog.create(docData);
  }

  emitToAdmin('audit:created', {
    _id: created._id.toString(),
    actorName: created.actorName,
    actorRole: created.actorRole,
    action: created.action,
    entity: created.entity,
    entityId: created.entityId,
    meta: created.meta,
    createdAt: created.createdAt,
  });
}
