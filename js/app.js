import { APP_CONFIG, DEFAULT_SEASON_CONFIG, escapeHtml, getCachedSeasonConfig, loadSeasonConfig, calculateMatchPointsFromConfig } from './config.js';
import { State } from './state.js';
import { sbClient, apiFetchStatbotics, apiFetchTBA, getNexusPitLayout, startTelemetrySession } from './api.js';
import { applyTeamBranding, showToast, toggleTheme, togglePasswordVisibility, switchView, switchDetailTab } from './ui.js';
import { TEMP_SCOUTER_STORAGE_KEY, setSyncState, updateConnectionUI, checkConnection, switchAuthMode, handleQuickJoin, signInAnonymousTempScouter, checkInUserProfile, handleAuth, handleLogout, bootApplication, showAuthScreen, launchSecureSession } from './auth.js';
import { renderDynamicMatchForm, renderDynamicPitFields, adjustMatchCounter, updateMatchScorePreview, handlePitTeamInput, handleMatchTeamInput, getPitFormData, saveDraft, handleScoutSubmit, getMatchFormData, resetMatchForm, handleMatchScoutSubmit, compressImage, previewRobotImage, saveToOfflineQueue, dataURItoBlob, processPayloadUpload, uploadOfflineData, startDictation, resetDictationBtn } from './forms.js';
import * as DraftModule from './draft.js';
import { renderMasterRoster, launchDrillDownProfile, triggerScheduleDrillDown, handleProfileReturn, exportMergedStatboticsData, downloadRosterCSV, saveStrategistNote } from './roster.js';
import { predictAllianceScore, loadTeamSchedule, jumpToNextMatch, openMatchVideo, closeMatchVideo, loadLiveStream } from './schedule.js';
import { loadAdminTelemetry, renderAdminScouterPool, selectScouterPoolPreset, purgeTempScouters, wipeAssignments, autoAssign, manualAssign, populateManualDispatchDropdowns, loadUserAdminTable, assignAllToScouter, setGlobalEvent, runAutoDNP, subscribeToLiveTelemetry, generatePartnerLink, initSeasonBuilder, renderSeasonBuilder, syncSeasonBuilderFromDOM, sbPitTypeChanged, sbAddGamePiece, sbRemoveGamePiece, sbAddLocation, sbRemoveLocation, sbAddEndgameOption, sbRemoveEndgameOption, sbAddRankingPoint, sbRemoveRankingPoint, sbAddPitField, sbRemovePitField, sbStartNewSeason, sbResetTo2026Default, sbLoadSelectedSeason, sbSaveSeasonConfig } from './admin.js';
import { renderPitMap } from './pitmap.js';
import { initRadialMenu } from './radial.js';

// Safely bind exports from draft.js so a naming mismatch never aborts module execution
const {
    toggleCompareFilter,
    renderCompareSidebar,
    setCompareSlot,
    renderCompareSlot,
    checkAutonSynergy,
    getNormalizeValue,
    updateRadarChart,
    allowDrop,
    dragLeave,
    drag,
    drop,
    addToPickList,
    removeFromPickList,
    savePickListsToStorage,
    clearPicklists,
    renderPickLists,
    exportPicklists
} = DraftModule;

const loadPickListsFromStorage =
    DraftModule.loadPickListsFromStorage ||
    DraftModule.loadPickListsToStorage ||
    (() => { });

let activeRefreshPromise = null;
let lastRefreshTimestamp = 0;

export async function refreshApplicationData(options = {}) {
    const { minIntervalMs = 0, silent = false } = options;
    if (minIntervalMs > 0 && (Date.now() - lastRefreshTimestamp) < minIntervalMs) {
        return activeRefreshPromise || undefined;
    }
    if (activeRefreshPromise) return activeRefreshPromise;

    activeRefreshPromise = (async () => {
        if (!silent) setSyncState(true);
        try {
            await ensureEventRosterCached();
            State.currentPitMap = await getNexusPitLayout(State.activeEventKey);

            const cfg = State.seasonConfig || DEFAULT_SEASON_CONFIG;
            const activeSeason = parseInt(cfg.season, 10) || parseInt(APP_CONFIG.defaultEventYear, 10) || 2026;

            const [pitRes, matchRes] = await Promise.all([
                sbClient.from('pit_scouting').select('*').eq('season', activeSeason).eq('event_key', State.activeEventKey),
                sbClient.from('match_scouting').select('*').eq('season', activeSeason).eq('event_key', State.activeEventKey)
            ]);

            const pitData = pitRes.data || [];
            State.wobotMatchData = matchRes.data || [];

            const pitDict = {};
            pitData.forEach(p => {
                const num = parseInt(p.team_number, 10);
                if (isNaN(num)) return;
                const existing = pitDict[num];
                if (!existing || !existing.created_at || (p.created_at && p.created_at >= existing.created_at)) {
                    pitDict[num] = p;
                }
            });

            const tbaMap = JSON.parse(localStorage.getItem('tbaCache') || '{}');
            const cachedEventTeams = JSON.parse(localStorage.getItem('cachedEventTeams') || '[]');
            const seasonEpaCache = JSON.parse(localStorage.getItem('statbotics_season_cache') || '{}');

            State.globalDataCache = [];

            // Combine all known team numbers from Statbotics/TBA cache, pit scouting, and match scouting
            const allTeamNumbers = new Set();
            (Array.isArray(cachedEventTeams) ? cachedEventTeams : []).forEach(k => {
                const num = parseInt(k, 10);
                if (!isNaN(num)) allTeamNumbers.add(num);
            });
            Object.keys(tbaMap || {}).forEach(k => {
                const num = parseInt(k, 10);
                if (!isNaN(num)) allTeamNumbers.add(num);
            });
            Object.keys(State.statboticsCache || {}).forEach(k => {
                const num = parseInt(k, 10);
                if (!isNaN(num)) allTeamNumbers.add(num);
            });
            Object.keys(pitDict).forEach(k => {
                const num = parseInt(k, 10);
                if (!isNaN(num)) allTeamNumbers.add(num);
            });
            State.wobotMatchData.forEach(m => {
                const num = parseInt(m.team_number, 10);
                if (!isNaN(num)) allTeamNumbers.add(num);
            });

        const sortedTeams = [...allTeamNumbers].sort((a, b) => a - b);

        sortedTeams.forEach(teamNum => {
            const stData = State.statboticsCache?.[teamNum] || seasonEpaCache?.[teamNum] || {};
            const pit = pitDict[teamNum] || {};

            let officialName = tbaMap[teamNum] || stData.team_name || pit.team_name || `Team ${teamNum}`;
            let botName = pit.team_nickname ? pit.team_nickname.trim() : "";
            let combinedName = botName ? `${officialName} / ${botName}` : officialName;

            let pitClimbStr = "Unknown";
            if (pit.max_climb) {
                if (pit.max_climb.includes("Level 3")) pitClimbStr = "L3";
                else if (pit.max_climb.includes("Level 2")) pitClimbStr = "L2";
                else if (pit.max_climb.includes("Level 1")) pitClimbStr = "L1";
                else if (pit.max_climb.includes("Cannot")) pitClimbStr = "None";
                else pitClimbStr = pit.max_climb.split(" ")[0];
            }

            const teamMatches = State.wobotMatchData.filter(m => parseInt(m.team_number, 10) === teamNum);
            const matchCount = teamMatches.length;

            let sumSkill = 0;
            let sumAutoPts = 0;
            let sumTeleopPts = 0;
            let sumEndgamePts = 0;
            let sumTotalPts = 0;
            let breakdownCount = 0;
            const endgameCounts = {};
            const pieceLocSums = {};
            const pieceTotalSums = {};
            const rpCounts = {};

            (cfg.gamePieces || []).forEach(piece => {
                pieceTotalSums[piece.id] = 0;
                (piece.locations || []).forEach(loc => {
                    pieceLocSums[`${piece.id}::${loc.id}`] = { auton: 0, teleop: 0 };
                });
            });
            (cfg.rankingPoints || []).forEach(rp => {
                rpCounts[rp.id] = 0;
            });

            teamMatches.forEach(m => {
                sumSkill += (Number(m.driver_skill) || 0);
                if (m.broke_down === true) breakdownCount++;

                const pts = calculateMatchPointsFromConfig(m, cfg);
                sumAutoPts += pts.auto_points;
                sumTeleopPts += pts.teleop_points;
                sumEndgamePts += pts.endgame_points;
                sumTotalPts += pts.total_points;

                const egLabel = m.endgame_data?.label || m.endgame_status;
                if (egLabel) {
                    endgameCounts[egLabel] = (endgameCounts[egLabel] || 0) + 1;
                }

                (cfg.gamePieces || []).forEach(piece => {
                    (piece.locations || []).forEach(loc => {
                        const a = Number(m.auton_data?.[piece.id]?.[loc.id]) || 0;
                        const t = Number(m.teleop_data?.[piece.id]?.[loc.id]) || 0;
                        pieceLocSums[`${piece.id}::${loc.id}`].auton += a;
                        pieceLocSums[`${piece.id}::${loc.id}`].teleop += t;
                        pieceTotalSums[piece.id] += (a + t);
                    });
                });

                (cfg.rankingPoints || []).forEach(rp => {
                    if (m.rp_flags?.[rp.id] === true) rpCounts[rp.id]++;
                });
            });

            const avgSkill = matchCount > 0 ? sumSkill / matchCount : 0;
            const topEndgameEntry = Object.entries(endgameCounts).sort((a, b) => b[1] - a[1])[0];
            const topEndgame = topEndgameEntry ? topEndgameEntry[0] : (pitClimbStr !== 'Unknown' ? pitClimbStr : 'N/A');

            const dynamicStats = {
                match_count: matchCount,
                breakdown_count: breakdownCount,
                avg_auto_points: matchCount > 0 ? Number((sumAutoPts / matchCount).toFixed(1)) : 0,
                avg_teleop_points: matchCount > 0 ? Number((sumTeleopPts / matchCount).toFixed(1)) : 0,
                avg_endgame_points: matchCount > 0 ? Number((sumEndgamePts / matchCount).toFixed(1)) : 0,
                avg_total_points: matchCount > 0 ? Number((sumTotalPts / matchCount).toFixed(1)) : 0,
                top_endgame: topEndgame,
                rp_stats: {}
            };

            (cfg.gamePieces || []).forEach(piece => {
                dynamicStats[`avg_piece_${piece.id}`] = matchCount > 0
                    ? Number((pieceTotalSums[piece.id] / matchCount).toFixed(1))
                    : 0;
                (piece.locations || []).forEach(loc => {
                    const sums = pieceLocSums[`${piece.id}::${loc.id}`];
                    dynamicStats[`avg_auton_${piece.id}_${loc.id}`] = matchCount > 0
                        ? Number((sums.auton / matchCount).toFixed(1))
                        : 0;
                    dynamicStats[`avg_teleop_${piece.id}_${loc.id}`] = matchCount > 0
                        ? Number((sums.teleop / matchCount).toFixed(1))
                        : 0;
                });
            });

            (cfg.rankingPoints || []).forEach(rp => {
                dynamicStats.rp_stats[rp.id] = {
                    count: rpCounts[rp.id],
                    pct: matchCount > 0 ? Math.round((rpCounts[rp.id] / matchCount) * 100) : 0
                };
            });

            (cfg.pitFields || []).forEach(field => {
                const rawVal = pit.custom_data?.[field.id] ?? pit[field.id];
                dynamicStats[`pit_custom_${field.id}`] = (rawVal !== undefined && rawVal !== null && rawVal !== '')
                    ? rawVal
                    : null;
            });

            State.globalDataCache.push({
                team_number: teamNum,
                team_nickname: combinedName,
                statbotics_total_epa: Number(stData.epa_total || 0).toFixed(1),
                statbotics_auto_epa: Number(stData.epa_auto || 0).toFixed(1),
                pit_climb: matchCount > 0 ? topEndgame : pitClimbStr,
                rank: stData.rank || "-",
                driver_skill: avgSkill,
                ...pit,
                ...dynamicStats
            });
        });

        renderActiveAssignments();
        populateEventTeamDatalist();
        if (['admin', 'owner'].includes(State.currentUserRole)) {
            populateManualDispatchDropdowns();
            loadAdminTelemetry(pitData);
        }

        if (!document.getElementById('view-roster').classList.contains('hidden')) {
            renderMasterRoster();
        }
        if (!document.getElementById('view-compare').classList.contains('hidden')) {
            renderCompareSidebar();
            if (State.compareSlotData.left) setCompareSlot('left', State.compareSlotData.left.team_number);
            if (State.compareSlotData.right) setCompareSlot('right', State.compareSlotData.right.team_number);
        }
        if (!document.getElementById('view-pitmap').classList.contains('hidden')) {
            renderPitMap();
        }
        lastRefreshTimestamp = Date.now();
        State.lastDataRefreshAt = lastRefreshTimestamp;

        } catch (err) {
            console.warn(err);
        } finally {
            if (!silent) setSyncState(false);
            activeRefreshPromise = null;
        }
    })();

    return activeRefreshPromise;
}

function getOfflineQueuedPitReports() {
    try {
        const queue = JSON.parse(localStorage.getItem('wobot_offline_queue') || '[]');
        return queue.filter(item =>
            item &&
            item.payload_type === 'pit' &&
            !item.is_draft &&
            (!item.event_key || item.event_key === State.activeEventKey)
        );
    } catch (e) {
        return [];
    }
}

export function getTeamNameFromRoster(teamNum) {
    const num = parseInt(teamNum, 10);
    if (isNaN(num)) return '';
    try {
        const tbaMap = JSON.parse(localStorage.getItem('tbaCache') || '{}');
        if (tbaMap[num]) return String(tbaMap[num]);
    } catch (e) {}
    if (State.statboticsCache?.[num]?.team_name) {
        return String(State.statboticsCache[num].team_name);
    }
    const cached = (State.globalDataCache || []).find(t => parseInt(t.team_number, 10) === num);
    return cached?.team_name ? String(cached.team_name) : '';
}

export function populateEventTeamDatalist() {
    const datalist = document.getElementById('event-team-options');
    if (!datalist) return;

    let tbaMap = {};
    let cachedTeams = [];
    try {
        tbaMap = JSON.parse(localStorage.getItem('tbaCache') || '{}');
        cachedTeams = JSON.parse(localStorage.getItem('cachedEventTeams') || '[]');
    } catch (e) {}

    const allNums = new Set([
        ...cachedTeams.map(n => parseInt(n, 10)),
        ...Object.keys(tbaMap).map(n => parseInt(n, 10)),
        ...(State.globalDataCache || []).map(t => parseInt(t.team_number, 10))
    ].filter(n => !isNaN(n)));

    const sorted = [...allNums].sort((a, b) => a - b);
    datalist.innerHTML = sorted.map(num => {
        const name = tbaMap[num] || State.statboticsCache?.[num]?.team_name || '';
        const label = name ? `${num} — ${name}` : `Team ${num}`;
        return `<option value="${num}">${escapeHtml(label)}</option>`;
    }).join('');
}

export async function ensureEventRosterCached() {
    if (!State.activeEventKey || State.activeEventKey === 'Pending...') return;

    const cachedEvent = localStorage.getItem('tbaCacheEventKey');
    const hasTbaCache = Boolean(localStorage.getItem('tbaCache'));
    const hasTeamList = Boolean(localStorage.getItem('cachedEventTeams'));

    if (cachedEvent === State.activeEventKey && hasTbaCache && hasTeamList) {
        populateEventTeamDatalist();
        return;
    }

    if (navigator.onLine === false) {
        populateEventTeamDatalist();
        return;
    }

    try {
        const { data: tbaKey } = await sbClient
            .from('api_keys')
            .select('key_value')
            .eq('name', 'tba')
            .maybeSingle();

        if (tbaKey && tbaKey.key_value) {
            const res = await apiFetchTBA(
                `https://www.thebluealliance.com/api/v3/event/${encodeURIComponent(State.activeEventKey)}/teams/simple`,
                tbaKey.key_value
            );
            if (res.ok) {
                const teams = await res.json();
                if (Array.isArray(teams) && teams.length > 0) {
                    let tbaNameCache = {};
                    try {
                        tbaNameCache = cachedEvent === State.activeEventKey
                            ? JSON.parse(localStorage.getItem('tbaCache') || '{}')
                            : {};
                    } catch (e) {}

                    const teamNumbers = [];
                    teams.forEach(t => {
                        const num = parseInt(t.team_number, 10);
                        if (!isNaN(num)) {
                            teamNumbers.push(num);
                            if (t.nickname) tbaNameCache[num] = t.nickname;
                        }
                    });
                    localStorage.setItem('tbaCache', JSON.stringify(tbaNameCache));
                    localStorage.setItem('cachedEventTeams', JSON.stringify(teamNumbers.sort((a, b) => a - b)));
                    localStorage.setItem('tbaCacheEventKey', State.activeEventKey);
                }
            }
        }
    } catch (e) {
        console.warn('[Sync] Lightweight TBA roster cache failed:', e);
    }
    populateEventTeamDatalist();
}

export function getScouterPendingTeams() {
    const myAssignments = Array.isArray(State.myAssignments) ? State.myAssignments : [];
    const cloudScouted = new Set(
        (State.globalDataCache || [])
            .filter(s => s.id)
            .map(s => parseInt(s.team_number, 10))
            .filter(n => !isNaN(n))
    );
    const queuedScouted = new Set(
        getOfflineQueuedPitReports()
            .map(q => parseInt(q.team_number, 10))
            .filter(n => !isNaN(n))
    );

    const pendingSet = new Set();
    myAssignments.forEach(a => {
        const num = parseInt(a.team_number, 10);
        if (!isNaN(num) && !a.completed && !cloudScouted.has(num) && !queuedScouted.has(num)) {
            pendingSet.add(num);
        }
    });

    return [...pendingSet].sort((a, b) => a - b);
}

function resolveNextAssignedTeamNumber() {
    const pending = getScouterPendingTeams();
    if (pending.length === 0) return null;

    const currentVal = parseInt(document.getElementById('f-team')?.value, 10);
    const onScoutView = !document.getElementById('view-scout')?.classList.contains('hidden');
    if (onScoutView && !isNaN(currentVal) && pending.includes(currentVal)) {
        const idx = pending.indexOf(currentVal);
        return pending[(idx + 1) % pending.length];
    }
    return pending[0];
}

export function updateNextTeamBanner() {
    const labelEl = document.getElementById('pit-next-team-label');
    const pitBtn = document.getElementById('btn-next-scout-team');
    const tasksBtn = document.getElementById('btn-tasks-next-team');

    const pending = getScouterPendingTeams();
    const nextTeam = resolveNextAssignedTeamNumber();

    if (!nextTeam) {
        if (labelEl) labelEl.innerText = 'All assigned teams have been scouted!';
        if (pitBtn) {
            pitBtn.disabled = true;
            pitBtn.style.opacity = '0.5';
        }
        if (tasksBtn) {
            tasksBtn.disabled = true;
            tasksBtn.innerText = 'ALL CAUGHT UP ✓';
            tasksBtn.style.opacity = '0.6';
        }
        return;
    }

    const teamName = getTeamNameFromRoster(nextTeam);
    if (labelEl) {
        labelEl.innerText = `Next: Team ${nextTeam}${teamName ? ' — ' + teamName : ''} (${pending.length} pending)`;
    }
    if (pitBtn) {
        pitBtn.disabled = false;
        pitBtn.style.opacity = '1';
    }
    if (tasksBtn) {
        tasksBtn.disabled = false;
        tasksBtn.innerText = `SCOUT NEXT (${nextTeam}) ⏭️`;
        tasksBtn.style.opacity = '1';
    }
}

export function autofillPitTeamInfo(teamNum) {
    const num = parseInt(teamNum, 10);
    const teamInput = document.getElementById('f-team');
    const nameInput = document.getElementById('f-teamname');

    if (teamInput) teamInput.value = isNaN(num) ? '' : String(num);
    if (nameInput) {
        const tbaName = getTeamNameFromRoster(num);
        nameInput.value = tbaName;
        nameInput.dataset.autofilled = tbaName ? 'true' : '';
    }
    updateNextTeamBanner();
}

export function loadNextAssignedTeam() {
    const nextTeam = resolveNextAssignedTeamNumber();
    if (!nextTeam) {
        return showToast('All assigned teams have already been scouted!');
    }
    launchScoutingSession(nextTeam);
}

export function openScoutedReportFromTasks(teamNum) {
    const teamData = (State.globalDataCache || []).find(t => parseInt(t.team_number, 10) === parseInt(teamNum, 10));
    if (!teamData) return showToast('Report details not loaded yet.');
    State.returnViewOverride = 'view-tasks';
    State.returnScrollPos = window.scrollY;
    launchDrillDownProfile(teamData);
}

export async function renderActiveAssignments() {
    const list = document.getElementById('tasks-list');
    const scoutedList = document.getElementById('scouted-teams-list');
    const scoutedCountPill = document.getElementById('scouted-teams-count');

    const { data: assignments } = await sbClient.from('scout_assignments').select('*').eq('event_key', State.activeEventKey);

    if (assignments) {
        const compCounts = {};
        assignments.filter(a => a.completed).forEach(a => {
            const name = a.scouter_email.split('@')[0].replace(/_/g, ' ').toUpperCase();
            compCounts[name] = (compCounts[name] || 0) + 1;
        });
        const top3 = Object.entries(compCounts).sort((a, b) => b[1] - a[1]).slice(0, 3);

        document.getElementById('mini-leaderboard').innerHTML = top3.length > 0 ? top3.map((entry, idx) => `
                    <div style="display:flex; justify-content:space-between; border-bottom:1px dashed var(--border-grey); padding-bottom:5px;">
                        <span style="color:var(--text-muted); font-weight:bold;">#${idx + 1} ${escapeHtml(entry[0])}</span>
                        <span style="color:var(--accent-color); font-weight:900;">${entry[1]}</span>
                    </div>`).join('') : '<div style="color:var(--text-muted); font-style:italic;">No data yet.</div>';
    }

    const myAssignments = assignments ? assignments.filter(a => a.scouter_email === State.currentUser) : [];
    State.myAssignments = myAssignments;

    const queuedPitReports = getOfflineQueuedPitReports();
    const queuedNumbers = queuedPitReports.map(q => parseInt(q.team_number, 10)).filter(n => !isNaN(n));
    const cloudScoutedTeams = State.globalDataCache.filter(s => s.id);
    const scoutedNumbers = cloudScoutedTeams.map(s => parseInt(s.team_number, 10)).filter(n => !isNaN(n));
    const allDoneNumbers = new Set([...scoutedNumbers, ...queuedNumbers]);

    const myCompleted = myAssignments.filter(a => a.completed || allDoneNumbers.has(parseInt(a.team_number, 10))).length;
    const myTotal = myAssignments.length;
    const perc = myTotal === 0 ? 100 : Math.round((myCompleted / myTotal) * 100);

    const userDisplay = document.getElementById('user-display');
    if (userDisplay && State.currentUser) {
        const displayTitle = State.userRole || State.userTitle || "SCOUTER";
        userDisplay.innerHTML = escapeHtml(State.currentUser.split('@')[0].toUpperCase()) + " <span style='color:var(--accent-color);'>[" + escapeHtml(displayTitle) + "]</span>";
    }

    document.getElementById('scout-progress-text').innerText = `${myCompleted} / ${myTotal} Scouted`;
    document.getElementById('scout-progress-perc').innerText = `${perc}%`;
    document.getElementById('scout-progress-bar').style.width = `${perc}%`;

    const pendingTasks = myAssignments
        .filter(a => !a.completed && !allDoneNumbers.has(parseInt(a.team_number, 10)))
        .sort((a, b) => parseInt(a.team_number, 10) - parseInt(b.team_number, 10));

    if (pendingTasks.length > State.previousAssignmentCount && State.previousAssignmentCount !== 0) {
        if (Notification.permission === "granted") {
            new Notification("New Scouting Assignment", {
                body: `You have ${pendingTasks.length} teams waiting.`,
                icon: `https://www.thebluealliance.com/avatar/${APP_CONFIG.defaultEventYear}/frc${APP_CONFIG.teamNumber}.png`
            });
        }
    }
    State.previousAssignmentCount = pendingTasks.length;

    if (pendingTasks.length > 0) {
        list.innerHTML = pendingTasks.map(task => {
            const teamNum = parseInt(task.team_number, 10);
            const tbaName = getTeamNameFromRoster(teamNum);
            return `
                    <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:12px; border-left: 10px solid var(--primary-color); margin-bottom:0;">
                        <div>
                            <span style="font-weight:950; font-size: 1.6rem; color: var(--primary-color);">TEAM ${teamNum}</span>
                            ${tbaName ? `<div style="font-size:0.95rem; font-weight:800; color:var(--text-white);">${escapeHtml(tbaName)}</div>` : ''}
                            <div style="font-size: 0.78rem; color: var(--text-muted); text-transform:uppercase; letter-spacing: 1px;">Awaiting Pit Inspection</div>
                        </div>
                        <button onclick="launchScoutingSession(${teamNum})" class="submit-btn" style="width:auto; padding:12px 26px; font-size: 0.9rem;">INSPECT</button>
                    </div>
                `;
        }).join('');
    } else {
        list.innerHTML = `<div class="card" style="grid-column: 1/-1; text-align:center; color: var(--text-muted); font-weight:900; border-style: dashed; margin-bottom:0;">SCANNING COMPLETED... NO PENDING ASSIGNMENTS DETECTED.</div>`;
    }

    // Render separate lower box for Already Scouted Teams (both cloud-submitted and offline-queued)
    if (scoutedList) {
        const myAssignedSet = new Set(myAssignments.map(a => parseInt(a.team_number, 10)));
        const scoutedCards = [];
        const seenTeams = new Set();

        queuedPitReports.forEach(q => {
            const num = parseInt(q.team_number, 10);
            if (isNaN(num) || seenTeams.has(num)) return;
            seenTeams.add(num);
            const tbaName = getTeamNameFromRoster(num) || q.team_name || '';
            const botName = q.team_nickname ? ` / ${q.team_nickname}` : '';
            scoutedCards.push({
                team_number: num,
                sortPriority: 0,
                html: `
                    <div style="background:var(--field-bg); border:1px solid var(--border-grey); border-left:6px solid var(--accent-color); border-radius:10px; padding:16px; display:flex; justify-content:space-between; align-items:center; gap:12px;">
                        <div>
                            <div style="font-weight:950; font-size:1.25rem; color:var(--accent-color);">TEAM ${num}</div>
                            <div style="font-weight:800; color:var(--text-white); font-size:0.9rem;">${escapeHtml(tbaName + botName) || 'Team ' + num}</div>
                            <div style="font-size:0.75rem; color:var(--text-muted); margin-top:4px;">QUEUED OFFLINE • ${escapeHtml(q.scouter_initials || 'You')}</div>
                        </div>
                        <span class="status-pill syncing">QUEUED</span>
                    </div>
                `
            });
        });

        cloudScoutedTeams.forEach(team => {
            const num = parseInt(team.team_number, 10);
            if (isNaN(num) || seenTeams.has(num)) return;
            seenTeams.add(num);
            const isMine = team.scouter_name === State.currentUser || myAssignedSet.has(num);
            const displayName = team.team_nickname || getTeamNameFromRoster(num) || `Team ${num}`;
            scoutedCards.push({
                team_number: num,
                sortPriority: isMine ? 1 : 2,
                html: `
                    <div style="background:var(--field-bg); border:1px solid var(--border-grey); border-left:6px solid var(--success-color); border-radius:10px; padding:16px; display:flex; justify-content:space-between; align-items:center; gap:12px;">
                        <div style="min-width:0;">
                            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                <span style="font-weight:950; font-size:1.25rem; color:var(--success-color);">TEAM ${num}</span>
                                ${isMine ? `<span style="font-size:0.65rem; font-weight:900; padding:2px 7px; border-radius:10px; background:rgba(40,167,69,0.2); color:var(--success-color); border:1px solid var(--success-color);">YOURS</span>` : ''}
                            </div>
                            <div style="font-weight:800; color:var(--text-white); font-size:0.9rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(displayName)}</div>
                            <div style="font-size:0.75rem; color:var(--text-muted); margin-top:4px;">SCOUTER: ${escapeHtml(team.scouter_initials || team.scouter_name?.split('@')[0] || 'Unknown')}</div>
                        </div>
                        <button type="button" onclick="openScoutedReportFromTasks(${num})" class="sb-btn" style="border-color:var(--success-color); color:var(--success-color);">VIEW</button>
                    </div>
                `
            });
        });

        scoutedCards.sort((a, b) => (a.sortPriority - b.sortPriority) || (a.team_number - b.team_number));

        if (scoutedCountPill) {
            scoutedCountPill.innerText = `${scoutedCards.length} SCOUTED`;
        }

        scoutedList.innerHTML = scoutedCards.length > 0
            ? scoutedCards.map(c => c.html).join('')
            : `<div style="grid-column:1/-1; text-align:center; color:var(--text-muted); font-style:italic; padding:20px;">No pit reports submitted yet for this event.</div>`;
    }

    updateNextTeamBanner();
}

export async function fetchStatboticsRoster() {
    if (!State.activeEventKey || State.activeEventKey === "Pending...") return;

    const eventKey = State.activeEventKey.trim().toLowerCase();
    const yearMatch = eventKey.match(/^(\d{4})/);
    const eventYear = yearMatch ? parseInt(yearMatch[1], 10) : (APP_CONFIG.defaultEventYear || 2026);

    const SB_MIRROR = 'https://api-statbotics.iterativerefinement.com/v3';

    try {
        // Tier 1: Try the specific event on the mirror
        const res = await apiFetchStatbotics(`${SB_MIRROR}/team_events?event=${encodeURIComponent(eventKey)}`);
        if (!res.ok) throw new Error(`Mirror returned ${res.status}`);

        const statboticsData = await res.json();
        if (!Array.isArray(statboticsData) || statboticsData.length === 0) {
            throw new Error("Mirror returned empty event roster");
        }

        let fastEpaDict = {};
        statboticsData.forEach(team => {
            fastEpaDict[team.team] = {
                team_name: team.team_name,
                epa_total: team.epa?.breakdown?.total_points ?? team.epa?.total_points?.mean ?? 0,
                epa_auto: team.epa?.breakdown?.auto_points ?? team.epa?.auto_points?.mean ?? 0,
                rank: team.record?.qual?.rank || '-'
            };
        });

        localStorage.setItem('statbotics_event_cache', JSON.stringify(fastEpaDict));
        State.statboticsCache = fastEpaDict;

    } catch (err) {
        console.warn(`[Sync] Statbotics mirror event API failed for ${eventKey} (${err.message}). Pulling TBA roster...`);

        try {
            const { data: keyData, error: keyError } = await sbClient
                .from('api_keys')
                .select('key_value')
                .eq('name', 'tba')
                .maybeSingle();

            if (keyError || !keyData || !keyData.key_value) throw new Error("Missing TBA API key.");

            // 1. Get exact team list from TBA
            const tbaUrl = `https://www.thebluealliance.com/api/v3/event/${encodeURIComponent(eventKey)}/teams?X-TBA-Auth-Key=${encodeURIComponent(keyData.key_value)}`;
            const tbaRes = await fetch(tbaUrl);
            if (!tbaRes.ok) throw new Error(`TBA fetch failed: ${tbaRes.status}`);

            const tbaData = await tbaRes.json();

            // 2. Bulk fetch helper using the Mirror
            const fetchPage = async (year, offset) => {
                try {
                    const r = await apiFetchStatbotics(`${SB_MIRROR}/team_years?year=${year}&limit=1000&offset=${offset}`);
                    return r.ok ? await r.json() : [];
                } catch (e) {
                    return [];
                }
            };

            // 3. Attempt current year fetch
            const [p1, p2, p3, p4] = await Promise.all([
                fetchPage(eventYear, 0), fetchPage(eventYear, 1000), fetchPage(eventYear, 2000), fetchPage(eventYear, 3000)
            ]);
            let allSeasonTeams = [...p1, ...p2, ...p3, ...p4];

            // 4. Fallback to previous year if the mirror also lacks current year data
            if (allSeasonTeams.length === 0) {
                console.warn(`[Sync] Mirror lacks ${eventYear} season data. Falling back to ${eventYear - 1} end-of-year EPAs...`);
                const lastYear = eventYear - 1;
                const [old1, old2, old3, old4] = await Promise.all([
                    fetchPage(lastYear, 0), fetchPage(lastYear, 1000), fetchPage(lastYear, 2000), fetchPage(lastYear, 3000)
                ]);
                allSeasonTeams = [...old1, ...old2, ...old3, ...old4];
            }

            const seasonEpaMap = {};
            allSeasonTeams.forEach(sbData => {
                if (sbData && sbData.team) {
                    seasonEpaMap[sbData.team] = {
                        team_name: sbData.name || sbData.team_name || `Team ${sbData.team}`,
                        epa_total: sbData.epa?.breakdown?.total_points ?? sbData.epa?.total_points?.mean ?? 0,
                        epa_auto: sbData.epa?.breakdown?.auto_points ?? sbData.epa?.auto_points?.mean ?? 0
                    };
                }
            });

            // 5. Map the TBA roster directly against our bulk dictionary
            let fastEpaDict = {};
            const tbaNameCache = JSON.parse(localStorage.getItem('tbaCache') || '{}');

            tbaData.forEach(team => {
                const tNum = parseInt(team.team_number, 10);
                tbaNameCache[tNum] = team.nickname || team.name || `Team ${tNum}`;

                const cachedStats = seasonEpaMap[tNum] || {};

                fastEpaDict[tNum] = {
                    team_name: tbaNameCache[tNum],
                    epa_total: cachedStats.epa_total || 0,
                    epa_auto: cachedStats.epa_auto || 0,
                    rank: '-'
                };
            });

            localStorage.setItem('tbaCache', JSON.stringify(tbaNameCache));
            localStorage.setItem('tbaCacheEventKey', State.activeEventKey);
            localStorage.setItem('statbotics_season_cache', JSON.stringify(seasonEpaMap));
            localStorage.setItem('statbotics_event_cache', JSON.stringify(fastEpaDict));
            localStorage.setItem('cachedEventTeams', JSON.stringify(tbaData.map(t => parseInt(t.team_number, 10)).sort((a, b) => a - b)));
            State.statboticsCache = fastEpaDict;

        } catch (tbaErr) {
            console.warn("[Sync] TBA/Season fallback also failed:", tbaErr);
        }
    }
}
export async function performBackgroundSync() {
    if (!State.activeEventKey || State.activeEventKey === "Pending...") return;

    setSyncState(true);
    showToast("Syncing data in background...");

    try {
        await fetchStatboticsRoster();

        const { data: tbaKey } = await sbClient.from('api_keys').select('key_value').eq('name', 'tba').maybeSingle();
        if (tbaKey && tbaKey.key_value) {
            const res = await apiFetchTBA(`https://www.thebluealliance.com/api/v3/event/${State.activeEventKey}/teams/simple`, tbaKey.key_value);
            if (res.ok) {
                const teams = await res.json();
                if (Array.isArray(teams)) {
                    const tbaNameCache = JSON.parse(localStorage.getItem('tbaCache') || '{}');
                    teams.forEach(t => {
                        if (t.team_number && t.nickname) tbaNameCache[t.team_number] = t.nickname;
                    });
                    localStorage.setItem('tbaCache', JSON.stringify(tbaNameCache));
                    localStorage.setItem('cachedEventTeams', JSON.stringify(teams.map(t => parseInt(t.team_number, 10)).sort((a, b) => a - b)));
                    localStorage.setItem('tbaCacheEventKey', State.activeEventKey);
                    populateEventTeamDatalist();
                }
            }
        }

        await refreshApplicationData();
        showToast("Background sync complete.");
    } catch (err) {
        console.warn(err);
    } finally {
        setSyncState(false);
    }
}

export function initSeasonConfigFromCache() {
    const cachedYear = parseInt(localStorage.getItem('wobot_active_season'), 10)
        || parseInt(APP_CONFIG.defaultEventYear, 10)
        || DEFAULT_SEASON_CONFIG.season;
    const cachedConfig = getCachedSeasonConfig(cachedYear) || JSON.parse(JSON.stringify(DEFAULT_SEASON_CONFIG));
    State.seasonConfig = cachedConfig;
    renderDynamicMatchForm(State.seasonConfig);
    renderDynamicPitFields(State.seasonConfig);
    applyTeamBranding();
}

export async function fetchGlobalEventKey() {
    try {
        const { data: keyRows } = await sbClient
            .from('api_keys')
            .select('name, key_value')
            .in('name', ['active_event', 'active_season']);

        const eventRow = (keyRows || []).find(r => r.name === 'active_event');
        const seasonRow = (keyRows || []).find(r => r.name === 'active_season');

        State.activeEventKey = (eventRow && eventRow.key_value) ? eventRow.key_value : `${APP_CONFIG.defaultEventYear}default`;
        document.getElementById('global-event-display').innerText = `EVENT: ${State.activeEventKey.toUpperCase()}`;

        const adminInput = document.getElementById('admin-event-input');
        if (adminInput) adminInput.value = State.activeEventKey;

        const yearPrefixMatch = String(State.activeEventKey).match(/^(\d{4})/);
        const activeSeason = parseInt(seasonRow?.key_value, 10)
            || (yearPrefixMatch ? parseInt(yearPrefixMatch[1], 10) : null)
            || parseInt(localStorage.getItem('wobot_active_season'), 10)
            || parseInt(APP_CONFIG.defaultEventYear, 10)
            || DEFAULT_SEASON_CONFIG.season;

        localStorage.setItem('wobot_active_season', String(activeSeason));

        // Apply cached config immediately if available for instant mobile rendering
        const cachedCfg = getCachedSeasonConfig(activeSeason);
        if (cachedCfg) {
            State.seasonConfig = cachedCfg;
            renderDynamicMatchForm(State.seasonConfig);
            renderDynamicPitFields(State.seasonConfig);
            applyTeamBranding();
        }

        // Refresh season config from Supabase when online
        const loadedConfig = await loadSeasonConfig(sbClient, activeSeason);
        State.seasonConfig = loadedConfig;
        renderDynamicMatchForm(State.seasonConfig);
        renderDynamicPitFields(State.seasonConfig);
        applyTeamBranding();

        loadPickListsFromStorage();
    } catch (err) {
        console.warn('[App] fetchGlobalEventKey failed, using cached season config:', err);
        if (!State.seasonConfig) initSeasonConfigFromCache();
    }
}

export function initPermissionsUI() {
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();

    if (['strategist', 'drive_coach', 'admin', 'owner'].includes(State.currentUserRole)) {
        document.getElementById('btn-roster')?.classList.remove('hidden');
        document.getElementById('btn-schedule')?.classList.remove('hidden');
        document.getElementById('btn-compare')?.classList.remove('hidden');
        document.getElementById('btn-stream')?.classList.remove('hidden');
    }
    if (['admin', 'owner'].includes(State.currentUserRole)) {
        document.getElementById('btn-admin')?.classList.remove('hidden');
        injectAdminQRGeneratorButton();
    }
    if (State.currentUserRole === 'owner') {
        document.getElementById('owner-only-tools')?.classList.remove('hidden');
    }
}

export function launchScoutingSession(teamNum) {
    const num = parseInt(teamNum, 10);
    const tbaName = getTeamNameFromRoster(num);
    showToast(`Loading form for Team ${num}${tbaName ? ' — ' + tbaName : ''}`);
    switchView('view-scout');
    autofillPitTeamInfo(num);
    window.scrollTo(0, 0);
}

export function loadCachesFromStorage() {
    try {
        State.statboticsCache = JSON.parse(localStorage.getItem('statbotics_event_cache') || '{}');
    } catch (e) {
        console.warn("Cache load failed, starting fresh.");
    }
}

// ============================================================================
// TEMP SCOUTER QR PASS GENERATOR & GUEST SESSION HANDLER
// ============================================================================

/**
 * Injects a "QR SCOUT PASS" button into the navigation bar for Admins & Owners
 */
function injectAdminQRGeneratorButton() {
    if (document.getElementById('btn-qr-scout-pass')) return;

    const navTabs = document.querySelector('.nav-tabs');
    if (navTabs) {
        const qrBtn = document.createElement('button');
        qrBtn.id = 'btn-qr-scout-pass';
        qrBtn.className = 'nav-btn';
        qrBtn.style.cssText = 'border: 1px solid var(--accent-color); color: var(--accent-color); font-weight: 900;';
        qrBtn.innerHTML = 'QR SCOUT PASS';
        qrBtn.onclick = () => openTempScouterQRModal();
        navTabs.appendChild(qrBtn);
    }
}

/**
 * Encodes a self-verifying fallback token so scouters can still join if partner_tokens
 * insert fails or table policies restrict anon reads.
 */
function createEncodedScoutToken(hoursValid = 18, unlockRoster = false) {
    const expiresAt = Date.now() + Math.round(hoursValid * 3600 * 1000);
    const eventKey = (State.activeEventKey || '2026wmri').trim().toLowerCase();
    const modeFlag = unlockRoster ? 'full' : 'scout';
    const rawPayload = `WOBOT|${eventKey}|${expiresAt}|${modeFlag}`;
    return 'WBT_' + btoa(rawPayload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Decodes and validates a `WBT_` fallback token
 */
function parseEncodedScoutToken(token) {
    if (!token || !token.startsWith('WBT_')) return null;
    try {
        const b64 = token.slice(4).replace(/-/g, '+').replace(/_/g, '/');
        const decoded = atob(b64);
        const [prefix, eventKey, expStr, modeFlag] = decoded.split('|');
        const expiresAt = parseInt(expStr, 10);
        if (prefix !== 'WOBOT' || isNaN(expiresAt)) return null;
        if (Date.now() > expiresAt) return null;
        return {
            eventKey,
            expiresAt: new Date(expiresAt).toISOString(),
            unlockRoster: modeFlag === 'full'
        };
    } catch (e) {
        return null;
    }
}

/**
 * Opens the Admin Modal to generate & display the Temp Scouter QR Code
 */
export async function openTempScouterQRModal() {
    let modal = document.getElementById('wobot-qr-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'wobot-qr-modal';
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
        background: var(--bg-dark, #121212);
        border: 2px solid var(--primary-color, #ff4444);
        border-radius: 12px;
        padding: 22px;
        text-align: center;
        color: #fff;
        box-shadow: 0 16px 40px rgba(0,0,0,0.7);
    `;

    card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <span style="font-weight:950; font-size:1.2rem; color:var(--primary-color);">TEMP SCOUTER QR PASS</span>
            <button id="qr-modal-close" style="background:transparent; border:1px solid var(--border-grey); color:#fff; border-radius:6px; padding:4px 10px; cursor:pointer; font-weight:bold;">✕</button>
        </div>
        <p style="font-size:0.82rem; color:var(--text-muted); margin-bottom:14px;">
            New scouters can scan this QR code with their phone camera to enter their name and start Pit & Match Scouting immediately — no account required.
        </p>

        <div style="display:flex; gap:8px; justify-content:center; margin-bottom:14px; flex-wrap:wrap;">
            <select id="qr-pass-hours" style="padding:8px 10px; border-radius:6px; background:var(--bg-black, #000); color:#fff; border:1px solid var(--border-grey); font-size:0.82rem;">
                <option value="14">Valid for 14 Hours (1-Day Event)</option>
                <option value="24">Valid for 24 Hours</option>
                <option value="72">Valid for 72 Hours (Full Weekend)</option>
            </select>
            <select id="qr-pass-scope" style="padding:8px 10px; border-radius:6px; background:var(--bg-black, #000); color:#fff; border:1px solid var(--border-grey); font-size:0.82rem;">
                <option value="scout">Scouting + Pit Map Only</option>
                <option value="full">Scouting + Roster & Schedule</option>
            </select>
        </div>

        <div id="qr-code-box" style="background:#ffffff; padding:16px; border-radius:10px; display:inline-flex; align-items:center; justify-content:center; min-width:260px; min-height:260px; margin-bottom:14px;">
            <span style="color:#000; font-weight:bold; font-size:0.85rem;">Generating QR Pass...</span>
        </div>

        <div id="qr-pass-meta" style="font-size:0.75rem; color:var(--accent-color); font-weight:bold; margin-bottom:12px;"></div>

        <input id="qr-pass-url-input" type="text" readonly style="width:100%; box-sizing:border-box; padding:8px 10px; border-radius:6px; border:1px solid var(--border-grey); background:var(--bg-black, #000); color:var(--text-muted); font-size:0.75rem; margin-bottom:12px; text-align:center;" />

        <div style="display:flex; gap:8px; justify-content:center;">
            <button id="qr-copy-btn" class="submit-btn" style="padding:10px 16px; font-size:0.82rem; flex:1;">COPY LINK</button>
            <button id="qr-regen-btn" class="submit-btn" style="padding:10px 16px; font-size:0.82rem; flex:1; background:var(--border-grey);">NEW QR</button>
        </div>
    `;

    modal.appendChild(card);
    document.body.appendChild(modal);

    document.getElementById('qr-modal-close').onclick = () => modal.remove();
    modal.onclick = (e) => {
        if (e.target === modal) modal.remove();
    };

    async function buildAndRenderQR() {
        const hours = parseInt(document.getElementById('qr-pass-hours').value, 10) || 14;
        const unlockRoster = document.getElementById('qr-pass-scope').value === 'full';
        const qrBox = document.getElementById('qr-code-box');
        const urlInput = document.getElementById('qr-pass-url-input');
        const metaEl = document.getElementById('qr-pass-meta');

        qrBox.innerHTML = '<span style="color:#000; font-weight:bold; font-size:0.85rem;">Generating QR Pass...</span>';

        const tokenString = createEncodedScoutToken(hours, unlockRoster);
        const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();

        // Save token in partner_tokens table as well (if table exists/permits)
        try {
            await sbClient.from('partner_tokens').insert({
                token_string: tokenString,
                status: 'active',
                expires_at: expiresAt
            });
        } catch (dbErr) {
            console.info('[QR Pass] Using self-verifying token fallback:', dbErr);
        }

        const shareUrl = `${window.location.origin}${window.location.pathname}?view=scouter&token=${encodeURIComponent(tokenString)}`;
        urlInput.value = shareUrl;

        const expFormatted = new Date(expiresAt).toLocaleString([], {
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit'
        });
        metaEl.innerText = `EVENT: ${(State.activeEventKey || '2026WMRI').toUpperCase()} • EXPIRES: ${expFormatted}`;

        const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=6&data=${encodeURIComponent(shareUrl)}`;
        qrBox.innerHTML = `<img src="${qrImgUrl}" alt="Temp Scouter QR Code" style="width:250px; height:250px; display:block;" />`;
    }

    document.getElementById('qr-pass-hours').onchange = buildAndRenderQR;
    document.getElementById('qr-pass-scope').onchange = buildAndRenderQR;
    document.getElementById('qr-regen-btn').onclick = buildAndRenderQR;
    document.getElementById('qr-copy-btn').onclick = () => {
        const input = document.getElementById('qr-pass-url-input');
        navigator.clipboard.writeText(input.value);
        showToast('Temp Scouter link copied!');
    };

    await buildAndRenderQR();
}

/**
 * Installs a synthetic Supabase Auth user wrapper for Guest Scouters so any call to
 * sbClient.auth.getUser() or sbClient.auth.getSession() in forms.js succeeds seamlessly.
 */
function installGuestAuthShim(guestEmail, guestName, guestUuid) {
    const syntheticUser = {
        id: guestUuid,
        email: guestEmail,
        role: 'authenticated',
        user_metadata: {
            full_name: guestName,
            role: 'scouter',
            is_temp_scouter: true
        }
    };

    const origGetUser = sbClient.auth.getUser.bind(sbClient.auth);
    sbClient.auth.getUser = async (...args) => {
        const res = await origGetUser(...args);
        if (res?.data?.user) return res;
        return { data: { user: syntheticUser }, error: null };
    };

    const origGetSession = sbClient.auth.getSession.bind(sbClient.auth);
    sbClient.auth.getSession = async (...args) => {
        const res = await origGetSession(...args);
        if (res?.data?.session) return res;
        return {
            data: {
                session: {
                    access_token: APP_CONFIG.supabaseAnonKey,
                    user: syntheticUser
                }
            },
            error: null
        };
    };
}

/**
 * Prompts a new QR Scouter for their first name on first scan so their pit/match forms
 * and leaderboard stats are attributed to them.
 */
function promptForGuestScouterName(existingName = '') {
    return new Promise((resolve) => {
        if (existingName && existingName.trim().length > 0) {
            resolve(existingName.trim());
            return;
        }

        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.92);
            z-index: 100000;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 16px;
        `;

        const box = document.createElement('div');
        box.className = 'card';
        box.style.cssText = `
            max-width: 380px;
            width: 100%;
            background: var(--bg-dark, #121212);
            border: 2px solid var(--primary-color, #ff4444);
            border-radius: 12px;
            padding: 24px;
            text-align: center;
            color: #fff;
        `;

        box.innerHTML = `
            <div style="font-weight:950; font-size:1.3rem; color:var(--primary-color); margin-bottom:8px;">
                WOBOT QUICK SCOUT PASS
            </div>
            <p style="font-size:0.85rem; color:var(--text-muted); margin-bottom:16px;">
                Enter your First Name + Last Initial to track your scouting progress and receive auto-assigned teams today:
            </p>
            <input id="guest-scouter-name-input" type="text" placeholder="e.g., Alex M" maxlength="30"
                style="width:100%; box-sizing:border-box; padding:12px; border-radius:8px; border:1px solid var(--border-grey); background:var(--bg-black, #000); color:#fff; font-size:1rem; font-weight:bold; text-align:center; margin-bottom:14px;" />
            <button id="guest-scouter-start-btn" class="submit-btn" style="width:100%; padding:12px; font-size:0.95rem;">
                START SCOUTING
            </button>
        `;

        overlay.appendChild(box);
        document.body.appendChild(overlay);

        const input = box.querySelector('#guest-scouter-name-input');
        const btn = box.querySelector('#guest-scouter-start-btn');
        input.focus();

        const submitName = () => {
            const clean = input.value.trim().replace(/[^a-zA-Z0-9 _-]/g, '').trim();
            if (clean.length < 2) {
                input.style.borderColor = 'var(--danger-color, #ff4444)';
                return;
            }
            overlay.remove();
            resolve(clean);
        };

        btn.onclick = submitName;
        input.onkeydown = (e) => {
            if (e.key === 'Enter') submitName();
        };
    });
}

export async function checkPartnerMode() {
    const urlParams = new URLSearchParams(window.location.search);
    let view = urlParams.get('view');
    let token = urlParams.get('token');

    // Check if there is an active Temp Scouter Pass saved in localStorage (survives page reloads)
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

    if (!view && savedPass) {
        view = 'scouter';
        token = savedPass.token;
    }

    // 1. TEMP SCOUTER QR PASS MODE (?view=scouter&token=...)
    if (view === 'scouter' && token) {
        let isValid = false;
        let expiresAtIso = savedPass?.expiresAt || null;
        let unlockRoster = savedPass?.unlockRoster || false;

        // First check self-verifying WBT_ token
        const parsedToken = parseEncodedScoutToken(token);
        if (parsedToken) {
            isValid = true;
            expiresAtIso = parsedToken.expiresAt;
            unlockRoster = parsedToken.unlockRoster;
        }

        // Also check partner_tokens table if not yet verified
        if (!isValid) {
            const { data } = await sbClient.from('partner_tokens')
                .select('*')
                .eq('token_string', token)
                .eq('status', 'active')
                .maybeSingle();

            if (data && new Date(data.expires_at) > new Date()) {
                isValid = true;
                expiresAtIso = data.expires_at;
            }
        }

        if (isValid) {
            const scouterName = await promptForGuestScouterName(savedPass?.scouterName || '');

            // Prefer real Supabase Anonymous Sign-In so Temp Scouters get a real UID,
            // profiles row (visible in Auto-Balance Roster), and authenticated RLS access.
            const anonRes = await signInAnonymousTempScouter(scouterName);
            if (anonRes.isSupabaseAuth && anonRes.session) {
                localStorage.setItem(TEMP_SCOUTER_STORAGE_KEY, JSON.stringify({
                    token,
                    scouterName,
                    guestEmail: anonRes.email,
                    guestUuid: anonRes.user.id,
                    expiresAt: expiresAtIso,
                    unlockRoster,
                    isAnonymousAuth: true
                }));

                await launchSecureSession(anonRes.session);
                showToast(`Welcome, ${scouterName}! Temp Scouter Pass active.`);
                return true;
            }

            // Fallback if Anonymous Sign-Ins are not yet enabled in Supabase Dashboard
            console.warn('[QR Pass] Falling back to local guest shim (enable Supabase Anonymous Sign-Ins for full Auto-Balance inclusion):', anonRes.error?.message);
            const fallbackSlug = scouterName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'scout';
            const guestEmail = savedPass?.guestEmail || `${fallbackSlug}@guest.wobot`;
            const guestUuid = savedPass?.guestUuid || crypto.randomUUID();

            localStorage.setItem(TEMP_SCOUTER_STORAGE_KEY, JSON.stringify({
                token,
                scouterName,
                guestEmail,
                guestUuid,
                expiresAt: expiresAtIso,
                unlockRoster,
                isAnonymousAuth: false
            }));

            State.isGuestSession = true;
            State.currentUser = guestEmail;
            State.currentUserId = guestUuid;
            State.currentUserRole = unlockRoster ? 'strategist' : 'scouter';
            State.userRole = 'TEMP SCOUT';
            State.userTitle = 'TEMP SCOUT';

            installGuestAuthShim(guestEmail, scouterName, guestUuid);

            const authScreen = document.getElementById('auth-screen');
            const appContainer = document.getElementById('app-container');
            const navTabs = document.querySelector('.nav-tabs');
            const userInfoBar = document.querySelector('.user-info-bar');

            if (authScreen) authScreen.classList.add('hidden');
            if (appContainer) appContainer.classList.remove('hidden');
            if (navTabs) navTabs.classList.remove('hidden');
            if (userInfoBar) userInfoBar.classList.remove('hidden');

            initPermissionsUI();
            startTelemetrySession(guestUuid, `${scouterName} (QR)`);

            await fetchGlobalEventKey();
            await performBackgroundSync();
            showToast(`Welcome, ${scouterName}! Temp Scouter Pass active.`);
            return true;
        } else {
            localStorage.removeItem(TEMP_SCOUTER_STORAGE_KEY);
            alert('This Temp Scouter QR Pass is invalid or has expired.');
            urlParams.delete('view');
            urlParams.delete('token');
            const newUrl = window.location.pathname + (urlParams.toString() ? '?' + urlParams.toString() : '');
            window.history.replaceState({}, '', newUrl);
            return false;
        }
    }

    // 2. EXISTING ALLIANCE PARTNER MODE (?view=partner&token=...)
    if (view === 'partner' && token) {
        const { data } = await sbClient.from('partner_tokens')
            .select('*')
            .eq('token_string', token)
            .eq('status', 'active')
            .single();

        if (data && new Date(data.expires_at) > new Date()) {
            const authScreen = document.getElementById('auth-screen');
            const appContainer = document.getElementById('app-container');
            const navTabs = document.querySelector('.nav-tabs');
            const userInfoBar = document.querySelector('.user-info-bar');

            if (authScreen) authScreen.classList.add('hidden');
            if (appContainer) appContainer.classList.remove('hidden');
            if (navTabs) navTabs.classList.add('hidden');
            if (userInfoBar) userInfoBar.classList.add('hidden');

            State.isGuestSession = true;
            State.currentUserRole = 'strategist';
            State.currentUser = 'Alliance Partner';

            fetchGlobalEventKey().then(() => {
                refreshApplicationData();
                switchView('view-compare');
            });

            return true;
        } else {
            alert('Invalid or expired partner token.');
            urlParams.delete('view');
            urlParams.delete('token');
            const newUrl = window.location.pathname + (urlParams.toString() ? '?' + urlParams.toString() : '');
            window.history.replaceState({}, '', newUrl);
            return false;
        }
    }
    return false;
}

// Wrap handleLogout so Temp Scouters can also cleanly exit their guest pass
const wrappedHandleLogout = async (...args) => {
    localStorage.removeItem(TEMP_SCOUTER_STORAGE_KEY);
    State.isGuestSession = false;
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has('view') || urlParams.has('token')) {
        window.history.replaceState({}, '', window.location.pathname);
    }
    return handleLogout(...args);
};

// Register Window Bindings immediately so inline HTML onclick handlers are always defined
window.applyTeamBranding = applyTeamBranding;
window.showToast = showToast;
window.toggleTheme = toggleTheme;
window.togglePasswordVisibility = togglePasswordVisibility;
window.switchView = switchView;
window.switchDetailTab = switchDetailTab;
window.setSyncState = setSyncState;
window.updateConnectionUI = updateConnectionUI;
window.checkConnection = checkConnection;
window.switchAuthMode = switchAuthMode;
window.handleQuickJoin = handleQuickJoin;
window.handleAuth = handleAuth;
window.handleLogout = wrappedHandleLogout;
window.bootApplication = bootApplication;
window.showAuthScreen = showAuthScreen;
window.launchSecureSession = launchSecureSession;
window.getPitFormData = getPitFormData;
window.renderDynamicMatchForm = renderDynamicMatchForm;
window.renderDynamicPitFields = renderDynamicPitFields;
window.adjustMatchCounter = adjustMatchCounter;
window.updateMatchScorePreview = updateMatchScorePreview;
window.handlePitTeamInput = handlePitTeamInput;
window.handleMatchTeamInput = handleMatchTeamInput;
window.getTeamNameFromRoster = getTeamNameFromRoster;
window.populateEventTeamDatalist = populateEventTeamDatalist;
window.ensureEventRosterCached = ensureEventRosterCached;
window.getScouterPendingTeams = getScouterPendingTeams;
window.updateNextTeamBanner = updateNextTeamBanner;
window.autofillPitTeamInfo = autofillPitTeamInfo;
window.loadNextAssignedTeam = loadNextAssignedTeam;
window.openScoutedReportFromTasks = openScoutedReportFromTasks;
window.saveDraft = saveDraft;
window.handleScoutSubmit = handleScoutSubmit;
window.getMatchFormData = getMatchFormData;
window.resetMatchForm = resetMatchForm;
window.handleMatchScoutSubmit = handleMatchScoutSubmit;
window.compressImage = compressImage;
window.previewRobotImage = previewRobotImage;
window.saveToOfflineQueue = saveToOfflineQueue;
window.dataURItoBlob = dataURItoBlob;
window.processPayloadUpload = processPayloadUpload;
window.uploadOfflineData = uploadOfflineData;
window.startDictation = startDictation;
window.resetDictationBtn = resetDictationBtn;
window.toggleCompareFilter = toggleCompareFilter;
window.renderCompareSidebar = renderCompareSidebar;
window.setCompareSlot = setCompareSlot;
window.renderCompareSlot = renderCompareSlot;
window.checkAutonSynergy = checkAutonSynergy;
window.getNormalizeValue = getNormalizeValue;
window.updateRadarChart = updateRadarChart;
window.allowDrop = allowDrop;
window.dragLeave = dragLeave;
window.drag = drag;
window.drop = drop;
window.addToPickList = addToPickList;
window.removeFromPickList = removeFromPickList;
window.savePickListsToStorage = savePickListsToStorage;
window.loadPickListsFromStorage = loadPickListsFromStorage;
window.loadPickListsToStorage = loadPickListsFromStorage;
window.clearPicklists = clearPicklists;
window.renderPickLists = renderPickLists;
window.exportPicklists = exportPicklists;
window.renderMasterRoster = renderMasterRoster;
window.launchDrillDownProfile = launchDrillDownProfile;
window.triggerScheduleDrillDown = triggerScheduleDrillDown;
window.handleProfileReturn = handleProfileReturn;
window.exportMergedStatboticsData = exportMergedStatboticsData;
window.downloadRosterCSV = downloadRosterCSV;
window.saveStrategistNote = saveStrategistNote;
window.predictAllianceScore = predictAllianceScore;
window.loadTeamSchedule = loadTeamSchedule;
window.jumpToNextMatch = jumpToNextMatch;
window.openMatchVideo = openMatchVideo;
window.closeMatchVideo = closeMatchVideo;
window.loadLiveStream = loadLiveStream;
window.loadAdminTelemetry = loadAdminTelemetry;
window.renderAdminScouterPool = renderAdminScouterPool;
window.selectScouterPoolPreset = selectScouterPoolPreset;
window.purgeTempScouters = purgeTempScouters;
window.wipeAssignments = wipeAssignments;
window.autoAssign = autoAssign;
window.manualAssign = manualAssign;
window.populateManualDispatchDropdowns = populateManualDispatchDropdowns;
window.loadUserAdminTable = loadUserAdminTable;
window.assignAllToScouter = assignAllToScouter;
window.setGlobalEvent = setGlobalEvent;
window.runAutoDNP = runAutoDNP;
window.subscribeToLiveTelemetry = subscribeToLiveTelemetry;
window.generatePartnerLink = generatePartnerLink;
window.initSeasonBuilder = initSeasonBuilder;
window.renderSeasonBuilder = renderSeasonBuilder;
window.syncSeasonBuilderFromDOM = syncSeasonBuilderFromDOM;
window.sbPitTypeChanged = sbPitTypeChanged;
window.sbAddGamePiece = sbAddGamePiece;
window.sbRemoveGamePiece = sbRemoveGamePiece;
window.sbAddLocation = sbAddLocation;
window.sbRemoveLocation = sbRemoveLocation;
window.sbAddEndgameOption = sbAddEndgameOption;
window.sbRemoveEndgameOption = sbRemoveEndgameOption;
window.sbAddRankingPoint = sbAddRankingPoint;
window.sbRemoveRankingPoint = sbRemoveRankingPoint;
window.sbAddPitField = sbAddPitField;
window.sbRemovePitField = sbRemovePitField;
window.sbStartNewSeason = sbStartNewSeason;
window.sbResetTo2026Default = sbResetTo2026Default;
window.sbLoadSelectedSeason = sbLoadSelectedSeason;
window.sbSaveSeasonConfig = sbSaveSeasonConfig;
window.refreshApplicationData = refreshApplicationData;
window.renderActiveAssignments = renderActiveAssignments;
window.fetchStatboticsRoster = fetchStatboticsRoster;
window.performBackgroundSync = performBackgroundSync;
window.fetchGlobalEventKey = fetchGlobalEventKey;
window.initSeasonConfigFromCache = initSeasonConfigFromCache;
window.initPermissionsUI = initPermissionsUI;
window.launchScoutingSession = launchScoutingSession;
window.loadCachesFromStorage = loadCachesFromStorage;
window.renderPitMap = renderPitMap;
window.initRadialMenu = initRadialMenu;
window.openTempScouterQRModal = openTempScouterQRModal;

initSeasonConfigFromCache();
if (localStorage.getItem('wobot_theme') === 'light') toggleTheme();
loadCachesFromStorage();
setInterval(checkConnection, 7000);
setInterval(() => {
    if (
        State.currentUser &&
        ['admin', 'owner'].includes(State.currentUserRole) &&
        State.isOnline &&
        State.activeEventKey &&
        State.activeEventKey !== 'Pending...' &&
        document.visibilityState !== 'hidden'
    ) {
        refreshApplicationData({ minIntervalMs: 55000, silent: true });
    }
}, 60000);

checkPartnerMode().then((isPartnerOrTempScout) => {
    if (!isPartnerOrTempScout) {
        bootApplication();
    }
});
sbClient.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' && !State.isGuestSession) showAuthScreen();
});

initRadialMenu();