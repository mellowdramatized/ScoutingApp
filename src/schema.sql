-- ==============================================================================
-- FRC SCOUTING DASHBOARD TEMPLATE - DATABASE INITIALIZATION & MIGRATION SCRIPT
-- ==============================================================================

-- 1. PROFILES TABLE (User Roles, Permissions & Active Scouter Shift Pool)
CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
    email text NOT NULL,
    role text DEFAULT 'scouter'::text NOT NULL,
    display_name text,
    is_temp boolean DEFAULT false NOT NULL,
    active_event text,
    checked_in boolean DEFAULT false NOT NULL,
    last_seen timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Safe migrations for existing profiles tables
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_temp boolean DEFAULT false NOT NULL;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS active_event text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS checked_in boolean DEFAULT false NOT NULL;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_seen timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL;

-- 2. API KEYS TABLE (Global Configs & Event Settings)
CREATE TABLE IF NOT EXISTS public.api_keys (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    name text UNIQUE NOT NULL,
    key_value text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Insert Default Config Keys (Teams will update these in the app or dashboard)
INSERT INTO public.api_keys (name, key_value) VALUES 
    ('teamCode', 'YOUR_SECRET_TEAM_CODE_HERE'), 
    ('active_event', '2026default'),
    ('active_season', '2026'),
    ('tba', 'YOUR_THE_BLUE_ALLIANCE_API_KEY_HERE'),
    ('vapid_public_key', 'PASTE_YOUR_VAPID_PUBLIC_KEY_HERE')
ON CONFLICT (name) DO NOTHING;

-- 2b. SEASON CONFIGS TABLE (Year-Agnostic Dynamic Game Schemas)
CREATE TABLE IF NOT EXISTS public.season_configs (
    season integer PRIMARY KEY,
    game_name text NOT NULL,
    config jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Seed default 2026 REBUILT configuration
INSERT INTO public.season_configs (season, game_name, config)
VALUES (
    2026,
    'REBUILT 2026',
    '{
      "season": 2026,
      "gameName": "REBUILT 2026",
      "gamePieces": [
        {
          "id": "fuel",
          "label": "Fuel",
          "locations": [
            { "id": "hub", "label": "Hub", "autonPts": 2, "teleopPts": 1 }
          ]
        }
      ],
      "endgame": {
        "label": "Endgame Climb",
        "options": [
          { "id": "none", "label": "None", "pts": 0 },
          { "id": "park", "label": "Park", "pts": 2 },
          { "id": "climb", "label": "Climb", "pts": 6 }
        ]
      },
      "rankingPoints": [
        { "id": "auto_rp", "label": "Auto RP" },
        { "id": "fuel_rp", "label": "Fuel RP" },
        { "id": "endgame_rp", "label": "Endgame RP" }
      ],
      "pitFields": [
        { "id": "fuel_capacity", "label": "Fuel Capacity", "type": "number", "default": 0 },
        { "id": "fuel_range", "label": "Shooting Range", "type": "text", "placeholder": "e.g., Close, Mid, Full Field" },
        { "id": "scoring_method", "label": "Scoring Method", "type": "text", "placeholder": "e.g., Shooter, Dumper" }
      ]
    }'::jsonb
)
ON CONFLICT (season) DO NOTHING;

-- 3. SCOUT ASSIGNMENTS TABLE (Pending/Completed Team Assignments & Rescouts)
CREATE TABLE IF NOT EXISTS public.scout_assignments (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    scouter_email text NOT NULL,
    team_number integer NOT NULL,
    event_key text NOT NULL,
    completed boolean DEFAULT false NOT NULL,
    is_rescout boolean DEFAULT false NOT NULL,
    rescout_reason text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.scout_assignments ADD COLUMN IF NOT EXISTS is_rescout boolean DEFAULT false NOT NULL;
ALTER TABLE public.scout_assignments ADD COLUMN IF NOT EXISTS rescout_reason text;

-- 4. PIT SCOUTING TABLE (Core year-agnostic payload + jsonb custom_data)
CREATE TABLE IF NOT EXISTS public.pit_scouting (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    season integer DEFAULT 2026,
    team_number integer NOT NULL,
    event_key text NOT NULL,
    team_nickname text,
    team_name text,
    scouter_initials text,
    drivetrain text,
    drive_motor text,
    terrain_nav text,
    intake_loc text,
    fuel_capacity integer DEFAULT 0,
    scoring_method text,
    auton_start text,
    auton_start_pos text,
    auton_fuel integer DEFAULT 0,
    auton_climb text,
    max_climb text,
    climb_speed text,
    proud_features text,
    strategic_pitch text,
    vulnerabilities text,
    custom_data jsonb DEFAULT '{}'::jsonb,
    scouter_name text,
    image_url text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Safe migrations for existing pit_scouting tables
ALTER TABLE public.pit_scouting ADD COLUMN IF NOT EXISTS season integer DEFAULT 2026;
ALTER TABLE public.pit_scouting ADD COLUMN IF NOT EXISTS custom_data jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.pit_scouting ADD COLUMN IF NOT EXISTS team_name text;
ALTER TABLE public.pit_scouting ADD COLUMN IF NOT EXISTS auton_start_pos text;

-- ==============================================================================
-- SYSTEM TRIGGERS: AUTOMATIC PROFILE GENERATION
-- (Supports both Email/Password accounts and Supabase Anonymous Temp Scouters.
--  Note: Enable "Anonymous Sign-Ins" in Supabase Dashboard -> Authentication -> Providers/Settings)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
DECLARE
  resolved_email text;
  resolved_name text;
  is_temp_user boolean;
BEGIN
  is_temp_user := COALESCE(
    (new.raw_user_meta_data->>'is_temp_scouter')::boolean,
    (to_jsonb(new)->>'is_anonymous')::boolean,
    false
  );
  resolved_name := NULLIF(trim(COALESCE(new.raw_user_meta_data->>'full_name', '')), '');
  resolved_email := COALESCE(
    NULLIF(new.email, ''),
    NULLIF(new.raw_user_meta_data->>'guest_email', ''),
    'scout_' || replace(left(new.id::text, 8), '-', '') || '@guest.wobot'
  );

  INSERT INTO public.profiles (id, email, role, display_name, is_temp, checked_in, last_seen)
  VALUES (
    new.id,
    resolved_email,
    'scouter',
    COALESCE(resolved_name, split_part(resolved_email, '@', 1)),
    is_temp_user,
    is_temp_user,
    timezone('utc'::text, now())
  )
  ON CONFLICT (id) DO UPDATE SET
    display_name = COALESCE(EXCLUDED.display_name, public.profiles.display_name),
    is_temp = public.profiles.is_temp OR EXCLUDED.is_temp;
  RETURN new;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Bind the trigger to Supabase Auth
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();

-- ==============================================================================
-- STORAGE BUCKET: PHOTOS & LOVAT CLOUD SYNC
-- ==============================================================================

INSERT INTO storage.buckets (id, name, public) 
VALUES ('scouting-data', 'scouting-data', true)
ON CONFLICT (id) DO NOTHING;

-- ==============================================================================
-- SECURITY POLICIES (Row Level Security)
-- Sets up standard CRUD access for authenticated users
-- ==============================================================================

-- Enable RLS on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scout_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pit_scouting ENABLE ROW LEVEL SECURITY;

-- Create blanket policies allowing logged-in (authenticated) users to interact with tables
DROP POLICY IF EXISTS "Allow authenticated full access to profiles" ON public.profiles;
CREATE POLICY "Allow authenticated full access to profiles" ON public.profiles FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated full access to api_keys" ON public.api_keys;
CREATE POLICY "Allow authenticated full access to api_keys" ON public.api_keys FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated full access to season_configs" ON public.season_configs;
CREATE POLICY "Allow authenticated full access to season_configs" ON public.season_configs FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated full access to scout_assignments" ON public.scout_assignments;
CREATE POLICY "Allow authenticated full access to scout_assignments" ON public.scout_assignments FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated full access to pit_scouting" ON public.pit_scouting;
CREATE POLICY "Allow authenticated full access to pit_scouting" ON public.pit_scouting FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Allow public read access for alliance partner dashboards & fast boot
DROP POLICY IF EXISTS "Allow public read access to api_keys" ON public.api_keys;
CREATE POLICY "Allow public read access to api_keys" ON public.api_keys FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public read access to season_configs" ON public.season_configs;
CREATE POLICY "Allow public read access to season_configs" ON public.season_configs FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public read access to scout_assignments" ON public.scout_assignments;
CREATE POLICY "Allow public read access to scout_assignments" ON public.scout_assignments FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public read access to pit_scouting" ON public.pit_scouting;
CREATE POLICY "Allow public read access to pit_scouting" ON public.pit_scouting FOR SELECT USING (true);

-- Storage Policies
DROP POLICY IF EXISTS "Allow public viewing of scouting data" ON storage.objects;
CREATE POLICY "Allow public viewing of scouting data" ON storage.objects FOR SELECT TO public USING (bucket_id = 'scouting-data');

DROP POLICY IF EXISTS "Allow authenticated uploads to scouting data" ON storage.objects;
CREATE POLICY "Allow authenticated uploads to scouting data" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'scouting-data');

DROP POLICY IF EXISTS "Allow authenticated updates to scouting data" ON storage.objects;
CREATE POLICY "Allow authenticated updates to scouting data" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'scouting-data');

-- 5. USER SESSIONS (Telemetry Dashboard)
CREATE TABLE IF NOT EXISTS public.user_sessions (
    session_id uuid PRIMARY KEY,
    user_id uuid REFERENCES auth.users ON DELETE CASCADE,
    user_name text NOT NULL,
    current_view text NOT NULL,
    start_time timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_heartbeat timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    status text DEFAULT 'online'::text NOT NULL
);

-- 6. PARTNER TOKENS (Secure Alliance Sharing)
CREATE TABLE IF NOT EXISTS public.partner_tokens (
    token_string text PRIMARY KEY,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    status text DEFAULT 'active'::text NOT NULL
);

-- 7. MATCH SCOUTING TABLE (Year-Agnostic Match Data + JSONB)
CREATE TABLE IF NOT EXISTS public.match_scouting (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    season integer DEFAULT 2026,
    team_number integer NOT NULL,
    event_key text NOT NULL,
    match_number integer NOT NULL,
    scouter_name text,
    auto_points integer DEFAULT 0,
    teleop_points integer DEFAULT 0,
    endgame_points integer DEFAULT 0,
    endgame_status text,
    driver_skill integer DEFAULT 3,
    broke_down boolean DEFAULT false,
    auton_data jsonb DEFAULT '{}'::jsonb,
    teleop_data jsonb DEFAULT '{}'::jsonb,
    endgame_data jsonb DEFAULT '{}'::jsonb,
    rp_flags jsonb DEFAULT '{}'::jsonb,
    notes text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Safe migrations for existing match_scouting tables
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS season integer DEFAULT 2026;
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS endgame_points integer DEFAULT 0;
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS driver_skill integer DEFAULT 3;
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS broke_down boolean DEFAULT false;
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS auton_data jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS teleop_data jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS endgame_data jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.match_scouting ADD COLUMN IF NOT EXISTS rp_flags jsonb DEFAULT '{}'::jsonb;

-- Enable RLS and Mirror the Pit Scouting Policies
ALTER TABLE public.match_scouting ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow authenticated full access to match_scouting" ON public.match_scouting;
CREATE POLICY "Allow authenticated full access to match_scouting" ON public.match_scouting FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to match_scouting" ON public.match_scouting;
CREATE POLICY "Allow public read access to match_scouting" ON public.match_scouting FOR SELECT USING (true);

-- Composite Indexes for fast mobile event queries
CREATE INDEX IF NOT EXISTS idx_pit_scouting_season_event ON public.pit_scouting (season, event_key);
CREATE INDEX IF NOT EXISTS idx_match_scouting_season_event ON public.match_scouting (season, event_key);

-- Enable Supabase Realtime for user_sessions
DO $$ BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_sessions;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- RLS policies for user_sessions
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can only insert/update their own uid" ON public.user_sessions;
CREATE POLICY "Users can only insert/update their own uid" ON public.user_sessions FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Only users with the 'Admin' role can select/read" ON public.user_sessions;
CREATE POLICY "Only users with the 'Admin' role can select/read" ON public.user_sessions FOR SELECT TO authenticated USING (
    (SELECT role FROM public.profiles WHERE profiles.id = auth.uid()) IN ('admin', 'owner')
);

-- RLS policies for partner_tokens
ALTER TABLE public.partner_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read access to partner_tokens" ON public.partner_tokens;
CREATE POLICY "Allow public read access to partner_tokens" ON public.partner_tokens FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow authenticated insert to partner_tokens" ON public.partner_tokens;
CREATE POLICY "Allow authenticated insert to partner_tokens" ON public.partner_tokens FOR INSERT TO authenticated WITH CHECK (true);

-- 8. ADMIN BROADCASTS, DIRECT MESSAGES & URGENT TASKS
CREATE TABLE IF NOT EXISTS public.admin_messages (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    event_key text NOT NULL,
    sender_email text NOT NULL,
    sender_name text,
    recipient_email text,
    msg_type text DEFAULT 'message'::text NOT NULL,
    team_number integer,
    message text NOT NULL,
    priority text DEFAULT 'normal'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    completed_by text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.admin_messages ADD COLUMN IF NOT EXISTS msg_type text DEFAULT 'message'::text NOT NULL;
ALTER TABLE public.admin_messages ADD COLUMN IF NOT EXISTS team_number integer;
ALTER TABLE public.admin_messages ADD COLUMN IF NOT EXISTS status text DEFAULT 'active'::text NOT NULL;
ALTER TABLE public.admin_messages ADD COLUMN IF NOT EXISTS completed_by text;
ALTER TABLE public.admin_messages ADD COLUMN IF NOT EXISTS completed_at timestamp with time zone;

CREATE INDEX IF NOT EXISTS idx_admin_messages_event_created ON public.admin_messages (event_key, created_at DESC);

ALTER TABLE public.admin_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read access to admin_messages" ON public.admin_messages;
CREATE POLICY "Allow public read access to admin_messages" ON public.admin_messages FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow authenticated write access to admin_messages" ON public.admin_messages;
CREATE POLICY "Allow authenticated write access to admin_messages" ON public.admin_messages FOR ALL TO authenticated USING (true) WITH CHECK (true);

DO $$ BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_messages;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 9. WEB PUSH SUBSCRIPTIONS (Background Mobile Push Notifications)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
    email text NOT NULL,
    event_key text,
    endpoint text UNIQUE NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_email ON public.push_subscriptions (email);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_event ON public.push_subscriptions (event_key);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can manage their own push subscriptions"
ON public.push_subscriptions FOR ALL TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins can read all push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Admins can read all push subscriptions"
ON public.push_subscriptions FOR SELECT TO authenticated
USING (
    (SELECT role FROM public.profiles WHERE profiles.id = auth.uid()) IN ('admin', 'owner', 'strategist', 'drive_coach')
    OR lower(coalesce(auth.jwt()->>'email', '')) = 'carmelokyles@gmail.com'
);
