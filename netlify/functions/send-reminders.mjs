import { createSupabase } from '../../backend/supabase.mjs';
import { markScheduledAttempt, runScheduledReminders, resolvePushConfig } from '../../backend/reminders.mjs';

export default async (_request, context) => {
  if (context?.deploy?.context && context.deploy.context !== 'production') return new Response(null, { status: 204 });
  try {
    const storage = createSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
    await markScheduledAttempt(storage.reminders);
    const site = context?.site;
    const origin = site?.url || process.env.URL || (site?.name ? `https://${site.name}.netlify.app` : 'unknown');
    const vapid = await resolvePushConfig(storage.reminders, process.env, origin);
    await runScheduledReminders(storage, vapid);
    return new Response(null, { status: 204 });
  } catch {
    console.error('Scheduled reminder delivery failed');
    return new Response(null, { status: 502 });
  }
};
