import { query } from '../db/pool';
import { enqueueJob } from './queue';

export async function evaluateWorkflowRules(params: {
  orgId: string;
  projectId: string | null;
  triggerEvent: string;
  entity: Record<string, unknown>;
  eventVersionKey: string;
}) {
  const rulesRes = await query<{
    id: string;
    name: string;
    conditions: Record<string, unknown>;
    action_type: string;
    action_config: Record<string, unknown>;
  }>(
    `SELECT id, name, conditions, action_type, action_config
     FROM workflow_rules
     WHERE org_id = $1 AND is_active = TRUE AND trigger_event = $2
       AND (project_id IS NULL OR project_id = $3)`,
    [params.orgId, params.triggerEvent, params.projectId]
  );

  for (const rule of rulesRes.rows) {
    const matched = Object.entries(rule.conditions ?? {}).every(([k, expected]) => params.entity[k] === expected);
    if (!matched) continue;

    if (rule.action_type === 'send_notification') {
      const targetRole = String(rule.action_config.targetRole ?? 'project_manager');
      const members = await query<{ user_id: string }>(
        `SELECT user_id FROM memberships WHERE org_id = $1 AND role = $2 AND status = 'active'`,
        [params.orgId, targetRole]
      );
      for (const m of members.rows) {
        await enqueueJob({
          queueName: 'notifications',
          jobType: 'notification.send',
          orgId: params.orgId,
          idempotencyKey: `wf:${rule.id}:${params.eventVersionKey}:${m.user_id}`,
          payload: {
            userId: m.user_id,
            channel: String(rule.action_config.channel ?? 'in_app'),
            title: `Workflow triggered: ${rule.name}`,
            body: `Task ${String(params.entity.task_key ?? '')} matched rule "${rule.name}".`,
            metadata: { ruleId: rule.id, triggerEvent: params.triggerEvent },
          },
        });
      }
    }
  }
}
