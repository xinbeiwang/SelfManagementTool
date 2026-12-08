import { createSupabase } from '../../backend/supabase.mjs';
import { runScheduledReminders, resolvePushConfig } from '../../backend/reminders.mjs';

export const config = { schedule: '*/15 * * * *' };

export default async (_request, context) => {
  if (context?.deploy?.context !== 'production') return new Response(null, { status: 204 });
  try {
    const storage = createSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
    const vapid = await resolvePushConfig(storage.reminders, process.env, context.site?.url || process.env.URL);
    await runScheduledReminders(storage, vapid);
    return new Response(null, { status: 204 });
  } catch {
    console.error('Scheduled reminder delivery failed');
    return new Response(null, { status: 502 });
  }
};
