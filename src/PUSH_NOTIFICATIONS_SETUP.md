# Background Mobile Push Notifications Setup Guide

This guide walks through the one-time setup for **true background mobile push notifications** (lock-screen alerts even when the browser tab is minimized or closed) using **Supabase Edge Functions** + **VAPID Web Push**.

---

## Step 1: Run the Database Migration
1. Open your **Supabase Dashboard → SQL Editor**.
2. Paste and run the updated [schema.sql](./schema.sql) file.
   - This adds `public.push_subscriptions`, `public.admin_messages`, `scout_assignments.is_rescout`, and the `vapid_public_key` row in `public.api_keys`.

## Step 2: Generate Your Free VAPID Keypair
Run this once on any computer with Node.js (or use any VAPID key generator):

```bash
npx web-push generate-vapid-keys
```

You will get two strings:
- **Public Key** (safe to share with browsers)
- **Private Key** (keep secret — ONLY put in Supabase Edge Function Secrets)

## Step 3: Save the Public Key
Put your **VAPID Public Key** in **either** place:
- **Option A (Recommended — no code redeploy needed):** Go to **Supabase Dashboard → Table Editor → `api_keys`**, find the `vapid_public_key` row, and paste your Public Key into `key_value`.
- **Option B:** Paste it into `APP_CONFIG.vapidPublicKey` inside [js/config.js](../js/config.js).

## Step 4: Deploy the `send-push` Edge Function & Secrets

### Option A: Using Supabase CLI (Recommended)
```bash
# 1. Install / log in if not already
npx supabase login
npx supabase link --project-ref gtmyuivkjtfxbswecrhz

# 2. Set Edge Function Secrets (paste your keys from Step 2)
npx supabase secrets set VAPID_PUBLIC_KEY="YOUR_PUBLIC_KEY" VAPID_PRIVATE_KEY="YOUR_PRIVATE_KEY" VAPID_SUBJECT="mailto:scouting@team141.org"

# 3. Deploy the function
npx supabase functions deploy send-push
```

### Option B: Using Supabase Dashboard Web UI (No CLI needed)
1. Go to **Supabase Dashboard → Edge Functions → Edge Function Secrets** and add:
   - `VAPID_PUBLIC_KEY` = your Public Key
   - `VAPID_PRIVATE_KEY` = your Private Key
   - `VAPID_SUBJECT` = `mailto:yourteam@example.com`
2. Click **Deploy a new function → Via Editor**, name it **`send-push`**, paste the contents of [send-push/index.ts](../supabase/functions/send-push/index.ts), and click **Deploy**.

## Step 5: Enable on Phones at Competition
- **Android (Chrome / Edge):** Log in or Quick Join, then tap **🔔 ENABLE ALERTS** in the top bar (should switch to **🔔 PUSH ON**).
- **iPhone / iPad (iOS 16.4+):** Apple only permits background web push for Home Screen PWAs:
  1. Open the scouting site in **Safari**.
  2. Tap **Share → Add to Home Screen**.
  3. Open the app from the **WOBOT Scout** icon on the Home Screen.
  4. Sign in / Quick Join and tap **🔔 ENABLE ALERTS** (**🔔 PUSH ON**).
