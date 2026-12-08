import { createSupabase } from '../../backend/supabase.mjs';
import { deliverReminders, markScheduledAttempt, runScheduledReminders, resolvePushConfig } from '../../backend/reminders.mjs';
import { dailyReminderOccurrence } from '../../frontend/src/reminder-model.js';

export default async (request, context) => {
  if (context?.deploy?.context && context.deploy.context !== 'production') return new Response(null, { status: 204 });
  try {
    const storage = createSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
    const now = new Date();
    const event = await request.json().catch(() => null);
    const tick = Date.parse(event?.next_run) - 60_000;
    // Use the scheduled minute when an invocation starts just after the minute or day boundary.
    const scheduledAt = tick <= now.getTime() && now.getTime() - tick < 120_000 ? new Date(tick) : now;
    const site = context?.site;
    const origin = site?.url || process.env.URL || (site?.name ? `https://${site.name}.netlify.app` : 'unknown');
    if (scheduledAt.getUTCMinutes() % 15 !== 0) {
      const { state, revision } = await storage.reminders.read();
      const deployId = context?.deploy?.id;
      if (deployId && state.dailyScheduleDeployId !== deployId) {
        await storage.reminders.update(revision, { ...state, dailyScheduleDeployId: deployId,
          lastDailyScheduledCheckAt: now.toISOString() });
      }
      const due = dailyReminderOccurrence(state, scheduledAt);
      if (state.subscription && due && !due.sent && !due.dismissed) {
        const vapid = await resolvePushConfig(storage.reminders, process.env, origin);
        await deliverReminders(storage, vapid, scheduledAt, undefined, true);
      }
      return new Response(null, { status: 204 });
    }
    await markScheduledAttempt(storage.reminders, now);
    const vapid = await resolvePushConfig(storage.reminders, process.env, origin);
    await runScheduledReminders(storage, vapid, scheduledAt);
    return new Response(null, { status: 204 });
  } catch {
    console.error('Scheduled reminder delivery failed');
    return new Response(null, { status: 502 });
  }
};
