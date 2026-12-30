const _initParams = new URLSearchParams(window.location.search);
const _initView = _initParams.get('view');
const _isPassLink = (_initView === 'scouter' || _initView === 'partner') && Boolean(_initParams.get('token'));

if (_isPassLink || localStorage.getItem('wobot_temp_scouter_pass')) {
    localStorage.setItem('wobot_has_visited', 'true');
} else if (!localStorage.getItem('wobot_has_visited')) {
    localStorage.setItem('wobot_has_visited', 'true');
    window.location.href = 'guide.html';
}

export const APP_CONFIG = {
            teamNumber: "141",
            teamName: "WOBOT",
            appTitle: "Scouting Dashboard v8.0",
            supabaseUrl: 'https://gtmyuivkjtfxbswecrhz.supabase.co',
            supabaseAnonKey: 'sb_publishable_h6UZTcvyYUhJ6x4OeNwk8Q_ML3lPmRw',
            ownerEmailLock: "carmelokyles@gmail.com",
            defaultEventYear: "2026",
            teamSignupCode: "wobot2026",
            vapidPublicKey: ""
        };

export const STRATEGIC_TAGS = [
            { id: 'tag_static_auton', label: 'Static Auton', color: 'var(--accent-color)' },
            { id: 'tag_center_half', label: 'Center Half', color: 'var(--blue-alliance)' },
            { id: 'tag_center_full', label: 'Center Full', color: 'var(--blue-alliance)' },
            { id: 'tag_defense_main', label: 'Primary Defense', color: 'var(--danger-color)' },
            { id: 'tag_feeder_human', label: 'Human Feeder', color: 'var(--success-color)' },
            { id: 'tag_feeder_floor', label: 'Solo Feeder', color: 'var(--success-color)' },
            { id: 'isKitbot', label: 'Kitbot Chassis', color: 'var(--text-muted)' }
        ];

export const DEFAULT_SEASON_CONFIG = {
    season: 2026,
    gameName: "REBUILT 2026",
    gamePieces: [
        {
            id: "fuel",
            label: "Fuel",
            locations: [
                { id: "hub", label: "Hub", autonPts: 2, teleopPts: 1 }
            ]
        }
    ],
    endgame: {
        label: "Endgame Climb",
        options: [
            { id: "none", label: "None", pts: 0 },
            { id: "park", label: "Park", pts: 2 },
            { id: "climb", label: "Climb", pts: 6 }
        ]
    },
    rankingPoints: [
        { id: "auto_rp", label: "Auto RP" },
        { id: "fuel_rp", label: "Fuel RP" },
        { id: "endgame_rp", label: "Endgame RP" }
    ],
    pitFields: [
        { id: "fuel_capacity", label: "Fuel Capacity", type: "number", default: 0 },
        { id: "fuel_range", label: "Shooting Range", type: "text", placeholder: "e.g., Close, Mid, Full Field" },
        { id: "scoring_method", label: "Scoring Method", type: "text", placeholder: "e.g., Shooter, Dumper" }
    ]
};

export function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

export function escapeHtml(str) {
    if (str === undefined || str === null) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function toSlugId(label, fallback = 'item') {
    const clean = String(label || '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return clean || fallback;
}

export function normalizeSeasonConfig(rawConfig, fallbackYear = DEFAULT_SEASON_CONFIG.season) {
    const base = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
    const season = parseInt(base.season, 10) || parseInt(fallbackYear, 10) || DEFAULT_SEASON_CONFIG.season;
    const gameName = String(base.gameName || base.game_name || `FRC ${season}`).trim();

    const gamePieces = Array.isArray(base.gamePieces)
        ? base.gamePieces.map((gp, pIdx) => {
            const label = String(gp?.label || `Piece ${pIdx + 1}`).trim();
            const id = toSlugId(gp?.id || label, `piece_${pIdx + 1}`);
            const locations = Array.isArray(gp?.locations)
                ? gp.locations.map((loc, lIdx) => {
                    const locLabel = String(loc?.label || `Location ${lIdx + 1}`).trim();
                    const locId = toSlugId(loc?.id || locLabel, `loc_${lIdx + 1}`);
                    return {
                        id: locId,
                        label: locLabel,
                        autonPts: Number.isFinite(Number(loc?.autonPts)) ? Number(loc.autonPts) : 0,
                        teleopPts: Number.isFinite(Number(loc?.teleopPts)) ? Number(loc.teleopPts) : 0
                    };
                })
                : [];
            return { id, label, locations };
        })
        : [];

    const rawEndgame = base.endgame && typeof base.endgame === 'object' ? base.endgame : {};
    const endgameOptions = Array.isArray(rawEndgame.options)
        ? rawEndgame.options.map((opt, idx) => {
            const optLabel = String(opt?.label || `Option ${idx + 1}`).trim();
            const optId = toSlugId(opt?.id || optLabel, `opt_${idx + 1}`);
            return {
                id: optId,
                label: optLabel,
                pts: Number.isFinite(Number(opt?.pts)) ? Number(opt.pts) : 0
            };
        })
        : [];

    const endgame = {
        label: String(rawEndgame.label || 'Endgame').trim(),
        options: endgameOptions
    };

    const rankingPoints = Array.isArray(base.rankingPoints)
        ? base.rankingPoints.map((rp, idx) => {
            const rpLabel = String(rp?.label || `RP ${idx + 1}`).trim();
            const rpId = toSlugId(rp?.id || rpLabel, `rp_${idx + 1}`);
            return { id: rpId, label: rpLabel };
        })
        : [];

    const pitFields = Array.isArray(base.pitFields)
        ? base.pitFields.map((pf, idx) => {
            const pfLabel = String(pf?.label || `Field ${idx + 1}`).trim();
            const pfId = toSlugId(pf?.id || pfLabel, `field_${idx + 1}`);
            const pfType = ['number', 'text', 'textarea', 'select', 'checkbox'].includes(pf?.type)
                ? pf.type
                : 'text';
            const normalizedField = {
                id: pfId,
                label: pfLabel,
                type: pfType
            };
            if (pf?.default !== undefined && pf?.default !== '') {
                normalizedField.default = pfType === 'number' ? Number(pf.default) : pf.default;
            }
            if (pf?.placeholder) normalizedField.placeholder = String(pf.placeholder);
            if (Array.isArray(pf?.options)) normalizedField.options = pf.options.map(o => String(o));
            return normalizedField;
        })
        : [];

    return {
        season,
        gameName,
        gamePieces,
        endgame,
        rankingPoints,
        pitFields
    };
}

export function getSeasonConfigCacheKey(seasonYear) {
    const year = parseInt(seasonYear, 10) || parseInt(APP_CONFIG.defaultEventYear, 10) || DEFAULT_SEASON_CONFIG.season;
    return `wobot_season_config_${year}`;
}

export function getCachedSeasonConfig(seasonYear) {
    try {
        const key = getSeasonConfigCacheKey(seasonYear);
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        return normalizeSeasonConfig(JSON.parse(raw), seasonYear);
    } catch (e) {
        console.warn('[SeasonConfig] Failed to read cached config:', e);
        return null;
    }
}

export function cacheSeasonConfig(configObj) {
    if (!configObj) return null;
    const normalized = normalizeSeasonConfig(configObj, configObj.season);
    try {
        localStorage.setItem(getSeasonConfigCacheKey(normalized.season), JSON.stringify(normalized));
    } catch (e) {
        console.warn('[SeasonConfig] Failed to cache config:', e);
    }
    return normalized;
}

export async function loadSeasonConfig(sbClient, seasonYear, options = {}) {
    const year = parseInt(seasonYear, 10)
        || parseInt(localStorage.getItem('wobot_active_season'), 10)
        || parseInt(APP_CONFIG.defaultEventYear, 10)
        || DEFAULT_SEASON_CONFIG.season;

    const cached = getCachedSeasonConfig(year);

    if (sbClient && navigator.onLine !== false) {
        try {
            const { data, error } = await sbClient
                .from('season_configs')
                .select('season, game_name, config, updated_at')
                .eq('season', year)
                .maybeSingle();

            if (!error && data && data.config) {
                const merged = {
                    ...data.config,
                    season: data.season || year,
                    gameName: data.config.gameName || data.game_name
                };
                return cacheSeasonConfig(merged);
            }
        } catch (err) {
            console.warn(`[SeasonConfig] Failed to refresh ${year} from Supabase:`, err);
        }
    }

    if (cached) return cached;
    if (options.strict) return null;

    const fallback = normalizeSeasonConfig(
        {
            ...DEFAULT_SEASON_CONFIG,
            season: year,
            gameName: year === DEFAULT_SEASON_CONFIG.season ? DEFAULT_SEASON_CONFIG.gameName : `FRC ${year}`
        },
        year
    );
    return cacheSeasonConfig(fallback);
}

export async function saveSeasonConfig(sbClient, configObj) {
    const normalized = normalizeSeasonConfig(configObj, configObj?.season);
    cacheSeasonConfig(normalized);

    const { data, error } = await sbClient
        .from('season_configs')
        .upsert(
            {
                season: normalized.season,
                game_name: normalized.gameName,
                config: normalized,
                updated_at: new Date().toISOString()
            },
            { onConflict: 'season' }
        )
        .select()
        .single();

    if (error) throw error;

    const saved = data?.config
        ? normalizeSeasonConfig({ ...data.config, season: data.season || normalized.season, gameName: data.game_name || normalized.gameName }, normalized.season)
        : normalized;
    return cacheSeasonConfig(saved);
}

export function calculateMatchPointsFromConfig(matchRecord, configObj) {
    const cfg = configObj || DEFAULT_SEASON_CONFIG;
    const autonData = matchRecord?.auton_data || {};
    const teleopData = matchRecord?.teleop_data || {};

    let computedAuto = 0;
    let computedTeleop = 0;

    (cfg.gamePieces || []).forEach(piece => {
        (piece.locations || []).forEach(loc => {
            const aCount = Number(autonData?.[piece.id]?.[loc.id]) || 0;
            const tCount = Number(teleopData?.[piece.id]?.[loc.id]) || 0;
            computedAuto += aCount * (Number(loc.autonPts) || 0);
            computedTeleop += tCount * (Number(loc.teleopPts) || 0);
        });
    });

    let computedEndgame = 0;
    const endgameOptions = cfg.endgame?.options || [];
    const endgameId = matchRecord?.endgame_data?.id;
    const endgameStatus = matchRecord?.endgame_status || matchRecord?.endgame_data?.label;
    if (endgameId) {
        const opt = endgameOptions.find(o => o.id === endgameId);
        computedEndgame = opt ? (Number(opt.pts) || 0) : (Number(matchRecord?.endgame_data?.pts) || 0);
    } else if (endgameStatus) {
        const opt = endgameOptions.find(o => o.label.toLowerCase() === String(endgameStatus).toLowerCase());
        computedEndgame = opt ? (Number(opt.pts) || 0) : (Number(matchRecord?.endgame_data?.pts) || 0);
    }

    const auto_points = Number.isFinite(Number(matchRecord?.auto_points)) && matchRecord?.auto_points !== null
        ? Number(matchRecord.auto_points)
        : computedAuto;
    const teleop_points = Number.isFinite(Number(matchRecord?.teleop_points)) && matchRecord?.teleop_points !== null
        ? Number(matchRecord.teleop_points)
        : computedTeleop;
    const endgame_points = Number.isFinite(Number(matchRecord?.endgame_points)) && matchRecord?.endgame_points !== null
        ? Number(matchRecord.endgame_points)
        : computedEndgame;

    return {
        auto_points,
        teleop_points,
        endgame_points,
        total_points: auto_points + teleop_points + endgame_points
    };
}

export const RADIAL_MENU_CONFIG = {
    root: [
        { label: 'My Teams', icon: '📋', action: "window.switchView('view-tasks')" },
        { label: 'Pit Scout', icon: '🔍', action: "window.switchView('view-scout')" },
        { label: 'Post-Match', icon: '⏱️', action: "window.switchView('view-match-eval')" },
        { label: 'Master Roster', icon: '📊', action: "window.switchView('view-roster')" },
        { label: 'Draft Room', icon: '🏆', action: "window.switchView('view-compare')" },
        { label: 'Predictor', icon: '📅', action: "window.switchView('view-schedule')" },
        { label: 'Pit Map', icon: '🗺️', action: "window.switchView('view-pitmap')" },
        { label: 'Admin', icon: '⚙️', action: "window.switchView('view-admin')" }
    ],
    'view-roster': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Export Data', icon: '📥', action: "window.downloadRosterCSV()" },
        { label: 'Draft Room', icon: '🏆', action: "window.switchView('view-compare')" },
        { label: 'Jump to Wobot', icon: '🤖', action: "window.launchDrillDownProfile(State.globalDataCache.find(t => t.team_number === 141))" }
    ],
    'view-detail': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Back to Roster', icon: '📊', action: "window.handleProfileReturn()" },
        { label: 'Overview Tab', icon: '📋', action: "window.switchDetailTab('overview')" },
        { label: 'Matches Tab', icon: '⏱️', action: "window.switchDetailTab('matches')" }
    ],
    'view-scout': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Save Draft', icon: '💾', action: "window.saveDraft('pit')" },
        { label: 'Pit Map', icon: '🗺️', action: "window.switchView('view-pitmap')" }
    ],
    'view-match-eval': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Save Draft', icon: '💾', action: "window.saveDraft('match')" },
        { label: 'Dictate', icon: '🎤', action: "window.startDictation()" },
        { label: 'Predictor', icon: '📅', action: "window.switchView('view-schedule')" }
    ],
    'view-compare': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Clear Lists', icon: '🗑️', action: "window.clearPicklists()" },
        { label: 'Export Lists', icon: '📥', action: "window.exportPicklists()" },
        { label: 'Master Roster', icon: '📊', action: "window.switchView('view-roster')" }
    ],
    'view-schedule': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Jump Next', icon: '⏭️', action: "window.jumpToNextMatch()" },
        { label: 'Live Stream', icon: '📺', action: "window.switchView('view-stream')" }
    ],
    'view-stream': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Load Stream', icon: '📺', action: "window.loadLiveStream()" },
        { label: 'Predictor', icon: '📅', action: "window.switchView('view-schedule')" }
    ],
    'view-admin': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Auto Assign', icon: '🤖', action: "window.autoAssign()" },
        { label: 'Wipe Assigns', icon: '🗑️', action: "window.wipeAssignments()" },
        { label: 'Set Global Event', icon: '⚙️', action: "window.setGlobalEvent()" },
        { label: 'Export Merged CSV', icon: '📥', action: "window.exportMergedStatboticsData()" }
    ],
    'view-pitmap': [
        { label: 'Return to Dashboard', icon: '🏠', action: "window.switchView('view-tasks')" },
        { label: 'Pit Scout', icon: '🔍', action: "window.switchView('view-scout')" }
    ]
};
