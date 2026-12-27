import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ALLOWED_SENDER_ROLES = new Set(["admin", "owner", "strategist", "drive_coach"]);
const OWNER_EMAIL_FALLBACK = "carmelokyles@gmail.com";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    let vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") || "";
    const vapidSubject = Deno.env.get("VAPID_SUBJECT") || "mailto:scouting@team141.org";

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "Supabase service environment variables missing." }, 500);
    }
    if (!vapidPrivateKey) {
      return jsonResponse({
        error: "VAPID_PRIVATE_KEY secret is not configured in Supabase Edge Function Secrets.",
      }, 500);
    }

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return jsonResponse({ error: "Missing Authorization bearer token." }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    // Verify caller identity and role
    const { data: userData, error: userError } = await adminClient.auth.getUser(token);
    if (userError || !userData?.user) {
      return jsonResponse({ error: "Unauthorized user token." }, 401);
    }

    const caller = userData.user;
    const { data: profile } = await adminClient
      .from("profiles")
      .select("role, email")
      .eq("id", caller.id)
      .maybeSingle();

    const callerEmail = String(caller.email || profile?.email || "").toLowerCase();
    const callerRole = String(profile?.role || "scouter").toLowerCase();
    const isAuthorized = ALLOWED_SENDER_ROLES.has(callerRole) || callerEmail === OWNER_EMAIL_FALLBACK;

    if (!isAuthorized) {
      return jsonResponse({ error: "Forbidden: admin, owner, strategist, or drive_coach role required." }, 403);
    }

    // Fallback: read vapid_public_key from api_keys if not set in Edge Function Secrets
    if (!vapidPublicKey) {
      const { data: keyRow } = await adminClient
        .from("api_keys")
        .select("key_value")
        .eq("name", "vapid_public_key")
        .maybeSingle();
      if (keyRow?.key_value && !keyRow.key_value.startsWith("PASTE_")) {
        vapidPublicKey = keyRow.key_value.trim();
      }
    }

    if (!vapidPublicKey) {
      return jsonResponse({
        error: "VAPID_PUBLIC_KEY is missing (set VAPID_PUBLIC_KEY secret or api_keys.vapid_public_key).",
      }, 500);
    }

    const payload = await req.json();
    const recipientEmail = payload?.recipient_email ? String(payload.recipient_email).trim() : null;
    const rawEventKey = payload?.event_key ? String(payload.event_key).trim() : "";
    const eventKey = rawEventKey.replace(/[^a-zA-Z0-9_-]/g, "") || null;
    const title = String(payload?.title || "WOBOT Scouting Alert");
    const body = String(payload?.body || "");
    const urgent = Boolean(payload?.urgent);
    const tag = String(payload?.tag || "wobot-push");
    const url = String(payload?.url || "./index.html");

    let query = adminClient
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth, email");

    if (recipientEmail) {
      query = query.ilike("email", recipientEmail);
    } else if (eventKey) {
      query = query.or(`event_key.eq.${eventKey},event_key.is.null`);
    }

    const { data: subs, error: subsError } = await query;
    if (subsError) {
      return jsonResponse({ error: `Failed to query subscriptions: ${subsError.message}` }, 500);
    }

    const targets = Array.isArray(subs) ? subs : [];
    if (targets.length === 0) {
      return jsonResponse({ sent: 0, failed: 0, cleaned: 0, totalTargets: 0 });
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

    const pushPayload = JSON.stringify({ title, body, urgent, tag, url });
    const staleIds: string[] = [];
    let sent = 0;
    let failed = 0;

    await Promise.all(
      targets.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            pushPayload,
            {
              TTL: urgent ? 3600 : 86400,
              urgency: urgent ? "high" : "normal",
            }
          );
          sent++;
        } catch (err: unknown) {
          failed++;
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            staleIds.push(sub.id);
          } else {
            console.warn(`Push failed for ${sub.email}:`, err);
          }
        }
      })
    );

    if (staleIds.length > 0) {
      await adminClient.from("push_subscriptions").delete().in("id", staleIds);
    }

    return jsonResponse({
      sent,
      failed,
      cleaned: staleIds.length,
      totalTargets: targets.length,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: msg }, 500);
  }
});
