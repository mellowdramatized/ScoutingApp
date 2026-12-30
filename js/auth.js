import { APP_CONFIG } from './config.js';
import { State } from './state.js';
import { sbClient, apiFetchTBA, startTelemetrySession } from './api.js';
import { showToast } from './ui.js';
import { refreshApplicationData, performBackgroundSync, fetchGlobalEventKey, initPermissionsUI } from './app.js';

export const TEMP_SCOUTER_STORAGE_KEY = 'wobot_temp_scouter_pass';

export function setSyncState(isStarting) {
    if (isStarting) State.syncProcesses++;
    else State.syncProcesses = Math.max(0, State.syncProcesses - 1);
    updateConnectionUI();
}

export function updateConnectionUI() {
    if (!State.currentUser) return;
    const pill = document.getElementById('conn-pill');
    const syncArea = document.getElementById('sync-area');
    const queue = JSON.parse(localStorage.getItem('wobot_offline_queue') || '[]');

    let isSyncing = State.syncProcesses > 0;

    if (isSyncing) {
        pill.innerText = "SYNCING...";
        pill.className = "status-pill syncing";
    } else if (State.isOnline) {
        pill.innerText = "ONLINE";
        pill.className = "status-pill online";
        if (queue.length > 0) syncArea.classList.remove('hidden');
        else syncArea.classList.add('hidden');
    } else {
        pill.innerText = "OFFLINE";
        pill.className = "status-pill offline";
        syncArea.classList.remove('hidden');
    }

    const queueCountEl = document.getElementById('queue-count');
    if (queueCountEl) queueCountEl.innerText = queue.length;
}

export async function checkConnection() {
    if (!State.currentUser) return;
    try {
        const { error } = await sbClient.from('pit_scouting').select('id').limit(1);
        State.isOnline = !error;

        if (State.isOnline && State.activeEventKey !== "Pending...") {
            const { data: tbaKey } = await sbClient.from('api_keys').select('key_value').eq('name', 'tba').single();
            if (tbaKey) {
                const res = await apiFetchTBA(`https://www.thebluealliance.com/api/v3/event/${State.activeEventKey}/matches/simple`, tbaKey.key_value);
                if (res.ok) {
                    const matches = await res.json();
                    const played = matches.filter(m => m.alliances.red.score > -1).sort((a, b) => b.actual_time - a.actual_time);
                    if (played.length > 0) {
                        document.getElementById('live-match-banner').style.display = 'block';
                        document.getElementById('live-match-number').innerText = played[0].comp_level.toUpperCase() + played[0].match_number;
                    }
                }
            }
        }
    } catch {
        State.isOnline = false;
    }
    updateConnectionUI();
}

export function switchAuthMode(mode) {
    const quickPanel = document.getElementById('quick-join-panel');
    const accountPanel = document.getElementById('account-login-panel');
    const quickTab = document.getElementById('auth-tab-quick');
    const accountTab = document.getElementById('auth-tab-account');
    const errDiv = document.getElementById('auth-error');
    if (errDiv) errDiv.innerText = '';

    const setInactiveStyle = (btn) => {
        if (!btn) return;
        btn.style.background = 'var(--field-bg)';
        btn.style.border = '1px solid var(--border-light)';
        btn.style.color = 'var(--text-muted)';
        btn.style.boxShadow = 'none';
    };
    const setActiveStyle = (btn) => {
        if (!btn) return;
        btn.style.background = 'var(--primary-color)';
        btn.style.border = 'none';
        btn.style.color = '#fff';
        btn.style.boxShadow = '0 5px 15px rgba(var(--primary-rgb), 0.3)';
    };

    if (mode === 'account') {
        quickPanel?.classList.add('hidden');
        accountPanel?.classList.remove('hidden');
        setActiveStyle(accountTab);
        setInactiveStyle(quickTab);
    } else {
        accountPanel?.classList.add('hidden');
        quickPanel?.classList.remove('hidden');
        setActiveStyle(quickTab);
        setInactiveStyle(accountTab);
    }
}

export async function validateTeamCode(enteredCode) {
    const cleanEntered = String(enteredCode || '').trim().toLowerCase();
    if (!cleanEntered) return false;

    if (cleanEntered === String(APP_CONFIG.teamSignupCode || '').trim().toLowerCase()) {
        return true;
    }

    try {
        const { data } = await sbClient
            .from('api_keys')
            .select('key_value')
            .eq('name', 'teamCode')
            .maybeSingle();
        if (data && data.key_value && data.key_value !== 'YOUR_SECRET_TEAM_CODE_HERE') {
            if (cleanEntered === String(data.key_value).trim().toLowerCase()) {
                return true;
            }
        }
    } catch (e) { }

    return false;
}

export async function checkInUserProfile(userId, email = null, displayName = null, isTemp = false, profileExists = true) {
    if (!userId) return;
    try {
        const activeEvent = State.activeEventKey && State.activeEventKey !== 'Pending...' ? State.activeEventKey : null;
        if (!profileExists && email) {
            await sbClient.from('profiles').upsert({
                id: userId,
                email,
                role: 'scouter',
                display_name: displayName || email.split('@')[0],
                is_temp: Boolean(isTemp),
                active_event: activeEvent,
                checked_in: true,
                last_seen: new Date().toISOString()
            }, { onConflict: 'id' });
            return;
        }

        const updatePayload = {
            active_event: activeEvent,
            checked_in: true,
            last_seen: new Date().toISOString()
        };
        if (displayName) updatePayload.display_name = displayName;
        if (isTemp) updatePayload.is_temp = true;

        await sbClient.from('profiles').update(updatePayload).eq('id', userId);
    } catch (e) {
        console.warn('[Auth] Profile check-in failed:', e);
    }
}

export async function signInAnonymousTempScouter(scouterName) {
    const cleanName = String(scouterName || '').trim();
    const baseSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'scout';

    // Reuse existing authenticated session if already signed in
    try {
        const { data: { session: existingSession } } = await sbClient.auth.getSession();
        if (existingSession?.user) {
            const { data: existingProfile } = await sbClient
                .from('profiles')
                .select('email, display_name, role, is_temp')
                .eq('id', existingSession.user.id)
                .maybeSingle();

            const isExistingTemp = Boolean(
                existingSession.user.is_anonymous
                || existingProfile?.is_temp
                || existingSession.user.user_metadata?.is_temp_scouter
            );

            const email = existingSession.user.email
                || existingProfile?.email
                || `${baseSlug}_${existingSession.user.id.slice(0, 4)}@guest.wobot`;

            if (isExistingTemp) {
                await sbClient.from('profiles').upsert({
                    id: existingSession.user.id,
                    email,
                    role: 'scouter',
                    display_name: cleanName || existingProfile?.display_name || baseSlug,
                    is_temp: true,
                    active_event: State.activeEventKey && State.activeEventKey !== 'Pending...' ? State.activeEventKey : null,
                    checked_in: true,
                    last_seen: new Date().toISOString()
                }, { onConflict: 'id' });
            }

            return {
                user: existingSession.user,
                session: existingSession,
                email,
                isSupabaseAuth: true,
                isTemp: isExistingTemp,
                error: null
            };
        }
    } catch (e) { }

    if (typeof sbClient.auth.signInAnonymously !== 'function') {
        return { user: null, session: null, email: null, isSupabaseAuth: false, error: new Error('Anonymous auth method unavailable') };
    }

    const { data, error } = await sbClient.auth.signInAnonymously({
        options: {
            data: {
                full_name: cleanName,
                is_temp_scouter: true
            }
        }
    });

    if (error || !data?.user) {
        return { user: null, session: null, email: null, isSupabaseAuth: false, error: error || new Error('Anonymous sign-in failed') };
    }

    const user = data.user;
    let finalEmail = `${baseSlug}@guest.wobot`;

    // Prevent name collision if another scouter already claimed baseSlug@guest.wobot
    try {
        const { data: conflicts } = await sbClient
            .from('profiles')
            .select('id')
            .eq('email', finalEmail)
            .neq('id', user.id)
            .limit(1);

        if (Array.isArray(conflicts) && conflicts.length > 0) {
            finalEmail = `${baseSlug}_${user.id.slice(0, 4)}@guest.wobot`;
        }
    } catch (e) { }

    await sbClient.from('profiles').upsert({
        id: user.id,
        email: finalEmail,
        role: 'scouter',
        display_name: cleanName,
        is_temp: true,
        active_event: State.activeEventKey && State.activeEventKey !== 'Pending...' ? State.activeEventKey : null,
        checked_in: true,
        last_seen: new Date().toISOString()
    }, { onConflict: 'id' });

    return {
        user,
        session: data.session,
        email: finalEmail,
        isSupabaseAuth: true,
        isTemp: true,
        error: null
    };
}

export async function handleQuickJoin() {
    const rawName = (document.getElementById('quick-name')?.value || '').trim();
    const teamCode = (document.getElementById('quick-team-code')?.value || '').trim();
    const errDiv = document.getElementById('auth-error');
    const btn = document.getElementById('quick-join-btn');

    const cleanName = rawName.replace(/[^a-zA-Z0-9 _-]/g, '').trim();
    if (cleanName.length < 2) {
        if (errDiv) errDiv.innerText = 'Please enter your name (at least 2 characters).';
        return showToast('Please enter your name.');
    }

    const codeValid = await validateTeamCode(teamCode);
    if (!codeValid) {
        if (errDiv) errDiv.innerText = 'Invalid Team Code.';
        return showToast('Invalid Team Code.');
    }

    if (errDiv) errDiv.innerText = '';
    if (btn) {
        btn.disabled = true;
        btn.innerText = 'JOINING...';
    }

    try {
        const res = await signInAnonymousTempScouter(cleanName);
        if (!res.isSupabaseAuth || !res.user) {
            const msg = res.error?.message || 'Anonymous Sign-Ins are not enabled in Supabase.';
            if (errDiv) {
                errDiv.innerText = `Quick Join unavailable (${msg}). Enable "Anonymous Sign-Ins" in Supabase Auth Settings or use Account Login.`;
            }
            showToast('Quick Join failed — check Supabase Anonymous Auth setting.');
            return;
        }

        localStorage.setItem(TEMP_SCOUTER_STORAGE_KEY, JSON.stringify({
            token: 'QUICK_JOIN',
            scouterName: cleanName,
            guestEmail: res.email,
            guestUuid: res.user.id,
            expiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
            unlockRoster: false,
            isAnonymousAuth: true
        }));

        showToast(`Welcome, ${cleanName}! Checked in for scouting.`);
        await bootApplication();
    } catch (err) {
        if (errDiv) errDiv.innerText = `Quick Join Error: ${err.message}`;
        showToast('Quick Join failed.');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerText = 'START SCOUTING';
        }
    }
}

export async function handleAuth() {
    const email = document.getElementById('email').value.trim().toLowerCase();
    const password = document.getElementById('password').value.trim();
    const teamCode = document.getElementById('team-code').value.trim();

    if (!email || !password) return showToast("Missing credentials.");

    const btn = document.getElementById('login-trigger-btn');
    const errDiv = document.getElementById('auth-error');
    btn.innerText = "AUTHENTICATING...";
    errDiv.innerText = "";

    if (teamCode.toLowerCase() === "") {
        const { error } = await sbClient.auth.signInWithPassword({ email, password });
        if (error) {
            errDiv.innerText = "Login failed: Account not found or invalid password.";
            btn.innerText = "ENTER DASHBOARD";
            showToast("Login failed.");
        } else {
            await bootApplication();
        }
    } else {
        const codeValid = await validateTeamCode(teamCode);
        if (!codeValid) {
            errDiv.innerText = "Signup failed: Invalid Team Code.";
            btn.innerText = "ENTER DASHBOARD";
            return showToast("Invalid Team Code.");
        }

        const { error } = await sbClient.auth.signUp({ email, password });

        if (error) {
            if (error.message.toLowerCase().includes("already registered")) {
                const loginAttempt = await sbClient.auth.signInWithPassword({ email, password });
                if (!loginAttempt.error) return await bootApplication();
            }
            errDiv.innerText = `Signup Error: ${error.message}`;
            btn.innerText = "ENTER DASHBOARD";
            showToast("Signup failed.");
        } else {
            showToast("Account created successfully!");
            await bootApplication();
        }
    }
}

export async function handleLogout() {
    showToast("Logging out and clearing local cache...");
    try {
        if ('serviceWorker' in navigator && 'PushManager' in window) {
            const reg = await navigator.serviceWorker.getRegistration('./');
            const sub = await reg?.pushManager?.getSubscription();
            if (sub?.endpoint) {
                await sbClient.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
            }
        }
        if (State.currentUserId) {
            await sbClient.from('profiles').update({ checked_in: false }).eq('id', State.currentUserId);
        }
        await sbClient.auth.signOut();
    } catch (e) {
        console.error(e);
    } finally {
        const hasVisited = localStorage.getItem('wobot_has_visited');
        const savedTheme = localStorage.getItem('wobot_theme');

        localStorage.clear();
        sessionStorage.clear();

        if (hasVisited) localStorage.setItem('wobot_has_visited', hasVisited);
        if (savedTheme) localStorage.setItem('wobot_theme', savedTheme);

        window.location.href = 'index.html';
    }
}

export async function bootApplication() {
    try {
        const { data: { session }, error } = await sbClient.auth.getSession();
        if (error) throw error;

        if (session) {
            await launchSecureSession(session);
        } else {
            showAuthScreen();
        }
    } catch (err) {
        localStorage.removeItem('wobot_clean_session');
        showAuthScreen();
    }
}

export function showAuthScreen() {
    document.documentElement.classList.remove('pass-boot-mode');
    document.getElementById('qr-entry-screen')?.classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('app-container').classList.add('hidden');
    State.currentUser = null;
    State.currentUserId = null;
}

export async function launchSecureSession(session) {
    State.currentUserId = session.user.id;
    let savedPass = null;
    try {
        savedPass = JSON.parse(localStorage.getItem(TEMP_SCOUTER_STORAGE_KEY) || 'null');
        if (savedPass && new Date(savedPass.expiresAt) <= new Date()) {
            localStorage.removeItem(TEMP_SCOUTER_STORAGE_KEY);
            savedPass = null;
        }
    } catch (e) {
        savedPass = null;
    }

    let profile = null;
    try {
        const { data } = await sbClient
            .from('profiles')
            .select('role, email, display_name, is_temp')
            .eq('id', session.user.id)
            .maybeSingle();
        profile = data;
    } catch (e) { }

    const fallbackName = savedPass?.scouterName || session.user.user_metadata?.full_name || '';
    const isTemp = Boolean(profile?.is_temp || session.user.is_anonymous || session.user.user_metadata?.is_temp_scouter);

    State.currentUser = session.user.email
        || profile?.email
        || savedPass?.guestEmail
        || `scout_${session.user.id.slice(0, 6)}@guest.wobot`;

    if (State.currentUser.toLowerCase() === APP_CONFIG.ownerEmailLock) {
        State.currentUserRole = 'owner';
    } else if (savedPass?.unlockRoster && (!profile || profile.role === 'scouter')) {
        State.currentUserRole = 'strategist';
    } else {
        State.currentUserRole = profile ? profile.role : 'scouter';
    }

    if (isTemp) {
        State.userRole = 'TEMP SCOUT';
        State.userTitle = 'TEMP SCOUT';
    } else {
        State.userRole = State.currentUserRole.toUpperCase();
        State.userTitle = State.userRole;
    }

    document.documentElement.classList.remove('pass-boot-mode');
    document.getElementById('qr-entry-screen')?.classList.add('hidden');
    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app-container').classList.remove('hidden');
    document.getElementById('user-display').innerText = (profile?.display_name || State.currentUser.split('@')[0]).toUpperCase();

    initPermissionsUI();
    await fetchGlobalEventKey();
    await checkInUserProfile(
        session.user.id,
        State.currentUser,
        fallbackName || profile?.display_name || null,
        isTemp,
        Boolean(profile)
    );

    const telemetryLabel = isTemp
        ? `${fallbackName || profile?.display_name || State.currentUser.split('@')[0]} (Temp)`
        : State.currentUser.split('@')[0];
    startTelemetrySession(session.user.id, telemetryLabel);

    if (['strategist', 'drive_coach', 'admin', 'owner'].includes(State.currentUserRole)) {
        await performBackgroundSync();
    } else {
        await refreshApplicationData();
    }
    checkConnection();
}
