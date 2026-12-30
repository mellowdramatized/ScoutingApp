import {
    APP_CONFIG,
    DEFAULT_SEASON_CONFIG,
    escapeHtml,
    toSlugId,
    normalizeSeasonConfig,
    loadSeasonConfig,
    saveSeasonConfig
} from './config.js';
import { State } from './state.js';
import { sbClient, apiFetchTBA } from './api.js';
import { showToast, applyTeamBranding } from './ui.js';
import { setSyncState } from './auth.js';
import { refreshApplicationData, fetchStatboticsRoster, fetchGlobalEventKey, populateEventTeamDatalist, broadcastRealtimeMessage } from './app.js';
import { renderDynamicMatchForm, renderDynamicPitFields } from './forms.js';

let builderDraftConfig = null;
let savedSeasonsCache = [];

function cloneConfig(cfg) {
    return JSON.parse(JSON.stringify(cfg || DEFAULT_SEASON_CONFIG));
}

function getBuilderDraft() {
    if (!builderDraftConfig) {
        builderDraftConfig = cloneConfig(State.seasonConfig || DEFAULT_SEASON_CONFIG);
    }
    return builderDraftConfig;
}

export function syncSeasonBuilderFromDOM() {
    const container = document.getElementById('season-builder-container');
    if (!container || !container.querySelector('#sb-season-year')) return getBuilderDraft();

    const draft = getBuilderDraft();

    const yearEl = document.getElementById('sb-season-year');
    const gameNameEl = document.getElementById('sb-game-name');
    const endgameLabelEl = document.getElementById('sb-endgame-label');

    draft.season = parseInt(yearEl?.value, 10) || draft.season || 2026;
    draft.gameName = (gameNameEl?.value || '').trim() || `FRC ${draft.season}`;
    if (!draft.endgame) draft.endgame = { label: 'Endgame', options: [] };
    draft.endgame.label = (endgameLabelEl?.value || '').trim() || 'Endgame';

    // Sync Game Pieces & Locations
    const pieceCards = container.querySelectorAll('.sb-piece-card');
    draft.gamePieces = Array.from(pieceCards).map((pieceCard, pIdx) => {
        const labelInput = pieceCard.querySelector('.sb-piece-label');
        const idInput = pieceCard.querySelector('.sb-piece-id');
        const label = (labelInput?.value || '').trim() || `Piece ${pIdx + 1}`;
        const rawId = (idInput?.value || '').trim();
        const id = toSlugId(rawId || label, `piece_${pIdx + 1}`);

        const locRows = pieceCard.querySelectorAll('.sb-location-row');
        const locations = Array.from(locRows).map((locRow, lIdx) => {
            const locLabel = (locRow.querySelector('.sb-loc-label')?.value || '').trim() || `Location ${lIdx + 1}`;
            const locRawId = (locRow.querySelector('.sb-loc-id')?.value || '').trim();
            const locId = toSlugId(locRawId || locLabel, `loc_${lIdx + 1}`);
            const autonPts = parseFloat(locRow.querySelector('.sb-loc-auton-pts')?.value);
            const teleopPts = parseFloat(locRow.querySelector('.sb-loc-teleop-pts')?.value);

            return {
                id: locId,
                label: locLabel,
                autonPts: Number.isFinite(autonPts) ? autonPts : 0,
                teleopPts: Number.isFinite(teleopPts) ? teleopPts : 0
            };
        });

        return { id, label, locations };
    });

    // Sync Endgame Options
    const endgameRows = container.querySelectorAll('.sb-endgame-row');
    draft.endgame.options = Array.from(endgameRows).map((row, idx) => {
        const label = (row.querySelector('.sb-eg-label')?.value || '').trim() || `Option ${idx + 1}`;
        const rawId = (row.querySelector('.sb-eg-id')?.value || '').trim();
        const id = toSlugId(rawId || label, `opt_${idx + 1}`);
        const pts = parseFloat(row.querySelector('.sb-eg-pts')?.value);
        return {
            id,
            label,
            pts: Number.isFinite(pts) ? pts : 0
        };
    });

    // Sync Ranking Points
    const rpRows = container.querySelectorAll('.sb-rp-row');
    draft.rankingPoints = Array.from(rpRows).map((row, idx) => {
        const label = (row.querySelector('.sb-rp-label')?.value || '').trim() || `RP ${idx + 1}`;
        const rawId = (row.querySelector('.sb-rp-id')?.value || '').trim();
        const id = toSlugId(rawId || label, `rp_${idx + 1}`);
        return { id, label };
    });

    // Sync Custom Pit Fields
    const pitRows = container.querySelectorAll('.sb-pit-row');
    draft.pitFields = Array.from(pitRows).map((row, idx) => {
        const label = (row.querySelector('.sb-pit-label')?.value || '').trim() || `Field ${idx + 1}`;
        const rawId = (row.querySelector('.sb-pit-id')?.value || '').trim();
        const id = toSlugId(rawId || label, `field_${idx + 1}`);
        const type = row.querySelector('.sb-pit-type')?.value || 'text';
        const placeholder = (row.querySelector('.sb-pit-placeholder')?.value || '').trim();
        const defaultRaw = row.querySelector('.sb-pit-default')?.value ?? '';
        const optionsRaw = (row.querySelector('.sb-pit-options')?.value || '').trim();

        const fieldObj = { id, label, type };
        if (placeholder) fieldObj.placeholder = placeholder;
        if (defaultRaw !== '') {
            fieldObj.default = type === 'number' ? (Number(defaultRaw) || 0) : defaultRaw;
        }
        if (type === 'select') {
            fieldObj.options = optionsRaw
                ? optionsRaw.split(',').map(s => s.trim()).filter(Boolean)
                : ['Option 1', 'Option 2'];
        }
        return fieldObj;
    });

    builderDraftConfig = draft;
    return draft;
}

export async function fetchAvailableSeasonsList() {
    try {
        const { data, error } = await sbClient
            .from('season_configs')
            .select('season, game_name')
            .order('season', { ascending: false });
        if (!error && Array.isArray(data)) {
            savedSeasonsCache = data;
        }
    } catch (e) {
        console.warn('[SeasonBuilder] Could not list saved seasons:', e);
    }

    const selectEl = document.getElementById('sb-load-season-select');
    if (selectEl) {
        const activeYear = State.seasonConfig?.season || DEFAULT_SEASON_CONFIG.season;
        const optionsList = savedSeasonsCache.length > 0
            ? savedSeasonsCache
            : [{ season: activeYear, game_name: State.seasonConfig?.gameName || DEFAULT_SEASON_CONFIG.gameName }];
        selectEl.innerHTML = optionsList.map(row => `
            <option value="${escapeHtml(row.season)}" ${Number(row.season) === Number(getBuilderDraft().season) ? 'selected' : ''}>
                ${escapeHtml(row.season)} — ${escapeHtml(row.game_name)}
            </option>
        `).join('');
    }
}

export async function initSeasonBuilder(forceReloadFromState = false) {
    const container = document.getElementById('season-builder-container');
    if (!container) return;

    if (forceReloadFromState || !builderDraftConfig) {
        builderDraftConfig = cloneConfig(State.seasonConfig || DEFAULT_SEASON_CONFIG);
    }
    renderSeasonBuilder();
    await fetchAvailableSeasonsList();
}

export function renderSeasonBuilder() {
    const container = document.getElementById('season-builder-container');
    if (!container) return;

    const draft = getBuilderDraft();
    const activeSeasonNum = State.seasonConfig?.season || DEFAULT_SEASON_CONFIG.season;
    const seasonsList = savedSeasonsCache.length > 0
        ? savedSeasonsCache
        : [{ season: activeSeasonNum, game_name: State.seasonConfig?.gameName || DEFAULT_SEASON_CONFIG.gameName }];

    container.innerHTML = `
        <div class="sb-toolbar">
            <div class="sb-col" style="min-width: 220px;">
                <label for="sb-load-season-select">Load Existing Season from Supabase</label>
                <select id="sb-load-season-select" class="sb-input">
                    ${seasonsList.map(row => `
                        <option value="${escapeHtml(row.season)}" ${Number(row.season) === Number(draft.season) ? 'selected' : ''}>
                            ${escapeHtml(row.season)} — ${escapeHtml(row.game_name)}
                        </option>
                    `).join('')}
                </select>
            </div>
            <button type="button" class="sb-btn" onclick="sbLoadSelectedSeason()">LOAD SELECTED</button>
            <button type="button" class="sb-btn" onclick="sbStartNewSeason()">+ NEW SEASON TEMPLATE</button>
            <button type="button" class="sb-btn" onclick="sbResetTo2026Default()">2026 DEFAULT</button>
        </div>

        <div class="sb-section">
            <div class="sb-section-header">
                <span class="sb-section-title">1. Season Identity</span>
                <span style="font-size:0.8rem; color:var(--text-muted); font-weight:bold;">Currently Active in App: <strong style="color:var(--success-color);">${escapeHtml(activeSeasonNum)}</strong></span>
            </div>
            <div class="sb-row">
                <div class="sb-col" style="max-width: 160px;">
                    <label for="sb-season-year">Season Year</label>
                    <input type="number" id="sb-season-year" class="sb-input" value="${escapeHtml(draft.season)}" min="2000" max="2099">
                </div>
                <div class="sb-col">
                    <label for="sb-game-name">Game Name</label>
                    <input type="text" id="sb-game-name" class="sb-input" value="${escapeHtml(draft.gameName)}" placeholder="e.g. REEFSCAPE 2025">
                </div>
            </div>
        </div>

        <div class="sb-section">
            <div class="sb-section-header">
                <span class="sb-section-title">2. Game Pieces & Scoring Locations</span>
                <button type="button" class="sb-btn sb-btn-add" onclick="sbAddGamePiece()">+ Add Game Piece</button>
            </div>
            ${(draft.gamePieces || []).length === 0 ? `<div style="color:var(--text-muted); font-style:italic;">No game pieces yet. Click "+ Add Game Piece".</div>` : ''}
            ${(draft.gamePieces || []).map((piece, pIdx) => `
                <div class="sb-item-card sb-piece-card">
                    <div class="sb-row">
                        <div class="sb-col">
                            <label>Piece Label</label>
                            <input type="text" class="sb-input sb-piece-label" value="${escapeHtml(piece.label)}" placeholder="e.g. Coral">
                        </div>
                        <div class="sb-col" style="max-width: 180px;">
                            <label>Piece Key ID</label>
                            <input type="text" class="sb-input sb-piece-id" value="${escapeHtml(piece.id)}" placeholder="e.g. coral">
                        </div>
                        <button type="button" class="sb-btn sb-btn-add" onclick="sbAddLocation(${pIdx})">+ Add Location</button>
                        <button type="button" class="sb-btn sb-btn-del" onclick="sbRemoveGamePiece(${pIdx})">Remove Piece</button>
                    </div>
                    <div class="sb-sublist">
                        ${(piece.locations || []).length === 0 ? `<div style="color:var(--text-muted); font-size:0.85rem; font-style:italic;">No scoring locations for this piece.</div>` : ''}
                        ${(piece.locations || []).map((loc, lIdx) => `
                            <div class="sb-row sb-location-row">
                                <div class="sb-col">
                                    <label>Location Label</label>
                                    <input type="text" class="sb-input sb-loc-label" value="${escapeHtml(loc.label)}" placeholder="e.g. L4 Reef">
                                </div>
                                <div class="sb-col" style="max-width: 150px;">
                                    <label>Location ID</label>
                                    <input type="text" class="sb-input sb-loc-id" value="${escapeHtml(loc.id)}" placeholder="e.g. l4">
                                </div>
                                <div class="sb-col" style="max-width: 110px;">
                                    <label>Auton Pts</label>
                                    <input type="number" step="any" class="sb-input sb-loc-auton-pts" value="${escapeHtml(loc.autonPts)}">
                                </div>
                                <div class="sb-col" style="max-width: 110px;">
                                    <label>Teleop Pts</label>
                                    <input type="number" step="any" class="sb-input sb-loc-teleop-pts" value="${escapeHtml(loc.teleopPts)}">
                                </div>
                                <button type="button" class="sb-btn sb-btn-del" onclick="sbRemoveLocation(${pIdx}, ${lIdx})">✕</button>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `).join('')}
        </div>

        <div class="sb-section">
            <div class="sb-section-header">
                <span class="sb-section-title">3. Endgame Options</span>
                <button type="button" class="sb-btn sb-btn-add" onclick="sbAddEndgameOption()">+ Add Endgame Option</button>
            </div>
            <div class="sb-row" style="margin-bottom: 12px;">
                <div class="sb-col">
                    <label for="sb-endgame-label">Endgame Section Label</label>
                    <input type="text" id="sb-endgame-label" class="sb-input" value="${escapeHtml(draft.endgame?.label || 'Endgame')}" placeholder="e.g. Barge Climb">
                </div>
            </div>
            ${(draft.endgame?.options || []).map((opt, idx) => `
                <div class="sb-item-card sb-endgame-row">
                    <div class="sb-row">
                        <div class="sb-col">
                            <label>Option Label</label>
                            <input type="text" class="sb-input sb-eg-label" value="${escapeHtml(opt.label)}" placeholder="e.g. Deep Climb">
                        </div>
                        <div class="sb-col" style="max-width: 170px;">
                            <label>Option ID</label>
                            <input type="text" class="sb-input sb-eg-id" value="${escapeHtml(opt.id)}" placeholder="e.g. deep_climb">
                        </div>
                        <div class="sb-col" style="max-width: 120px;">
                            <label>Points</label>
                            <input type="number" step="any" class="sb-input sb-eg-pts" value="${escapeHtml(opt.pts)}">
                        </div>
                        <button type="button" class="sb-btn sb-btn-del" onclick="sbRemoveEndgameOption(${idx})">✕</button>
                    </div>
                </div>
            `).join('')}
        </div>

        <div class="sb-section">
            <div class="sb-section-header">
                <span class="sb-section-title">4. Ranking Points</span>
                <button type="button" class="sb-btn sb-btn-add" onclick="sbAddRankingPoint()">+ Add Ranking Point</button>
            </div>
            ${(draft.rankingPoints || []).length === 0 ? `<div style="color:var(--text-muted); font-style:italic;">No ranking points configured.</div>` : ''}
            ${(draft.rankingPoints || []).map((rp, idx) => `
                <div class="sb-item-card sb-rp-row">
                    <div class="sb-row">
                        <div class="sb-col">
                            <label>RP Label</label>
                            <input type="text" class="sb-input sb-rp-label" value="${escapeHtml(rp.label)}" placeholder="e.g. Coral RP">
                        </div>
                        <div class="sb-col" style="max-width: 180px;">
                            <label>RP ID</label>
                            <input type="text" class="sb-input sb-rp-id" value="${escapeHtml(rp.id)}" placeholder="e.g. coral_rp">
                        </div>
                        <button type="button" class="sb-btn sb-btn-del" onclick="sbRemoveRankingPoint(${idx})">✕</button>
                    </div>
                </div>
            `).join('')}
        </div>

        <div class="sb-section">
            <div class="sb-section-header">
                <span class="sb-section-title">5. Custom Pit Fields</span>
                <button type="button" class="sb-btn sb-btn-add" onclick="sbAddPitField()">+ Add Pit Field</button>
            </div>
            ${(draft.pitFields || []).length === 0 ? `<div style="color:var(--text-muted); font-style:italic;">No custom pit fields configured.</div>` : ''}
            ${(draft.pitFields || []).map((pf, idx) => `
                <div class="sb-item-card sb-pit-row">
                    <div class="sb-row">
                        <div class="sb-col">
                            <label>Field Label</label>
                            <input type="text" class="sb-input sb-pit-label" value="${escapeHtml(pf.label)}" placeholder="e.g. Max Reef Level">
                        </div>
                        <div class="sb-col" style="max-width: 170px;">
                            <label>Field ID</label>
                            <input type="text" class="sb-input sb-pit-id" value="${escapeHtml(pf.id)}" placeholder="e.g. max_reef">
                        </div>
                        <div class="sb-col" style="max-width: 140px;">
                            <label>Input Type</label>
                            <select class="sb-input sb-pit-type" onchange="sbPitTypeChanged()">
                                <option value="text" ${pf.type === 'text' ? 'selected' : ''}>Text</option>
                                <option value="number" ${pf.type === 'number' ? 'selected' : ''}>Number</option>
                                <option value="textarea" ${pf.type === 'textarea' ? 'selected' : ''}>Textarea</option>
                                <option value="select" ${pf.type === 'select' ? 'selected' : ''}>Dropdown</option>
                                <option value="checkbox" ${pf.type === 'checkbox' ? 'selected' : ''}>Checkbox</option>
                            </select>
                        </div>
                        <div class="sb-col">
                            <label>Placeholder</label>
                            <input type="text" class="sb-input sb-pit-placeholder" value="${escapeHtml(pf.placeholder || '')}" placeholder="Optional hint">
                        </div>
                        <div class="sb-col" style="max-width: 140px;">
                            <label>Default Value</label>
                            <input type="text" class="sb-input sb-pit-default" value="${escapeHtml(pf.default ?? '')}" placeholder="Optional">
                        </div>
                        <button type="button" class="sb-btn sb-btn-del" onclick="sbRemovePitField(${idx})">✕</button>
                    </div>
                    ${pf.type === 'select' ? `
                        <div class="sb-row" style="margin-top: 10px;">
                            <div class="sb-col">
                                <label>Dropdown Options (comma-separated)</label>
                                <input type="text" class="sb-input sb-pit-options" value="${escapeHtml((pf.options || []).join(', '))}" placeholder="e.g. L1, L2, L3, L4">
                            </div>
                        </div>
                    ` : ''}
                </div>
            `).join('')}
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:15px; margin-top: 20px;">
            <div class="tag-checkbox-wrapper" style="flex:1; min-width: 240px;">
                <input type="checkbox" id="sb-set-active" checked>
                <label for="sb-set-active">Set as <strong>active_season</strong> in Supabase immediately upon saving</label>
            </div>
            <button type="button" id="sb-save-btn" class="submit-btn" style="width:auto; min-width: 260px; background:var(--admin-color);" onclick="sbSaveSeasonConfig()">
                SAVE SEASON CONFIG
            </button>
        </div>
    `;
}

export function sbPitTypeChanged() {
    syncSeasonBuilderFromDOM();
    renderSeasonBuilder();
}

export function sbAddGamePiece() {
    const draft = syncSeasonBuilderFromDOM();
    const idx = draft.gamePieces.length + 1;
    draft.gamePieces.push({
        id: `piece_${idx}`,
        label: `Game Piece ${idx}`,
        locations: [{ id: 'goal', label: 'Goal', autonPts: 2, teleopPts: 1 }]
    });
    renderSeasonBuilder();
}

export function sbRemoveGamePiece(pieceIdx) {
    const draft = syncSeasonBuilderFromDOM();
    draft.gamePieces.splice(pieceIdx, 1);
    renderSeasonBuilder();
}

export function sbAddLocation(pieceIdx) {
    const draft = syncSeasonBuilderFromDOM();
    const piece = draft.gamePieces[pieceIdx];
    if (!piece) return;
    const idx = (piece.locations?.length || 0) + 1;
    piece.locations = piece.locations || [];
    piece.locations.push({
        id: `loc_${idx}`,
        label: `Location ${idx}`,
        autonPts: 2,
        teleopPts: 1
    });
    renderSeasonBuilder();
}

export function sbRemoveLocation(pieceIdx, locIdx) {
    const draft = syncSeasonBuilderFromDOM();
    const piece = draft.gamePieces[pieceIdx];
    if (!piece || !Array.isArray(piece.locations)) return;
    piece.locations.splice(locIdx, 1);
    renderSeasonBuilder();
}

export function sbAddEndgameOption() {
    const draft = syncSeasonBuilderFromDOM();
    draft.endgame = draft.endgame || { label: 'Endgame', options: [] };
    const idx = draft.endgame.options.length + 1;
    draft.endgame.options.push({
        id: `endgame_${idx}`,
        label: `Level ${idx}`,
        pts: 5
    });
    renderSeasonBuilder();
}

export function sbRemoveEndgameOption(optIdx) {
    const draft = syncSeasonBuilderFromDOM();
    if (!draft.endgame?.options) return;
    draft.endgame.options.splice(optIdx, 1);
    renderSeasonBuilder();
}

export function sbAddRankingPoint() {
    const draft = syncSeasonBuilderFromDOM();
    const idx = draft.rankingPoints.length + 1;
    draft.rankingPoints.push({
        id: `rp_${idx}`,
        label: `Bonus RP ${idx}`
    });
    renderSeasonBuilder();
}

export function sbRemoveRankingPoint(rpIdx) {
    const draft = syncSeasonBuilderFromDOM();
    draft.rankingPoints.splice(rpIdx, 1);
    renderSeasonBuilder();
}

export function sbAddPitField() {
    const draft = syncSeasonBuilderFromDOM();
    const idx = draft.pitFields.length + 1;
    draft.pitFields.push({
        id: `custom_field_${idx}`,
        label: `Custom Field ${idx}`,
        type: 'text',
        placeholder: ''
    });
    renderSeasonBuilder();
}

export function sbRemovePitField(fieldIdx) {
    const draft = syncSeasonBuilderFromDOM();
    draft.pitFields.splice(fieldIdx, 1);
    renderSeasonBuilder();
}

export function sbStartNewSeason() {
    const currentYear = new Date().getFullYear();
    const draft = syncSeasonBuilderFromDOM();
    const nextYear = Math.max(currentYear, (parseInt(draft.season, 10) || 2026) + 1);
    builderDraftConfig = {
        season: nextYear,
        gameName: `FRC ${nextYear}`,
        gamePieces: [
            {
                id: 'game_piece',
                label: 'Game Piece',
                locations: [{ id: 'goal', label: 'Goal', autonPts: 3, teleopPts: 2 }]
            }
        ],
        endgame: {
            label: 'Endgame',
            options: [
                { id: 'none', label: 'None', pts: 0 },
                { id: 'park', label: 'Park', pts: 2 },
                { id: 'climb', label: 'Climb', pts: 6 }
            ]
        },
        rankingPoints: [
            { id: 'auto_rp', label: 'Auto RP' },
            { id: 'endgame_rp', label: 'Endgame RP' }
        ],
        pitFields: [
            { id: 'piece_capacity', label: 'Capacity', type: 'number', default: 1 }
        ]
    };
    renderSeasonBuilder();
    showToast(`Started new ${nextYear} template.`);
}

export function sbResetTo2026Default() {
    builderDraftConfig = cloneConfig(DEFAULT_SEASON_CONFIG);
    renderSeasonBuilder();
    showToast('Loaded 2026 default template.');
}

export async function sbLoadSelectedSeason() {
    const selectEl = document.getElementById('sb-load-season-select');
    const year = parseInt(selectEl?.value, 10);
    if (!year) return showToast('Select a season to load.');

    setSyncState(true);
    try {
        const loaded = await loadSeasonConfig(sbClient, year, { strict: true });
        if (!loaded) {
            showToast(`No saved configuration found for ${year}.`);
            return;
        }
        builderDraftConfig = cloneConfig(loaded);
        renderSeasonBuilder();
        showToast(`Loaded ${loaded.season} (${loaded.gameName}) into Season Builder.`);
    } catch (err) {
        showToast(`Load failed: ${err.message}`);
    } finally {
        setSyncState(false);
    }
}

export async function sbSaveSeasonConfig() {
    const draft = syncSeasonBuilderFromDOM();
    if (!draft.season || draft.season < 2000 || draft.season > 2099) {
        return showToast('Please enter a valid 4-digit Season Year.');
    }
    if (!draft.gameName) {
        return showToast('Please enter a Game Name.');
    }

    const normalized = normalizeSeasonConfig(draft, draft.season);
    const setActive = Boolean(document.getElementById('sb-set-active')?.checked);
    const saveBtn = document.getElementById('sb-save-btn');
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerText = 'SAVING...';
    }

    setSyncState(true);
    try {
        const saved = await saveSeasonConfig(sbClient, normalized);
        builderDraftConfig = cloneConfig(saved);

        if (setActive) {
            const { error: keyError } = await sbClient
                .from('api_keys')
                .upsert({ name: 'active_season', key_value: String(saved.season) }, { onConflict: 'name' });
            if (keyError) throw keyError;

            localStorage.setItem('wobot_active_season', String(saved.season));
            State.seasonConfig = saved;
            renderDynamicMatchForm(saved);
            renderDynamicPitFields(saved);
            applyTeamBranding();

            const seasonBadge = document.getElementById('global-season-display');
            if (seasonBadge) seasonBadge.innerText = `SEASON: ${saved.season}`;

            await refreshApplicationData();
        } else if (State.seasonConfig?.season === saved.season) {
            State.seasonConfig = saved;
            renderDynamicMatchForm(saved);
            renderDynamicPitFields(saved);
            applyTeamBranding();
            await refreshApplicationData();
        }

        await fetchAvailableSeasonsList();
        renderSeasonBuilder();
        showToast(setActive
            ? `Saved & activated ${saved.season} (${saved.gameName})!`
            : `Saved ${saved.season} (${saved.gameName}) to season_configs.`
        );
    } catch (err) {
        console.error('[SeasonBuilder] Save failed:', err);
        showToast(`Save failed: ${err.message}`);
    } finally {
        setSyncState(false);
        const btnAfter = document.getElementById('sb-save-btn');
        if (btnAfter) {
            btnAfter.disabled = false;
            btnAfter.innerText = 'SAVE SEASON CONFIG';
        }
    }
}

export async function loadAdminTelemetry(pitData) {
    subscribeToLiveTelemetry();
    renderAdminScouterPool();
    const scouterCounts = {};
    pitData.forEach(report => {
        const name = report.scouter_name || 'Unknown';
        scouterCounts[name] = (scouterCounts[name] || 0) + 1;
    });
    const sortedLeaderboard = Object.entries(scouterCounts).sort((a, b) => b[1] - a[1]);
    let leaderHTML = sortedLeaderboard.map((entry, index) => `
        <div style="display:flex; justify-content:space-between; padding: 12px; border-bottom: 1px solid var(--border-grey);">
            <span style="font-weight:bold; color:var(--text-white);"><span style="color:var(--text-muted); margin-right:10px;">#${index + 1}</span>${escapeHtml(entry[0].split('@')[0].replace(/_/g, ' ').toUpperCase())}</span>
            <span style="color:var(--primary-color); font-weight:900;">${entry[1]}</span>
        </div>
    `).join('');

    if (!leaderHTML) leaderHTML = "<p style='color:var(--text-muted); text-align:center; padding: 20px;'>Awaiting data collection for this event.</p>";
    document.getElementById('admin-leaderboard').innerHTML = leaderHTML;

    try {
        const { data: allAssignments } = await sbClient.from('scout_assignments').select('*').eq('event_key', State.activeEventKey).eq('completed', false);
        let pendingHTML = "";

        if (allAssignments && allAssignments.length > 0) {
            const grouped = {};
            allAssignments.forEach(a => {
                const name = a.scouter_email.split('@')[0].replace(/_/g, ' ').toUpperCase();
                if (!grouped[name]) grouped[name] = [];
                grouped[name].push(a.team_number);
            });
            pendingHTML = Object.entries(grouped).map(entry => `
                <div style="padding: 12px; border-bottom: 1px solid var(--border-grey);">
                    <strong style="color:var(--accent-color); display:block; margin-bottom:5px;">${escapeHtml(entry[0])}</strong>
                    <div style="font-size: 0.9rem; color:var(--text-muted); font-weight: bold;">TEAMS PENDING: ${entry[1].join(', ')}</div>
                </div>
            `).join('');
        } else {
            pendingHTML = "<p style='color:var(--success-color); text-align:center; padding: 20px; font-weight: bold;'>All assigned tasks completed.</p>";
        }
        document.getElementById('admin-pending-assignments').innerHTML = pendingHTML;
    } catch (err) { }
}

export async function renderAdminScouterPool() {
    const container = document.getElementById('admin-scouter-pool');
    if (!container) return;

    try {
        const { data: profiles, error } = await sbClient
            .from('profiles')
            .select('id, email, display_name, role, is_temp, active_event, checked_in, last_seen')
            .eq('role', 'scouter')
            .order('email', { ascending: true });

        if (error) throw error;

        const scouters = Array.isArray(profiles) ? profiles : [];
        const activeEvent = State.activeEventKey;

        const isLiveForEvent = (p) => Boolean(p.checked_in && p.active_event === activeEvent);
        scouters.sort((a, b) => {
            const aLive = isLiveForEvent(a) ? 0 : 1;
            const bLive = isLiveForEvent(b) ? 0 : 1;
            if (aLive !== bLive) return aLive - bLive;
            return String(a.display_name || a.email).localeCompare(String(b.display_name || b.email));
        });

        const liveCount = scouters.filter(isLiveForEvent).length;

        if (scouters.length === 0) {
            container.innerHTML = `<div style="padding:12px; border:1px dashed var(--border-grey); border-radius:8px; color:var(--text-muted); font-size:0.85rem;">No scouters registered or checked in yet. Share the QR Scout Pass or Quick Join Team Code.</div>`;
            return;
        }

        container.innerHTML = `
            <div style="background:var(--field-bg); border:1px solid var(--border-grey); border-radius:10px; padding:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                    <span style="font-size:0.75rem; font-weight:900; text-transform:uppercase; letter-spacing:1px; color:var(--accent-color);">
                        ACTIVE SHIFT POOL (${liveCount} CHECKED IN / ${scouters.length} TOTAL)
                    </span>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        <button type="button" class="sb-btn" style="padding:4px 8px; font-size:0.68rem;" onclick="renderAdminScouterPool()">REFRESH</button>
                        <button type="button" class="sb-btn" style="padding:4px 8px; font-size:0.68rem;" onclick="selectScouterPoolPreset('checked_in')">LIVE ONLY</button>
                        <button type="button" class="sb-btn" style="padding:4px 8px; font-size:0.68rem;" onclick="selectScouterPoolPreset('all')">ALL</button>
                        <button type="button" class="sb-btn sb-btn-del" style="padding:4px 8px; font-size:0.68rem;" onclick="purgeTempScouters()">PURGE TEMP</button>
                    </div>
                </div>
                <div style="max-height:200px; overflow-y:auto; display:flex; flex-direction:column; gap:6px;">
                    ${scouters.map((p, idx) => {
                        const live = isLiveForEvent(p);
                        const isTemp = Boolean(p.is_temp || String(p.email || '').endsWith('@guest.wobot'));
                        const label = p.display_name || p.email.split('@')[0].replace(/_/g, ' ').toUpperCase();
                        return `
                            <label style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 10px; background:var(--bg-black); border:1px solid ${live ? 'var(--success-color)' : 'var(--border-grey)'}; border-radius:6px; cursor:pointer;">
                                <span style="display:flex; align-items:center; gap:8px; min-width:0;">
                                    <input type="checkbox" class="sb-scouter-pool-cb" id="pool-cb-${idx}" value="${escapeHtml(p.email)}" data-checked-in="${live ? 'true' : 'false'}" ${live ? 'checked' : ''} style="width:18px; height:18px; accent-color:var(--success-color); cursor:pointer;">
                                    <span style="font-weight:800; font-size:0.85rem; color:var(--text-white); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(label)}</span>
                                    ${isTemp ? `<span style="font-size:0.65rem; font-weight:900; padding:2px 6px; border-radius:8px; border:1px solid var(--accent-color); color:var(--accent-color);">TEMP</span>` : ''}
                                </span>
                                <span style="font-size:0.68rem; font-weight:900; color:${live ? 'var(--success-color)' : 'var(--text-muted)'}; white-space:nowrap;">
                                    ${live ? '● LIVE' : (p.active_event ? escapeHtml(p.active_event.toUpperCase()) : 'OFFLINE')}
                                </span>
                            </label>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    } catch (err) {
        console.warn('[Admin] Scouter pool render failed:', err);
    }
}

export function selectScouterPoolPreset(mode) {
    document.querySelectorAll('.sb-scouter-pool-cb').forEach(cb => {
        if (mode === 'all') {
            cb.checked = true;
        } else {
            cb.checked = cb.dataset.checkedIn === 'true';
        }
    });
}

export async function purgeTempScouters() {
    if (!confirm('Remove ALL temporary QR / Quick-Join scouter accounts from the pool? (Submitted pit and match reports are preserved.)')) return;
    setSyncState(true);
    try {
        const { error } = await sbClient.from('profiles').delete().eq('is_temp', true);
        if (error) throw error;
        showToast('Temporary scouter accounts cleared from pool.');
        await renderAdminScouterPool();
        await populateManualDispatchDropdowns();
    } catch (err) {
        showToast(`Purge failed: ${err.message}`);
    } finally {
        setSyncState(false);
    }
}

export async function wipeAssignments() {
    if (!State.activeEventKey || State.activeEventKey === "Pending...") return showToast("Error: No active event set.");
    if (!confirm(`Are you absolutely sure you want to wipe ALL scouting assignments for ${State.activeEventKey.toUpperCase()}? This cannot be undone.`)) return;

    const { error } = await sbClient.from('scout_assignments').delete().eq('event_key', State.activeEventKey);

    if (!error) {
        showToast("All assignments deleted.");
        refreshApplicationData();
    } else {
        showToast(`Wipe failed: ${error.message}`);
    }
}

export async function autoAssign() {
    setSyncState(true);
    try {
        const poolCheckboxes = document.querySelectorAll('.sb-scouter-pool-cb');
        let selectedEmails = [];

        if (poolCheckboxes.length > 0) {
            selectedEmails = Array.from(poolCheckboxes)
                .filter(cb => cb.checked)
                .map(cb => cb.value);

            if (selectedEmails.length === 0) {
                showToast("Select at least one scouter in the Active Shift Pool!");
                return;
            }
        } else {
            const { data: scouters } = await sbClient
                .from('profiles')
                .select('email, active_event, checked_in')
                .eq('role', 'scouter');

            const allScouters = scouters || [];
            const liveForEvent = allScouters.filter(s => s.checked_in && s.active_event === State.activeEventKey);
            selectedEmails = (liveForEvent.length > 0 ? liveForEvent : allScouters).map(s => s.email);
        }

        const cachedTeams = JSON.parse(localStorage.getItem('cachedEventTeams') || '[]');

        const { data: existingAssignments } = await sbClient.from('scout_assignments').select('team_number').eq('event_key', State.activeEventKey);
        const assignedNumbers = existingAssignments ? existingAssignments.map(a => parseInt(a.team_number)) : [];

        const unscoutedList = cachedTeams.filter(num =>
            !State.globalDataCache.find(d => d.team_number === num && d.id) &&
            !assignedNumbers.includes(num)
        ).sort((a, b) => a - b);

        if (unscoutedList.length === 0) {
            showToast("No unscouted or unassigned teams left!");
            return;
        }

        const uniqueEmails = [...new Set(selectedEmails.filter(Boolean))];
        if (uniqueEmails.length === 0) {
            showToast("Error: No scouter accounts found.");
            return;
        }

        let finalAssignments = [];

        unscoutedList.forEach((teamNum, index) => {
            const scouterIndex = index % uniqueEmails.length;
            finalAssignments.push({
                scouter_email: uniqueEmails[scouterIndex],
                team_number: teamNum,
                event_key: State.activeEventKey
            });
        });

        const { error } = await sbClient.from('scout_assignments').insert(finalAssignments);
        if (error) throw error;

        showToast(`Auto-assigned ${finalAssignments.length} teams across ${uniqueEmails.length} scouters.`);
        await refreshApplicationData();
    } catch (err) {
        showToast(`Auto-assign error: ${err.message}`);
    } finally {
        setSyncState(false);
    }
}

export async function manualAssign() {
    const targetScouter = document.getElementById('manual-scout-select').value;
    const targetTeam = document.getElementById('manual-team-select').value;
    const isRescout = Boolean(document.getElementById('manual-is-rescout')?.checked);
    const reason = (document.getElementById('manual-rescout-reason')?.value || '').trim();

    if (!targetScouter || !targetTeam) {
        return showToast("Error: Please select both a Scouter and a Team.");
    }

    const teamNum = parseInt(targetTeam, 10);
    setSyncState(true);
    try {
        const payload = [{
            scouter_email: targetScouter,
            team_number: teamNum,
            event_key: State.activeEventKey,
            completed: false,
            is_rescout: isRescout,
            rescout_reason: reason || null
        }];

        const { error } = await sbClient.from('scout_assignments').insert(payload);
        if (error) throw error;

        if (isRescout) {
            await dispatchMessageRecord({
                recipientEmail: targetScouter,
                msgType: 'urgent_scout',
                teamNumber: teamNum,
                message: reason || `Please rescout Team ${teamNum} (retake photo / verify specs).`,
                priority: 'urgent'
            });
        } else {
            await invokeBackgroundPush({
                recipientEmail: targetScouter,
                title: '📋 New Pit Assignment',
                body: `Team ${teamNum} was assigned to you.`,
                urgent: false,
                tag: `wobot-assign-${teamNum}`
            });
        }

        showToast(isRescout
            ? `Rescout dispatched for Team ${teamNum} → ${targetScouter.split('@')[0]}`
            : `Success: Team ${teamNum} assigned to ${targetScouter.split('@')[0]}`);

        document.getElementById('manual-scout-select').value = "";
        document.getElementById('manual-team-select').value = "";
        const rescoutCb = document.getElementById('manual-is-rescout');
        const reasonInput = document.getElementById('manual-rescout-reason');
        if (rescoutCb) rescoutCb.checked = false;
        if (reasonInput) reasonInput.value = "";

        await refreshApplicationData();
        await loadAdminSentMessages();
    } catch (err) {
        showToast(`Assignment Failed: ${err.message}`);
    } finally {
        setSyncState(false);
    }
}

export async function populateManualDispatchDropdowns() {
    try {
        const { data: profiles } = await sbClient
            .from('profiles')
            .select('email, display_name, role, is_temp, active_event, checked_in');
        const scouterSelect = document.getElementById('manual-scout-select');
        const msgRecipientSelect = document.getElementById('admin-msg-recipient');

        const allProfiles = Array.isArray(profiles) ? profiles : [];
        const scoutersOnly = allProfiles.filter(p => p.role === 'scouter');

        const sortProfiles = (list) => [...list].sort((a, b) => {
            const aLive = (a.checked_in && a.active_event === State.activeEventKey) ? 0 : 1;
            const bLive = (b.checked_in && b.active_event === State.activeEventKey) ? 0 : 1;
            if (aLive !== bLive) return aLive - bLive;
            return String(a.display_name || a.email).localeCompare(String(b.display_name || b.email));
        });

        const formatOptionLabel = (p) => {
            const live = p.checked_in && p.active_event === State.activeEventKey;
            const nameLabel = p.display_name || p.email;
            const tags = [
                p.is_temp ? 'TEMP' : (p.role && p.role !== 'scouter' ? p.role.toUpperCase() : ''),
                live ? 'LIVE' : ''
            ].filter(Boolean).join(' • ');
            return `${nameLabel}${tags ? ' [' + tags + ']' : ''}`;
        };

        if (scouterSelect) {
            if (scoutersOnly.length > 0) {
                scouterSelect.innerHTML = `<option value="">-- Select Target Scouter --</option>` +
                    sortProfiles(scoutersOnly).map(p => `<option value="${escapeHtml(p.email)}">${escapeHtml(formatOptionLabel(p))}</option>`).join('');
            } else {
                scouterSelect.innerHTML = `<option value="">No Active Scouters Available</option>`;
            }
        }

        if (msgRecipientSelect) {
            const prevVal = msgRecipientSelect.value || '__ALL__';
            const optionsHTML = [
                `<option value="__ALL__">📢 EVERYONE (All Event Users)</option>`,
                ...sortProfiles(allProfiles).map(p => `<option value="${escapeHtml(p.email)}">👤 ${escapeHtml(formatOptionLabel(p))}</option>`)
            ].join('');
            msgRecipientSelect.innerHTML = optionsHTML;
            if ([...msgRecipientSelect.options].some(o => o.value === prevVal)) {
                msgRecipientSelect.value = prevVal;
            }
        }

        const cachedTeams = JSON.parse(localStorage.getItem('cachedEventTeams') || '[]');
        const teamSelect = document.getElementById('manual-team-select');

        if (teamSelect) {
            if (cachedTeams.length > 0) {
                const sortedTeams = cachedTeams.sort((a, b) => a - b);
                teamSelect.innerHTML = `<option value="">-- Select Target Team --</option>` +
                    sortedTeams.map(teamNum => `<option value="${teamNum}">Team ${teamNum}</option>`).join('');
            } else {
                teamSelect.innerHTML = `<option value="">No Teams Cached (Sync Event first)</option>`;
            }
        }
    } catch (err) {
        console.error("Dropdown population error", err);
    }
}

export function toggleAdminMessageFields() {
    const typeEl = document.getElementById('admin-msg-type');
    const teamWrap = document.getElementById('admin-msg-team-wrap');
    const priorityEl = document.getElementById('admin-msg-priority');
    if (!typeEl) return;

    const type = typeEl.value;
    if (teamWrap) {
        if (type === 'urgent_scout') teamWrap.classList.remove('hidden');
        else teamWrap.classList.add('hidden');
    }
    if (priorityEl && (type === 'urgent_runner' || type === 'urgent_scout')) {
        priorityEl.value = 'urgent';
    }
}

export async function invokeBackgroundPush({ recipientEmail = null, title, body, urgent = false, tag = 'wobot-alert' }) {
    try {
        const { data, error } = await sbClient.functions.invoke('send-push', {
            body: {
                recipient_email: (!recipientEmail || recipientEmail === '__ALL__') ? null : recipientEmail,
                event_key: State.activeEventKey,
                title,
                body,
                urgent: Boolean(urgent),
                tag,
                url: `${window.location.origin}${window.location.pathname}`
            }
        });
        if (error) {
            console.info('[WebPush] Edge function skipped or not deployed:', error.message);
            return { sent: 0, error };
        }
        return data || { sent: 0 };
    } catch (e) {
        console.info('[WebPush] Edge function invoke failed:', e);
        return { sent: 0, error: e };
    }
}

export async function dispatchMessageRecord({ recipientEmail, msgType = 'message', teamNumber = null, message, priority = 'normal' }) {
    const senderEmail = State.currentUser || 'admin@wobot';
    const senderName = senderEmail.split('@')[0].replace(/_/g, ' ').toUpperCase();
    const record = {
        id: crypto.randomUUID(),
        event_key: State.activeEventKey,
        sender_email: senderEmail,
        sender_name: senderName,
        recipient_email: (!recipientEmail || recipientEmail === '__ALL__') ? null : recipientEmail,
        msg_type: msgType,
        team_number: teamNumber ? parseInt(teamNumber, 10) : null,
        message: String(message || '').trim(),
        priority: priority || 'normal',
        status: 'active',
        created_at: new Date().toISOString()
    };

    const { error } = await sbClient.from('admin_messages').insert([record]);
    if (error) throw error;

    broadcastRealtimeMessage('admin_message', record);

    const isUrgent = record.priority === 'urgent' || record.msg_type !== 'message';
    const pushTitle = record.msg_type === 'urgent_scout'
        ? `🔄 URGENT SCOUT: Team ${record.team_number || ''}`
        : (record.msg_type === 'urgent_runner'
            ? '🚨 URGENT RUNNER TASK'
            : (record.recipient_email ? `📩 Direct Message (${senderName})` : `📢 WOBOT Broadcast (${senderName})`));

    const pushResult = await invokeBackgroundPush({
        recipientEmail: record.recipient_email,
        title: pushTitle,
        body: record.message,
        urgent: isUrgent,
        tag: `wobot-msg-${record.id}`
    });

    return { record, pushResult };
}

export async function sendAdminMessage() {
    const msgType = document.getElementById('admin-msg-type')?.value || 'message';
    const recipient = document.getElementById('admin-msg-recipient')?.value || '__ALL__';
    const teamNumRaw = document.getElementById('admin-msg-team')?.value || '';
    const priority = document.getElementById('admin-msg-priority')?.value || 'normal';
    const textEl = document.getElementById('admin-msg-text');
    let message = (textEl?.value || '').trim();

    const teamNumber = parseInt(teamNumRaw, 10);
    if (msgType === 'urgent_scout' && (isNaN(teamNumber) || teamNumber <= 0)) {
        return showToast('Enter a valid Team # for an urgent scout/rescout task.');
    }
    if (!message) {
        if (msgType === 'urgent_scout') {
            message = `Urgently scout / retake Pit Report for Team ${teamNumber}.`;
        } else {
            return showToast('Please enter a message or task instruction.');
        }
    }

    const btn = document.getElementById('admin-send-msg-btn');
    if (btn) {
        btn.disabled = true;
        btn.innerText = 'SENDING...';
    }
    setSyncState(true);

    try {
        const finalPriority = (msgType === 'urgent_runner' || msgType === 'urgent_scout') ? 'urgent' : priority;
        const { pushResult } = await dispatchMessageRecord({
            recipientEmail: recipient,
            msgType,
            teamNumber: msgType === 'urgent_scout' ? teamNumber : null,
            message,
            priority: finalPriority
        });

        if (msgType === 'urgent_scout' && recipient !== '__ALL__') {
            await sbClient.from('scout_assignments').insert([{
                scouter_email: recipient,
                team_number: teamNumber,
                event_key: State.activeEventKey,
                completed: false,
                is_rescout: true,
                rescout_reason: message
            }]);
        }

        if (textEl) textEl.value = '';
        const teamEl = document.getElementById('admin-msg-team');
        if (teamEl) teamEl.value = '';

        const pushSuffix = pushResult?.sent > 0 ? ` (${pushResult.sent} mobile push sent)` : '';
        showToast((recipient === '__ALL__' ? 'Alert sent to everyone!' : `Alert sent to ${recipient.split('@')[0]}!`) + pushSuffix);
        await loadAdminSentMessages();
        await refreshApplicationData();
    } catch (err) {
        showToast(`Failed to send alert: ${err.message}`);
    } finally {
        setSyncState(false);
        if (btn) {
            btn.disabled = false;
            btn.innerText = 'SEND ALERT / TASK';
        }
    }
}

export async function loadAdminSentMessages() {
    const container = document.getElementById('admin-recent-messages');
    if (!container || !State.activeEventKey || State.activeEventKey === 'Pending...') return;

    try {
        const { data, error } = await sbClient
            .from('admin_messages')
            .select('*')
            .eq('event_key', State.activeEventKey)
            .order('created_at', { ascending: false })
            .limit(20);

        if (error) throw error;
        const rows = Array.isArray(data) ? data : [];

        if (rows.length === 0) {
            container.innerHTML = `<div style="color:var(--text-muted); text-align:center; padding:18px; font-style:italic;">No alerts or urgent tasks sent for this event yet.</div>`;
            return;
        }

        container.innerHTML = rows.map(m => {
            const target = m.recipient_email ? m.recipient_email.split('@')[0].replace(/_/g, ' ').toUpperCase() : 'EVERYONE';
            const timeStr = new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const typeBadge = m.msg_type === 'urgent_scout'
                ? `🔄 SCOUT #${m.team_number}`
                : (m.msg_type === 'urgent_runner' ? '🏃 URGENT RUNNER' : (m.priority === 'urgent' ? '🚨 URGENT ALERT' : '📢 MESSAGE'));
            const isDone = m.status === 'completed';
            const doneInfo = isDone
                ? `<span style="color:var(--success-color); font-weight:900;">✅ DONE${m.completed_by ? ' (' + escapeHtml(m.completed_by.split('@')[0].replace(/_/g, ' ')) + ')' : ''}</span>`
                : `<span style="color:${m.priority === 'urgent' ? 'var(--danger-color)' : 'var(--accent-color)'}; font-weight:900;">ACTIVE</span>`;

            return `
                <div style="padding:10px 12px; border-bottom:1px solid var(--border-grey); display:flex; flex-direction:column; gap:5px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; font-size:0.72rem;">
                        <span style="font-weight:900; color:var(--accent-color);">${escapeHtml(typeBadge)} → ${escapeHtml(target)}</span>
                        <span>${doneInfo} • ${escapeHtml(timeStr)}</span>
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                        <span style="font-size:0.88rem; color:var(--text-white); font-weight:700; word-break:break-word;">${escapeHtml(m.message)}</span>
                        <button type="button" class="sb-btn sb-btn-del" style="padding:3px 8px; font-size:0.68rem;" onclick="deleteAdminMessage('${escapeHtml(m.id)}')">✕</button>
                    </div>
                </div>
            `;
        }).join('');
    } catch (e) {
        console.warn('[Admin] Could not load admin_messages:', e);
    }
}

export async function deleteAdminMessage(msgId) {
    if (!msgId) return;
    try {
        await sbClient.from('admin_messages').delete().eq('id', msgId);
        broadcastRealtimeMessage('task_completed', { id: msgId, deleted: true });
        await loadAdminSentMessages();
        await refreshApplicationData();
    } catch (err) {
        showToast(`Delete failed: ${err.message}`);
    }
}

export async function openRescoutDispatchModal(teamNum) {
    const num = parseInt(teamNum, 10);
    if (isNaN(num)) return;

    const existing = document.getElementById('wobot-rescout-modal');
    if (existing) existing.remove();

    let scouters = [];
    try {
        const { data } = await sbClient
            .from('profiles')
            .select('email, display_name, role, is_temp, active_event, checked_in')
            .eq('role', 'scouter');
        scouters = Array.isArray(data) ? data : [];
    } catch (e) {}

    scouters.sort((a, b) => {
        const aLive = (a.checked_in && a.active_event === State.activeEventKey) ? 0 : 1;
        const bLive = (b.checked_in && b.active_event === State.activeEventKey) ? 0 : 1;
        if (aLive !== bLive) return aLive - bLive;
        return String(a.display_name || a.email).localeCompare(String(b.display_name || b.email));
    });

    const modal = document.createElement('div');
    modal.id = 'wobot-rescout-modal';
    modal.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.85); z-index:99999; display:flex; align-items:center; justify-content:center; padding:16px; backdrop-filter:blur(4px);';

    const card = document.createElement('div');
    card.className = 'card';
    card.style.cssText = 'max-width:460px; width:100%; background:var(--card-grey); border:2px solid var(--accent-color); border-radius:12px; padding:22px; color:var(--text-white); margin-bottom:0;';

    card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <span style="font-weight:950; font-size:1.15rem; color:var(--accent-color);">🔄 DISPATCH RESCOUT: TEAM ${num}</span>
            <button type="button" id="rescout-modal-close" style="background:transparent; border:1px solid var(--border-grey); color:var(--text-white); border-radius:6px; padding:4px 10px; cursor:pointer; font-weight:bold;">✕</button>
        </div>
        <p style="font-size:0.85rem; color:var(--text-muted); margin-bottom:14px;">
            Flag Team ${num} for a fresh Pit Report / Photo. This puts Team ${num} back on the scouter queue and turns its Pit Map tile amber.
        </p>
        <div style="display:flex; flex-direction:column; gap:12px;">
            <div style="display:flex; flex-direction:column; gap:6px;">
                <label style="font-size:0.75rem; font-weight:900; color:var(--text-muted); text-transform:uppercase;">Assign To</label>
                <select id="rescout-target-select" style="width:100%; padding:11px; border-radius:8px; border:1px solid var(--border-light); background:var(--field-bg); color:var(--text-white); font-size:0.95rem;">
                    <option value="__ALL__">📢 URGENT BROADCAST (Anyone Available)</option>
                    ${scouters.map(p => {
                        const live = p.checked_in && p.active_event === State.activeEventKey;
                        const label = `${p.display_name || p.email}${p.is_temp ? ' [TEMP]' : ''}${live ? ' [LIVE]' : ''}`;
                        return `<option value="${escapeHtml(p.email)}">👤 ${escapeHtml(label)}</option>`;
                    }).join('')}
                </select>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="sb-btn" onclick="document.getElementById('rescout-reason-input').value='Blurry / missing robot photo'">Bad Photo</button>
                <button type="button" class="sb-btn" onclick="document.getElementById('rescout-reason-input').value='Incomplete / lazy pit notes'">Incomplete Notes</button>
                <button type="button" class="sb-btn" onclick="document.getElementById('rescout-reason-input').value='Verify mechanism & capacity'">Verify Specs</button>
            </div>
            <div style="display:flex; flex-direction:column; gap:6px;">
                <label style="font-size:0.75rem; font-weight:900; color:var(--text-muted); text-transform:uppercase;">Reason / Instructions</label>
                <input type="text" id="rescout-reason-input" value="Retake photo & verify specs" style="width:100%; padding:11px; border-radius:8px; border:1px solid var(--border-light); background:var(--field-bg); color:var(--text-white); font-size:0.95rem;" />
            </div>
            <button type="button" id="rescout-submit-btn" class="submit-btn" style="padding:14px; font-size:0.9rem; background:var(--accent-color); color:#000;">SEND RESCOUT TASK</button>
        </div>
    `;

    modal.appendChild(card);
    document.body.appendChild(modal);

    document.getElementById('rescout-modal-close').onclick = () => modal.remove();
    modal.onclick = (e) => { if (e.target === modal) modal.remove(); };

    document.getElementById('rescout-submit-btn').onclick = async () => {
        const target = document.getElementById('rescout-target-select').value;
        const reason = (document.getElementById('rescout-reason-input').value || '').trim() || `Rescout Team ${num}`;
        const btn = document.getElementById('rescout-submit-btn');
        btn.disabled = true;
        btn.innerText = 'DISPATCHING...';
        setSyncState(true);
        try {
            if (target !== '__ALL__') {
                const { error } = await sbClient.from('scout_assignments').insert([{
                    scouter_email: target,
                    team_number: num,
                    event_key: State.activeEventKey,
                    completed: false,
                    is_rescout: true,
                    rescout_reason: reason
                }]);
                if (error) throw error;
            }
            await dispatchMessageRecord({
                recipientEmail: target,
                msgType: 'urgent_scout',
                teamNumber: num,
                message: `RESCOUT TEAM ${num}: ${reason}`,
                priority: 'urgent'
            });
            showToast(`Rescout dispatched for Team ${num}!`);
            modal.remove();
            await refreshApplicationData();
        } catch (err) {
            showToast(`Rescout dispatch failed: ${err.message}`);
            btn.disabled = false;
            btn.innerText = 'SEND RESCOUT TASK';
        } finally {
            setSyncState(false);
        }
    };
}

export async function loadUserAdminTable() {
    try {
        const { data: users } = await sbClient.from('profiles').select('*').order('email', { ascending: true });
        if (State.adminTableInstance) State.adminTableInstance.setData(users);
        else {
            State.adminTableInstance = new Tabulator("#user-admin-table", {
                data: users,
                layout: "fitColumns",
                columns: [
                    { title: "USER EMAIL", field: "email", widthGrow: 2 },
                    {
                        title: "ROLE", field: "role", editor: "list", widthGrow: 1, editorParams: { values: ["scouter", "strategist", "drive_coach", "admin"] },
                        cellEdited: async (cell) => {
                            const record = cell.getData();
                            if (record.email.toLowerCase() === APP_CONFIG.ownerEmailLock) return loadUserAdminTable();
                            await sbClient.from('profiles').update({ role: record.role }).eq('id', record.id);
                        }
                    }
                ],
            });
        }
    } catch (err) { }
}

export async function assignAllToScouter() {
    if (!confirm("Reset all user permissions?")) return;
    await sbClient.from('profiles').update({ role: 'scouter' }).neq('email', APP_CONFIG.ownerEmailLock);
    loadUserAdminTable();
}

export async function setGlobalEvent() {
    setSyncState(true);
    const inputKey = document.getElementById('admin-event-input').value.trim();
    if (!inputKey) {
        setSyncState(false);
        return showToast("Please enter an event key.");
    }

    try {
        await sbClient.from('api_keys').upsert({ name: 'active_event', key_value: inputKey }, { onConflict: 'name' });
        await fetchStatboticsRoster();

        const { data: tbaKey } = await sbClient.from('api_keys').select('key_value').eq('name', 'tba').single();
        if (tbaKey) {
            const res = await apiFetchTBA(`https://www.thebluealliance.com/api/v3/event/${inputKey}/teams/simple`, tbaKey.key_value);
            if (res.ok) {
                const teams = await res.json();
                localStorage.setItem('cachedEventTeams', JSON.stringify(teams.map(t => parseInt(t.team_number)).sort((a, b) => a - b)));

                let tbaMap = {};
                teams.forEach(t => tbaMap[t.team_number] = t.nickname);
                localStorage.setItem('tbaCache', JSON.stringify(tbaMap));
                localStorage.setItem('tbaCacheEventKey', inputKey);
                populateEventTeamDatalist();
            }

            const rankRes = await apiFetchTBA(`https://www.thebluealliance.com/api/v3/event/${inputKey}/rankings`, tbaKey.key_value);
            if (rankRes.ok) {
                const rankData = await rankRes.json();
                let rankMap = {};
                if (rankData && rankData.rankings) {
                    rankData.rankings.forEach(r => rankMap[r.team_key.replace('frc', '')] = r.rank);
                }
                localStorage.setItem('tbaRankCache', JSON.stringify(rankMap));
            }
        }

        showToast(`Event updated to ${inputKey.toUpperCase()}`);
        await fetchGlobalEventKey();
        await refreshApplicationData();

    } catch (err) {
        console.error("Event update failed", err);
        showToast("Sync Error: Check your TBA API Key.");
    } finally {
        setSyncState(false);
    }
}

export function runAutoDNP() {
    let brokenCounts = {};
    State.wobotMatchData.forEach(match => {
        if (match.broke_down === true) {
            let num = parseInt(match.team_number);
            brokenCounts[num] = (brokenCounts[num] || 0) + 1;
        }
    });

    let blacklistedCount = 0;
    for (let teamNum in brokenCounts) {
        if (brokenCounts[teamNum] >= 2) {
            let num = parseInt(teamNum);
            if (!State.dnpList.includes(num)) {
                State.dnpList.push(num);
                blacklistedCount++;
            }
        }
    }
    showToast(`Auto DNP applied: ${blacklistedCount} teams blacklisted.`);
}

export async function subscribeToLiveTelemetry() {
    if (window.telemetryChannel) {
        await sbClient.removeChannel(window.telemetryChannel);
    }

    window.telemetryChannel = sbClient.channel('schema-db-changes')
        .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'user_sessions' },
            (payload) => {
                console.log(`Telemetry Update: ${payload.new.user_name} changed view to ${payload.new.current_view}`);
            }
        )
        .subscribe();
}

export async function createPartnerSharePass(hoursValid = 4) {
    const hours = Math.max(1, parseInt(hoursValid, 10) || 4);
    const token = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
        : Math.random().toString(36).substring(2, 14);
    const expiresAtDate = new Date(Date.now() + hours * 3600 * 1000);
    const expiresAt = expiresAtDate.toISOString();

    const { error } = await sbClient.from('partner_tokens').insert({
        token_string: token,
        expires_at: expiresAt,
        status: 'active'
    });

    if (error) {
        console.error("Error generating partner link:", error);
        return { url: null, token: null, expiresAt: null, error };
    }

    const url = new URL(`${window.location.origin}${window.location.pathname}`);
    url.searchParams.set('view', 'partner');
    url.searchParams.set('token', token);
    return { url: url.toString(), token, expiresAt, error: null };
}

export async function generatePartnerLink(hoursValid = 4) {
    const res = await createPartnerSharePass(hoursValid);
    if (res.error || !res.url) {
        showToast(`Could not create partner link: ${res.error?.message || 'Check connection.'}`);
        return null;
    }
    return res.url;
}

export async function openPartnerQRModal() {
    let modal = document.getElementById('wobot-partner-qr-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'wobot-partner-qr-modal';
    modal.style.cssText = `
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.85);
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        backdrop-filter: blur(4px);
    `;

    const card = document.createElement('div');
    card.className = 'card';
    card.style.cssText = `
        max-width: 460px;
        width: 100%;
        margin-bottom: 0;
        background: var(--card-grey);
        border: 2px solid var(--success-color);
        border-radius: 12px;
        padding: 22px;
        text-align: center;
        color: var(--text-white);
        box-shadow: 0 16px 40px rgba(0,0,0,0.65);
    `;

    card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px;">
            <span style="font-weight:950; font-size:1.15rem; color:var(--success-color); letter-spacing:1px;">ALLIANCE SELECTION QR PASS</span>
            <button type="button" id="partner-qr-close" aria-label="Close modal" style="background:transparent; border:1px solid var(--border-grey); color:var(--text-white); border-radius:6px; padding:4px 10px; cursor:pointer; font-weight:bold;">✕</button>
        </div>
        <p style="font-size:0.84rem; color:var(--text-muted); margin-bottom:14px;">
            Alliance partners can scan this QR code to jump straight into the Draft Room (comparison slots, radar chart, and pick lists) — no login required.
        </p>

        <div style="display:flex; gap:8px; justify-content:center; margin-bottom:14px;">
            <select id="partner-qr-hours" style="padding:8px 12px; border-radius:6px; background:var(--field-bg); color:var(--text-white); border:1px solid var(--border-light); font-size:0.84rem; font-weight:700;">
                <option value="1">Valid for 1 Hour</option>
                <option value="2">Valid for 2 Hours</option>
                <option value="4" selected>Valid for 4 Hours</option>
                <option value="8">Valid for 8 Hours</option>
                <option value="24">Valid for 24 Hours</option>
            </select>
        </div>

        <div id="partner-qr-box" style="background:#ffffff; padding:16px; border-radius:10px; display:inline-flex; align-items:center; justify-content:center; min-width:260px; min-height:260px; margin-bottom:14px;">
            <span style="color:#111; font-weight:bold; font-size:0.85rem;">Generating QR Code...</span>
        </div>

        <div id="partner-qr-meta" style="font-size:0.75rem; color:var(--accent-color); font-weight:900; margin-bottom:10px; min-height:18px;"></div>

        <input id="partner-qr-url-input" type="text" readonly placeholder="Share link will appear here..."
            style="width:100%; box-sizing:border-box; padding:8px 10px; border-radius:6px; border:1px solid var(--border-grey); background:var(--field-bg); color:var(--text-muted); font-size:0.75rem; margin-bottom:12px; text-align:center;" />

        <div style="display:flex; gap:8px; justify-content:center;">
            <button type="button" id="partner-qr-copy-btn" class="submit-btn" style="padding:10px 16px; font-size:0.82rem; flex:1; background:var(--success-color);">COPY LINK</button>
            <button type="button" id="partner-qr-regen-btn" class="submit-btn" style="padding:10px 16px; font-size:0.82rem; flex:1; background:var(--field-bg); color:var(--text-white); border:1px solid var(--border-light); box-shadow:none;">NEW QR</button>
        </div>
    `;

    modal.appendChild(card);
    document.body.appendChild(modal);

    const onKeyDown = (e) => {
        if (e.key === 'Escape') closeModal();
    };
    const closeModal = () => {
        document.removeEventListener('keydown', onKeyDown);
        modal.remove();
    };

    document.addEventListener('keydown', onKeyDown);
    document.getElementById('partner-qr-close').onclick = closeModal;
    modal.onclick = (e) => {
        if (e.target === modal) closeModal();
    };

    const hoursEl = document.getElementById('partner-qr-hours');
    const qrBox = document.getElementById('partner-qr-box');
    const urlInput = document.getElementById('partner-qr-url-input');
    const metaEl = document.getElementById('partner-qr-meta');
    const copyBtn = document.getElementById('partner-qr-copy-btn');
    const regenBtn = document.getElementById('partner-qr-regen-btn');

    let latestUrl = '';

    async function buildAndRenderPartnerQR() {
        const hours = parseInt(hoursEl.value, 10) || 4;
        latestUrl = '';
        urlInput.value = '';
        copyBtn.disabled = true;
        regenBtn.disabled = true;
        metaEl.innerText = '';
        qrBox.innerHTML = '<span style="color:#111; font-weight:bold; font-size:0.85rem;">Generating QR Code...</span>';

        const res = await createPartnerSharePass(hours);
        regenBtn.disabled = false;

        if (res.error || !res.url) {
            const msg = res.error?.message || 'Unable to save partner token. Check connection.';
            qrBox.innerHTML = `<span style="color:#b91c1c; font-weight:800; font-size:0.82rem; max-width:220px;">QR generation failed: ${escapeHtml(msg)}</span>`;
            showToast('Failed to generate partner QR code.');
            return;
        }

        latestUrl = res.url;
        urlInput.value = latestUrl;
        copyBtn.disabled = false;

        const expFormatted = new Date(res.expiresAt).toLocaleString([], {
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit'
        });
        metaEl.innerText = `EVENT: ${(State.activeEventKey || 'PENDING').toUpperCase()} • EXPIRES: ${expFormatted}`;

        const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=6&data=${encodeURIComponent(latestUrl)}`;
        const img = document.createElement('img');
        img.src = qrImgUrl;
        img.alt = 'Alliance Selection Partner QR Code';
        img.style.cssText = 'width:250px; height:250px; display:block;';
        img.onerror = () => {
            qrBox.innerHTML = '<span style="color:#b91c1c; font-weight:800; font-size:0.82rem; max-width:220px;">QR image could not load offline. Use the link below to share.</span>';
        };
        qrBox.innerHTML = '';
        qrBox.appendChild(img);
    }

    hoursEl.onchange = buildAndRenderPartnerQR;
    regenBtn.onclick = buildAndRenderPartnerQR;
    copyBtn.onclick = async () => {
        if (!latestUrl) return;
        try {
            await navigator.clipboard.writeText(latestUrl);
            showToast('Alliance partner link copied!');
        } catch (err) {
            urlInput.select();
            showToast('Select and copy the link shown above.');
        }
    };

    await buildAndRenderPartnerQR();
}

window.generatePartnerLink = generatePartnerLink;
window.openPartnerQRModal = openPartnerQRModal;
